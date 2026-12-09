// Formato de instantes (ISO UTC del backend) en la zona horaria de la empresa, 24 h.
// Intl.DateTimeFormat con timeZone es Baseline; no se usa Temporal (research D1).

export type LocalDateTimeFormat = 'short' | 'date' | 'time';

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    const options: Intl.DateTimeFormatOptions = {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    };
    try {
      f = new Intl.DateTimeFormat('es-BO', { ...options, timeZone });
    } catch {
      f = new Intl.DateTimeFormat('es-BO', options);
    }
    formatters.set(timeZone, f);
  }
  return f;
}

// short = "03/12/2026 21:30" · date = "03/12/2026" · time = "21:30".
// Se arma desde formatToParts para no depender de la coma que algunos motores ponen en medio.
export function formatLocalDateTime(value: string | Date | null | undefined, timeZone: string, format: LocalDateTimeFormat = 'short'): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const parts: Record<string, string> = {};
  for (const p of formatter(timeZone).formatToParts(date)) parts[p.type] = p.value;
  const day = `${parts['day']}/${parts['month']}/${parts['year']}`;
  const time = `${parts['hour']}:${parts['minute']}`;
  if (format === 'date') return day;
  if (format === 'time') return time;
  return `${day} ${time}`;
}

// "hace 2 días" para cajas que siguen abiertas. Solo días y horas: es una alerta, no un reloj.
export function elapsedLabel(fromIso: string, now = new Date()): string {
  const hours = Math.floor((now.getTime() - new Date(fromIso).getTime()) / 3_600_000);
  if (hours < 24) return hours <= 1 ? 'hace 1 hora' : `hace ${hours} horas`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'hace 1 día' : `hace ${days} días`;
}
