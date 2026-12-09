// 002 — Promociones (/api/promotions). Crear/editar/desactivar: solo Admin.
// `applicable` y `combos/available` también para Ventas (punto de venta).
export type PromotionType = 'Offer' | 'QuantityDeal' | 'Combo';
export type OfferKind = 'FixedPrice' | 'PercentOff';
export type DealKind = 'BuyNPayM' | 'UnitPriceFromN';
// Filtro de la lista (query ?status=).
export type PromotionStatusFilter = 'Active' | 'Scheduled' | 'Expired' | 'Inactive';

export interface PromotionComboItem {
  id?: string;
  productId: string;
  productName?: string | null;
  presentationId: string | null;
  presentationName?: string | null;
  quantity: number;
  // Precio de lista del componente (unidad o presentación), si el backend lo envía.
  listPrice?: number | null;
}

export interface Promotion {
  id: string;
  name: string;
  type: PromotionType;
  startsAt: string | null;
  endsAt: string | null;
  // Bitmask lun=1 … dom=64. null = todos los días.
  daysOfWeek: number | null;
  isActive: boolean;
  // Offer y QuantityDeal
  productId: string | null;
  productName?: string | null;
  presentationId: string | null;
  presentationName?: string | null;
  offerKind: OfferKind | null;
  offerValue: number | null;
  minQuantity: number | null;
  dealKind: DealKind | null;
  payQuantity: number | null;
  dealUnitPrice: number | null;
  // Combo
  comboPrice: number | null;
  comboItems: PromotionComboItem[];
  // Precio de lista (del producto/presentación, o suma de los componentes en un combo).
  listPrice?: number | null;
  // Estado calculado por el servidor y la regla ya escrita ("3x2", "−15 %").
  status?: 'Active' | 'Scheduled' | 'Expired' | 'Inactive';
  ruleLabel?: string | null;
  createdAt?: string;
  updatedAt?: string | null;
}

export interface PromotionListFilters {
  type?: PromotionType;
  status?: PromotionStatusFilter;
  search?: string;
}

export interface SavePromotionRequest {
  name: string;
  type: PromotionType;
  startsAt: string | null;
  endsAt: string | null;
  daysOfWeek: number | null;
  isActive?: boolean;
  productId?: string | null;
  presentationId?: string | null;
  offerKind?: OfferKind | null;
  offerValue?: number | null;
  minQuantity?: number | null;
  dealKind?: DealKind | null;
  payQuantity?: number | null;
  dealUnitPrice?: number | null;
  comboPrice?: number | null;
  comboItems?: { productId: string; presentationId: string | null; quantity: number }[];
}

export const PROMOTION_TYPE_LABELS: Record<PromotionType, string> = {
  Offer: 'Oferta',
  QuantityDeal: 'Por cantidad',
  Combo: 'Combo',
};

// Días de la semana en el orden del bitmask (lun=1 … dom=64).
export const WEEKDAY_BITS: { bit: number; short: string; long: string }[] = [
  { bit: 1, short: 'L', long: 'Lunes' },
  { bit: 2, short: 'M', long: 'Martes' },
  { bit: 4, short: 'M', long: 'Miércoles' },
  { bit: 8, short: 'J', long: 'Jueves' },
  { bit: 16, short: 'V', long: 'Viernes' },
  { bit: 32, short: 'S', long: 'Sábado' },
  { bit: 64, short: 'D', long: 'Domingo' },
];

export type PromotionStatus = 'Active' | 'Scheduled' | 'Expired' | 'Inactive';

// Estado según vigencia, calculado en el cliente para la etiqueta de la lista.
export function promotionStatus(p: Pick<Promotion, 'isActive' | 'startsAt' | 'endsAt'>, now = new Date()): PromotionStatus {
  if (!p.isActive) return 'Inactive';
  if (p.endsAt && new Date(p.endsAt) <= now) return 'Expired';
  if (p.startsAt && new Date(p.startsAt) > now) return 'Scheduled';
  return 'Active';
}

export const PROMOTION_STATUS_LABELS: Record<PromotionStatus, string> = {
  Active: 'Vigente',
  Scheduled: 'Programada',
  Expired: 'Vencida',
  Inactive: 'Inactiva',
};
