import { PaymentMethodType } from './payment-method.model';

// 002 — Caja por usuario (/api/cash-sessions). Roles: Admin y Ventas (Assistant).
// Una caja abierta por usuario. Al cerrar, el resumen queda congelado (summary).
export type CashSessionStatus = 'Open' | 'Closed';

export interface CashPaymentByMethod {
  methodId: string;
  methodName: string;
  methodType: PaymentMethodType | string;
  count: number;
  amount: number;
}

export interface CashTopProduct {
  productName: string;
  presentationName: string | null;
  quantity: number;
  total: number;
}

// Mismo formato en GET /current/preview (en vivo) y en la caja cerrada (congelado).
export interface CashSessionSummary {
  salesCount: number;
  salesTotal: number;
  creditSalesTotal: number;
  listTotal: number;
  promotionDiscountTotal: number;
  manualDiscountTotal: number;
  orderDiscountTotal: number;
  paymentsByMethod: CashPaymentByMethod[];
  cashPaymentsTotal: number;
  openingAmount: number;
  expectedCash: number;
  topProducts: CashTopProduct[];
}

export interface CashSession {
  id: string;
  number: number;
  userId: string;
  // Nombre del cajero (dueño de la caja).
  userName?: string | null;
  status: CashSessionStatus;
  openedAt: string;
  openingAmount: number;
  closedAt: string | null;
  closedById: string | null;
  closedByName?: string | null;
  expectedCash: number | null;
  countedCash: number | null;
  // countedCash − expectedCash: negativo = faltante, positivo = sobrante.
  difference: number | null;
  closingNotes: string | null;
  summary: CashSessionSummary | null;
}

export interface CashSessionListFilters {
  userId?: string;
  status?: CashSessionStatus;
  // Días locales YYYY-MM-DD.
  from?: string;
  to?: string;
}

export interface OpenCashSessionRequest {
  openingAmount: number;
}

export interface CloseCashSessionRequest {
  countedCash: number;
  notes?: string | null;
}

// Persona en el reporte: el backend puede mandar el nombre o un objeto con el nombre.
export type CashReportPerson = string | { id?: string; fullName?: string; name?: string } | null;

// GET /cash-sessions/{id}/report — datos para imprimir.
// Los nombres del cajero y de quien cerró vienen dentro de session (userName, closedByName).
export interface CashSessionReport {
  company: { name: string; taxId: string | null; address: string | null; city?: string | null; phone?: string | null; logoUrl: string | null };
  session: CashSession;
  timeZone?: string;
  printedAt: string;
  summary?: CashSessionSummary | null;
  user?: CashReportPerson;
  closedBy?: CashReportPerson;
}

// Vista de un cobro de la caja (hora, venta #, cliente, método, monto). El backend devuelve
// PaymentResponse[]; CashSessionsService.payments() lo traduce a esta forma.
export interface CashSessionPayment {
  id: string;
  paidAt: string | null;
  createdAt?: string;
  salesOrderId: string | null;
  salesOrderNumber: number | null;
  customerName: string | null;
  paymentMethodName: string | null;
  paymentMethodType: PaymentMethodType | string | null;
  amount: number;
  status?: string;
}

export function personName(person: CashReportPerson | undefined): string {
  if (!person) return '—';
  if (typeof person === 'string') return person;
  return person.fullName ?? person.name ?? '—';
}
