// Montos en es-BO: "Bs 1.234,50". `useGrouping: 'always'` porque el español agrupa
// recién desde 5 cifras por defecto ("1234,50"), y en caja se lee mejor siempre igual.
const amountFormat = new Intl.NumberFormat('es-BO', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  // Intl.NumberFormat v3 (Baseline 2023); el lib de TypeScript del proyecto todavía lo tipa como boolean.
  useGrouping: 'always' as unknown as boolean,
});

// "1.234,50" (sin moneda).
export function formatAmount(value: number): string {
  return amountFormat.format(Math.abs(value) < 0.005 ? 0 : value);
}

// "Bs 1.234,50" · negativos como "−Bs 2,70" (signo menos tipográfico, no guion).
export function formatMoney(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 100) / 100;
  if (rounded < 0) return `−Bs ${formatAmount(-rounded)}`;
  return `Bs ${formatAmount(rounded)}`;
}

// Lee un monto escrito a mano: acepta coma o punto como decimal ("12,5", "12.5", "1.234,50").
// Devuelve null si está vacío o no es un número.
export function parseDecimal(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let text = raw.trim().replace(/\s|Bs/gi, '');
  if (!text) return null;
  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // El último separador es el decimal; el otro, de miles.
    const decimal = lastComma > lastDot ? ',' : '.';
    const thousands = decimal === ',' ? '.' : ',';
    text = text.split(thousands).join('').replace(decimal, '.');
  } else if (lastComma >= 0) {
    text = text.replace(',', '.');
  }
  if (!/^-?\d*\.?\d+$/.test(text) && !/^-?\d+\.$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

// Redondeo a centavos para comparar montos sin arrastrar errores de coma flotante.
export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}
