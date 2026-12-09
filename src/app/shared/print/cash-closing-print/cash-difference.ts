import { formatMoney } from '../../money';

export type CashDifferenceTone = 'even' | 'short' | 'over';

export interface CashDifferenceView {
  tone: CashDifferenceTone;
  // "Cuadra" · "Faltan Bs 10,00" · "Sobran Bs 5,00"
  label: string;
  // Para el ticket: "CUADRA" · "FALTANTE" · "SOBRANTE"
  ticketLabel: string;
  amount: number;
  // Clase de color (texto) con los tokens gr-*.
  textClass: string;
}

// Diferencia del arqueo = contado − esperado. Negativo = falta plata; positivo = sobra.
// Siempre con texto además del color (ui.md §3).
export function cashDifference(difference: number | null | undefined): CashDifferenceView | null {
  if (difference == null || !Number.isFinite(difference)) return null;
  const rounded = Math.round(difference * 100) / 100;
  if (rounded === 0) {
    return { tone: 'even', label: 'Cuadra', ticketLabel: 'CUADRA', amount: 0, textClass: 'text-gr-text' };
  }
  const amount = Math.abs(rounded);
  if (rounded < 0) {
    return { tone: 'short', label: `Faltan ${formatMoney(amount)}`, ticketLabel: 'FALTANTE', amount, textClass: 'text-gr-danger' };
  }
  return { tone: 'over', label: `Sobran ${formatMoney(amount)}`, ticketLabel: 'SOBRANTE', amount, textClass: 'text-gr-warning' };
}
