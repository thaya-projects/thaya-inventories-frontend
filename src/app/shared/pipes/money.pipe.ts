import { Pipe, PipeTransform } from '@angular/core';
import { formatMoney } from '../money';

// {{ total | money }} → "Bs 1.234,50". Reemplaza `'Bs ' + x.toFixed(2)` en las pantallas nuevas.
@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform(value: number | null | undefined): string {
    return formatMoney(value);
  }
}
