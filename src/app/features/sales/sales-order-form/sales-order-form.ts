import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, catchError, debounceTime, forkJoin, map, of, switchMap, tap } from 'rxjs';
import { CustomerFormModal } from '../customer-form-modal/customer-form-modal';
import { ConfirmDialog } from '../../../shared/confirm-dialog/confirm-dialog';
import { SalesOrdersService } from '../../../core/services/sales-orders';
import { ProductsService } from '../../../core/services/products';
import { CustomersService } from '../../../core/services/customers';
import { Product, ProductPresentation } from '../../../core/models/product.model';
import { Customer } from '../../../core/models/customer.model';
import {
  FreightType,
  ManualDiscountKind,
  QuoteLine,
  QuoteSalesOrderResponse,
  SaleItemRequest,
  SaveSalesOrderRequest,
} from '../../../core/models/sales-order.model';
import { ToastService } from '../../../shared/toast/toast.service';
import { CompanyContextService } from '../../../core/services/company-context';
import { TransportersService } from '../../../core/services/transporters';
import { Transporter } from '../../../core/models/transporter.model';
import { PaymentMethodsService } from '../../../core/services/payment-methods';
import { SalesOrderPaymentsService } from '../../../core/services/sales-order-payments';
import { PaymentMethod, paymentMethodLabel } from '../../../core/models/payment-method.model';
import { SalesOrder } from '../../../core/models/sales-order.model';
import { AuthService } from '../../../core/services/auth';
import { CashSessionsService } from '../../../core/services/cash-sessions';
import { PromotionsService } from '../../../core/services/promotions';
import { Promotion } from '../../../core/models/promotion.model';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { LocalDateTimePipe } from '../../../shared/pipes/local-date-time.pipe';
import { formatMoney, parseDecimal, roundMoney } from '../../../shared/money';
import { localToday } from '../../../shared/local-date';
import { formatQuantity, sellablePresentations, stockBreakdownText } from '../../../shared/presentation';
import { OpenCashDialog } from '../../cash/register/open-cash-dialog/open-cash-dialog';

// Tienda: cómo pagó el cliente al momento de la venta.
type PayMode = 'full' | 'partial' | 'credit';

const PRODUCTS_PAGE_SIZE = 200;
const PRODUCT_RESULTS_LIMIT = 20;

// Solo fábricas (empresas con producción): flete con transportista y quién lo paga.
const FREIGHT_TYPES: { value: FreightType; label: string; hint: string }[] = [
  { value: 'None', label: 'Retira en planta', hint: 'El cliente viene a buscar' },
  { value: 'CustomerPays', label: 'Cliente paga flete', hint: 'Paga directo al transportista' },
  { value: 'Included', label: 'Flete en la venta', hint: 'Se suma al total' },
  { value: 'CompanyPays', label: 'Empresa paga', hint: 'La empresa asume el costo' },
];

// 002: una línea por producto + presentación (o por combo). `key` une la línea con su
// cotización y sus avisos de stock.
interface ItemSeed {
  id?: string | null;
  productId: string;
  presentationId?: string | null;
  comboPromotionId?: string | null;
  unitOfMeasureId: string;
  quantity: number;
  unitPrice: number;
  manualDiscountKind?: ManualDiscountKind | null;
  manualDiscountValue?: number | null;
  priceEdited?: boolean;
}

// Shape real de itemsArray.getRawValue() — newItemGroup() más abajo define
// exactamente estos controles.
interface ItemFormValue {
  key: string;
  id: string | null;
  productId: string;
  presentationId: string | null;
  comboPromotionId: string | null;
  unitOfMeasureId: string;
  quantity: number;
  unitPrice: number;
  manualDiscountKind: ManualDiscountKind | null;
  manualDiscountValue: number | null;
  priceEdited: boolean;
}

// "Imprimir siempre al cobrar": preferencia por dispositivo (localStorage puede fallar en privado).
const AUTO_PRINT_KEY = 'thaya.pos.autoPrintTicket';
function readAutoPrint(): boolean {
  try {
    return localStorage.getItem(AUTO_PRINT_KEY) === '1';
  } catch {
    return false;
  }
}
function writeAutoPrint(value: boolean): void {
  try {
    localStorage.setItem(AUTO_PRINT_KEY, value ? '1' : '0');
  } catch {
    /* sin almacenamiento: la opción vale solo para esta venta */
  }
}

let lineSeq = 0;
const newLineKey = () => `l${Date.now().toString(36)}${(++lineSeq).toString(36)}`;

type WizardStep = 1 | 2 | 3;

@Component({
  selector: 'app-sales-order-form',
  imports: [ReactiveFormsModule, RouterLink, CustomerFormModal, ConfirmDialog, MoneyPipe, LocalDateTimePipe, OpenCashDialog],
  templateUrl: './sales-order-form.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SalesOrderForm {
  private fb = inject(FormBuilder);
  private salesOrdersService = inject(SalesOrdersService);
  private productsService = inject(ProductsService);
  private customersService = inject(CustomersService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toast = inject(ToastService);
  private companyContext = inject(CompanyContextService);
  private transportersService = inject(TransportersService);

  // Fábrica = empresa con producción activa: ve flete y transportista.
  // El resto (tiendas, distribuidoras) ve solo "Se lo lleva / Envío".
  isFactory = computed(() => this.companyContext.company()?.settings?.usesProduction === true);
  freightTypes = FREIGHT_TYPES;
  transporters = signal<Transporter[]>([]);
  private transportersRequested = false;

  // Pago al vender (solo inventario, venta nueva): en una tienda se cobra en el momento.
  private paymentMethodsService = inject(PaymentMethodsService);
  private paymentsService = inject(SalesOrderPaymentsService);
  paymentMethods = signal<PaymentMethod[]>([]);
  payMode = signal<PayMode>('full');
  payMethodId = signal<string>('');
  payAmount = signal<number>(0);
  private paymentMethodsRequested = false;

  orderId = this.route.snapshot.paramMap.get('id');
  isEditMode = !!this.orderId;

  stepLabels = ['Cliente', 'Productos', 'Confirmar'];

  step = signal<WizardStep>(1);
  loading = signal(true);
  submitting = signal(false);
  errorMessage = signal<string | null>(null);

  products = signal<Product[]>([]);
  customers = signal<Customer[]>([]);

  customerSearch = signal('');
  productSearch = signal('');
  showCustomerModal = signal(false);

  // "Hoy" en la zona de la empresa (toISOString daba mañana después de las 20:00 en Bolivia).
  today = localToday(this.companyContext.timeZone());
  // Hora que se muestra en Confirmar (la definitiva la fija el servidor al guardar: soldAt).
  confirmAt = signal(new Date());

  // --- 002: roles, caja, promociones y cotización ---
  private auth = inject(AuthService);
  private cashSessions = inject(CashSessionsService);
  private promotionsService = inject(PromotionsService);
  private destroyRef = inject(DestroyRef);

  isAdmin = computed(() => this.auth.currentUser()?.role === 'Admin');
  maxManualDiscountPercent = this.companyContext.maxManualDiscountPercent;
  usesCashRegister = this.companyContext.usesCashRegister;
  currentCash = this.cashSessions.currentSession;
  private openCash = viewChild(OpenCashDialog);

  combos = signal<Promotion[]>([]);
  // Producto con presentaciones cuyos chips están abiertos debajo de su fila.
  expandedProductId = signal<string | null>(null);
  // Línea con el panel de "Descuento" abierto.
  discountEditorKey = signal<string | null>(null);
  discountDraftKind = signal<ManualDiscountKind>('Percent');
  discountDraftValue = signal('');
  discountDraftError = signal<string | null>(null);

  quote = signal<QuoteSalesOrderResponse | null>(null);
  quotePending = signal(false);
  quoteError = signal<string | null>(null);
  // El backend todavía no expone /quote (404): se calcula como antes, sin bloquear.
  private quoteUnavailable = false;
  private quote$ = new Subject<void>();

  autoPrintTicket = signal(readAutoPrint());

  form = this.fb.group({
    date: [this.today, Validators.required],
    customerId: ['', Validators.required],
    discount: [0, [Validators.min(0)]],
    freightType: ['None' as FreightType, Validators.required],
    freightAmount: [0, [Validators.min(0)]],
    transporterId: [''],
    notes: [''],
    items: this.fb.array<FormGroup>([]),
  });

  get itemsArray(): FormArray {
    return this.form.get('items') as FormArray;
  }

  selectedCustomer = computed(() => this.customers().find(c => c.id === this.form.controls.customerId.value) ?? null);

  filteredCustomers = computed(() => {
    const query = this.customerSearch().trim().toLowerCase();
    if (!query) return this.customers();
    // NIT/CI y teléfono se comparan sin espacios ni guiones ("7001-2345" encuentra "+591 70012345").
    const compact = query.replace(/[\s.\-+]/g, '');
    const strip = (v: string | null) => (v ?? '').toLowerCase().replace(/[\s.\-+]/g, '');
    return this.customers().filter(
      c =>
        c.name.toLowerCase().includes(query) ||
        (c.city ?? '').toLowerCase().includes(query) ||
        (compact.length >= 3 && (strip(c.taxId).includes(compact) || strip(c.phone).includes(compact))),
    );
  });

  filteredProducts = computed(() => {
    const query = this.productSearch().trim().toLowerCase();
    const all = this.products();
    // También por código de barras de sus paquetes (escanear el six pack lo encuentra).
    const matches = query
      ? all.filter(p =>
          p.name.toLowerCase().includes(query) ||
          p.code.toLowerCase().includes(query) ||
          (p.presentations ?? []).some(pr => pr.isActive && pr.barcode?.toLowerCase() === query))
      : all;
    return matches.slice(0, PRODUCT_RESULTS_LIMIT);
  });

  constructor() {
    // Cotización en el servidor: cada cambio del carrito, con 250 ms de pausa, y se descarta
    // la petición anterior (switchMap). Mientras llega, el total queda atenuado.
    this.quote$
      .pipe(
        tap(() => this.quotePending.set(this.itemsArray.length > 0 && !this.quoteUnavailable)),
        debounceTime(250),
        switchMap(() => {
          if (this.itemsArray.length === 0 || this.quoteUnavailable) {
            return of({ ok: true as const, res: null });
          }
          return this.salesOrdersService.quote(this.buildQuoteRequest()).pipe(
            map(res => ({ ok: true as const, res })),
            catchError((err: HttpErrorResponse) => of({ ok: false as const, err })),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(result => {
        this.quotePending.set(false);
        if (result.ok) {
          this.quote.set(result.res);
          this.quoteError.set(null);
          return;
        }
        if (result.err.status === 404) {
          this.quoteUnavailable = true;
          this.quote.set(null);
          this.quoteError.set(null);
          return;
        }
        this.quoteError.set(this.quoteErrorMessage(result.err));
      });
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.quote$.next());


    // Caja por usuario: saber si quien vende tiene caja abierta para cobrar.
    effect(() => {
      if (this.usesCashRegister() && !this.isEditMode) this.cashSessions.ensureCurrentLoaded();
    });

    effect(() => {
      if (this.isFactory() || this.isEditMode || this.paymentMethodsRequested || !this.companyContext.company()) return;
      this.paymentMethodsRequested = true;
      this.paymentMethodsService.list({ isActive: true }).pipe(catchError(() => of([] as PaymentMethod[]))).subscribe(list => {
        this.paymentMethods.set(list);
        // Efectivo primero si existe: es lo más común en mostrador.
        const cash = list.find(m => m.type === 'Cash') ?? list.find(m => /efectivo/i.test(m.name));
        this.payMethodId.set((cash ?? list[0])?.id ?? '');
      });
    });

    // La empresa se carga en el Shell; cuando se sabe que es fábrica, se piden los transportistas.
    // Si el rol no tiene acceso (Ventas), queda la lista vacía en vez de romper la pantalla.
    effect(() => {
      if (!this.isFactory() || this.transportersRequested) return;
      this.transportersRequested = true;
      this.transportersService.list(true).pipe(catchError(() => of([] as Transporter[]))).subscribe(list => this.transporters.set(list));
    });

    forkJoin({
      // Una venta puede ser de cualquier tipo de producto, no solo terminado.
      products: this.productsService.list(1, PRODUCTS_PAGE_SIZE, { isActive: true }),
      customers: this.customersService.list({ isActive: true }),
      // Combos vigentes para la fila "Combos" (si falla o no hay, la fila no aparece). Se cargan
      // antes que el pedido: al editar, la cantidad de combos de cada grupo sale de su receta.
      combos: this.promotionsService.availableCombos().pipe(catchError(() => of([] as Promotion[]))),
    }).subscribe({
      next: ({ products, customers, combos }) => {
        this.products.set(products.items);
        this.customers.set(customers);
        this.combos.set(combos.filter(c => c.type === 'Combo' && c.comboPrice != null));

        if (this.orderId) {
          this.loadOrder(this.orderId);
        } else {
          this.loading.set(false);
        }
      },
      error: () => {
        this.errorMessage.set('No se pudieron cargar productos y clientes.');
        this.loading.set(false);
      },
    });
  }

  private loadOrder(id: string) {
    this.salesOrdersService.get(id).subscribe({
      next: order => {
        if (order.status !== 'Pending') {
          // Solo se edita una venta Pending — cualquier otro estado va al
          // detalle, que ahora es un modal desde el listado (?view=<id>).
          this.router.navigate(['/sales'], { queryParams: { view: id } });
          return;
        }

        this.form.patchValue({
          date: order.date?.slice(0, 10) ?? this.today,
          customerId: order.customerId,
          discount: order.discount,
          freightType: order.freightType,
          freightAmount: order.freightAmount,
          transporterId: order.transporterId ?? '',
          notes: order.notes ?? '',
        });

        const seenCombos = new Set<string>();
        for (const item of order.items) {
          // Combo: sus líneas comparten comboGroupId y su promotionId es el del combo.
          if (item.comboGroupId && item.promotionId) {
            if (seenCombos.has(item.comboGroupId)) continue;
            seenCombos.add(item.comboGroupId);
            const def = this.combos().find(c => c.id === item.promotionId);
            const perCombo = def?.comboItems.find(ci => ci.productId === item.productId)?.quantity ?? item.quantity;
            this.addItem({
              productId: '',
              comboPromotionId: item.promotionId,
              unitOfMeasureId: '',
              quantity: Math.max(1, Math.round(item.quantity / (perCombo || 1))),
              unitPrice: 0,
            });
            continue;
          }
          this.addItem({
            id: item.id,
            productId: item.productId,
            presentationId: item.presentationId ?? null,
            unitOfMeasureId: item.unitOfMeasureId ?? '',
            quantity: item.quantity,
            unitPrice: (this.isAdmin() && !item.promotionId ? item.unitPrice : item.listPrice) ?? item.unitPrice ?? 0,
            manualDiscountKind: (item.manualDiscount ?? 0) > 0 ? 'Amount' : null,
            manualDiscountValue: (item.manualDiscount ?? 0) > 0 ? item.manualDiscount! : null,
            // Admin editando un pedido: se conserva el precio pactado (el servidor solo lo toma
            // como manual si difiere del de lista). Ventas no puede: el servidor recotiza.
            priceEdited: this.isAdmin() && !item.promotionId && !(item.manualDiscount ?? 0),
          });
        }
        this.quote$.next();

        this.loading.set(false);
      },
      error: () => {
        this.errorMessage.set('No se pudo cargar la venta.');
        this.loading.set(false);
      },
    });
  }

  selectCustomer(customer: Customer) {
    this.form.controls.customerId.setValue(customer.id);
  }

  // Tocar un cliente ya es la decisión: pasa directo a productos, sin botón "Continuar".
  chooseCustomer(customer: Customer) {
    this.selectCustomer(customer);
    this.next();
  }

  newCustomerName = signal('');

  openCustomerModal(prefill = '') {
    this.newCustomerName.set(prefill);
    this.showCustomerModal.set(true);
  }

  closeCustomerModal() {
    this.showCustomerModal.set(false);
  }

  onCustomerCreated(customer: Customer) {
    this.customers.update(list => [customer, ...list]);
    this.selectCustomer(customer);
    this.showCustomerModal.set(false);
    this.toast.success(`Cliente "${customer.name}" creado.`);
    if (this.step() === 1) this.next();
  }

  // Eligió un cliente que ya existía desde el aviso de duplicado: no se crea otro.
  onCustomerPicked(customer: Customer) {
    this.customers.update(list => (list.some(c => c.id === customer.id) ? list : [customer, ...list]));
    this.selectCustomer(customer);
    this.showCustomerModal.set(false);
    this.toast.success(`Cliente "${customer.name}" seleccionado.`);
    if (this.step() === 1) this.next();
  }

  // Paso 1 -> 2.
  next() {
    if (this.form.controls.customerId.invalid || this.form.controls.date.invalid) {
      this.form.controls.customerId.markAsTouched();
      this.form.controls.date.markAsTouched();
      return;
    }
    this.step.set(2);
  }

  // Navegación de pasos: solo se puede volver a uno ya hecho (los siguientes requieren completar el actual).
  goToStep(n: number) {
    if (n < this.step()) this.step.set(n as WizardStep);
  }

  // Lo elegido en cada paso, para mostrarlo en la barra en vez de un número.
  stepSummary(n: number): string {
    if (n === 1) return this.selectedCustomer()?.name ?? 'Cliente';
    if (n === 2) {
      const count = this.itemsArray.length;
      return count === 0 ? 'Productos' : `${count} ${count === 1 ? 'producto' : 'productos'} · ${formatMoney(this.total())}`;
    }
    return 'Confirmar';
  }

  // Cancelar a mano desde abajo. Si ya hay productos cargados, se confirma para no perder la venta.
  confirmingCancel = signal(false);

  cancelSale() {
    if (this.itemsArray.length > 0) {
      this.confirmingCancel.set(true);
      return;
    }
    this.router.navigate(['/sales']);
  }

  confirmCancelSale() {
    this.confirmingCancel.set(false);
    this.router.navigate(['/sales']);
  }

  back() {
    this.step.update(s => (s > 1 ? ((s - 1) as WizardStep) : s));
  }

  // Paso 2 -> 3. La cantidad puede superar el stock actual — la venta se
  // guarda igual como pedido, solo no se podrá despachar hasta que haya
  // stock (el back valida eso al despachar, no acá).
  review() {
    if (this.itemsArray.length === 0) {
      this.errorMessage.set('Agrega al menos un producto a la venta.');
      return;
    }
    this.errorMessage.set(null);
    this.confirmAt.set(new Date());
    this.step.set(3);
  }

  private newItemGroup(seed: ItemSeed): FormGroup {
    return this.fb.group({
      key: [newLineKey()],
      id: [seed.id ?? null],
      productId: [seed.productId],
      presentationId: [seed.presentationId ?? null],
      comboPromotionId: [seed.comboPromotionId ?? null],
      unitOfMeasureId: [seed.unitOfMeasureId],
      quantity: [seed.quantity, [Validators.required, Validators.min(0.0001)]],
      unitPrice: [seed.unitPrice, [Validators.required, Validators.min(0)]],
      manualDiscountKind: [seed.manualDiscountKind ?? null],
      manualDiscountValue: [seed.manualDiscountValue ?? null],
      // Admin cambió el precio a mano: solo entonces se manda unitPrice (precio manual).
      priceEdited: [seed.priceEdited ?? false],
    });
  }

  private addItem(seed: ItemSeed) {
    this.itemsArray.push(this.newItemGroup(seed));
  }

  private lineValue(index: number): ItemFormValue {
    return this.itemsArray.at(index).getRawValue() as ItemFormValue;
  }

  productFor(productId: string): Product | undefined {
    return this.products().find(p => p.id === productId);
  }

  presentationsFor(product: Product | undefined): ProductPresentation[] {
    return sellablePresentations(product);
  }

  presentationFor(productId: string, presentationId: string | null): ProductPresentation | null {
    if (!presentationId) return null;
    return this.productFor(productId)?.presentations?.find(p => p.id === presentationId) ?? null;
  }

  factorFor(productId: string, presentationId: string | null): number {
    return this.presentationFor(productId, presentationId)?.factor ?? 1;
  }

  comboFor(promotionId: string | null): Promotion | undefined {
    return promotionId ? this.combos().find(c => c.id === promotionId) : undefined;
  }

  isCombo(index: number): boolean {
    return !!this.itemsArray.at(index).get('comboPromotionId')!.value;
  }

  // Una línea por producto + presentación (null = unidad base). Los combos van aparte.
  itemIndexFor(productId: string, presentationId: string | null = null): number {
    return this.itemsArray.controls.findIndex(
      g =>
        !g.get('comboPromotionId')!.value &&
        g.get('productId')!.value === productId &&
        (g.get('presentationId')!.value ?? null) === presentationId,
    );
  }

  cartQuantity(productId: string, presentationId: string | null = null): number {
    const index = this.itemIndexFor(productId, presentationId);
    return index === -1 ? 0 : Number(this.itemsArray.at(index).get('quantity')!.value) || 0;
  }

  // Todo lo que el carrito saca de un producto, en unidades base (presentaciones y combos).
  private cartBaseQuantity(productId: string): number {
    let total = 0;
    this.itemsArray.controls.forEach((g, i) => {
      const v = this.lineValue(i);
      const qty = Number(v.quantity) || 0;
      if (v.comboPromotionId) {
        for (const c of this.comboFor(v.comboPromotionId)?.comboItems ?? []) {
          if (c.productId === productId) total += qty * c.quantity * this.factorFor(c.productId, c.presentationId);
        }
      } else if (v.productId === productId) {
        total += qty * this.factorFor(v.productId, v.presentationId);
      }
    });
    return total;
  }

  // Stock que queda del producto de esa línea después de esta venta, en unidades base —
  // negativo si lo pedido supera lo disponible. null si no controla stock.
  stockRemaining(index: number): number | null {
    const v = this.lineValue(index);
    if (v.comboPromotionId) return null;
    const product = this.productFor(v.productId);
    if (!product || product.tracksStock === false) return null;
    return roundMoney(product.currentStock - this.cartBaseQuantity(product.id));
  }

  // "4 paq. + 3 u." de lo que queda (solo productos con presentaciones).
  stockRemainingBreakdown(index: number): string | null {
    const remaining = this.stockRemaining(index);
    if (remaining == null || remaining <= 0) return null;
    return stockBreakdownText(remaining, this.productFor(this.lineValue(index).productId));
  }

  hasPresentationsInLine(index: number): boolean {
    return sellablePresentations(this.productFor(this.lineValue(index).productId)).length > 0;
  }

  // Aviso del servidor para esa línea (ej. "Faltan 2 u."), o del cálculo local.
  lineWarning(index: number): string | null {
    const key = this.lineValue(index).key;
    const warning = this.quote()?.warnings?.find(w => w.key === key);
    if (warning) return warning.message;
    const remaining = this.stockRemaining(index);
    if (remaining != null && remaining < 0) return `Faltan ${formatQuantity(-remaining)} u.`;
    return null;
  }

  exceedsStock(index: number): boolean {
    const key = this.lineValue(index).key;
    if (this.quote()?.warnings?.some(w => w.key === key && w.code === 'InsufficientStock')) return true;
    const remaining = this.stockRemaining(index);
    return remaining != null && remaining < 0;
  }

  hasStockIssue(): boolean {
    return this.itemsArray.controls.some((_, i) => this.exceedsStock(i));
  }

  // Agrega 1 del producto en esa presentación (null = unidad).
  incrementProduct(product: Product, presentationId: string | null = null) {
    const index = this.itemIndexFor(product.id, presentationId);
    if (index === -1) {
      const presentation = presentationId ? product.presentations?.find(p => p.id === presentationId) : null;
      this.addItem({
        productId: product.id,
        presentationId,
        unitOfMeasureId: product.unitOfMeasureId ?? '',
        quantity: 1,
        unitPrice: (presentation ? presentation.salePrice : product.salePrice) ?? 0,
      });
      return;
    }
    const control = this.itemsArray.at(index).get('quantity')!;
    control.setValue((Number(control.value) || 0) + 1);
  }

  decrementProduct(product: Product, presentationId: string | null = null) {
    const index = this.itemIndexFor(product.id, presentationId);
    if (index !== -1) this.decrementLine(index);
  }

  incrementLine(index: number) {
    const control = this.itemsArray.at(index).get('quantity')!;
    control.setValue((Number(control.value) || 0) + 1);
  }

  decrementLine(index: number) {
    const control = this.itemsArray.at(index).get('quantity')!;
    const next = (Number(control.value) || 0) - 1;
    if (next <= 0) {
      this.removeItem(index);
    } else {
      control.setValue(next);
    }
  }

  // Enter en el buscador (o el lector de códigos, que termina con Enter): si el texto es el código
  // de barras de un paquete, se agrega ese paquete; si coincide con el código de un producto, el producto.
  onProductSearchEnter(event: Event) {
    const code = this.productSearch().trim().toLowerCase();
    if (!code) return;
    for (const product of this.products()) {
      const pack = this.presentationsFor(product).find(pr => pr.barcode?.toLowerCase() === code);
      if (pack) {
        event.preventDefault();
        this.incrementProduct(product, pack.id);
        this.productSearch.set('');
        return;
      }
    }
    const byCode = this.products().find(p => p.code.toLowerCase() === code);
    if (byCode && this.presentationsFor(byCode).length === 0) {
      event.preventDefault();
      this.incrementProduct(byCode);
      this.productSearch.set('');
    }
  }

  // Tocar un producto con presentaciones abre sus chips; sin presentaciones, se agrega directo.
  onProductTap(product: Product) {
    if (this.presentationsFor(product).length === 0) {
      this.incrementProduct(product);
      return;
    }
    this.expandedProductId.update(id => (id === product.id ? null : product.id));
  }

  // Cantidad total del producto en el carrito (todas sus presentaciones), para el contador de la fila.
  productCartCount(product: Product): number {
    return this.itemsArray.controls.reduce((sum: number, g, i) => {
      const v = this.lineValue(i);
      return !v.comboPromotionId && v.productId === product.id ? sum + (Number(v.quantity) || 0) : sum;
    }, 0);
  }

  addCombo(combo: Promotion) {
    const index = this.itemsArray.controls.findIndex(g => g.get('comboPromotionId')!.value === combo.id);
    if (index !== -1) {
      this.incrementLine(index);
      return;
    }
    this.addItem({ productId: '', comboPromotionId: combo.id, unitOfMeasureId: '', quantity: 1, unitPrice: combo.comboPrice ?? 0 });
  }

  comboComponents(combo: Promotion | undefined): string {
    return (combo?.comboItems ?? [])
      .map(c => {
        const product = this.productFor(c.productId);
        const name = c.productName ?? product?.name ?? 'Producto';
        const presentation = c.presentationName ?? this.presentationFor(c.productId, c.presentationId)?.name;
        return `${formatQuantity(c.quantity)} × ${name}${presentation ? ' (' + presentation + ')' : ''}`;
      })
      .join(' + ');
  }

  removeItem(index: number) {
    const key = this.lineValue(index).key;
    if (this.discountEditorKey() === key) this.discountEditorKey.set(null);
    this.itemsArray.removeAt(index);
  }

  lineName(index: number): string {
    const v = this.lineValue(index);
    if (v.comboPromotionId) return this.comboFor(v.comboPromotionId)?.name ?? this.quoteLine(v.key)?.promotionName ?? 'Combo';
    return this.productFor(v.productId)?.name ?? this.quoteLine(v.key)?.productName ?? '—';
  }

  // "Paquete x6 · 1 × Bs 54,00" — el precio de lista viene de la cotización si ya llegó.
  lineDetail(index: number): string {
    const v = this.lineValue(index);
    const q = this.quoteLine(v.key);
    if (v.comboPromotionId) {
      const combo = this.comboFor(v.comboPromotionId);
      return `${formatQuantity(Number(v.quantity) || 0)} × ${formatMoney(combo?.comboPrice ?? (q ? q.lineTotal / (Number(v.quantity) || 1) : 0))}`;
    }
    const presentation = this.presentationFor(v.productId, v.presentationId);
    const unit = q?.listPrice ?? (Number(v.unitPrice) || 0);
    const name = presentation?.name ?? q?.presentationName ?? (this.hasPresentationsInLine(index) ? 'Unidad' : null);
    return `${name ? name + ' · ' : ''}${formatQuantity(Number(v.quantity) || 0)} × ${formatMoney(unit)}`;
  }

  // --- Cotización ---
  private quoteLinesByKey = computed(() => {
    const byKey = new Map<string, QuoteLine>();
    for (const line of this.quote()?.lines ?? []) byKey.set(line.key, line);
    return byKey;
  });

  quoteLine(key: string): QuoteLine | undefined {
    return this.quoteLinesByKey().get(key);
  }

  linePromotion(index: number): { name: string; amount: number } | null {
    const q = this.quoteLine(this.lineValue(index).key);
    if (!q || !q.promotionDiscount || this.isCombo(index)) return null;
    return { name: q.promotionName ?? 'Promoción', amount: q.promotionDiscount };
  }

  lineManualDiscount(index: number): number {
    const q = this.quoteLine(this.lineValue(index).key);
    if (q) return q.manualDiscount ?? 0;
    return this.localManualDiscount(index);
  }

  private localManualDiscount(index: number): number {
    const v = this.lineValue(index);
    const value = Number(v.manualDiscountValue) || 0;
    if (!v.manualDiscountKind || value <= 0) return 0;
    const gross = (Number(v.quantity) || 0) * (Number(v.unitPrice) || 0);
    return roundMoney(Math.min(gross, v.manualDiscountKind === 'Percent' ? (gross * value) / 100 : value));
  }

  // Total de la línea: el de la cotización si llegó; si no, el cálculo local de siempre.
  lineTotal(index: number): number {
    const v = this.lineValue(index);
    const q = this.quoteLine(v.key);
    if (q) return q.lineTotal;
    if (v.comboPromotionId) return (Number(v.quantity) || 0) * (this.comboFor(v.comboPromotionId)?.comboPrice ?? 0);
    const quantity = Number(v.quantity) || 0;
    const unitPrice = Number(v.unitPrice) || 0;
    return Math.max(0, quantity * unitPrice - this.localManualDiscount(index));
  }

  // Suma de las líneas ya con sus rebajas (promoción y descuento manual).
  subtotal(): number {
    return roundMoney(this.itemsArray.controls.reduce((sum: number, _g, i) => sum + this.lineTotal(i), 0));
  }

  // Precio manual (solo Admin): marcar la línea para mandar unitPrice.
  // Producto sin precio de venta (vendido suelto): cualquiera puede escribir el precio, como antes
  // (FR-034). Las presentaciones siempre traen su propio precio.
  lineNeedsPrice(index: number): boolean {
    const v = this.itemsArray.at(index)?.getRawValue();
    if (!v || v.presentationId) return false;
    return this.products().find(p => p.id === v.productId)?.salePrice == null;
  }

  onUnitPriceInput(index: number) {
    this.itemsArray.at(index).get('priceEdited')!.setValue(true);
  }

  // --- Descuento manual por línea (monto o %) ---
  openDiscountEditor(index: number) {
    const v = this.lineValue(index);
    if (this.discountEditorKey() === v.key) {
      this.discountEditorKey.set(null);
      return;
    }
    this.discountDraftKind.set(v.manualDiscountKind ?? 'Percent');
    this.discountDraftValue.set(v.manualDiscountValue ? String(v.manualDiscountValue).replace('.', ',') : '');
    this.discountDraftError.set(null);
    this.discountEditorKey.set(v.key);
  }

  setDiscountDraftKind(kind: ManualDiscountKind) {
    this.discountDraftKind.set(kind);
    this.discountDraftError.set(null);
  }

  onDiscountDraftInput(event: Event) {
    this.discountDraftValue.set((event.target as HTMLInputElement).value);
    if (this.discountDraftError()) this.discountDraftError.set(null);
  }

  applyDiscount(index: number) {
    const value = parseDecimal(this.discountDraftValue());
    const kind = this.discountDraftKind();
    if (value == null || value < 0) {
      this.discountDraftError.set('Escribe un número, por ejemplo 5 o 2,50.');
      return;
    }
    const v = this.lineValue(index);
    const gross = (Number(v.quantity) || 0) * (this.quoteLine(v.key)?.listPrice ?? (Number(v.unitPrice) || 0));
    if (kind === 'Percent' && value > 100) {
      this.discountDraftError.set('El porcentaje no puede pasar de 100 %.');
      return;
    }
    if (kind === 'Amount' && gross > 0 && value > gross) {
      this.discountDraftError.set(`No puede ser mayor que ${formatMoney(gross)}.`);
      return;
    }
    // Ventas tiene tope; Admin no (FR-034). El servidor lo vuelve a validar.
    if (!this.isAdmin()) {
      const percent = kind === 'Percent' ? value : gross > 0 ? (value / gross) * 100 : 0;
      if (percent > this.maxManualDiscountPercent() + 0.0001) {
        this.discountDraftError.set(`Máximo ${formatQuantity(this.maxManualDiscountPercent())} % para tu rol.`);
        return;
      }
    }
    const group = this.itemsArray.at(index);
    group.patchValue({ manualDiscountKind: value > 0 ? kind : null, manualDiscountValue: value > 0 ? value : null });
    this.discountEditorKey.set(null);
  }

  removeDiscount(index: number) {
    this.itemsArray.at(index).patchValue({ manualDiscountKind: null, manualDiscountValue: null });
    if (this.discountEditorKey() === this.lineValue(index).key) this.discountEditorKey.set(null);
  }

  hasManualDiscount(index: number): boolean {
    const v = this.lineValue(index);
    return !!v.manualDiscountKind && (Number(v.manualDiscountValue) || 0) > 0;
  }

  private itemRequests(): SaleItemRequest[] {
    return (this.itemsArray.getRawValue() as ItemFormValue[]).map((item, index) => {
      if (item.comboPromotionId) {
        return { key: item.key, comboPromotionId: item.comboPromotionId, quantity: Number(item.quantity) || 0 };
      }
      const request: SaleItemRequest = {
        key: item.key,
        // En alta no se manda id — solo en edición (id presente = actualiza, null = línea nueva).
        ...(this.isEditMode ? { id: item.id ?? null } : {}),
        productId: item.productId,
        presentationId: item.presentationId ?? null,
        variantId: null,
        unitOfMeasureId: item.unitOfMeasureId || null,
        quantity: Number(item.quantity) || 0,
      };
      if (item.manualDiscountKind && (Number(item.manualDiscountValue) || 0) > 0) {
        request.manualDiscount = { kind: item.manualDiscountKind, value: Number(item.manualDiscountValue) };
      }
      // Precio manual: solo Admin y solo si lo cambió (si no, manda el servidor con sus promociones).
      if ((this.isAdmin() && item.priceEdited) || this.lineNeedsPrice(index)) request.unitPrice = Number(item.unitPrice) || 0;
      return request;
    });
  }

  private buildQuoteRequest() {
    return {
      items: this.itemRequests(),
      discount: Number(this.form.controls.discount.value) || 0,
      ...this.resolveFreight(),
    };
  }

  private quoteErrorMessage(err: HttpErrorResponse): string {
    if (err.error?.code === 'ManualDiscountLimitExceeded' || err.status === 422) {
      return typeof err.error?.error === 'string' ? err.error.error : `Máximo ${formatQuantity(this.maxManualDiscountPercent())} % de descuento para tu rol.`;
    }
    if (typeof err.error?.error === 'string') return err.error.error;
    return 'No se pudo calcular el total. Revisa tu conexión: no se puede confirmar hasta que se calcule.';
  }

  retryQuote() {
    this.quote$.next();
  }

  // La cotización falló (no por falta del endpoint): no se confirma con un total que no es el real.
  quoteBlocksConfirm(): boolean {
    return !!this.quoteError() && !this.quoteUnavailable;
  }

  // --- Caja ---
  // Hay que abrir caja para cobrar algo ahora (la venta a crédito no la necesita).
  needsCashToCharge(): boolean {
    if (!this.usesCashRegister() || !this.showPayment()) return false;
    if (this.currentCash() !== null) return false;
    return this.paidNow() > 0;
  }

  openCashDialog() {
    this.openCash()?.show();
  }

  setAutoPrint(value: boolean) {
    this.autoPrintTicket.set(value);
    writeAutoPrint(value);
  }

  // Inventario: el cliente se lo lleva (None) o se le envía; el costo de envío, si hay, se suma al total.
  isDelivery(): boolean {
    return this.form.controls.freightType.value !== 'None';
  }

  setDelivery(delivery: boolean) {
    this.form.controls.freightType.setValue(delivery ? 'Included' : 'None');
    if (!delivery) this.form.controls.freightAmount.setValue(0);
  }

  // Lo que se suma al total. Fábrica: solo "Flete en la venta". Inventario: cualquier envío con costo.
  freight(): number {
    const amount = Math.max(0, Number(this.form.controls.freightAmount.value) || 0);
    if (this.isFactory()) return this.form.controls.freightType.value === 'Included' ? amount : 0;
    return this.isDelivery() ? amount : 0;
  }

  freightLabel(): string {
    return this.isFactory() ? 'Flete' : 'Envío';
  }

  // Método y no computed: el valor del formulario no es un signal, un computed quedaría desactualizado.
  selectedTransporter(): Transporter | null {
    return this.transporters().find(t => t.id === this.form.controls.transporterId.value) ?? null;
  }

  // Tienda: "Se lo lleva" con stock suficiente = venta directa, queda Vendida al guardar.
  // Con envío, sin stock o en fábrica, se guarda como pedido y se entrega/despacha después.
  isDirectSale(): boolean {
    return !this.isEditMode && !this.isFactory() && !this.isDelivery() && !this.hasStockIssue();
  }

  // Se muestra el bloque de pago: tienda, venta nueva y con al menos un método de pago configurado.
  showPayment(): boolean {
    return !this.isFactory() && !this.isEditMode && this.paymentMethods().length > 0;
  }

  setPayMode(mode: PayMode) {
    this.payMode.set(mode);
    if (mode === 'partial' && !this.payAmount()) this.payAmount.set(Math.round((this.total() / 2) * 100) / 100);
  }

  onPayAmountInput(event: Event) {
    this.payAmount.set(Math.max(0, Number((event.target as HTMLInputElement).value) || 0));
  }

  // Lo que se registra como cobrado al guardar (0 = queda debiendo todo).
  paidNow(total = this.total()): number {
    if (!this.showPayment() || !this.payMethodId()) return 0;
    if (this.payMode() === 'full') return total;
    if (this.payMode() === 'partial') return Math.min(this.payAmount(), total);
    return 0;
  }

  methodLabel = (m: PaymentMethod) => paymentMethodLabel(m, this.paymentMethods());

  submitLabel(): string {
    if (this.isEditMode) return 'Guardar cambios';
    if (this.isDirectSale()) return 'Confirmar venta';
    if (!this.isFactory() && this.isDelivery() && !this.hasStockIssue()) return 'Guardar · por enviar';
    return 'Guardar pedido';
  }

  private resolveFreight(): { freightType: FreightType; freightAmount: number } {
    const type = this.form.controls.freightType.value ?? 'None';
    if (this.isFactory()) {
      return { freightType: type, freightAmount: type === 'None' ? 0 : Math.max(0, Number(this.form.controls.freightAmount.value) || 0) };
    }
    // Inventario: con costo → se cobra en la venta; sin costo → envío gratis (lo asume la empresa).
    if (!this.isDelivery()) return { freightType: 'None', freightAmount: 0 };
    return { freightType: this.freight() > 0 ? 'Included' : 'CompanyPays', freightAmount: this.freight() };
  }

  total(): number {
    const q = this.quote();
    if (q) return q.total;
    const discount = Number(this.form.controls.discount.value) || 0;
    return Math.max(0, this.subtotal() - discount + this.freight());
  }

  // Rebajas automáticas y manuales de todo el carrito (resumen).
  promotionDiscountTotal(): number {
    return this.quote()?.promotionDiscountTotal ?? 0;
  }

  manualDiscountTotal(): number {
    return this.quote()?.manualDiscountTotal ?? this.itemsArray.controls.reduce((sum: number, _g, i) => sum + this.localManualDiscount(i), 0);
  }

  submit() {
    if (this.itemsArray.length === 0) {
      this.errorMessage.set('Agrega al menos un producto a la venta.');
      this.step.set(2);
      return;
    }

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.step.set(1);
      return;
    }

    if (this.quoteBlocksConfirm()) {
      this.errorMessage.set(this.quoteError());
      return;
    }

    if (this.needsCashToCharge()) {
      this.openCashDialog();
      return;
    }

    const value = this.form.getRawValue();
    this.errorMessage.set(null);
    this.submitting.set(true);

    const payload: SaveSalesOrderRequest = {
      // Venta directa: la fecha la deriva el servidor de soldAt (zona de la empresa).
      // Pedido: se mantiene editable.
      ...(this.isDirectSale() ? {} : { date: value.date! }),
      warehouseId: null,
      customerId: value.customerId!,
      discount: value.discount ?? 0,
      ...this.resolveFreight(),
      transporterId: value.transporterId || null,
      notes: value.notes || null,
      items: this.itemRequests(),
      ...(this.isDirectSale() ? { dispatchNow: true } : {}),
      // El servidor vuelve a cotizar; si su total difiere, responde priceChanged (SC-005).
      ...(this.quote() && !this.quotePending() ? { expectedTotal: this.quote()!.total } : {}),
    };

    const request = this.isEditMode
      ? this.salesOrdersService.update(this.orderId!, payload)
      : this.salesOrdersService.create(payload);

    request.subscribe({
      next: order => {
        const paid = this.isEditMode ? 0 : this.paidNow(order.total ?? this.total());
        if (paid > 0) {
          this.paymentsService
            .create(order.id, {
              paymentMethodId: this.payMethodId(),
              amount: paid,
              currency: 'BOB',
              notes: null,
              qrImageUrl: null,
              proofImageUrl: null,
              markAsPaid: true,
            })
            .subscribe({
              next: () => this.finishSave(order, paid),
              // La venta ya existe: no se repite, solo se avisa que falta registrar el pago.
              error: (err: HttpErrorResponse) => {
                if (err.status === 409 && err.error?.code === 'CashSessionRequired') {
                  this.cashSessions.loadCurrent().subscribe({ error: () => {} });
                  this.toast.error('La venta se guardó, pero no tienes caja abierta. Abre tu caja y registra el cobro desde el detalle.');
                } else {
                  this.toast.error('La venta se guardó, pero no se pudo registrar el pago. Regístralo desde el detalle.');
                }
                this.router.navigate(['/sales'], { queryParams: { view: order.id } });
              },
            });
          return;
        }
        this.finishSave(order, 0);
      },
      error: (err: HttpErrorResponse) => {
        this.submitting.set(false);
        this.errorMessage.set(this.mapError(err));
      },
    });
  }

  private finishSave(order: SalesOrder, paid: number) {
    const total = order.total ?? 0;
    const debt = Math.max(0, total - paid);
    let message: string;
    if (this.isEditMode) message = 'Venta actualizada.';
    else if (this.isFactory()) message = 'Pedido guardado.';
    else {
      const what = order.status === 'Dispatched' ? 'Venta registrada' : order.freightType !== 'None' ? 'Venta guardada, por enviar' : 'Pedido guardado';
      message = !this.showPayment() ? `${what}.` : debt <= 0 ? `${what} y pagada.` : `${what}. Queda debiendo ${formatMoney(debt)}.`;
    }
    if (order.priceChanged) {
      // El carrito estaba desactualizado (ej. venció una oferta): se guardó con el precio real.
      this.toast.error(`Los precios cambiaron: la venta se guardó por ${formatMoney(total)}.`);
    }
    this.toast.success(message);
    // Después de cobrar, el detalle tiene "Imprimir ticket"; con "imprimir siempre", sale solo.
    const print = paid > 0 && this.autoPrintTicket() ? { print: 'ticket' } : {};
    this.router.navigate(['/sales'], { queryParams: { view: order.id, ...print } });
  }

  private mapError(err: HttpErrorResponse): string {
    if (typeof err.error?.error === 'string') {
      return err.error.error;
    }
    return 'Ocurrió un error al guardar la venta.';
  }
}
