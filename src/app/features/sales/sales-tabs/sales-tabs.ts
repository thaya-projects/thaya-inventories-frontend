import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth';

export type SalesTab = 'sales' | 'customers' | 'promotions';

@Component({
  selector: 'app-sales-tabs',
  imports: [RouterLink],
  templateUrl: './sales-tabs.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SalesTabs {
  private auth = inject(AuthService);

  active = input.required<SalesTab>();
  // Promociones: solo Admin las crea y edita (Ventas solo las ve aplicadas en el punto de venta).
  showPromotions = computed(() => this.auth.currentUser()?.role === 'Admin');
}
