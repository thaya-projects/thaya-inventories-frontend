import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, inject, input, viewChild } from '@angular/core';
import { CashSessionReport, CashSessionSummary, personName } from '../../../core/models/cash-session.model';
import { PAYMENT_TYPE_LABELS, PaymentMethodType } from '../../../core/models/payment-method.model';
import { CompanyContextService } from '../../../core/services/company-context';
import { PrintFormat } from '../../../core/services/print.service';
import { PrintDocument } from '../print-document/print-document';
import { formatLocalDateTime } from '../../date-time';
import { formatMoney } from '../../money';
import { formatQuantity } from '../../presentation';
import { cashDifference } from './cash-difference';

// Reporte de cierre de caja para imprimir (ui.md §5.5).
// - 80 mm: una columna, ~42 caracteres por línea, todo negro.
// - A4: el mismo contenido en dos columnas (.print-combined) con encabezado y logo.
// Uso: <app-cash-closing-print #closing [report]="r" />  →  closing.print('ticket80' | 'a4')
@Component({
  selector: 'app-cash-closing-print',
  imports: [PrintDocument],
  templateUrl: './cash-closing-print.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Sin encapsulación: el documento se mueve a <body> y las reglas dependen del formato
  // que marca PrintService ([data-printing]). Todo va bajo .cash-closing.
  encapsulation: ViewEncapsulation.None,
  styles: `
    @media print {
      /* En 80 mm no hay dos columnas: la grilla A4 global (.print-combined) se anula. */
      [data-printing="ticket80"] .cash-closing .print-combined { display: block !important; }
      [data-printing="ticket80"] .cash-closing .closing-logo { display: none; }
      [data-printing="a4"] .cash-closing { font-size: 12px; }
      [data-printing="a4"] .cash-closing header { font-size: 14px; margin-bottom: 6mm; }
      [data-printing="a4"] .cash-closing .closing-sep-ticket { display: none; }
      .cash-closing dl > div { break-inside: avoid; }
    }
  `,
})
export class CashClosingPrint {
  private companyContext = inject(CompanyContextService);
  report = input.required<CashSessionReport>();

  private doc = viewChild.required(PrintDocument);

  readonly money = formatMoney;
  readonly qty = formatQuantity;

  dateTime = (value: string | null | undefined) => formatLocalDateTime(value, this.companyContext.timeZone(), 'short');

  summary = computed<CashSessionSummary | null>(() => this.report().summary ?? this.report().session.summary ?? null);
  cashier = computed(() => personName(this.report().user) !== '—' ? personName(this.report().user) : (this.report().session.userName ?? '—'));
  closedBy = computed(() => personName(this.report().closedBy) !== '—' ? personName(this.report().closedBy) : (this.report().session.closedByName ?? null));

  // Efectivo primero; el resto como vino.
  payments = computed(() => {
    const list = [...(this.summary()?.paymentsByMethod ?? [])];
    return list.sort((a, b) => Number(b.methodType === 'Cash') - Number(a.methodType === 'Cash'));
  });

  difference = computed(() => cashDifference(this.report().session.difference));

  methodLabel(type: string, name: string): string {
    return name || PAYMENT_TYPE_LABELS[type as PaymentMethodType] || 'Otro';
  }

  print(format: PrintFormat): void {
    this.doc().print(format);
  }
}
