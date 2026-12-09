import { ChangeDetectionStrategy, Component, TemplateRef, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DataTable, DataTableColumn } from '../../../shared/data-table/data-table';
import { PaymentsService } from '../../../core/services/payments';
import { Payment, PaymentSourceType, PaymentSourceTypeValue, PaymentStatus } from '../../../core/models/payment.model';
import { AuthService } from '../../../core/services/auth';
import { CompanyContextService } from '../../../core/services/company-context';
import { LocalDateTimePipe } from '../../../shared/pipes/local-date-time.pipe';
import { LocalDateTimeFormat } from '../../../shared/date-time';
import { localToday } from '../../../shared/local-date';

type StatusFilter = 'all' | PaymentStatus;
type SourceFilter = 'all' | PaymentSourceTypeValue;
const STATUS_VALUES: PaymentStatus[] = ['Pending', 'Paid', 'Failed', 'Refunded', 'Cancelled'];
const SOURCE_VALUES: PaymentSourceTypeValue[] = Object.values(PaymentSourceType);

type Period = 'today' | 'yesterday' | 'week' | 'month' | 'all';
const PERIOD_VALUES: Period[] = ['today', 'yesterday', 'week', 'month', 'all'];

// "Hoy" es el día de la empresa, no el del navegador ni el UTC.
const PERIOD_OPTIONS: { value: Period; label: string; empty: string }[] = [
  { value: 'today', label: 'Hoy', empty: 'No hay pagos hoy.' },
  { value: 'yesterday', label: 'Ayer', empty: 'No hubo pagos ayer.' },
  { value: 'week', label: 'Últimos 7 días', empty: 'No hay pagos en los últimos 7 días.' },
  { value: 'month', label: 'Este mes', empty: 'No hay pagos este mes.' },
  { value: 'all', label: 'Todo', empty: 'No hay pagos registrados todavía.' },
];

// Aritmética sobre "YYYY-MM-DD" sin pasar por la zona del navegador.
function shiftDays(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

function periodRange(period: Period, today: string): { dateFrom?: string; dateTo?: string } {
  switch (period) {
    case 'today': return { dateFrom: today, dateTo: today };
    case 'yesterday': { const y = shiftDays(today, -1); return { dateFrom: y, dateTo: y }; }
    case 'week': return { dateFrom: shiftDays(today, -6), dateTo: today };
    case 'month': return { dateFrom: `${today.slice(0, 8)}01`, dateTo: today };
    default: return {};
  }
}

const STATUS_LABELS: Record<PaymentStatus, string> = {
  Pending: 'Pendiente',
  Paid: 'Pagado',
  Failed: 'Fallido',
  Refunded: 'Reembolsado',
  Cancelled: 'Cancelado',
};

const STATUS_BADGE_CLASS: Record<PaymentStatus, string> = {
  Pending: 'bg-gr-warning-bg text-gr-warning',
  Paid: 'bg-gr-success-bg text-gr-success',
  Failed: 'bg-gr-danger-bg text-gr-danger',
  Refunded: 'bg-gr-info-bg text-gr-info',
  Cancelled: 'bg-gr-border-lite text-gr-sub',
};

const SOURCE_LABELS: Record<string, string> = {
  [PaymentSourceType.SalesOrder]: 'Venta',
  [PaymentSourceType.Purchase]: 'Compra',
  [PaymentSourceType.Expense]: 'Gasto',
};

@Component({
  selector: 'app-payments-list',
  imports: [DataTable, RouterLink, LocalDateTimePipe],
  templateUrl: './payments-list.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PaymentsList {
  private paymentsService = inject(PaymentsService);
  private auth = inject(AuthService);
  private route = inject(ActivatedRoute);
  private companyContext = inject(CompanyContextService);

  paymentSourceType = PaymentSourceType;

  // Assistant: el API ignora el filtro de sourceType y solo devuelve pagos de
  // venta — el filtro de origen no tiene sentido para ese rol, se oculta.
  isAssistant = computed(() => this.auth.currentUser()?.role === 'Assistant');

  payments = signal<Payment[]>([]);
  totalCount = signal(0);
  page = signal(1);
  pageSize = signal(20);
  loading = signal(true);
  errorMessage = signal<string | null>(null);
  statusFilter = signal<StatusFilter>('all');
  sourceFilter = signal<SourceFilter>('all');
  period = signal<Period>('today');

  periodOptions = PERIOD_OPTIONS;
  emptyMessage = computed(() => PERIOD_OPTIONS.find(o => o.value === this.period())!.empty);
  // En "Hoy" y "Ayer" la fecha se repite en cada fila: basta la hora.
  dateFormat = computed<LocalDateTimeFormat>(() =>
    this.period() === 'today' || this.period() === 'yesterday' ? 'time' : 'short');

  statusLabel = (status: string) => STATUS_LABELS[status as PaymentStatus] ?? status;
  statusBadgeClass = (status: string) =>
    STATUS_BADGE_CLASS[status as PaymentStatus] ?? 'bg-gr-border-lite text-gr-sub';
  sourceLabel = (type: string) => SOURCE_LABELS[type] ?? type;

  private dateTpl = viewChild.required<TemplateRef<{ $implicit: Payment }>>('dateTpl');
  private sourceTpl = viewChild.required<TemplateRef<{ $implicit: Payment }>>('sourceTpl');
  private amountTpl = viewChild.required<TemplateRef<{ $implicit: Payment }>>('amountTpl');
  private statusTpl = viewChild.required<TemplateRef<{ $implicit: Payment }>>('statusTpl');
  private actionsTpl = viewChild.required<TemplateRef<{ $implicit: Payment }>>('actionsTpl');

  columns = computed<DataTableColumn<Payment>[]>(() => [
    { key: 'createdAt', label: this.dateFormat() === 'time' ? 'Hora' : 'Fecha', cellTemplate: this.dateTpl() },
    { key: 'sourceLabel', label: 'Origen', cellTemplate: this.sourceTpl() },
    { key: 'amount', label: 'Monto', cellTemplate: this.amountTpl() },
    { key: 'paymentMethodName', label: 'Método' },
    { key: 'status', label: 'Estado', cellTemplate: this.statusTpl() },
    { key: 'id', label: '', cellTemplate: this.actionsTpl() },
  ]);

  constructor() {
    const statusParam = this.route.snapshot.queryParamMap.get('status') as PaymentStatus | null;
    if (statusParam && STATUS_VALUES.includes(statusParam)) {
      this.statusFilter.set(statusParam);
    }

    const sourceParam = this.route.snapshot.queryParamMap.get('sourceType') as PaymentSourceTypeValue | null;
    if (sourceParam && SOURCE_VALUES.includes(sourceParam)) {
      this.sourceFilter.set(sourceParam);
    }

    // Abre en "Hoy". Si llega desde otro lado con un filtro (ej. "pendientes" del inicio),
    // se muestran todos: un pendiente de la semana pasada sigue siendo pendiente.
    const periodParam = this.route.snapshot.queryParamMap.get('period') as Period | null;
    if (periodParam && PERIOD_VALUES.includes(periodParam)) {
      this.period.set(periodParam);
    } else if (statusParam || sourceParam) {
      this.period.set('all');
    }

    this.load();
  }

  private load() {
    this.loading.set(true);
    this.errorMessage.set(null);

    const statusFilter = this.statusFilter();
    const status = statusFilter === 'all' ? undefined : statusFilter;
    const sourceFilter = this.sourceFilter();
    const sourceType = sourceFilter === 'all' ? undefined : sourceFilter;

    const range = periodRange(this.period(), localToday(this.companyContext.timeZone()));

    this.paymentsService.list(this.page(), this.pageSize(), { status, sourceType, ...range }).subscribe({
      next: result => {
        this.payments.set(result.items);
        this.totalCount.set(result.totalCount);
        this.loading.set(false);
      },
      error: () => {
        this.errorMessage.set('No se pudo cargar el listado de pagos.');
        this.loading.set(false);
      },
    });
  }

  setStatusFilter(filter: StatusFilter) {
    this.statusFilter.set(filter);
    this.page.set(1);
    this.load();
  }

  setSourceFilter(filter: SourceFilter) {
    this.sourceFilter.set(filter);
    this.page.set(1);
    this.load();
  }

  setPeriod(period: Period) {
    this.period.set(period);
    this.page.set(1);
    this.load();
  }

  onPageChange(page: number) {
    this.page.set(page);
    this.load();
  }

  onPageSizeChange(size: number) {
    this.pageSize.set(size);
    this.page.set(1);
    this.load();
  }
}
