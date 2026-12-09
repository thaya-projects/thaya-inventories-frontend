import { Pipe, PipeTransform, inject } from '@angular/core';
import { CompanyContextService } from '../../core/services/company-context';
import { LocalDateTimeFormat, formatLocalDateTime } from '../date-time';

// {{ sale.soldAt | localDateTime }} → "03/12/2026 21:30" en la zona de la empresa.
// {{ x | localDateTime: 'time' }} → "21:30" · 'date' → "03/12/2026".
// Impuro porque la zona llega con la empresa (después del primer render); formatea con caché.
@Pipe({ name: 'localDateTime', pure: false })
export class LocalDateTimePipe implements PipeTransform {
  private companyContext = inject(CompanyContextService);
  private lastKey = '';
  private lastValue = '—';

  transform(value: string | Date | null | undefined, format: LocalDateTimeFormat = 'short'): string {
    const timeZone = this.companyContext.timeZone();
    const raw = value instanceof Date ? value.toISOString() : (value ?? '');
    const key = `${raw}|${format}|${timeZone}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.lastValue = formatLocalDateTime(value, timeZone, format);
    }
    return this.lastValue;
  }
}
