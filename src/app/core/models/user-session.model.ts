// Confirmado con GET .../users/{userId}/sessions. Rol: SuperAdmin. Array
// plano (a diferencia de /users, que viene envuelto en { users }). Viene de
// la más reciente a la más antigua.
export type SessionClientType = 'Web' | 'Mobile';
export type SessionAuthMethod = 'Password' | 'Pin' | 'Google';

export interface UserSession {
  id: string;
  clientType: SessionClientType;
  authMethod: SessionAuthMethod;
  // Solo Mobile trae deviceId/deviceInfo — cuentan para el límite de 5
  // dispositivos. Las sesiones Mobile creadas antes de este cambio también
  // vienen con deviceId null y no cuentan para el límite.
  deviceId: string | null;
  deviceInfo: string | null;
  createdAt: string;
  expiresAt: string;
}
