// Confirmado con /api/sales-orders (contra código real — GET lista y detalle
// comparten el mismo SalesOrderResponse). Roles: ver/crear/editar Pending →
// Admin, Warehouse, Assistant. Despachar/cancelar → Admin, Warehouse (Assistant no).
export type SalesOrderStatus = 'Pending' | 'Dispatched' | 'Delivered' | 'Cancelled';

export type FreightType = 'None' | 'Included' | 'CustomerPays' | 'CompanyPays';

export interface SaleItemResponse {
  id: string; // id de la línea, no del producto.
  productId: string;
  productCode: string;
  productName: string;
  variantId: string | null; // siempre null hoy — variantes no implementadas en el flujo real.
  unitOfMeasureId: string | null;
  unitOfMeasureName: string | null;
  quantity: number;
  unitPrice: number | null;
  total: number | null; // quantity × unitPrice.
  // Solo relevante mientras la venta está Pending — el back marca la línea si
  // la cantidad pedida supera el stock actual. No bloquea guardar ni despachar
  // por sí solo (el back rechaza el despacho con 400 si de verdad no alcanza).
  insufficientStock?: boolean;
  // null/ausente antes de despachar (FIFO todavía no asignó lote). Se llena al
  // despachar y queda de solo lectura — nunca se manda de vuelta en el PUT.
  lotOrSerial?: string | null;
  // 002 — presentación (paquete/caja) y precios calculados por el servidor. Las ventas
  // anteriores vienen con factor 1, sin presentación ni rebajas.
  presentationId?: string | null;
  presentationName?: string | null;
  factor?: number;
  baseQuantity?: number;
  listPrice?: number | null;
  promotionId?: string | null;
  promotionName?: string | null;
  promotionDiscount?: number;
  manualDiscount?: number;
  // Líneas de un mismo combo comparten este id (se muestran como un bloque).
  comboGroupId?: string | null;
}

export interface SalesOrder {
  id: string;
  number: number;
  // Fecha de negocio (día local de la empresa).
  date: string;
  // 002 — instante exacto de la venta (ISO UTC). El backend lo rellena con createdAt en las
  // ventas antiguas; null solo si aún no está desplegado (la UI cae a createdAt).
  soldAt: string | null;
  cashSessionId?: string | null;
  cashSessionNumber?: number | null;
  // Solo en la respuesta de crear/editar: el total guardado difiere del expectedTotal enviado.
  priceChanged?: boolean;
  warehouseId: string | null;
  warehouseName: string | null;
  customerId: string;
  customerName: string | null;
  salespersonId: string;
  salespersonName: string | null;
  discount: number;
  freightType: FreightType;
  freightAmount: number;
  transporterId: string | null;
  transporterName: string | null;
  subtotal: number | null;
  total: number | null;
  // "Delivered" existe en el enum pero ningún endpoint lo dispara todavía
  // (solo dispatch → Dispatched, cancel → Cancelled) — no esperarlo en la práctica.
  status: SalesOrderStatus;
  notes: string | null;
  items: SaleItemResponse[];
  createdAt: string;
  updatedAt: string | null;
  // Solo en el listado: lo cobrado y con qué tipos de pago ('Cash', 'Qr', ...).
  paidAmount?: number | null;
  paymentMethodTypes?: string[] | null;
}

export interface SalesOrderListFilters {
  status?: SalesOrderStatus;
  customerId?: string;
  // Días locales de la empresa (YYYY-MM-DD), ambos incluidos.
  dateFrom?: string;
  dateTo?: string;
  // Solo Admin; para Ventas el backend lo ignora (ve las suyas).
  salespersonId?: string;
}

// `id` solo se manda en el PUT (igual que compras): presente = actualiza,
// null = línea nueva. Las que no se incluyan, el backend las borra.
// 002: mismo items[] que la cotización (POST /sales-orders/quote). El servidor vuelve a
// cotizar y guarda lo que calcula; unitPrice solo lo puede mandar Admin (precio manual).
export type ManualDiscountKind = 'Amount' | 'Percent';

export interface ManualDiscount {
  kind: ManualDiscountKind;
  value: number;
}

export interface SaleItemRequest {
  id?: string | null;
  // Identificador de la línea en el carrito: une la línea con su cotización y avisos.
  key?: string;
  productId?: string;
  presentationId?: string | null;
  // Combo: se manda solo el id de la promoción y la cantidad; el servidor lo expande.
  comboPromotionId?: string;
  variantId?: string | null;
  unitOfMeasureId?: string | null;
  quantity: number;
  manualDiscount?: ManualDiscount | null;
  unitPrice?: number;
}

export interface SaveSalesOrderRequest {
  // Opcional desde 002: solo aplica a pedidos (dispatchNow = false).
  date?: string;
  warehouseId: string | null;
  customerId: string;
  discount: number;
  freightType: FreightType;
  freightAmount: number;
  transporterId: string | null;
  notes: string | null;
  items: SaleItemRequest[];
  // Solo en alta. Venta directa: el backend la guarda y la despacha en el mismo paso (stock baja al instante).
  dispatchNow?: boolean;
  // Total que mostró el punto de venta; si el servidor guarda otro, responde priceChanged.
  expectedTotal?: number;
}

// --- Cotización (POST /sales-orders/quote) ---
export interface QuoteSalesOrderRequest {
  items: SaleItemRequest[];
  discount: number;
  freightType: FreightType;
  freightAmount: number;
}

export interface QuoteLine {
  key: string;
  productId?: string;
  productName?: string;
  presentationId?: string | null;
  presentationName?: string | null;
  factor?: number;
  quantity?: number;
  baseQuantity?: number;
  listPrice?: number;
  promotionId?: string | null;
  promotionName?: string | null;
  promotionDiscount?: number;
  manualDiscount?: number;
  lineTotal: number;
  comboGroupId?: string | null;
  stockAvailableBase?: number | null;
  // Combo: las líneas de sus componentes.
  children?: QuoteLine[];
}

export interface QuoteWarning {
  key: string;
  code: string; // 'InsufficientStock' | …
  message: string;
}

export interface QuoteSalesOrderResponse {
  lines: QuoteLine[];
  subtotal: number;
  listTotal?: number;
  freightCharged?: number;
  promotionDiscountTotal: number;
  manualDiscountTotal: number;
  discount: number;
  total: number;
  warnings: QuoteWarning[];
}
