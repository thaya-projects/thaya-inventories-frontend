import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormControl } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { forkJoin, of, catchError, map } from 'rxjs';
import { Modal } from '../../../../shared/modal/modal';
import { ProductPicker } from '../../../../shared/product-picker/product-picker';
import { DateRangeField } from '../../../../shared/date-range-field/date-range-field';
import { MoneyPipe } from '../../../../shared/pipes/money.pipe';
import { PromotionsService } from '../../../../core/services/promotions';
import { ProductsService } from '../../../../core/services/products';
import { Product, ProductPresentation } from '../../../../core/models/product.model';
import {
  DealKind,
  OfferKind,
  Promotion,
  PromotionType,
  SavePromotionRequest,
  WEEKDAY_BITS,
} from '../../../../core/models/promotion.model';
import { formatMoney, parseDecimal, roundMoney } from '../../../../shared/money';
import { formatQuantity, sellablePresentations } from '../../../../shared/presentation';

interface TypeOption {
  value: PromotionType;
  label: string;
  example: string;
}

const TYPE_OPTIONS: TypeOption[] = [
  { value: 'Offer', label: 'Oferta', example: 'Un producto más barato por un tiempo' },
  { value: 'QuantityDeal', label: 'Por cantidad', example: '3x2 o precio especial desde N' },
  { value: 'Combo', label: 'Combo', example: 'Varios productos a un precio' },
];

interface ComboLine {
  uid: number;
  product: Product | null;
  productId: string;
  productName: string;
  presentationId: string | null;
  quantity: string;
}

interface FormErrors {
  type?: string;
  name?: string;
  product?: string;
  value?: string;
  minQuantity?: string;
  payQuantity?: string;
  dealUnitPrice?: string;
  items?: string;
  comboPrice?: string;
  dates?: string;
}

// app-date-range-field trabaja en hora local "YYYY-MM-DDTHH:mm" (como datetime-local);
// el backend guarda instantes UTC. Mismo round-trip que product-form-modal.
function toDatetimeLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromDatetimeLocalInput(value: string | null): string | null {
  if (!value) return null;
  return new Date(value).toISOString();
}

let lineSeq = 0;

// Alta y edición de promociones (ui.md §5.7). Primero el tipo, después solo sus campos.
@Component({
  selector: 'app-promotion-form-modal',
  imports: [Modal, ProductPicker, DateRangeField, MoneyPipe],
  templateUrl: './promotion-form-modal.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PromotionFormModal implements OnInit {
  private promotionsService = inject(PromotionsService);
  private productsService = inject(ProductsService);

  promotionId = input<string | null>(null);
  close = output<void>();
  saved = output<Promotion>();

  readonly typeOptions = TYPE_OPTIONS;
  readonly weekdays = WEEKDAY_BITS;
  readonly formatQuantity = formatQuantity;

  loading = signal(false);
  saving = signal(false);
  submitted = signal(false);
  errorMessage = signal<string | null>(null);

  type = signal<PromotionType | null>(null);
  name = signal('');
  isActive = signal(true);
  // Bitmask lun=1 … dom=64. 0 = todos los días (se envía null).
  daysMask = signal(0);
  startsAt = new FormControl<string | null>('');
  endsAt = new FormControl<string | null>('');
  // Las fechas viven en FormControl (lo pide app-date-range-field); esta señal refleja sus cambios.
  private datesTick = signal(0);

  // Oferta / Por cantidad
  product = signal<Product | null>(null);
  presentationId = signal<string | null>(null);
  offerKind = signal<OfferKind>('FixedPrice');
  offerValue = signal('');
  dealKind = signal<DealKind>('BuyNPayM');
  minQuantity = signal('');
  payQuantity = signal('');
  dealUnitPrice = signal('');

  // Combo
  comboLines = signal<ComboLine[]>([]);
  comboPrice = signal('');

  constructor() {
    this.startsAt.valueChanges.subscribe(() => this.datesTick.update(v => v + 1));
    this.endsAt.valueChanges.subscribe(() => this.datesTick.update(v => v + 1));
  }

  ngOnInit(): void {
    const id = this.promotionId();
    if (id) this.load(id);
  }

  isEdit = computed(() => !!this.promotionId());

  // --- Carga en edición: la promoción y los productos (para sus presentaciones y precios) ---
  private load(id: string) {
    this.loading.set(true);
    this.promotionsService.get(id).subscribe({
      next: p => {
        const productIds = new Set<string>();
        if (p.productId) productIds.add(p.productId);
        for (const i of p.comboItems ?? []) productIds.add(i.productId);
        const requests = [...productIds].map(pid =>
          this.productsService.get(pid).pipe(catchError(() => of(null as Product | null))),
        );
        (requests.length ? forkJoin(requests) : of([] as (Product | null)[]))
          .pipe(map(list => new Map(list.filter((x): x is Product => !!x).map(x => [x.id, x]))))
          .subscribe(products => {
            this.applyPromotion(p, products);
            this.loading.set(false);
          });
      },
      error: () => {
        this.errorMessage.set('No se pudo cargar la promoción.');
        this.loading.set(false);
      },
    });
  }

  private applyPromotion(p: Promotion, products: Map<string, Product>) {
    this.type.set(p.type);
    this.name.set(p.name);
    this.isActive.set(p.isActive);
    this.daysMask.set(p.daysOfWeek && p.daysOfWeek !== 127 ? p.daysOfWeek : 0);
    this.startsAt.setValue(toDatetimeLocalInput(p.startsAt));
    this.endsAt.setValue(toDatetimeLocalInput(p.endsAt));
    if (p.productId) this.product.set(products.get(p.productId) ?? null);
    this.presentationId.set(p.presentationId ?? null);
    this.offerKind.set(p.offerKind ?? 'FixedPrice');
    this.offerValue.set(p.offerValue != null ? String(p.offerValue).replace('.', ',') : '');
    this.dealKind.set(p.dealKind ?? 'BuyNPayM');
    this.minQuantity.set(p.minQuantity != null ? formatQuantity(p.minQuantity) : '');
    this.payQuantity.set(p.payQuantity != null ? formatQuantity(p.payQuantity) : '');
    this.dealUnitPrice.set(p.dealUnitPrice != null ? String(p.dealUnitPrice).replace('.', ',') : '');
    this.comboPrice.set(p.comboPrice != null ? String(p.comboPrice).replace('.', ',') : '');
    this.comboLines.set(
      (p.comboItems ?? []).map(i => ({
        uid: ++lineSeq,
        product: products.get(i.productId) ?? null,
        productId: i.productId,
        productName: i.productName ?? products.get(i.productId)?.name ?? 'Producto',
        presentationId: i.presentationId ?? null,
        quantity: formatQuantity(i.quantity),
      })),
    );
  }

  // --- Tipo ---
  chooseType(value: PromotionType) {
    this.type.set(value);
  }

  // --- Producto y presentación (Oferta / Por cantidad) ---
  presentationsFor(product: Product | null): ProductPresentation[] {
    return sellablePresentations(product);
  }

  pickProduct(product: Product) {
    this.product.set(product);
    // Si la presentación elegida no es de este producto, vuelve a la unidad.
    if (!sellablePresentations(product).some(p => p.id === this.presentationId())) this.presentationId.set(null);
  }

  // Precio de lista de la unidad o de la presentación.
  listPrice(product: Product | null, presentationId: string | null): number | null {
    if (!product) return null;
    if (presentationId) {
      return product.presentations?.find(p => p.id === presentationId)?.salePrice ?? null;
    }
    return product.salePrice;
  }

  targetListPrice = computed(() => this.listPrice(this.product(), this.presentationId()));

  unitLabel(presentationId: string | null, product: Product | null): string {
    if (!presentationId) return 'Unidad';
    return product?.presentations?.find(p => p.id === presentationId)?.name ?? 'Presentación';
  }

  // --- Días de la semana ---
  hasDay(bit: number): boolean {
    return (this.daysMask() & bit) !== 0;
  }

  toggleDay(bit: number) {
    this.daysMask.update(mask => mask ^ bit);
  }

  // --- Combo ---
  addComboProduct(product: Product) {
    const existing = this.comboLines().find(l => l.productId === product.id && l.presentationId === null);
    if (existing) {
      this.updateLine(existing.uid, { quantity: formatQuantity((parseDecimal(existing.quantity) ?? 0) + 1) });
      return;
    }
    this.comboLines.update(lines => [
      ...lines,
      { uid: ++lineSeq, product, productId: product.id, productName: product.name, presentationId: null, quantity: '1' },
    ]);
  }

  updateLine(uid: number, patch: Partial<ComboLine>) {
    this.comboLines.update(lines => lines.map(l => (l.uid === uid ? { ...l, ...patch } : l)));
  }

  removeLine(uid: number) {
    this.comboLines.update(lines => lines.filter(l => l.uid !== uid));
  }

  // "Precio normal Bs 66 → Combo Bs 60 (ahorro Bs 6)". null si falta algún precio de lista.
  comboNormalPrice = computed(() => {
    const lines = this.comboLines();
    if (!lines.length) return null;
    let sum = 0;
    for (const l of lines) {
      const price = this.listPrice(l.product, l.presentationId);
      const qty = parseDecimal(l.quantity);
      if (price == null || qty == null) return null;
      sum += price * qty;
    }
    return roundMoney(sum);
  });

  comboPriceValue = computed(() => parseDecimal(this.comboPrice()));

  comboSavings = computed(() => {
    const normal = this.comboNormalPrice();
    const price = parseDecimal(this.comboPrice());
    if (normal == null || price == null) return null;
    return roundMoney(normal - price);
  });

  // --- Aviso (no bloquea): un precio de oferta que no rebaja nada ---
  offerWarning = computed(() => {
    if (this.type() !== 'Offer' || this.offerKind() !== 'FixedPrice') return null;
    const value = parseDecimal(this.offerValue());
    const list = this.targetListPrice();
    if (value == null || list == null || value < list) return null;
    return `El precio normal es ${formatMoney(list)}: con este precio no hay rebaja.`;
  });

  // --- Validación (reglas de data-model) ---
  errors = computed<FormErrors>(() => {
    this.datesTick();
    const e: FormErrors = {};
    const type = this.type();
    if (!type) e.type = 'Elige el tipo de promoción.';
    const name = this.name().trim();
    if (!name) e.name = 'Escribe un nombre: sale en el ticket.';
    else if (name.length > 80) e.name = 'Máximo 80 caracteres.';

    const start = this.startsAt.value;
    const end = this.endsAt.value;
    if (start && end && new Date(end) <= new Date(start)) e.dates = 'El fin tiene que ser después del inicio.';

    if (type === 'Offer' || type === 'QuantityDeal') {
      if (!this.product()) e.product = 'Elige el producto.';
    }
    if (type === 'Offer') {
      const v = parseDecimal(this.offerValue());
      if (this.offerKind() === 'PercentOff') {
        if (v == null || v <= 0 || v >= 100) e.value = 'Escribe un porcentaje mayor que 0 y menor que 100.';
      } else if (v == null || v < 0) {
        e.value = 'Escribe el precio de oferta.';
      }
    }
    if (type === 'QuantityDeal') {
      const n = parseDecimal(this.minQuantity());
      if (n == null || n < 2) e.minQuantity = 'Desde 2 unidades o más.';
      if (this.dealKind() === 'BuyNPayM') {
        const m = parseDecimal(this.payQuantity());
        if (m == null || m < 1 || (n != null && m >= n)) e.payQuantity = 'Paga menos de lo que lleva (por ejemplo, lleva 3 y paga 2).';
      } else {
        const price = parseDecimal(this.dealUnitPrice());
        if (price == null || price < 0) e.dealUnitPrice = 'Escribe el precio por unidad.';
      }
    }
    if (type === 'Combo') {
      const lines = this.comboLines();
      const qtyOk = lines.every(l => {
        const q = parseDecimal(l.quantity);
        return q != null && q > 0;
      });
      if (!qtyOk) e.items = 'Cada producto necesita una cantidad mayor que 0.';
      else if (lines.length === 0 || (lines.length === 1 && (parseDecimal(lines[0].quantity) ?? 0) < 2)) {
        e.items = 'Agrega al menos 2 productos, o 1 producto con cantidad 2 o más.';
      }
      const price = parseDecimal(this.comboPrice());
      if (price == null || price <= 0) e.comboPrice = 'Escribe el precio del combo.';
    }
    return e;
  });

  hasErrors = computed(() => Object.keys(this.errors()).length > 0);

  // Error visible solo después del primer intento de guardar.
  err(field: keyof FormErrors): string | null {
    return this.submitted() ? (this.errors()[field] ?? null) : null;
  }

  // --- Guardar ---
  submit(event: Event) {
    event.preventDefault();
    this.submitted.set(true);
    this.errorMessage.set(null);
    if (this.hasErrors()) {
      queueMicrotask(() => (document.querySelector('[aria-invalid="true"]') as HTMLElement | null)?.focus());
      return;
    }

    const type = this.type()!;
    const body: SavePromotionRequest = {
      name: this.name().trim(),
      type,
      startsAt: fromDatetimeLocalInput(this.startsAt.value),
      endsAt: fromDatetimeLocalInput(this.endsAt.value),
      daysOfWeek: this.daysMask() === 0 || this.daysMask() === 127 ? null : this.daysMask(),
      isActive: this.isActive(),
    };
    if (type === 'Offer') {
      Object.assign(body, {
        productId: this.product()!.id,
        presentationId: this.presentationId(),
        offerKind: this.offerKind(),
        offerValue: roundMoney(parseDecimal(this.offerValue())!),
      });
    } else if (type === 'QuantityDeal') {
      const deal = this.dealKind();
      Object.assign(body, {
        productId: this.product()!.id,
        presentationId: this.presentationId(),
        minQuantity: parseDecimal(this.minQuantity()),
        dealKind: deal,
        payQuantity: deal === 'BuyNPayM' ? parseDecimal(this.payQuantity()) : null,
        dealUnitPrice: deal === 'UnitPriceFromN' ? roundMoney(parseDecimal(this.dealUnitPrice())!) : null,
      });
    } else {
      Object.assign(body, {
        comboPrice: roundMoney(parseDecimal(this.comboPrice())!),
        comboItems: this.comboLines().map(l => ({
          productId: l.productId,
          presentationId: l.presentationId,
          quantity: parseDecimal(l.quantity)!,
        })),
      });
    }

    const id = this.promotionId();
    const request = id ? this.promotionsService.update(id, body) : this.promotionsService.create(body);
    this.saving.set(true);
    request.subscribe({
      next: saved => {
        this.saving.set(false);
        this.saved.emit(saved);
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.errorMessage.set(typeof err.error?.error === 'string' ? err.error.error : 'No se pudo guardar la promoción. Revisa los datos e intenta de nuevo.');
      },
    });
  }

  // Lectura de inputs de texto (montos y cantidades aceptan coma o punto).
  val(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
