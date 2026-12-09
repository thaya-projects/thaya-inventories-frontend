import { ChangeDetectionStrategy, Component, DestroyRef, TemplateRef, computed, inject, signal, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { DataTable, DataTableColumn } from '../../../shared/data-table/data-table';
import { SalesTabs } from '../sales-tabs/sales-tabs';
import { PromotionsService } from '../../../core/services/promotions';
import {
  PROMOTION_STATUS_LABELS,
  PROMOTION_TYPE_LABELS,
  Promotion,
  PromotionStatus,
  PromotionStatusFilter,
  PromotionType,
  WEEKDAY_BITS,
  promotionStatus,
} from '../../../core/models/promotion.model';
import { ToastService } from '../../../shared/toast/toast.service';
import { LocalDateTimePipe } from '../../../shared/pipes/local-date-time.pipe';
import { formatMoney } from '../../../shared/money';
import { formatQuantity } from '../../../shared/presentation';
import { PromotionFormModal } from './promotion-form-modal/promotion-form-modal';

type TypeFilter = 'all' | PromotionType;
type StatusFilter = 'all' | PromotionStatusFilter;

const STATUS_BADGE: Record<PromotionStatus, string> = {
  Active: 'bg-gr-success-bg text-gr-success',
  Scheduled: 'bg-gr-info-bg text-gr-info',
  Expired: 'bg-gr-bg text-gr-sub',
  Inactive: 'bg-gr-danger-bg text-gr-danger',
};

// La regla en una palabra: "3x2", "−15 %", "Bs 60", "Desde 6 a Bs 9 c/u".
export function promotionRule(p: Promotion): string {
  if (p.type === 'Offer') {
    if (p.offerKind === 'PercentOff') return `−${formatQuantity(p.offerValue ?? 0)} %`;
    return formatMoney(p.offerValue ?? 0);
  }
  if (p.type === 'QuantityDeal') {
    if (p.dealKind === 'BuyNPayM') return `${formatQuantity(p.minQuantity ?? 0)}x${formatQuantity(p.payQuantity ?? 0)}`;
    return `Desde ${formatQuantity(p.minQuantity ?? 0)} a ${formatMoney(p.dealUnitPrice ?? 0)} c/u`;
  }
  return formatMoney(p.comboPrice ?? 0);
}

// "L M J" o null si aplica todos los días.
function daysLabel(mask: number | null): string | null {
  if (!mask || mask === 127) return null;
  return WEEKDAY_BITS.filter(d => (mask & d.bit) !== 0).map(d => d.long.slice(0, 3)).join(' · ');
}

@Component({
  selector: 'app-promotions-list',
  imports: [DataTable, SalesTabs, LocalDateTimePipe, PromotionFormModal],
  templateUrl: './promotions-list.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PromotionsList {
  private promotionsService = inject(PromotionsService);
  private toast = inject(ToastService);

  promotions = signal<Promotion[]>([]);
  totalCount = signal(0);
  page = signal(1);
  pageSize = signal(20);
  loading = signal(true);
  errorMessage = signal<string | null>(null);

  typeFilter = signal<TypeFilter>('all');
  statusFilter = signal<StatusFilter>('all');
  search = signal('');
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  updatingId = signal<string | null>(null);

  // Modal: null = cerrado · '' = nueva · id = editar.
  editingId = signal<string | null>(null);

  readonly typeOptions: { value: TypeFilter; label: string }[] = [
    { value: 'all', label: 'Todos los tipos' },
    { value: 'Offer', label: PROMOTION_TYPE_LABELS.Offer },
    { value: 'QuantityDeal', label: PROMOTION_TYPE_LABELS.QuantityDeal },
    { value: 'Combo', label: PROMOTION_TYPE_LABELS.Combo },
  ];
  readonly statusOptions: { value: StatusFilter; label: string }[] = [
    { value: 'all', label: 'Todas' },
    { value: 'Active', label: 'Vigentes' },
    { value: 'Scheduled', label: 'Programadas' },
    { value: 'Expired', label: 'Vencidas' },
    { value: 'Inactive', label: 'Inactivas' },
  ];

  typeLabel = (p: Promotion) => PROMOTION_TYPE_LABELS[p.type] ?? p.type;
  rule = promotionRule;
  comboSummary = (p: Promotion) =>
    p.comboItems
      .map(i => `${i.quantity !== 1 ? formatQuantity(i.quantity) + ' × ' : ''}${i.productName ?? 'Producto'}${i.presentationName ? ` (${i.presentationName})` : ''}`)
      .join(' + ');
  days = (p: Promotion) => daysLabel(p.daysOfWeek);
  status = (p: Promotion) => promotionStatus(p);
  statusLabel = (p: Promotion) => PROMOTION_STATUS_LABELS[promotionStatus(p)];
  statusBadge = (p: Promotion) => STATUS_BADGE[promotionStatus(p)];

  private nameTpl = viewChild.required<TemplateRef<{ $implicit: Promotion }>>('nameTpl');
  private targetTpl = viewChild.required<TemplateRef<{ $implicit: Promotion }>>('targetTpl');
  private ruleTpl = viewChild.required<TemplateRef<{ $implicit: Promotion }>>('ruleTpl');
  private validityTpl = viewChild.required<TemplateRef<{ $implicit: Promotion }>>('validityTpl');
  private statusTpl = viewChild.required<TemplateRef<{ $implicit: Promotion }>>('statusTpl');
  private actionsTpl = viewChild.required<TemplateRef<{ $implicit: Promotion }>>('actionsTpl');

  columns = computed<DataTableColumn<Promotion>[]>(() => [
    { key: 'name', label: 'Promoción', cellTemplate: this.nameTpl() },
    { key: 'productName', label: 'Producto o combo', cellTemplate: this.targetTpl() },
    { key: 'offerValue', label: 'Regla', align: 'right', cellTemplate: this.ruleTpl() },
    { key: 'startsAt', label: 'Vigencia', cellTemplate: this.validityTpl() },
    { key: 'isActive', label: 'Estado', cellTemplate: this.statusTpl() },
    { key: 'id', label: '', cellTemplate: this.actionsTpl() },
  ]);

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.searchTimer));
    this.load();
  }

  load() {
    this.loading.set(true);
    this.errorMessage.set(null);
    const type = this.typeFilter();
    const status = this.statusFilter();
    this.promotionsService
      .list(this.page(), this.pageSize(), {
        type: type === 'all' ? undefined : type,
        status: status === 'all' ? undefined : status,
        search: this.search().trim() || undefined,
      })
      .subscribe({
        next: result => {
          this.promotions.set(result.items);
          this.totalCount.set(result.totalCount);
          this.loading.set(false);
        },
        error: () => {
          this.errorMessage.set('No se pudo cargar el listado de promociones.');
          this.loading.set(false);
        },
      });
  }

  setType(value: TypeFilter) {
    this.typeFilter.set(value);
    this.page.set(1);
    this.load();
  }

  setStatus(value: StatusFilter) {
    this.statusFilter.set(value);
    this.page.set(1);
    this.load();
  }

  onSearch(event: Event) {
    this.search.set((event.target as HTMLInputElement).value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.page.set(1);
      this.load();
    }, 300);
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

  openCreate() {
    this.editingId.set('');
  }

  openEdit(p: Promotion) {
    this.editingId.set(p.id);
  }

  closeModal() {
    this.editingId.set(null);
  }

  onSaved() {
    this.editingId.set(null);
    this.load();
  }

  toggleActive(p: Promotion) {
    const next = !p.isActive;
    this.updatingId.set(p.id);
    this.promotionsService.setActive(p.id, next).subscribe({
      next: () => {
        this.updatingId.set(null);
        this.toast.success(next ? `"${p.name}" activada.` : `"${p.name}" desactivada. Ya no se aplica en el punto de venta.`);
        this.load();
      },
      error: (err: HttpErrorResponse) => {
        this.updatingId.set(null);
        this.toast.error(typeof err.error?.error === 'string' ? err.error.error : 'No se pudo cambiar el estado.');
      },
    });
  }
}
