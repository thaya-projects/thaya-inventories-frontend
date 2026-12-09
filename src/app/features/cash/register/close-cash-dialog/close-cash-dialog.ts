import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, output, signal, viewChild } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { CashSessionsService } from '../../../../core/services/cash-sessions';
import { CashSession } from '../../../../core/models/cash-session.model';
import { ToastService } from '../../../../shared/toast/toast.service';
import { MoneyPipe } from '../../../../shared/pipes/money.pipe';
import { parseDecimal } from '../../../../shared/money';
import { cashDifference } from '../../../../shared/print/cash-closing-print/cash-difference';

let dialogSeq = 0;

export interface CashClosedEvent {
  session: CashSession;
  print: boolean;
}

// "Cerrar caja" — <dialog closedby="none"> (ui.md §5.4, research D7): es un formulario con
// datos, solo se cierra con los botones. Cancelar usa requestClose() y el evento `cancel`
// (que también dispara Esc donde closedby no existe) para confirmar si hay algo escrito.
@Component({
  selector: 'app-close-cash-dialog',
  imports: [MoneyPipe],
  templateUrl: './close-cash-dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CloseCashDialog {
  private cashSessions = inject(CashSessionsService);
  private toast = inject(ToastService);

  closed = output<CashClosedEvent>();

  readonly seq = ++dialogSeq;
  readonly titleId = `close-cash-title-${this.seq}`;
  readonly countedId = `close-cash-counted-${this.seq}`;
  readonly notesId = `close-cash-notes-${this.seq}`;
  readonly notesHelpId = `close-cash-notes-help-${this.seq}`;
  readonly discardMsgId = `close-cash-discard-${this.seq}`;

  private dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private countedField = viewChild.required<ElementRef<HTMLInputElement>>('countedField');
  private discardButton = viewChild<ElementRef<HTMLButtonElement>>('discardButton');

  session = signal<CashSession | null>(null);
  // null = no se conoce el esperado (Admin cerrando una caja ajena sin resumen en vivo).
  expectedCash = signal<number | null>(null);
  counted = signal('');
  notes = signal('');
  submitting = signal<false | 'print' | 'close'>(false);
  error = signal<string | null>(null);
  confirmingDiscard = signal(false);
  countedTouched = signal(false);

  countedValue = computed(() => (this.counted().trim() === '' ? null : parseDecimal(this.counted())));
  countedInvalid = computed(() => {
    const v = this.countedValue();
    return this.counted().trim() !== '' && (v == null || v < 0);
  });

  difference = computed(() => {
    const counted = this.countedValue();
    const expected = this.expectedCash();
    if (counted == null || counted < 0 || expected == null) return null;
    return cashDifference(counted - expected);
  });

  needsNote = computed(() => {
    const d = this.difference();
    return !!d && d.tone !== 'even' && this.notes().trim() === '';
  });

  canSubmit = computed(() => {
    const v = this.countedValue();
    return v != null && v >= 0 && !this.needsNote() && !this.submitting();
  });

  private dirty = computed(() => this.counted().trim() !== '' || this.notes().trim() !== '');

  show(session: CashSession, expectedCash: number | null): void {
    this.session.set(session);
    this.expectedCash.set(expectedCash);
    this.counted.set('');
    this.notes.set('');
    this.error.set(null);
    this.submitting.set(false);
    this.confirmingDiscard.set(false);
    this.countedTouched.set(false);
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) dialog.showModal();
  }

  onCountedInput(event: Event): void {
    this.counted.set((event.target as HTMLInputElement).value);
    this.error.set(null);
    this.confirmingDiscard.set(false);
  }

  onNotesInput(event: Event): void {
    this.notes.set((event.target as HTMLTextAreaElement).value);
    this.confirmingDiscard.set(false);
  }

  // Cancelar: pasa por el evento `cancel` (mismo camino que Esc).
  requestCancel(): void {
    const dialog = this.dialog().nativeElement as HTMLDialogElement & { requestClose?: () => void };
    if (typeof dialog.requestClose === 'function') {
      dialog.requestClose();
    } else {
      // Navegadores sin requestClose(): se aplica la misma lógica a mano.
      if (this.dirty() && !this.confirmingDiscard()) this.askDiscard();
      else dialog.close();
    }
  }

  onCancelEvent(event: Event): void {
    if (this.submitting()) {
      event.preventDefault();
      return;
    }
    if (this.dirty() && !this.confirmingDiscard()) {
      event.preventDefault();
      this.askDiscard();
    }
  }

  private askDiscard(): void {
    this.confirmingDiscard.set(true);
    // El botón aparece en su lugar reservado; el foco va a él para que el lector de
    // pantalla lea el aviso (aria-describedby).
    queueMicrotask(() => this.discardButton()?.nativeElement.focus());
  }

  discard(): void {
    this.dialog().nativeElement.close();
  }

  keepEditing(): void {
    this.confirmingDiscard.set(false);
    this.countedField().nativeElement.focus();
  }

  submit(print: boolean): void {
    const session = this.session();
    const counted = this.countedValue();
    this.countedTouched.set(true);
    if (!session) return;
    if (counted == null || counted < 0) {
      this.error.set('Escribe cuánto efectivo contaste, por ejemplo 790 o 1.250,50.');
      this.countedField().nativeElement.focus();
      return;
    }
    if (this.needsNote()) return;

    this.submitting.set(print ? 'print' : 'close');
    this.error.set(null);
    this.cashSessions
      .close(session.id, { countedCash: Math.round(counted * 100) / 100, notes: this.notes().trim() || null })
      .subscribe({
        next: closedSession => {
          this.submitting.set(false);
          this.dialog().nativeElement.close('closed');
          this.toast.success(`Caja #${closedSession.number} cerrada.`);
          this.closed.emit({ session: closedSession, print });
        },
        error: (err: HttpErrorResponse) => {
          this.submitting.set(false);
          this.error.set(typeof err.error?.error === 'string' ? err.error.error : 'No se pudo cerrar la caja. Intenta de nuevo.');
        },
      });
  }

  onClose(): void {
    this.dialog().nativeElement.returnValue = '';
    this.confirmingDiscard.set(false);
  }
}
