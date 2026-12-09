import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { CashSessionsService } from '../../../../core/services/cash-sessions';
import { CashSession, CashSessionPayment, CashSessionReport } from '../../../../core/models/cash-session.model';
import { PAYMENT_TYPE_LABELS, PaymentMethodType } from '../../../../core/models/payment-method.model';
import { PrintFormat } from '../../../../core/services/print.service';
import { Modal } from '../../../../shared/modal/modal';
import { MoneyPipe } from '../../../../shared/pipes/money.pipe';
import { LocalDateTimePipe } from '../../../../shared/pipes/local-date-time.pipe';
import { elapsedLabel } from '../../../../shared/date-time';
import { CashClosingPrint } from '../../../../shared/print/cash-closing-print/cash-closing-print';
import { cashDifference } from '../../../../shared/print/cash-closing-print/cash-difference';
import { CashClosedEvent, CloseCashDialog } from '../../register/close-cash-dialog/close-cash-dialog';

// Detalle de un cierre (Admin): resumen, cobros, reimpresión y cerrar una caja ajena (ui.md §5.6).
@Component({
  selector: 'app-cash-session-detail-modal',
  imports: [Modal, MoneyPipe, LocalDateTimePipe, CashClosingPrint, CloseCashDialog],
  templateUrl: './cash-session-detail-modal.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashSessionDetailModal implements OnInit {
  private cashSessions = inject(CashSessionsService);

  sessionId = input.required<string>();
  // Imprime solo al terminar de cargar (?print=ticket80|a4, tras "Cerrar e imprimir").
  autoPrint = input<PrintFormat | null>(null);
  close = output<void>();
  updated = output<CashSession>();

  private closingPrint = viewChild(CashClosingPrint);
  private closeDialog = viewChild.required(CloseCashDialog);

  session = signal<CashSession | null>(null);
  loading = signal(true);
  errorMessage = signal<string | null>(null);
  payments = signal<CashSessionPayment[]>([]);
  paymentsLoading = signal(true);
  report = signal<CashSessionReport | null>(null);
  printing = signal<PrintFormat | null>(null);

  difference = computed(() => cashDifference(this.session()?.difference));
  summary = computed(() => this.session()?.summary ?? null);
  paymentRows = computed(() =>
    [...(this.summary()?.paymentsByMethod ?? [])].sort((a, b) => Number(b.methodType === 'Cash') - Number(a.methodType === 'Cash')),
  );
  openTooLong = computed(() => {
    const s = this.session();
    return !!s && s.status === 'Open' && Date.now() - new Date(s.openedAt).getTime() > 24 * 3_600_000;
  });
  elapsed = (iso: string) => elapsedLabel(iso);

  // Para cerrar la caja de otro usuario no hay vista previa por caja: se usa el resumen que
  // venga en la caja (si el backend lo envía); si no, el diálogo cierra sin diferencia en vivo.
  expectedForClose = computed(() => {
    const s = this.session();
    return s?.summary?.expectedCash ?? s?.expectedCash ?? null;
  });

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    this.loading.set(true);
    this.cashSessions.get(this.sessionId()).subscribe({
      next: session => {
        this.session.set(session);
        this.loading.set(false);
        const auto = this.autoPrint();
        if (auto) this.print(auto);
      },
      error: () => {
        this.errorMessage.set('No se pudo cargar la caja.');
        this.loading.set(false);
      },
    });
    this.paymentsLoading.set(true);
    this.cashSessions.payments(this.sessionId()).subscribe({
      next: list => {
        this.payments.set(list);
        this.paymentsLoading.set(false);
      },
      error: () => this.paymentsLoading.set(false),
    });
  }

  methodLabel(type: string | null, name: string | null): string {
    return name || PAYMENT_TYPE_LABELS[type as PaymentMethodType] || 'Otro';
  }

  print(format: PrintFormat): void {
    if (this.report()) {
      this.closingPrint()?.print(format);
      return;
    }
    this.printing.set(format);
    this.cashSessions.report(this.sessionId()).subscribe({
      next: report => {
        this.report.set(report);
        this.printing.set(null);
        setTimeout(() => this.closingPrint()?.print(format));
      },
      error: () => {
        this.printing.set(null);
        this.errorMessage.set('No se pudo preparar el reporte para imprimir.');
      },
    });
  }

  askClose(): void {
    const s = this.session();
    if (s) this.closeDialog().show(s, this.expectedForClose());
  }

  onClosed(event: CashClosedEvent): void {
    this.session.set(event.session);
    this.report.set(null);
    this.updated.emit(event.session);
    if (event.print) this.print('ticket80');
  }
}
