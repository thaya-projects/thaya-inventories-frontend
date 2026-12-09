import { ChangeDetectionStrategy, Component, computed, inject, input, viewChild } from '@angular/core';
import { SaleItemResponse, SalesOrder } from '../../../core/models/sales-order.model';
import { SalesOrderPayment } from '../../../core/models/sales-order-payment.model';
import { CompanyContextService } from '../../../core/services/company-context';
import { PrintDocument } from '../print-document/print-document';
import { formatLocalDateTime } from '../../date-time';
import { formatMoney } from '../../money';
import { formatQuantity } from '../../presentation';

// Una línea del ticket: un producto suelto o un combo (sus componentes como texto).
export interface TicketLine {
  key: string;
  name: string;
  detail: string;
  promotionName: string | null;
  discount: number;
  total: number;
  components: string[];
}

// Agrupa las líneas de la venta: las de un mismo combo (comboGroupId) van en un bloque.
export function groupSaleLines(items: SaleItemResponse[]): TicketLine[] {
  const lines: TicketLine[] = [];
  const combos = new Map<string, TicketLine>();
  for (const item of items) {
    const unit = item.listPrice ?? item.unitPrice ?? 0;
    const presentation = item.presentationName ? `${item.presentationName} · ` : '';
    const discount = (item.promotionDiscount ?? 0) + (item.manualDiscount ?? 0);
    const total = item.total ?? 0;
    if (item.comboGroupId) {
      const label = `${formatQuantity(item.quantity)} × ${item.productName}${item.presentationName ? ' (' + item.presentationName + ')' : ''}`;
      const existing = combos.get(item.comboGroupId);
      if (existing) {
        existing.total += total;
        existing.components.push(label);
      } else {
        const combo: TicketLine = {
          key: item.comboGroupId,
          name: item.promotionName ?? 'Combo',
          detail: 'Combo',
          promotionName: null,
          discount: 0,
          total,
          components: [label],
        };
        combos.set(item.comboGroupId, combo);
        lines.push(combo);
      }
      continue;
    }
    lines.push({
      key: item.id,
      name: item.productName,
      detail: `${presentation}${formatQuantity(item.quantity)} × ${formatMoney(unit)}`,
      promotionName: item.promotionDiscount ? (item.promotionName ?? 'Promoción') : null,
      discount,
      total,
      components: [],
    });
  }
  return lines;
}

// Ticket de venta de 80 mm (ui.md §5.5): empresa, venta #, fecha y hora, cajero, líneas con
// presentación y rebaja, totales, cobros y cambio. Todo negro, sin fondos.
// Uso: <app-sale-ticket #ticket [order]="o" [payments]="p" />  →  ticket.print()
@Component({
  selector: 'app-sale-ticket',
  imports: [PrintDocument],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let o = order();
    <app-print-document format="ticket80">
      <div class="text-black">
        <header class="mb-2 text-center">
          <p class="font-bold uppercase">{{ company()?.name }}</p>
          @if (company()?.taxId || company()?.address) {
            <p>
              @if (company()?.taxId) { NIT {{ company()?.taxId }} }
              @if (company()?.taxId && company()?.address) { · }
              @if (company()?.address) { {{ company()?.address }} }
            </p>
          }
          <p class="mt-1 font-bold">VENTA #{{ o.number }}</p>
        </header>

        <dl>
          <div class="flex justify-between gap-2"><dt>Fecha:</dt><dd>{{ soldAt() }}</dd></div>
          @if (o.salespersonName) {
            <div class="flex justify-between gap-2"><dt>Cajero:</dt><dd class="text-right">{{ o.salespersonName }}</dd></div>
          }
          @if (o.customerName) {
            <div class="flex justify-between gap-2"><dt>Cliente:</dt><dd class="text-right">{{ o.customerName }}</dd></div>
          }
        </dl>

        <hr class="my-1.5 border-dashed border-black">

        @for (line of lines(); track line.key) {
          <div class="mb-1 break-inside-avoid">
            <div class="flex justify-between gap-2">
              <span class="min-w-0 font-semibold">{{ line.name }}</span>
              <span class="whitespace-nowrap">{{ money(line.total) }}</span>
            </div>
            @if (line.components.length) {
              @for (c of line.components; track $index) { <p class="pl-2">{{ c }}</p> }
            } @else {
              <p class="pl-2">{{ line.detail }}</p>
            }
            @if (line.discount > 0) {
              <div class="flex justify-between gap-2 pl-2">
                <span class="min-w-0">{{ line.promotionName ?? 'Descuento' }}</span>
                <span class="whitespace-nowrap">{{ money(-line.discount) }}</span>
              </div>
            }
          </div>
        }

        <hr class="my-1.5 border-dashed border-black">

        <dl>
          @if (o.subtotal != null) {
            <div class="flex justify-between gap-2"><dt>Subtotal</dt><dd>{{ money(o.subtotal) }}</dd></div>
          }
          @if (o.discount > 0) {
            <div class="flex justify-between gap-2"><dt>Descuento</dt><dd>{{ money(-o.discount) }}</dd></div>
          }
          @if (o.freightType === 'Included' && o.freightAmount > 0) {
            <div class="flex justify-between gap-2"><dt>Envío</dt><dd>{{ money(o.freightAmount) }}</dd></div>
          }
          <div class="flex justify-between gap-2 text-[13px] font-bold"><dt>TOTAL</dt><dd>{{ money(o.total) }}</dd></div>
        </dl>

        @if (payments().length) {
          <hr class="my-1.5 border-dashed border-black">
          <dl>
            @for (p of payments(); track p.id) {
              <div class="flex justify-between gap-2"><dt>{{ p.paymentMethodName ?? 'Pago' }}</dt><dd>{{ money(p.amount) }}</dd></div>
            }
            @if (change() > 0) {
              <div class="flex justify-between gap-2"><dt>Cambio</dt><dd>{{ money(change()) }}</dd></div>
            } @else if (due() > 0) {
              <div class="flex justify-between gap-2 font-bold"><dt>Saldo pendiente</dt><dd>{{ money(due()) }}</dd></div>
            }
          </dl>
        } @else if ((o.total ?? 0) > 0) {
          <p class="mt-1.5 font-bold">Venta a crédito: {{ money(o.total) }} por cobrar</p>
        }

        @if (o.cashSessionNumber) {
          <p class="mt-2 text-center">Caja #{{ o.cashSessionNumber }}</p>
        }
        <p class="mt-2 text-center">¡Gracias por su compra!</p>
      </div>
    </app-print-document>
  `,
})
export class SaleTicket {
  private companyContext = inject(CompanyContextService);

  order = input.required<SalesOrder>();
  payments = input<SalesOrderPayment[]>([]);

  private doc = viewChild.required(PrintDocument);

  readonly money = formatMoney;
  company = this.companyContext.company;

  soldAt = computed(() => formatLocalDateTime(this.order().soldAt ?? this.order().createdAt, this.companyContext.timeZone(), 'short'));
  lines = computed(() => groupSaleLines(this.order().items));
  private paid = computed(() => this.payments().reduce((sum, p) => sum + p.amount, 0));
  change = computed(() => Math.max(0, Math.round((this.paid() - (this.order().total ?? 0)) * 100) / 100));
  due = computed(() => Math.max(0, Math.round(((this.order().total ?? 0) - this.paid()) * 100) / 100));

  print(): void {
    this.doc().print('ticket80');
  }
}
