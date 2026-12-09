import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  CashSession,
  CashSessionListFilters,
  CashSessionPayment,
  CashSessionReport,
  CloseCashSessionRequest,
  OpenCashSessionRequest,
} from '../models/cash-session.model';
import { PagedResult } from '../models/paged-result.model';
import { Payment } from '../models/payment.model';

const BASE_URL = `${environment.apiUrl}/cash-sessions`;

// Caja por usuario. `currentSession` es la caja abierta del usuario logueado:
// undefined = todavía no se consultó · null = no tiene caja abierta.
// La comparten el indicador de la barra superior, "Mi caja" y el punto de venta.
@Injectable({ providedIn: 'root' })
export class CashSessionsService {
  private http = inject(HttpClient);

  private currentSig = signal<CashSession | null | undefined>(undefined);
  readonly currentSession = this.currentSig.asReadonly();

  // GET /current → 200 con la caja o 204 sin cuerpo (HttpClient lo entrega como null).
  loadCurrent(): Observable<CashSession | null> {
    return this.http.get<CashSession | null>(`${BASE_URL}/current`).pipe(
      map(session => session ?? null),
      tap(session => this.currentSig.set(session)),
    );
  }

  // Para el shell: consulta una vez y no rompe nada si falla (ej. Almacén, 403).
  ensureCurrentLoaded(): void {
    if (this.currentSig() !== undefined) return;
    this.loadCurrent().subscribe({ error: () => this.currentSig.set(null) });
  }

  open(body: OpenCashSessionRequest): Observable<CashSession> {
    return this.http.post<CashSession>(`${BASE_URL}/open`, body).pipe(tap(session => this.currentSig.set(session)));
  }

  // La caja abierta con su resumen en vivo (o null si no hay: 204).
  preview(): Observable<CashSession | null> {
    return this.http.get<CashSession | null>(`${BASE_URL}/current/preview`).pipe(map(session => session ?? null));
  }

  close(id: string, body: CloseCashSessionRequest): Observable<CashSession> {
    return this.http.post<CashSession>(`${BASE_URL}/${id}/close`, body).pipe(
      tap(closed => {
        // Si es la propia, el usuario se queda sin caja abierta. Si un Admin cierra la de otro, no cambia.
        if (this.currentSig()?.id === closed.id) this.currentSig.set(null);
      }),
    );
  }

  list(page: number, pageSize: number, filters?: CashSessionListFilters): Observable<PagedResult<CashSession>> {
    let params = new HttpParams().set('page', page).set('pageSize', pageSize);
    if (filters?.userId) params = params.set('userId', filters.userId);
    if (filters?.status) params = params.set('status', filters.status);
    if (filters?.from) params = params.set('from', filters.from);
    if (filters?.to) params = params.set('to', filters.to);
    return this.http.get<PagedResult<CashSession>>(BASE_URL, { params });
  }

  get(id: string): Observable<CashSession> {
    return this.http.get<CashSession>(`${BASE_URL}/${id}`);
  }

  report(id: string): Observable<CashSessionReport> {
    return this.http.get<CashSessionReport>(`${BASE_URL}/${id}/report`);
  }

  // GET /{id}/payments → PaymentResponse[] (acepta también el envelope { items }).
  payments(id: string): Observable<CashSessionPayment[]> {
    return this.http.get<Payment[] | { items: Payment[] }>(`${BASE_URL}/${id}/payments`).pipe(
      map(res => (Array.isArray(res) ? res : (res?.items ?? []))),
      map(list =>
        list.map(p => {
          // sourceLabel suele traer "Venta #12 …": se rescata el número para la columna.
          const number = p.sourceLabel?.match(/#\s*(\d+)/)?.[1];
          const view: CashSessionPayment = {
            id: p.id,
            paidAt: p.paidAt,
            createdAt: p.createdAt,
            salesOrderId: p.sourceType === 'SalesOrder' ? p.sourceId : null,
            salesOrderNumber: number ? Number(number) : null,
            customerName: p.sourceLabel,
            paymentMethodName: p.paymentMethodName,
            paymentMethodType: p.paymentMethodType,
            amount: p.amount,
            status: p.status,
          };
          return view;
        }),
      ),
    );
  }

  // Logout / cambio de cuenta.
  reset(): void {
    this.currentSig.set(undefined);
  }
}
