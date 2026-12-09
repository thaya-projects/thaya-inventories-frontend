import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PagedResult } from '../models/paged-result.model';
import { Promotion, PromotionListFilters, SavePromotionRequest } from '../models/promotion.model';

const BASE_URL = `${environment.apiUrl}/promotions`;

const asList = (res: Promotion[] | { items: Promotion[] }) => (Array.isArray(res) ? res : (res?.items ?? []));

@Injectable({ providedIn: 'root' })
export class PromotionsService {
  private http = inject(HttpClient);

  list(page: number, pageSize: number, filters?: PromotionListFilters): Observable<PagedResult<Promotion>> {
    let params = new HttpParams().set('page', page).set('pageSize', pageSize);
    if (filters?.type) params = params.set('type', filters.type);
    if (filters?.status) params = params.set('status', filters.status);
    if (filters?.search) params = params.set('search', filters.search);
    return this.http.get<PagedResult<Promotion>>(BASE_URL, { params });
  }

  get(id: string): Observable<Promotion> {
    return this.http.get<Promotion>(`${BASE_URL}/${id}`);
  }

  create(body: SavePromotionRequest): Observable<Promotion> {
    return this.http.post<Promotion>(BASE_URL, body);
  }

  update(id: string, body: SavePromotionRequest): Observable<Promotion> {
    return this.http.put<Promotion>(`${BASE_URL}/${id}`, body);
  }

  setActive(id: string, isActive: boolean): Observable<Promotion | void> {
    return this.http.patch<Promotion | void>(`${BASE_URL}/${id}/active`, { isActive });
  }

  // Promociones automáticas vigentes para un producto (o una presentación).
  // Acepta varios productos a la vez (?productId=a&productId=b).
  applicable(productIds: string[]): Observable<Promotion[]> {
    let params = new HttpParams();
    for (const id of productIds) params = params.append('productId', id);
    return this.http.get<Promotion[] | { items: Promotion[] }>(`${BASE_URL}/applicable`, { params }).pipe(map(asList));
  }

  // Combos vigentes ahora (fila "Combos" del punto de venta).
  availableCombos(): Observable<Promotion[]> {
    return this.http.get<Promotion[] | { items: Promotion[] }>(`${BASE_URL}/combos/available`).pipe(map(asList));
  }
}
