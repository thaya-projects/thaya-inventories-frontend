import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { CashSessionsService } from '../../../core/services/cash-sessions';
import { CompanyContextService } from '../../../core/services/company-context';
import { AuthService } from '../../../core/services/auth';
import {
  CashSession,
  CashSessionPayment,
  CashSessionReport,
  CashSessionSummary,
} from '../../../core/models/cash-session.model';
import { PAYMENT_TYPE_LABELS, PaymentMethodType } from '../../../core/models/payment-method.model';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { LocalDateTimePipe } from '../../../shared/pipes/local-date-time.pipe';
import { formatLocalDateTime } from '../../../shared/date-time';
import { toDateKey } from '../../../shared/local-date';
import { CashClosingPrint } from '../../../shared/print/cash-closing-print/cash-closing-print';
import { cashDifference } from '../../../shared/print/cash-closing-print/cash-difference';
import { OpenCashDialog } from './open-cash-dialog/open-cash-dialog';
import { CashClosedEvent, CloseCashDialog } from './close-cash-dialog/close-cash-dialog';

// "Mi caja" (ui.md §5.3): la caja abierta del usuario, el efectivo esperado y el cierre.
// Una sola columna angosta: es un arqueo, no un dashboard.
@Component({
  selector: 'app-cash-register-page',
  imports: [MoneyPipe, LocalDateTimePipe, OpenCashDialog, CloseCashDialog, CashClosingPrint],
  templateUrl: './cash-register-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashRegisterPage {
  private cashSessions = inject(CashSessionsService);
  private companyContext = inject(CompanyContextService);
  private auth = inject(AuthService);
  private router = inject(Router);

  private openDialog = viewChild.required(OpenCashDialog);
  private closeDialog = viewChild.required(CloseCashDialog);
  private closingPrint = viewChild(CashClosingPrint);

  usesCashRegister = this.companyContext.usesCashRegister;
  companyLoaded = computed(() => !!this.companyContext.company());
  session = this.cashSessions.currentSession;

  loading = signal(true);
  errorMessage = signal<string | null>(null);
  summary = signal<CashSessionSummary | null>(null);
  summaryLoading = signal(false);

  showPayments = signal(false);
  payments = signal<CashSessionPayment[] | null>(null);
  paymentsLoading = signal(false);

  // Después de cerrar (Ventas no ve "Cierres de caja"): el resumen queda en pantalla para imprimir.
  justClosed = signal<CashSession | null>(null);
  report = signal<CashSessionReport | null>(null);
  reportLoading = signal(false);

  // "abierta hoy 08:02" o "abierta el 02/12/2026 08:02" si viene de otro día.
  openedLabel = computed(() => {
    const s = this.session();
    if (!s) return '';
    const tz = this.companyContext.timeZone();
    const sameDay = toDateKey(new Date(s.openedAt), tz) === toDateKey(new Date(), tz);
    return sameDay
      ? `abierta hoy ${formatLocalDateTime(s.openedAt, tz, 'time')}`
      : `abierta el ${formatLocalDateTime(s.openedAt, tz, 'short')}`;
  });

  // Efectivo primero; los demás métodos se informan pero no suman al esperado.
  paymentRows = computed(() => {
    const list = [...(this.summary()?.paymentsByMethod ?? [])];
    return list.sort((a, b) => Number(b.methodType === 'Cash') - Number(a.methodType === 'Cash'));
  });

  closedDifference = computed(() => cashDifference(this.justClosed()?.difference));

  // Ventas no entra a "Cierres de caja": aquí ve sus últimos cierres para reimprimirlos.
  isAdmin = computed(() => this.auth.currentUser()?.role === 'Admin');
  recentClosings = signal<CashSession[]>([]);

  constructor() {
    this.refresh();
    if (!this.isAdmin()) this.loadRecentClosings();
  }

  private loadRecentClosings(): void {
    this.cashSessions.list(1, 5, { status: 'Closed' }).subscribe({
      next: page => this.recentClosings.set(page.items),
      error: () => this.recentClosings.set([]),
    });
  }

  printClosing(session: CashSession, format: 'ticket80' | 'a4'): void {
    if (this.report()?.session.id === session.id) {
      this.closingPrint()?.print(format);
      return;
    }
    this.loadReport(session.id, format);
  }

  refresh(): void {
    this.loading.set(true);
    this.errorMessage.set(null);
    this.cashSessions.loadCurrent().subscribe({
      next: session => {
        this.loading.set(false);
        if (session) this.loadSummary();
      },
      error: () => {
        this.loading.set(false);
        this.errorMessage.set('No se pudo cargar tu caja. Revisa la conexión e intenta de nuevo.');
      },
    });
  }

  private loadSummary(): void {
    this.summaryLoading.set(true);
    this.cashSessions.preview().subscribe({
      next: session => {
        // /current/preview devuelve la caja con su resumen en vivo.
        this.summary.set(session?.summary ?? null);
        this.summaryLoading.set(false);
      },
      error: () => {
        this.summaryLoading.set(false);
        this.errorMessage.set('No se pudo calcular el resumen de la caja.');
      },
    });
  }

  methodLabel(type: string, name: string): string {
    return name || PAYMENT_TYPE_LABELS[type as PaymentMethodType] || 'Otro';
  }

  togglePayments(): void {
    const next = !this.showPayments();
    this.showPayments.set(next);
    const s = this.session();
    if (next && s) {
      this.paymentsLoading.set(true);
      this.cashSessions.payments(s.id).subscribe({
        next: list => {
          this.payments.set(list);
          this.paymentsLoading.set(false);
        },
        error: () => {
          this.payments.set([]);
          this.paymentsLoading.set(false);
        },
      });
    }
  }

  openCash(): void {
    this.justClosed.set(null);
    this.report.set(null);
    this.openDialog().show();
  }

  onOpened(): void {
    this.summary.set(null);
    this.payments.set(null);
    this.showPayments.set(false);
    this.loadSummary();
  }

  closeCash(): void {
    const s = this.session();
    if (!s) return;
    this.closeDialog().show(s, this.summary()?.expectedCash ?? null);
  }

  onClosed(event: CashClosedEvent): void {
    this.summary.set(null);
    this.payments.set(null);
    this.showPayments.set(false);

    // Admin: al detalle del cierre (con el diálogo de impresión si eligió "Cerrar e imprimir").
    if (this.auth.currentUser()?.role === 'Admin') {
      this.router.navigate(['/cash/sessions'], {
        queryParams: { view: event.session.id, ...(event.print ? { print: 'ticket80' } : {}) },
      });
      return;
    }

    // Ventas: el resumen del cierre queda aquí, con los botones de impresión.
    this.justClosed.set(event.session);
    this.loadReport(event.session.id, event.print ? 'ticket80' : null);
    this.loadRecentClosings();
  }

  private loadReport(id: string, autoPrint: 'ticket80' | 'a4' | null): void {
    this.reportLoading.set(true);
    this.cashSessions.report(id).subscribe({
      next: report => {
        this.report.set(report);
        this.reportLoading.set(false);
        // El documento se renderiza en el próximo ciclo; recién ahí se imprime.
        if (autoPrint) setTimeout(() => this.closingPrint()?.print(autoPrint));
      },
      error: () => {
        this.reportLoading.set(false);
        this.errorMessage.set('No se pudo preparar el reporte de cierre para imprimir. Intenta de nuevo.');
      },
    });
  }

  print(format: 'ticket80' | 'a4'): void {
    const closed = this.justClosed();
    if (!closed) return;
    if (this.report()) this.closingPrint()?.print(format);
    else this.loadReport(closed.id, format);
  }
}
