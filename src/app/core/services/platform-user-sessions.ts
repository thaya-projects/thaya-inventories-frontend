import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ListPlatformCompanyUsersResponse, PlatformCompanyUser } from '../models/platform-company-user.model';
import { UserSession } from '../models/user-session.model';

const BASE_URL = `${environment.apiUrl}/platform/companies`;

// Gestión de usuarios/sesiones de una empresa desde la plataforma (SuperAdmin).
// Distinto de UsersService (/api/users), que es el equipo propio del Admin logueado.
@Injectable({ providedIn: 'root' })
export class PlatformUserSessionsService {
  private http = inject(HttpClient);

  listUsers(companyId: string): Observable<PlatformCompanyUser[]> {
    return this.http
      .get<ListPlatformCompanyUsersResponse>(`${BASE_URL}/${companyId}/users`)
      .pipe(map(res => res.users));
  }

  listSessions(companyId: string, userId: string): Observable<UserSession[]> {
    return this.http.get<UserSession[]>(`${BASE_URL}/${companyId}/users/${userId}/sessions`);
  }

  closeSession(companyId: string, userId: string, sessionId: string): Observable<void> {
    return this.http.delete<void>(`${BASE_URL}/${companyId}/users/${userId}/sessions/${sessionId}`);
  }
}
