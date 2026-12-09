import { Injectable } from '@angular/core';

export type PrintFormat = 'ticket80' | 'a4';

const PRINTING_CLASS = 'printing-doc';
const TICKET_PAGE_STYLE = '@page { size: 80mm auto; margin: 3mm; }';

// Imprime desde el navegador, sin librerías ni drivers (research D6).
// - ticket80: inserta un <style media="print"> con @page de 80 mm antes de imprimir y lo
//   quita en `afterprint`. A4 usa la regla @page que ya está en styles.css.
// - Solo se imprime el documento marcado (`data-printing`): el resto de la app se oculta
//   con la clase `printing-doc` en <html> (ver styles.css).
@Injectable({ providedIn: 'root' })
export class PrintService {
  private cleanup: (() => void) | null = null;

  print(format: PrintFormat, target?: HTMLElement | null): void {
    this.cleanup?.();

    const root = document.documentElement;
    let style: HTMLStyleElement | null = null;
    if (format === 'ticket80') {
      style = document.createElement('style');
      style.media = 'print';
      style.textContent = TICKET_PAGE_STYLE;
      document.head.appendChild(style);
    }
    if (target) {
      root.classList.add(PRINTING_CLASS);
      target.setAttribute('data-printing', format);
    }

    let fallback: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      window.removeEventListener('afterprint', done);
      clearTimeout(fallback);
      style?.remove();
      target?.removeAttribute('data-printing');
      root.classList.remove(PRINTING_CLASS);
      this.cleanup = null;
    };
    this.cleanup = done;
    window.addEventListener('afterprint', done);

    window.print();
    // Navegadores donde print() no bloquea y `afterprint` llega tarde o nunca (algunos móviles):
    // se limpia igual pasado un minuto, para no dejar la app oculta en la próxima impresión.
    fallback = setTimeout(done, 60_000);
  }
}
