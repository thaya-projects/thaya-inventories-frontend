import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, inject, input, viewChild } from '@angular/core';
import { PrintFormat, PrintService } from '../../../core/services/print.service';

// Contenedor de un documento imprimible (ticket de 80 mm o A4).
// En pantalla no se ve. Su contenido se mueve a <body> para que ningún modal, scroll o
// `overflow: hidden` de la app lo recorte al imprimir; al destruirse, se retira.
//
//   <app-print-document #doc format="ticket80"> … </app-print-document>
//   doc.print()
@Component({
  selector: 'app-print-document',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- El formato real lo fija PrintService con data-printing="ticket80|a4" al imprimir. -->
    <div #sheet class="print-only-target">
      <ng-content />
    </div>
  `,
})
export class PrintDocument implements AfterViewInit, OnDestroy {
  private printService = inject(PrintService);
  format = input<PrintFormat>('a4');

  private sheet = viewChild.required<ElementRef<HTMLElement>>('sheet');

  ngAfterViewInit(): void {
    document.body.appendChild(this.sheet().nativeElement);
  }

  ngOnDestroy(): void {
    this.sheet().nativeElement.remove();
  }

  // El formato se puede cambiar al imprimir (el mismo cierre sale en 80 mm o en A4).
  print(format: PrintFormat = this.format()): void {
    this.printService.print(format, this.sheet().nativeElement);
  }
}
