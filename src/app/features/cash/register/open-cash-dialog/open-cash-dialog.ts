import { ChangeDetectionStrategy, Component, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { CashSessionsService } from '../../../../core/services/cash-sessions';
import { CashSession } from '../../../../core/models/cash-session.model';
import { AuthService } from '../../../../core/services/auth';
import { ToastService } from '../../../../shared/toast/toast.service';
import { formatAmount, parseDecimal } from '../../../../shared/money';

let dialogSeq = 0;

// "Abrir caja" — <dialog> nativo con showModal() (ui.md §5.2, research D7).
// Un solo campo, sin datos que perder: closedby="any" (Esc o clic afuera lo cierran).
// Se abre desde "Mi caja", la barra superior y el punto de venta sin perder el carrito.
@Component({
  selector: 'app-open-cash-dialog',
  templateUrl: './open-cash-dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OpenCashDialog {
  private cashSessions = inject(CashSessionsService);
  private auth = inject(AuthService);
  private toast = inject(ToastService);

  opened = output<CashSession>();

  readonly titleId = `open-cash-title-${++dialogSeq}`;
  readonly inputId = `open-cash-amount-${dialogSeq}`;
  readonly errorId = `open-cash-error-${dialogSeq}`;

  private dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private amountInput = viewChild.required<ElementRef<HTMLInputElement>>('amountField');

  amount = signal('');
  error = signal<string | null>(null);
  submitting = signal(false);
  suggestion = signal<number | null>(null);

  show(): void {
    this.error.set(null);
    this.submitting.set(false);
    this.amount.set('');
    this.suggestion.set(null);
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) dialog.showModal();
    this.loadSuggestion();
  }

  // Sugerencia: lo contado en el último cierre de este usuario (se cambia si hace falta).
  private loadSuggestion(): void {
    const userId = this.auth.currentUser()?.userId;
    this.cashSessions.list(1, 1, { userId, status: 'Closed' }).subscribe({
      next: page => {
        const last = page.items[0];
        if (last?.countedCash == null) return;
        this.suggestion.set(last.countedCash);
        // Solo si el usuario todavía no escribió nada.
        if (!this.amount()) {
          this.amount.set(formatAmount(last.countedCash));
          queueMicrotask(() => this.amountInput().nativeElement.select());
        }
      },
      error: () => { /* sin sugerencia: el campo queda vacío */ },
    });
  }

  onInput(event: Event): void {
    this.amount.set((event.target as HTMLInputElement).value);
    if (this.error()) this.error.set(null);
  }

  onSubmit(event: SubmitEvent): void {
    // Cancelar es un botón del <form method="dialog">: cierra solo.
    if ((event.submitter as HTMLButtonElement | null)?.value === 'cancel') return;
    event.preventDefault();
    if (this.submitting()) return;

    const value = this.amount().trim() === '' ? 0 : parseDecimal(this.amount());
    if (value == null || value < 0) {
      this.error.set('Escribe un monto válido, por ejemplo 200 o 150,50.');
      this.amountInput().nativeElement.focus();
      return;
    }

    this.submitting.set(true);
    this.cashSessions.open({ openingAmount: Math.round(value * 100) / 100 }).subscribe({
      next: session => {
        this.submitting.set(false);
        this.dialog().nativeElement.close('opened');
        this.toast.success(`Caja #${session.number} abierta.`);
        this.opened.emit(session);
      },
      error: (err: HttpErrorResponse) => {
        this.submitting.set(false);
        if (err.status === 409) {
          // Ya tenía una abierta (otra pestaña u otro equipo): se trae y se sigue.
          this.cashSessions.loadCurrent().subscribe(current => {
            this.dialog().nativeElement.close('opened');
            if (current) this.opened.emit(current);
          });
          this.toast.error(typeof err.error?.error === 'string' ? err.error.error : 'Ya tienes una caja abierta.');
          return;
        }
        this.error.set(typeof err.error?.error === 'string' ? err.error.error : 'No se pudo abrir la caja. Intenta de nuevo.');
      },
    });
  }

  onClose(): void {
    const dialog = this.dialog().nativeElement;
    dialog.returnValue = '';
  }
}
