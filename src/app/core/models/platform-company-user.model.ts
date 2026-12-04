// Confirmado con GET /api/platform/companies/{companyId}/users. Rol: SuperAdmin.
// Nunca devuelve SuperAdmin como role — son usuarios de la empresa, no de la plataforma.
export interface PlatformCompanyUser {
  id: string;
  fullName: string;
  email: string;
  userName: string;
  phone: string | null;
  phoneVerified: boolean;
  role: string;
  isActive: boolean;
  lastLoginAt: string | null;
}

export interface ListPlatformCompanyUsersResponse {
  users: PlatformCompanyUser[];
}
