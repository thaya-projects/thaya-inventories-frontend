// Fechas "de calendario" (YYYY-MM-DD) en la zona horaria de la empresa.
//
// `new Date().toISOString().slice(0, 10)` da la fecha UTC: en Bolivia (UTC−4), después de
// las 20:00 ya devuelve el día siguiente. Estas funciones usan Intl con `timeZone`, que es
// Baseline y no necesita Temporal (research D1).

const keyFormatters = new Map<string, Intl.DateTimeFormat>();

function keyFormatter(timeZone: string | undefined): Intl.DateTimeFormat {
  const id = timeZone ?? '';
  let f = keyFormatters.get(id);
  if (!f) {
    // en-CA formatea como YYYY-MM-DD.
    try {
      f = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || undefined, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      // Zona inválida en los ajustes: se usa la del navegador en vez de romper el formulario.
      f = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
    }
    keyFormatters.set(id, f);
  }
  return f;
}

// "2026-12-03" para un instante, visto en `timeZone` (o en la zona del navegador si no se pasa).
export function toDateKey(date: Date, timeZone?: string): string {
  return keyFormatter(timeZone).format(date);
}

// Hoy, como YYYY-MM-DD, en la zona de la empresa.
export function localToday(timeZone?: string): string {
  return toDateKey(new Date(), timeZone);
}

// Suma meses a una fecha YYYY-MM-DD sin pasar por UTC (vencimientos por vida útil).
export function addMonthsToDateKey(dateKey: string, months: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const base = new Date(y, m - 1 + months, d);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
}
