import { ChangeDetectionStrategy, Component, EventEmitter, Output, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { AuthService } from '../../core/services/auth';
import { CompanyContextService } from '../../core/services/company-context';
import { CashSessionsService } from '../../core/services/cash-sessions';
import { NotificationBell } from '../notification-bell/notification-bell';
import { UserMenu } from '../user-menu/user-menu';

// TODO: warehouse/assistant ven menos ítems que admin — falta esa variante.
const PAGE_NAMES: Record<string, string> = {
  '/dashboard':                'Dashboard',
  '/companies':                'Empresas',
  '/subscriptions/plans':      'Planes',
  '/subscriptions/active':     'Suscripciones activas',
  '/subscriptions/payments':   'Pagos de suscripciones',
  '/reportes':                 'Reportes',
  '/configuracion':            'Configuración',
  '/company':                  'Mi empresa',
  '/team':                     'Equipo',
  '/team/new':                 'Nuevo usuario',
  '/inventory/products':       'Productos',
  '/inventory/categories':     'Categorías',
  '/inventory/units':          'Unidades',
  '/inventory/warehouses':     'Almacenes',
  '/inventory/warehouses/new': 'Nuevo almacén',
  '/inventory/movements':          'Movimientos',
  '/purchases':                'Compras',
  '/purchases/suppliers':      'Proveedores',
  '/production':               'Producción',
  '/sales':                    'Ventas',
  '/sales/new':                'Nueva venta',
  '/sales/customers':          'Clientes',
  '/sales/promotions':         'Promociones',
  '/cash/register':            'Mi caja',
  '/cash/sessions':            'Cierres de caja',
  '/cash/payments':            'Pagos',
  '/cash/receivables':         'Por cobrar',
  '/cash/payables':            'Por pagar',
  '/cash/methods':             'Métodos de pago',
  '/expenses':                 'Gastos',
  '/notifications':            'Notificaciones',
  '/profile':                  'Mi perfil',
};

function formatDateEs(date: Date): string {
  return date.toLocaleDateString('es-BO', { day: 'numeric', month: 'short', year: 'numeric' });
}

@Component({
  selector: 'app-header',
  imports: [NotificationBell, UserMenu, RouterLink],
  templateUrl: './header.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Header {
  @Output() openSidebar = new EventEmitter<void>();

  private router = inject(Router);
  private auth = inject(AuthService);
  private companyContext = inject(CompanyContextService);
  private cashSessions = inject(CashSessionsService);

  // 002 — indicador de caja para quien cobra: "Caja #12" (abierta) o "Abrir caja".
  // Solo si la empresa usa caja por usuario; en fábricas no aparece.
  showCashIndicator = computed(() => {
    const role = this.auth.currentUser()?.role;
    return (role === 'Admin' || role === 'Assistant') && this.companyContext.usesCashRegister();
  });
  currentCash = this.cashSessions.currentSession;

  // Campana: solo roles de empresa, no SuperAdmin (mismo shell para ambos).
  showNotificationBell = computed(() => this.auth.currentUser()?.role !== 'SuperAdmin');

  private pathname = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map(e => e.urlAfterRedirects),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  pageName = computed(() => {
    const path = this.pathname();
    if (path === '/dashboard' && this.auth.currentUser()?.role !== 'SuperAdmin') return 'Inicio';
    if (PAGE_NAMES[path]) return PAGE_NAMES[path];
    if (path.startsWith('/team/')) return 'Editar usuario';
    if (path.startsWith('/inventory/warehouses/')) return 'Editar almacén';
    if (path.endsWith('/kardex')) return 'Historial de stock';
    if (path.startsWith('/sales/') && path.endsWith('/edit')) return 'Editar venta';
    if (path.startsWith('/cash/payments/')) return 'Detalle de pago';
    if (path.startsWith('/expenses/')) return 'Detalle de gasto';
    return 'THAYA';
  });
  today = formatDateEs(new Date());

  constructor() {
    effect(() => {
      if (this.showCashIndicator()) this.cashSessions.ensureCurrentLoaded();
    });
  }
}
