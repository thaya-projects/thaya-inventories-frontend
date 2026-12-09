import { Product, ProductPresentation } from '../core/models/product.model';

// Presentaciones activas, de la más chica a la más grande.
export function activePresentations(product: Pick<Product, 'presentations'> | null | undefined): ProductPresentation[] {
  return (product?.presentations ?? []).filter(p => p.isActive !== false).sort((a, b) => a.factor - b.factor);
}

// Las que se pueden vender (tienen precio de venta).
export function sellablePresentations(product: Pick<Product, 'presentations'> | null | undefined): ProductPresentation[] {
  return activePresentations(product).filter(p => p.salePrice != null);
}

// "Paquete x6" → "paq." · "Caja x12" → "caja" / "cajas". Sirve para el desglose corto del stock.
export function presentationShortName(name: string, count: number): string {
  const word = (name.trim().split(/\s+/)[0] ?? '').toLowerCase();
  if (!word) return '';
  if (word.length > 4) return `${word.slice(0, 3)}.`;
  return count === 1 || !/[aeiou]$/.test(word) ? word : `${word}s`;
}

// Cantidad legible con decimales solo si los hay ("27", "1,5").
export function formatQuantity(value: number): string {
  return new Intl.NumberFormat('es-BO', { maximumFractionDigits: 3 }).format(value);
}

// Desglose del stock en la presentación más grande + unidades sueltas: "4 paq. + 3 u.".
// Lo usa el punto de venta para el stock que queda después del carrito (el backend
// manda `stockBreakdown` ya armado para el stock actual).
export function stockBreakdownText(baseQuantity: number, product: Pick<Product, 'presentations'> | null | undefined): string | null {
  const biggest = activePresentations(product).at(-1);
  if (!biggest || biggest.factor <= 1 || baseQuantity <= 0) return null;
  const packs = Math.floor(baseQuantity / biggest.factor);
  const rest = Math.round((baseQuantity - packs * biggest.factor) * 1000) / 1000;
  if (packs === 0) return null;
  const parts = [`${packs} ${presentationShortName(biggest.name, packs)}`];
  if (rest > 0) parts.push(`${formatQuantity(rest)} u.`);
  return parts.join(' + ');
}
