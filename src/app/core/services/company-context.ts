import { Injectable, computed, inject, signal } from '@angular/core';
import { catchError, forkJoin, of } from 'rxjs';
import { CompanyService } from './company';
import { CompanyProfile } from '../models/company-profile.model';
import { CompanySubscriptionView } from '../models/company-subscription-view.model';

export const DEFAULT_TIME_ZONE = 'America/La_Paz';

// Estado de "mi empresa" (perfil + suscripción) para roles no-SuperAdmin.
// Se carga una sola vez por sesión (desde Shell) y alimenta tanto el filtrado
// del menú (Sidebar) como la pantalla "Mi empresa".
@Injectable({ providedIn: 'root' })
export class CompanyContextService {
  private companyService = inject(CompanyService);

  private companySig = signal<CompanyProfile | null>(null);
  private subscriptionSig = signal<CompanySubscriptionView | null>(null);
  private loaded = false;

  readonly company = this.companySig.asReadonly();
  readonly subscription = this.subscriptionSig.asReadonly();
  // 002 — ajustes nuevos con sus valores por defecto ya resueltos (settings es un
  // objeto libre: una clave ausente nunca debe romper la pantalla).
  readonly timeZone = computed(() => this.companySig()?.settings?.timeZone || DEFAULT_TIME_ZONE);
  // Apagada hasta que la empresa la active en "Mi empresa" (igual que en el backend).
  readonly usesCashRegister = computed(() => this.companySig()?.settings?.usesCashRegister === true);
  readonly sellsInPacks = computed(() => this.companySig()?.settings?.sellsInPacks === true);
  readonly maxManualDiscountPercent = computed(() => {
    const value = this.companySig()?.settings?.maxManualDiscountPercent;
    return typeof value === 'number' && value >= 0 && value <= 100 ? value : 10;
  });

  loading = signal(false);
  errorMessage = signal<string | null>(null);

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.loading.set(true);

    // Cada pedido falla por su cuenta: si la suscripción no responde, igual se
    // necesitan los ajustes de la empresa (caja, zona horaria, paquetes) y viceversa.
    forkJoin({
      company: this.companyService.get().pipe(catchError(() => of(null))),
      subscription: this.companyService.getSubscription().pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ company, subscription }) => {
        this.companySig.set(company);
        this.subscriptionSig.set(subscription);
        if (!company) this.errorMessage.set('No se pudo cargar la información de la empresa.');
        this.loading.set(false);
      },
      error: () => {
        this.errorMessage.set('No se pudo cargar la información de la empresa.');
        this.loading.set(false);
      },
    });
  }

  // Para reflejar de inmediato en el menú un cambio hecho en "Mi empresa"
  // (ej. activar multi-almacén) sin recargar toda la sesión.
  setCompany(company: CompanyProfile): void {
    this.companySig.set(company);
  }

  // Logout/cambio de cuenta en la misma pestaña — sin esto, load() no vuelve
  // a pedir nada y queda la empresa de la sesión anterior.
  reset(): void {
    this.companySig.set(null);
    this.subscriptionSig.set(null);
    this.loaded = false;
    this.errorMessage.set(null);
  }
}
