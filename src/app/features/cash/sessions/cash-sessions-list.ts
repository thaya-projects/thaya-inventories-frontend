import { ChangeDetectionStrategy, Component, TemplateRef, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, merge, of } from 'rxjs';
import { DataTable, DataTableColumn } from '../../../shared/data-table/data-table';
import { DateRangeField } from '../../../shared/date-range-field/date-range-field';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { LocalDateTimePipe } from '../../../shared/pipes/local-date-time.pipe';
import { elapsedLabel } from '../../../shared/date-time';
import { cashDifference } from '../../../shared/print/cash-closing-print/cash-difference';
import { CashSessionsService } from '../../../core/services/cash-sessions';
import { UsersService } from '../../../core/services/users';
import { CashSession, CashSessionStatus } from '../../../core/models/cash-session.model';
import { TeamUser } from '../../../core/models/user.model';
import { PrintFormat } from '../../../core/services/print.service';
import { CashSessionDetailModal } from './cash-session-detail-modal/cash-session-detail-modal';

type StatusFilter = 'all' | CashSessionStatus;

const DAY_MS = 24 * 3_600_000;

// "Cierres de caja" (Admin, ui.md §5.6): todas las cajas, abiertas y cerradas, con la
// diferencia del arqueo a la vista para detectar faltantes.
@Component({
  selector: 'app-cash-sessions-list',
  imports: [DataTable, DateRangeField, ReactiveFormsModule, MoneyPipe, LocalDateTimePipe, CashSessionDetailModal],
  templateUrl: './cash-sessions-list.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashSessionsList {
  private cashSessions = inject(CashSessionsService);
  private usersService = inject(UsersService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  sessions = signal<CashSession[]>([]);
  totalCount = signal(0);
  page = signal(1);
  pageSize = signal(20);
  loading = signal(true);
  errorMessage = signal<string | null>(null);

  statusFilter = signal<StatusFilter>('all');
  userFilter = signal('');
  cashiers = signal<TeamUser[]>([]);
  fromControl = new FormControl<string | null>('');
  toControl = new FormControl<string | null>('');

  selectedId = signal<string | null>(null);
  autoPrint = signal<PrintFormat | null>(null);

  difference = (s: CashSession) => cashDifference(s.difference);
  openTooLong = (s: CashSession) => s.status === 'Open' && Date.now() - new Date(s.openedAt).getTime() > DAY_MS;
  elapsed = (iso: string) => elapsedLabel(iso);

  private numberTpl = viewChild.required<TemplateRef<{ $implicit: CashSession }>>('numberTpl');
  private userTpl = viewChild.required<TemplateRef<{ $implicit: CashSession }>>('userTpl');
  private openedTpl = viewChild.required<TemplateRef<{ $implicit: CashSession }>>('openedTpl');
  private closedTpl = viewChild.required<TemplateRef<{ $implicit: CashSession }>>('closedTpl');
  private expectedTpl = viewChild.required<TemplateRef<{ $implicit: CashSession }>>('expectedTpl');
  private countedTpl = viewChild.required<TemplateRef<{ $implicit: CashSession }>>('countedTpl');
  private differenceTpl = viewChild.required<TemplateRef<{ $implicit: CashSession }>>('differenceTpl');
  private statusTpl = viewChild.required<TemplateRef<{ $implicit: CashSession }>>('statusTpl');
  private actionsTpl = viewChild.required<TemplateRef<{ $implicit: CashSession }>>('actionsTpl');

  columns = computed<DataTableColumn<CashSession>[]>(() => [
    { key: 'number', label: '#', cellTemplate: this.numberTpl() },
    { key: 'userName', label: 'Cajero', cellTemplate: this.userTpl() },
    { key: 'openedAt', label: 'Apertura', cellTemplate: this.openedTpl() },
    { key: 'closedAt', label: 'Cierre', cellTemplate: this.closedTpl() },
    { key: 'expectedCash', label: 'Esperado', align: 'right', cellTemplate: this.expectedTpl() },
    { key: 'countedCash', label: 'Contado', align: 'right', cellTemplate: this.countedTpl() },
    { key: 'difference', label: 'Diferencia', align: 'right', cellTemplate: this.differenceTpl() },
    { key: 'status', label: 'Estado', cellTemplate: this.statusTpl() },
    { key: 'id', label: '', cellTemplate: this.actionsTpl() },
  ]);

  constructor() {
    const params = this.route.snapshot.queryParamMap;
    const viewId = params.get('view');
    if (viewId) this.selectedId.set(viewId);
    const print = params.get('print');
    if (print === 'ticket80' || print === 'a4') this.autoPrint.set(print);

    this.usersService
      .list()
      .pipe(catchError(() => of([] as TeamUser[])))
      .subscribe(users => this.cashiers.set(users.filter(u => u.role === 'Admin' || u.role === 'Assistant')));

    merge(this.fromControl.valueChanges, this.toControl.valueChanges)
      .pipe(debounceTime(50), takeUntilDestroyed())
      .subscribe(() => {
        this.page.set(1);
        this.load();
      });

    this.load();
  }

  load() {
    this.loading.set(true);
    this.errorMessage.set(null);
    const status = this.statusFilter();
    this.cashSessions
      .list(this.page(), this.pageSize(), {
        status: status === 'all' ? undefined : status,
        userId: this.userFilter() || undefined,
        // El campo de rango trabaja con fecha y hora local; el filtro es por días.
        from: this.fromControl.value?.slice(0, 10) || undefined,
        to: this.toControl.value?.slice(0, 10) || undefined,
      })
      .subscribe({
        next: result => {
          this.sessions.set(result.items);
          this.totalCount.set(result.totalCount);
          this.loading.set(false);
        },
        error: () => {
          this.errorMessage.set('No se pudo cargar la lista de cierres.');
          this.loading.set(false);
        },
      });
  }

  setStatus(filter: StatusFilter) {
    this.statusFilter.set(filter);
    this.page.set(1);
    this.load();
  }

  onUserChange(event: Event) {
    this.userFilter.set((event.target as HTMLSelectElement).value);
    this.page.set(1);
    this.load();
  }

  onPageChange(page: number) {
    this.page.set(page);
    this.load();
  }

  onPageSizeChange(size: number) {
    this.pageSize.set(size);
    this.page.set(1);
    this.load();
  }

  openDetail(session: CashSession) {
    this.autoPrint.set(null);
    this.selectedId.set(session.id);
  }

  closeDetail() {
    this.selectedId.set(null);
    this.autoPrint.set(null);
    // Se limpia ?view/&print para que recargar no vuelva a imprimir.
    this.router.navigate([], { queryParams: {}, replaceUrl: true });
  }

  onUpdated() {
    this.load();
  }
}
