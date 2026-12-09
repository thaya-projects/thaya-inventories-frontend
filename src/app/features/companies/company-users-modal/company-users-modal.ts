import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Modal } from '../../../shared/modal/modal';
import { ConfirmDialog } from '../../../shared/confirm-dialog/confirm-dialog';
import { PlatformUserSessionsService } from '../../../core/services/platform-user-sessions';
import { PlatformCompanyUser } from '../../../core/models/platform-company-user.model';
import { UserSession } from '../../../core/models/user-session.model';
import { ToastService } from '../../../shared/toast/toast.service';

const MAX_MOBILE_DEVICES = 5;

const ROLE_LABELS: Record<string, string> = {
  Admin: 'Administrador',
  Warehouse: 'Almacén',
  Assistant: 'Asistente',
};

type View = 'users' | 'sessions';

@Component({
  selector: 'app-company-users-modal',
  imports: [DatePipe, Modal, ConfirmDialog],
  templateUrl: './company-users-modal.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanyUsersModal implements OnInit {
  private sessionsService = inject(PlatformUserSessionsService);
  private toast = inject(ToastService);

  companyId = input.required<string>();
  companyName = input.required<string>();
  close = output<void>();

  maxMobileDevices = MAX_MOBILE_DEVICES;
  roleLabel = (role: string) => ROLE_LABELS[role] ?? role;

  view = signal<View>('users');

  users = signal<PlatformCompanyUser[]>([]);
  loadingUsers = signal(true);
  usersError = signal<string | null>(null);

  selectedUser = signal<PlatformCompanyUser | null>(null);
  sessions = signal<UserSession[]>([]);
  loadingSessions = signal(false);
  sessionsError = signal<string | null>(null);
  closingSessionId = signal<string | null>(null);
  closeTarget = signal<UserSession | null>(null);

  mobileSessionsCount = computed(() => this.sessions().filter(s => s.clientType === 'Mobile').length);

  modalTitle = computed(() =>
    this.view() === 'users' ? `Usuarios — ${this.companyName()}` : `Sesiones — ${this.selectedUser()?.fullName ?? ''}`,
  );

  ngOnInit(): void {
    this.loadUsers();
  }

  private loadUsers() {
    this.loadingUsers.set(true);
    this.usersError.set(null);

    this.sessionsService.listUsers(this.companyId()).subscribe({
      next: users => {
        this.users.set(users);
        this.loadingUsers.set(false);
      },
      error: () => {
        this.usersError.set('No se pudieron cargar los usuarios de la empresa.');
        this.loadingUsers.set(false);
      },
    });
  }

  openSessions(user: PlatformCompanyUser) {
    this.selectedUser.set(user);
    this.view.set('sessions');
    this.sessionsError.set(null);
    this.loadingSessions.set(true);

    this.sessionsService.listSessions(this.companyId(), user.id).subscribe({
      next: sessions => {
        this.sessions.set(sessions);
        this.loadingSessions.set(false);
      },
      error: () => {
        this.sessionsError.set('No se pudieron cargar las sesiones del usuario.');
        this.loadingSessions.set(false);
      },
    });
  }

  backToUsers() {
    this.view.set('users');
    this.selectedUser.set(null);
    this.sessions.set([]);
  }

  askCloseSession(session: UserSession) {
    this.closeTarget.set(session);
  }

  closeCloseConfirm() {
    if (this.closingSessionId()) return;
    this.closeTarget.set(null);
  }

  confirmCloseSession() {
    const user = this.selectedUser();
    const session = this.closeTarget();
    if (!user || !session) return;

    this.closingSessionId.set(session.id);
    this.sessionsService.closeSession(this.companyId(), user.id, session.id).subscribe({
      next: () => {
        this.closingSessionId.set(null);
        this.closeTarget.set(null);
        this.sessions.update(list => list.filter(s => s.id !== session.id));
        this.toast.success('Sesión cerrada — el dispositivo quedó liberado.');
      },
      error: (err: HttpErrorResponse) => {
        this.closingSessionId.set(null);
        this.toast.error(this.mapError(err));
      },
    });
  }

  private mapError(err: HttpErrorResponse): string {
    if (typeof err.error?.error === 'string') {
      return err.error.error;
    }
    return 'Ocurrió un error. Intenta nuevamente.';
  }
}
