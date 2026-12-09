import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { localToday } from '../../../shared/local-date';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, Subject, catchError, concat, debounceTime, distinctUntilChanged, forkJoin, last, map, of, switchMap, toArray } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Modal } from '../../../shared/modal/modal';
import { ConfirmDialog } from '../../../shared/confirm-dialog/confirm-dialog';
import { ProductsService } from '../../../core/services/products';
import { CategoriesService } from '../../../core/services/categories';
import { UnitsOfMeasureService } from '../../../core/services/units-of-measure';
import { ProductImagesService } from '../../../core/services/product-images';
import { InventoryMovementsService } from '../../../core/services/inventory-movements';
import { CompanyContextService } from '../../../core/services/company-context';
import { Product, ProductPresentation, ProductType, SavePresentationRequest } from '../../../core/models/product.model';
import { formatMoney, parseDecimal } from '../../../shared/money';
import { Category } from '../../../core/models/category.model';
import { ALLOWED_IMAGE_TYPES, MAX_IMAGE_SIZE_BYTES, ProductImage } from '../../../core/models/product-image.model';
import { ToastService } from '../../../shared/toast/toast.service';
import { generateProductCode } from '../../../shared/product-code-generator';
import { InfoHint } from '../../../shared/info-hint/info-hint';
import { DateRangeField } from '../../../shared/date-range-field/date-range-field';
import { RichTextField } from '../../../shared/rich-text-field/rich-text-field';

// Explicación corta de para qué sirve cada atributo del producto (ícono "i").
export const PRODUCT_FIELD_HINTS = {
  name: 'Cómo se llama el producto en ventas, compras y reportes. No puede repetirse dentro de tu empresa.',
  code: 'Identificador corto y único (SKU). Sirve para buscar rápido y para etiquetas o códigos de barras.',
  description: 'Detalle opcional: presentación, sabor, tamaño, etc. Se muestra en el catálogo.',
  productType: 'Terminado: se vende tal cual. Materia prima: insumo para producir. Kit: combo de productos. Servicio: no tiene stock físico. Consumible: se gasta en la operación.',
  categoryId: 'Agrupa productos para filtrarlos y ver reportes por familia (ej. Bebidas, Limpieza).',
  unitOfMeasureId: 'En qué se cuenta el stock: unidades, kg, litros, cajas… Se usa en compras, ventas y movimientos.',
  tracksStock: 'Si está activo, cada venta, compra o ajuste mueve el stock. Desactívalo para servicios o productos que no inventarías.',
  hasVariants: 'Actívalo si el producto viene en versiones (talla, color, sabor) que manejas por separado.',
  minimumStock: 'Cantidad mínima que quieres tener. Cuando el stock llega a este número, el producto se marca en ámbar y recibes una alerta para reponer.',
  salePrice: 'Precio al que vendes normalmente. Se propone automáticamente al crear una venta.',
  shelfLifeMonths: 'Cuántos meses dura el producto desde que se fabrica o recibe. Sirve de referencia para controlar vencimientos.',
  discountPrice: 'Precio promocional que se muestra en el catálogo en lugar del precio normal mientras el descuento esté activo.',
  discountDates: 'Rango opcional en el que aplica el descuento. Sin fechas, queda activo hasta que lo quites.',
} as const;

interface SelectOption {
  id: string;
  label: string;
}

// Foto elegida pero todavía no subida: se sube al guardar (en alta aún no hay id).
interface PendingImage {
  key: string;
  file: File;
  preview: string;
}

// Una foto de la galería, ya subida o pendiente. key: id real o "pending-N".
export interface GalleryItem {
  key: string;
  url: string;
  pending: boolean;
}

// Con pocas categorías se eligen con un toque (chips); con muchas, con un select.
const CATEGORY_CHIPS_MAX = 10;

// Ejemplos de nombre de distintos rubros: Thaya sirve para cualquier inventario.
const NAME_EXAMPLES = [
  'Ej. Mouse inalámbrico Logitech M170',
  'Ej. Ron Abuelo Añejo 750 ml',
  'Ej. Polera algodón básica',
  'Ej. Martillo de uña 16 oz',
  'Ej. Shampoo Sedal 340 ml',
  'Ej. Pelota de fútbol N°5',
];

// Características que más se repiten entre rubros; cualquier otra se escribe a mano.
const ATTRIBUTE_SUGGESTIONS = ['Marca', 'Modelo', 'Color', 'Talla', 'Material', 'Contenido', 'Garantía'];

// 002 — una fila editable de "Presentaciones" (paquete, caja…). Los números se guardan como
// texto mientras se escriben: se aceptan coma o punto y se validan al guardar.
interface PresentationRow {
  key: number;
  id: string | null;
  name: string;
  factor: string;
  salePrice: string;
  barcode: string;
  isDefaultForPurchase: boolean;
  // Si viene de un atajo ("Pack"), el nombre se arma solo al cambiar cuántas trae: "Pack x6" → "Pack x12".
  // Se apaga apenas la persona escribe su propio nombre.
  autoBase?: string | null;
  barcodeOpen?: boolean;
}

// Atajos de un toque. Genéricos (bebidas, abarrotes, ferretería, farmacia…): el nombre y
// la cantidad se pueden cambiar después; "Otra" deja la fila en blanco.
interface PresentationPreset {
  label: string;
  base: string | null;
  factor: number | null;
}

const PRESENTATION_PRESETS: PresentationPreset[] = [
  { label: 'Six pack', base: null, factor: 6 },
  { label: 'Pack x12', base: 'Pack', factor: 12 },
  { label: 'Docena', base: null, factor: 12 },
  { label: 'Caja x24', base: 'Caja', factor: 24 },
  { label: 'Caja', base: 'Caja', factor: null },
  { label: 'Paquete', base: 'Paquete', factor: null },
];

type PresentationField = 'name' | 'factor' | 'salePrice' | 'barcode';

interface PresentationErrors {
  name?: string;
  factor?: string;
  salePrice?: string;
}

const PRESENTATION_NAME_MAX = 60;

interface AttributeRow {
  id: number;
  key: string;
  value: string;
}
const MAX_PHOTOS = 8;

const PRODUCT_TYPES: { value: ProductType; label: string }[] = [
  { value: 'Finished', label: 'Terminado' },
  { value: 'RawMaterial', label: 'Materia prima' },
  { value: 'Service', label: 'Servicio' },
  { value: 'Kit', label: 'Kit' },
  { value: 'Consumable', label: 'Consumible' },
];

// app-date-range-field (igual que datetime-local) trabaja en hora local sin offset — Date lo
// interpreta/emite igual (local), así que el round-trip con toISOString() da
// la hora correcta sin manipular el offset a mano.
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

// Aplana el árbol de categorías con indentación por profundidad, igual que en category-form.
function flattenCategories(categories: Category[], depth = 0): SelectOption[] {
  return categories.flatMap(c => [
    { id: c.id, label: `${'— '.repeat(depth)}${c.name}` },
    ...flattenCategories(c.children, depth + 1),
  ]);
}

const UNITS_PAGE_SIZE = 200;

@Component({
  selector: 'app-product-form-modal',
  imports: [ReactiveFormsModule, NgTemplateOutlet, Modal, ConfirmDialog, InfoHint, DateRangeField, RichTextField],
  templateUrl: './product-form-modal.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductFormModal implements OnInit {
  private fb = inject(FormBuilder);
  private productsService = inject(ProductsService);
  private categoriesService = inject(CategoriesService);
  private unitsService = inject(UnitsOfMeasureService);
  private productImagesService = inject(ProductImagesService);
  private companyContext = inject(CompanyContextService);
  private toast = inject(ToastService);
  private movementsService = inject(InventoryMovementsService);
  private destroyRef = inject(DestroyRef);

  // null/omitido = alta. Con id = edición de ese producto.
  productId = input<string | null>(null);
  close = output<void>();
  saved = output<Product>();

  hints = PRODUCT_FIELD_HINTS;
  maxPhotos = MAX_PHOTOS;
  namePlaceholder = NAME_EXAMPLES[Math.floor(Math.random() * NAME_EXAMPLES.length)];

  // Características (Marca, Procesador, Graduación…): se ven en la ficha de la tienda.
  attributes = signal<AttributeRow[]>([]);
  private attributeSeq = 0;
  // Siempre visibles: se puede agregar otra Talla u otro Color (al guardar se juntan: "Talla: 7, 8").
  attributeSuggestions = ATTRIBUTE_SUGGESTIONS;
  private unitsRaw: { id: string; code: string; name: string; abbreviation: string | null }[] = [];

  // Fábrica: tipo y unidad importan (materia prima, kg, litros). Tienda: casi
  // siempre un producto terminado por unidad, así que van en "Más opciones".
  isFactory = computed(() => this.companyContext.company()?.settings.usesProduction === true);
  showMore = signal(false);
  showDiscount = signal(false);
  // Descuento, destacado y características solo se ven en la landing pública. Sin landing no
  // se muestran (lo ya guardado se conserva: el formulario los sigue enviando tal cual).
  // Solo empresas que venden por paquete ven la opción; un producto que ya tiene paquetes la muestra igual.
  sellsInPacks = computed(() => this.companyContext.sellsInPacks());
  hasStore = computed(() => this.companyContext.company()?.settings.hasPublicStorefront === true);
  editingCode = signal(false);
  categoryAsChips = computed(() => this.categoryOptions().length <= CATEGORY_CHIPS_MAX);

  // 002 — Presentaciones: plegadas por defecto (un producto sin paquetes no pide nada nuevo).
  showPresentations = signal(false);
  // "unidades" se lee mejor que "und" dentro de una frase ("trae 6 unidades").
  unitWord(): string {
    const label = this.unitLabel();
    return label === 'und' ? 'unidades' : label;
  }
  // Atajos que todavía no están cargados (no ofrecer "Pack x6" dos veces).
  presentationPresets = computed(() => {
    const used = new Set(this.presentationRows().map(r => r.name.trim().toLowerCase()));
    return PRESENTATION_PRESETS.filter(p => !used.has(p.label.toLowerCase()));
  });
  presentationRows = signal<PresentationRow[]>([]);
  presentationErrors = signal<Map<number, PresentationErrors>>(new Map());
  private originalPresentations: ProductPresentation[] = [];
  private presentationSeq = 0;
  readonly presentationNameMax = PRESENTATION_NAME_MAX;

  // Aviso temprano de nombre repetido (el backend igual lo bloquea con 409).
  duplicateName = signal<string | null>(null);
  private nameCheck$ = new Subject<string>();

  // Id "vivo": arranca en productId() si es edición, y se completa al crear
  // (recién ahí existe un id real contra el cual subir imágenes).
  currentProductId = signal<string | null>(null);
  // Al editar: stock y costo promedio actuales (se cambian con movimientos, no aquí).
  currentStock = signal<number | null>(null);
  averageCost = signal<number | null>(null);
  // Al editar: 'add' suma lo que llegó (entrada), 'set' corrige al conteo real (ajuste). Se aplica al guardar.
  stockMode = signal<'none' | 'add' | 'set'>('none');

  // Empresas que solo compran y venden (sin producción) no manejan materia
  // prima/servicios/consumibles como productos propios — en alta se les
  // oculta todo salvo Terminado/Kit. En edición se muestran todos por si el
  // producto ya tenía otro tipo (ej. la empresa cambió de paquete después).
  productTypes = computed<{ value: ProductType; label: string }[]>(() => {
    if (this.currentProductId()) return PRODUCT_TYPES;
    const usesProduction = this.companyContext.company()?.settings.usesProduction === true;
    return usesProduction ? PRODUCT_TYPES : PRODUCT_TYPES.filter(t => t.value === 'Finished' || t.value === 'Kit');
  });

  loading = signal(true);
  submitting = signal(false);
  errorMessage = signal<string | null>(null);
  categoryOptions = signal<SelectOption[]>([]);
  unitOptions = signal<SelectOption[]>([]);

  images = signal<ProductImage[]>([]);
  imagesLoading = signal(false);
  uploading = signal(false);
  deletingImageId = signal<string | null>(null);
  settingPrimaryId = signal<string | null>(null);
  imageError = signal<string | null>(null);
  deleteImageTarget = signal<ProductImage | null>(null);
  dragging = signal(false);
  pending = signal<PendingImage[]>([]);
  // Foto pendiente elegida como principal (si es una ya subida, se marca al instante).
  pendingPrimary = signal<string | null>(null);
  private pendingSeq = 0;

  // Fotos ya subidas + pendientes, la principal primero.
  gallery = computed<GalleryItem[]>(() => {
    const items: GalleryItem[] = [
      ...this.images().map(i => ({ key: i.id, url: i.url, pending: false })),
      ...this.pending().map(p => ({ key: p.key, url: p.preview, pending: true })),
    ];
    const primary = this.primaryKey();
    return [...items.filter(i => i.key === primary), ...items.filter(i => i.key !== primary)];
  });

  primaryKey = computed<string | null>(() => {
    const chosen = this.pendingPrimary();
    if (chosen && this.pending().some(p => p.key === chosen)) return chosen;
    return this.images().find(i => i.isPrimary)?.id ?? this.images()[0]?.id ?? this.pending()[0]?.key ?? null;
  });

  // Mientras no toquen el campo Código a mano, se autocompleta a partir del
  // Nombre — solo en alta; en edición no tocamos el código de un producto ya creado.
  codeManuallyEdited = signal(false);

  // Producto destacado: no hay "desmarcar", solo "marcar" — al hacerlo, el
  // backend desmarca solo al anterior.
  isFeatured = signal(false);
  featureOnSave = signal(false);

  // Si la empresa no produce, lo normal al dar de alta es un producto
  // terminado que se compra y vende tal cual; si produce, lo normal es
  // materia prima que luego se transforma.
  private defaultProductType(): ProductType {
    return this.companyContext.company()?.settings.usesProduction === true ? 'RawMaterial' : 'Finished';
  }

  // La vida útil solo tiene sentido para lo que vence (fábricas de alimentos, etc.).
  private defaultShelfLife(): number | null {
    return this.companyContext.company()?.settings.usesProduction === true ? 12 : null;
  }

  form = this.fb.group({
    code: ['', Validators.required],
    name: ['', Validators.required],
    description: [''],
    productType: [this.defaultProductType(), Validators.required],
    categoryId: [''],
    unitOfMeasureId: [''],
    tracksStock: [true],
    hasVariants: [false],
    minimumStock: [0, [Validators.required, Validators.min(0)]],
    // Solo al crear: lo que ya tiene en mano. Se guarda como una entrada de stock (igual que la importación).
    initialStock: [null as number | null, Validators.min(0)],
    unitCost: [null as number | null, Validators.min(0)],
    salePrice: [null as number | null],
    discountPrice: [null as number | null],
    discountStartsAt: [''],
    discountEndsAt: [''],
    shelfLifeMonths: [this.defaultShelfLife() as number | null],
  });

  constructor() {
    this.destroyRef.onDestroy(() => this.pending().forEach(p => URL.revokeObjectURL(p.preview)));
  }

  ngOnInit(): void {
    this.currentProductId.set(this.productId());

    this.nameCheck$
      .pipe(
        debounceTime(400),
        distinctUntilChanged(),
        switchMap(name => (name.length < 2 ? of(null) : this.productsService.list(1, 20, { search: name }))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(result => {
        const typed = (this.form.controls.name.value ?? '').trim().toLowerCase();
        const match = result?.items.find(
          p => p.id !== this.currentProductId() && p.name.trim().toLowerCase() === typed,
        );
        this.duplicateName.set(match ? `${match.name} (${match.code})` : null);
      });

    this.form.controls.name.valueChanges.subscribe(name => {
      this.nameCheck$.next((name ?? '').trim());
      if (this.currentProductId() || this.codeManuallyEdited()) return;
      this.form.controls.code.setValue(generateProductCode(name ?? ''), { emitEvent: false });
    });

    forkJoin({
      categories: this.categoriesService.list(true, { isActive: true }),
      units: this.unitsService.list(1, UNITS_PAGE_SIZE, { isActive: true }),
    }).subscribe({
      next: ({ categories, units }) => {
        this.categoryOptions.set(flattenCategories(categories));
        this.unitsRaw = units.items.map(u => ({ id: u.id, code: u.code, name: u.name, abbreviation: u.abbreviation ?? null }));
        this.unitOptions.set(units.items.map(u => ({ id: u.id, label: `${u.name} (${u.abbreviation ?? u.code})` })));

        const id = this.currentProductId();
        if (id) {
          this.loadProduct(id);
        } else {
          this.loading.set(false);
        }
      },
      error: () => {
        this.errorMessage.set('No se pudieron cargar categorías/unidades.');
        this.loading.set(false);
      },
    });
  }

  private loadProduct(id: string) {
    this.productsService.get(id).subscribe({
      next: product => {
        this.form.patchValue({
          code: product.code,
          name: product.name,
          description: product.description ?? '',
          productType: product.productType,
          categoryId: product.categoryId ?? '',
          unitOfMeasureId: product.unitOfMeasureId ?? '',
          tracksStock: product.tracksStock,
          hasVariants: product.hasVariants,
          minimumStock: product.minimumStock,
          salePrice: product.salePrice,
          discountPrice: product.discountPrice,
          discountStartsAt: toDatetimeLocalInput(product.discountStartsAt),
          discountEndsAt: toDatetimeLocalInput(product.discountEndsAt),
          shelfLifeMonths: product.shelfLifeMonths,
        });
        this.isFeatured.set(product.isFeatured);
        this.currentStock.set(product.currentStock);
        this.averageCost.set(product.averageCost);
        this.attributes.set(
          Object.entries(product.attributes ?? {}).map(([key, value]) => ({
            id: ++this.attributeSeq,
            key,
            value: typeof value === 'string' ? value : JSON.stringify(value),
          })),
        );
        this.showDiscount.set(product.discountPrice !== null);
        this.showMore.set(
          product.hasVariants || (!this.isFactory() && (product.productType !== 'Finished' || !product.tracksStock)),
        );
        if (product.presentations) {
          this.setPresentations(product.presentations);
        } else {
          this.productsService.listPresentations(id).pipe(catchError(() => of([]))).subscribe(list => this.setPresentations(list));
        }
        this.loading.set(false);
        this.loadImages(id);
      },
      error: () => {
        this.errorMessage.set('No se pudo cargar el producto.');
        this.loading.set(false);
      },
    });
  }

  private loadImages(productId: string) {
    this.imagesLoading.set(true);
    this.productImagesService.list(productId).subscribe({
      next: images => {
        this.images.set(images);
        this.imagesLoading.set(false);
      },
      error: () => {
        this.imageError.set('No se pudieron cargar las imágenes.');
        this.imagesLoading.set(false);
      },
    });
  }

  // Precio con descuento → "−20 %" para que se vea cuánto se rebaja.
  discountLabel(): string | null {
    const price = Number(this.form.controls.salePrice.value);
    const discount = Number(this.form.controls.discountPrice.value);
    if (!price || !discount || discount >= price) return null;
    return `−${Math.round((1 - discount / price) * 100)} %`;
  }

  // Descuento con fecha "Hasta" ya pasada: sigue guardado pero no se aplica.
  discountEnded(): boolean {
    const end = this.form.controls.discountEndsAt.value;
    return !!end && new Date(end).getTime() < Date.now();
  }

  toggleDiscount() {
    if (this.showDiscount()) {
      this.form.patchValue({ discountPrice: null, discountStartsAt: '', discountEndsAt: '' });
    }
    this.showDiscount.update(v => !v);
  }

  addAttribute(key = '') {
    // Ya hay una fila de ese nombre sin valor: se usa esa en vez de sumar otra vacía.
    const empty = key && this.attributes().find(a => a.key.trim().toLowerCase() === key.toLowerCase() && !a.value.trim());
    if (empty) {
      document.getElementById(`attr-value-${empty.id}`)?.focus();
      return;
    }
    this.attributes.update(list => [...list, { id: ++this.attributeSeq, key, value: '' }]);
    // Foco en el campo recién agregado: el valor si ya trae nombre, si no el nombre.
    const id = this.attributeSeq;
    setTimeout(() => document.getElementById(`attr-${key ? 'value' : 'key'}-${id}`)?.focus());
  }

  updateAttribute(id: number, field: 'key' | 'value', event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.attributes.update(list => list.map(a => (a.id === id ? { ...a, [field]: value } : a)));
  }

  // Un <label for> no enfoca un div editable: se hace a mano.
  focusDescription() {
    document.getElementById('description')?.focus();
  }

  // Varias filas con el mismo nombre ("Talla" 7 y "Talla" 8) se guardan juntas: "Talla: 7, 8".
  // Para cada nombre repetido, la última fila muestra cómo va a quedar en la tienda.
  mergedAttributeHints = computed(() => {
    const merged = this.mergedAttributes();
    const hints = new Map<number, string>();
    for (const group of merged) {
      if (group.ids.length > 1 && group.value) hints.set(group.ids[group.ids.length - 1], `${group.key}: ${group.value}`);
    }
    return hints;
  });

  private mergedAttributes(): { key: string; value: string; ids: number[] }[] {
    const groups = new Map<string, { key: string; values: string[]; ids: number[] }>();
    for (const a of this.attributes()) {
      const key = a.key.trim();
      if (!key) continue;
      const id = key.toLowerCase();
      const group = groups.get(id) ?? { key, values: [], ids: [] };
      group.ids.push(a.id);
      const value = a.value.trim();
      if (value && !group.values.some(v => v.toLowerCase() === value.toLowerCase())) group.values.push(value);
      groups.set(id, group);
    }
    return [...groups.values()].map(g => ({ key: g.key, value: g.values.join(', '), ids: g.ids }));
  }

  removeAttribute(id: number) {
    this.attributes.update(list => list.filter(a => a.id !== id));
  }

  private attributesPayload(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const a of this.mergedAttributes()) {
      if (a.value) result[a.key] = a.value;
    }
    return result;
  }

  // "Unidades (por defecto)" de verdad: sin unidad, el producto no podría mover stock.
  private defaultUnitId(): string | null {
    const isUnit = (v: string | null) => ['und', 'unidad', 'unidades', 'u', 'un', 'pza', 'pieza'].includes((v ?? '').trim().toLowerCase());
    return this.unitsRaw.find(u => isUnit(u.abbreviation) || isUnit(u.code) || isUnit(u.name))?.id ?? null;
  }

  // Abreviatura de la unidad elegida (o "u") para mostrar junto a la cantidad.
  unitLabel(): string {
    const id = this.form.controls.unitOfMeasureId.value || this.defaultUnitId();
    const unit = this.unitsRaw.find(u => u.id === id);
    return unit?.abbreviation || unit?.code || 'u';
  }

  startStockEdit(mode: 'add' | 'set') {
    this.stockMode.set(mode);
    this.form.patchValue({ initialStock: mode === 'set' ? this.currentStock() : null, unitCost: null });
  }

  cancelStockEdit() {
    this.stockMode.set('none');
    this.form.patchValue({ initialStock: null, unitCost: null });
  }

  // "Quedarás con 12 und" / "Pasa de 5 a 7 und (+2)".
  stockPreview(): string | null {
    const raw = this.form.controls.initialStock.value;
    if (raw === null || (raw as unknown) === '') return null;
    const qty = Number(raw);
    const now = this.currentStock() ?? 0;
    const unit = this.unitLabel();
    if (this.stockMode() === 'add') return qty > 0 ? `Quedarás con ${now + qty} ${unit}.` : null;
    const diff = qty - now;
    if (diff === 0) return 'Es lo mismo que ya tienes.';
    return `Pasa de ${now} a ${qty} ${unit} (${diff > 0 ? '+' : ''}${diff}).`;
  }

  // Stock a la vista solo si el producto se cuenta y no va por variantes (cada variante tiene el suyo).
  asksStock(): boolean {
    return this.form.controls.tracksStock.value === true && this.form.controls.hasVariants.value !== true;
  }

  // "Ganas Bs 40.00 por unidad (40 %)" con el costo que puso (o el promedio, al editar).
  marginHint(): { text: string; loss: boolean } | null {
    const price = Number(this.form.controls.salePrice.value);
    const cost = this.currentProductId() ? Number(this.averageCost()) : Number(this.form.controls.unitCost.value);
    if (!price || !cost) return null;
    const gain = price - cost;
    if (gain < 0) return { text: `Vendes Bs ${(-gain).toFixed(2)} por debajo del costo.`, loss: true };
    return { text: `Ganas Bs ${gain.toFixed(2)} por unidad (${Math.round((gain / price) * 100)} %).`, loss: false };
  }

  // ── Presentaciones ────────────────────────────────────────────────
  private setPresentations(list: ProductPresentation[]) {
    const active = list.filter(p => p.isActive !== false).sort((a, b) => a.factor - b.factor);
    this.originalPresentations = active;
    this.presentationRows.set(
      active.map(p => ({
        key: ++this.presentationSeq,
        id: p.id,
        name: p.name,
        factor: String(p.factor),
        salePrice: p.salePrice != null ? String(p.salePrice) : '',
        barcode: p.barcode ?? '',
        isDefaultForPurchase: p.isDefaultForPurchase,
      })),
    );
    if (active.length) {
      this.showMore.set(true);
      this.showPresentations.set(true);
    }
  }

  togglePresentations() {
    const open = !this.showPresentations();
    this.showPresentations.set(open);
  }

  // Sin atajo: fila en blanco y foco en el nombre. Con atajo: nombre y cantidad ya puestos,
  // y el foco va a lo que falta (cuántas trae o el precio).
  addPresentation(preset?: PresentationPreset) {
    const factor = preset?.factor != null ? String(preset.factor) : '';
    this.presentationRows.update(list => [
      ...list,
      {
        key: ++this.presentationSeq, id: null,
        name: preset?.label ?? '', factor, salePrice: '', barcode: '', isDefaultForPurchase: false,
        autoBase: preset?.base ?? null,
      },
    ]);
    const key = this.presentationSeq;
    const target = !preset ? 'name' : factor ? 'price' : 'factor';
    setTimeout(() => document.getElementById(`presentation-${target}-${key}`)?.focus());
  }

  openBarcode(key: number) {
    this.presentationRows.update(list => list.map(r => (r.key === key ? { ...r, barcodeOpen: true } : r)));
    setTimeout(() => document.getElementById(`presentation-barcode-${key}`)?.focus());
  }

  // Un solo mensaje por fila (nombre, cantidad o precio), debajo de la fila.
  presentationRowError(key: number): string | null {
    const e = this.presentationErrors().get(key);
    return e?.name ?? e?.factor ?? e?.salePrice ?? null;
  }

  removePresentation(key: number) {
    this.presentationRows.update(list => list.filter(r => r.key !== key));
    this.presentationErrors.update(map => {
      const next = new Map(map);
      next.delete(key);
      return next;
    });
  }

  updatePresentation(key: number, field: PresentationField, event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.presentationRows.update(list => list.map(r => {
      if (r.key !== key) return r;
      if (field === 'name') return { ...r, name: value, autoBase: null };
      if (field === 'factor' && r.autoBase) {
        const n = parseDecimal(value);
        return { ...r, factor: value, name: n && n > 1 ? `${r.autoBase} x${value.trim()}` : r.autoBase };
      }
      return { ...r, [field]: value };
    }));
    // El error de esa celda se limpia al corregir (se vuelve a validar al guardar).
    const errors = this.presentationErrors().get(key);
    if (errors && field in errors) {
      this.presentationErrors.update(map => {
        const next = new Map(map);
        const rest = { ...errors };
        delete rest[field as keyof PresentationErrors];
        next.set(key, rest);
        return next;
      });
    }
  }

  // "Se compra así": una sola presentación (o ninguna = se compra por unidad).
  setDefaultPurchase(key: number | null) {
    this.presentationRows.update(list => list.map(r => ({ ...r, isDefaultForPurchase: r.key === key })));
  }

  noDefaultPurchase(): boolean {
    return !this.presentationRows().some(r => r.isDefaultForPurchase);
  }

  // "Por unidad: Bs 9,00 (ahorro 10 % vs. unidad)".
  presentationHint(row: PresentationRow): { text: string; tone: 'sub' | 'success' | 'warning' } | null {
    const factor = parseDecimal(row.factor);
    if (row.salePrice.trim() === '') {
      return factor && factor > 1 ? { text: 'Sin precio de venta: solo se compra así.', tone: 'sub' } : null;
    }
    const price = parseDecimal(row.salePrice);
    if (price == null || !factor || factor <= 1) return null;
    const perUnit = price / factor;
    const base = `Por unidad: ${formatMoney(perUnit)}`;
    const unitPrice = Number(this.form.controls.salePrice.value);
    if (!unitPrice) return { text: base, tone: 'sub' };
    const pct = Math.round((1 - perUnit / unitPrice) * 100);
    if (pct > 0) return { text: `${base} (ahorro ${pct} % vs. unidad)`, tone: 'success' };
    if (pct < 0) return { text: `${base} (${-pct} % más caro que la unidad)`, tone: 'warning' };
    return { text: `${base} (igual que la unidad)`, tone: 'sub' };
  }

  presentationError(key: number, field: keyof PresentationErrors): string | null {
    return this.presentationErrors().get(key)?.[field] ?? null;
  }

  // Filas totalmente vacías no cuentan (abrió la sección y no cargó nada).
  private filledPresentationRows(): PresentationRow[] {
    return this.presentationRows().filter(r => r.name.trim() || r.factor.trim() || r.salePrice.trim() || r.barcode.trim());
  }

  private validatePresentations(): boolean {
    if (this.form.controls.hasVariants.value) return true;
    const errors = new Map<number, PresentationErrors>();
    const seen = new Set<string>();
    for (const row of this.filledPresentationRows()) {
      const e: PresentationErrors = {};
      const name = row.name.trim();
      if (!name) e.name = 'Ponle un nombre, ej. Paquete x6.';
      else if (name.length > PRESENTATION_NAME_MAX) e.name = `Máximo ${PRESENTATION_NAME_MAX} caracteres.`;
      else if (seen.has(name.toLowerCase())) e.name = 'Ya hay otra con este nombre.';
      seen.add(name.toLowerCase());
      const factor = parseDecimal(row.factor);
      if (factor == null || factor <= 1) e.factor = 'Debe traer más de 1 unidad.';
      if (row.salePrice.trim() !== '') {
        const price = parseDecimal(row.salePrice);
        if (price == null || price < 0) e.salePrice = 'Precio no válido.';
      }
      if (Object.keys(e).length) errors.set(row.key, e);
    }
    this.presentationErrors.set(errors);
    if (errors.size) {
      this.showMore.set(true);
      this.showPresentations.set(true);
    }
    return errors.size === 0;
  }

  private presentationPayload(row: PresentationRow): SavePresentationRequest {
    const price = row.salePrice.trim() === '' ? null : parseDecimal(row.salePrice);
    return {
      name: row.name.trim(),
      factor: parseDecimal(row.factor)!,
      salePrice: price == null ? null : Math.round(price * 100) / 100,
      barcode: row.barcode.trim() || null,
      isDefaultForPurchase: row.isDefaultForPurchase,
      // El backend ordena por sortOrder: el orden de las filas del formulario.
      sortOrder: Math.max(0, this.presentationRows().findIndex(r => r.key === row.key)),
      isActive: true,
    };
  }

  // Después de guardar el producto: crea las nuevas, actualiza las cambiadas y borra las quitadas.
  // Primero se quita la marca "Se compra así" de las que la pierden, para no tener dos a la vez.
  private savePresentations(productId: string): Observable<unknown> {
    if (this.form.controls.hasVariants.value) return of(null);
    const rows = this.filledPresentationRows();
    const keptIds = new Set(rows.filter(r => r.id).map(r => r.id!));
    const original = new Map(this.originalPresentations.map(p => [p.id, p]));
    const ops: Observable<unknown>[] = [];

    for (const p of this.originalPresentations) {
      if (!keptIds.has(p.id)) ops.push(this.productsService.deletePresentation(productId, p.id));
    }
    const changed = (row: PresentationRow) => {
      const before = original.get(row.id!);
      const next = this.presentationPayload(row);
      return !before || before.name !== next.name || before.factor !== next.factor || before.salePrice !== next.salePrice
        || (before.barcode ?? null) !== next.barcode || before.isDefaultForPurchase !== next.isDefaultForPurchase;
    };
    const updates = rows.filter(r => r.id && changed(r));
    // Las que dejan de ser "Se compra así" van antes que la que la gana.
    updates.sort((a, b) => Number(a.isDefaultForPurchase) - Number(b.isDefaultForPurchase));
    for (const row of updates) ops.push(this.productsService.updatePresentation(productId, row.id!, this.presentationPayload(row)));
    for (const row of rows.filter(r => !r.id)) ops.push(this.productsService.createPresentation(productId, this.presentationPayload(row)));

    if (!ops.length) return of(null);
    return concat(...ops).pipe(toArray());
  }

  pickCategory(id: string) {
    this.form.controls.categoryId.setValue(this.form.controls.categoryId.value === id ? '' : id);
  }

  onFileInput(event: Event) {
    const input = event.target as HTMLInputElement;
    this.addFiles(Array.from(input.files ?? []));
    input.value = '';
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(false);
    this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  onDragOver(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(true);
  }

  private addFiles(files: File[]) {
    this.imageError.set(null);
    const room = MAX_PHOTOS - this.gallery().length;
    const accepted: PendingImage[] = [];

    for (const file of files) {
      if (!ALLOWED_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_IMAGE_TYPES)[number])) {
        this.imageError.set('Usa fotos JPG, PNG o WebP.');
        continue;
      }
      if (file.size > MAX_IMAGE_SIZE_BYTES) {
        this.imageError.set(`«${file.name}» pesa más de 5 MB. Prueba con una más liviana.`);
        continue;
      }
      if (accepted.length >= room) {
        this.imageError.set(`Hasta ${MAX_PHOTOS} fotos por producto.`);
        break;
      }
      accepted.push({ key: `pending-${++this.pendingSeq}`, file, preview: URL.createObjectURL(file) });
    }

    if (accepted.length) this.pending.update(list => [...list, ...accepted]);
  }

  // Principal: si la foto ya está subida (edición) se marca al instante; si es
  // pendiente, se sube como principal al guardar.
  makePrimary(item: GalleryItem) {
    if (item.key === this.primaryKey()) return;
    if (item.pending) {
      this.pendingPrimary.set(item.key);
      return;
    }
    const id = this.currentProductId();
    if (!id) return;
    this.pendingPrimary.set(null);
    this.settingPrimaryId.set(item.key);
    this.productImagesService.setPrimary(id, item.key).subscribe({
      next: () => {
        this.settingPrimaryId.set(null);
        this.images.update(list => list.map(i => ({ ...i, isPrimary: i.id === item.key })));
      },
      error: (err: HttpErrorResponse) => {
        this.settingPrimaryId.set(null);
        this.toast.error(this.mapError(err));
      },
    });
  }

  removeItem(item: GalleryItem) {
    if (item.pending) {
      const target = this.pending().find(p => p.key === item.key);
      if (target) URL.revokeObjectURL(target.preview);
      this.pending.update(list => list.filter(p => p.key !== item.key));
      if (this.pendingPrimary() === item.key) this.pendingPrimary.set(null);
      return;
    }
    const image = this.images().find(i => i.id === item.key);
    if (image) this.deleteImageTarget.set(image);
  }

  // Sube las fotos pendientes en orden; la principal va marcada como tal.
  private uploadPending(productId: string): Observable<unknown> {
    const list = this.pending();
    if (!list.length) return of(null);
    const primary = this.primaryKey();
    const base = this.images().length;
    return concat(
      ...list.map((p, i) => this.productImagesService.upload(productId, p.file, p.key === primary, base + i)),
    ).pipe(toArray());
  }

  askDeleteImage(image: ProductImage) {
    this.deleteImageTarget.set(image);
  }

  closeDeleteImageConfirm() {
    if (this.deletingImageId()) return;
    this.deleteImageTarget.set(null);
  }

  confirmDeleteImage() {
    const image = this.deleteImageTarget();
    const id = this.currentProductId();
    if (!image || !id) return;

    this.deletingImageId.set(image.id);
    this.productImagesService.delete(id, image.id).subscribe({
      next: () => {
        this.deletingImageId.set(null);
        this.deleteImageTarget.set(null);
        this.images.update(list => list.filter(i => i.id !== image.id));
        // Si era la principal, el backend no elige otra: se marca la siguiente.
        if (image.isPrimary && this.images().length) this.makePrimary({ key: this.images()[0].id, url: '', pending: false });
      },
      error: (err: HttpErrorResponse) => {
        this.deletingImageId.set(null);
        this.toast.error(this.mapError(err));
      },
    });
  }

  // Guarda los datos, después sube las fotos nuevas y, si se pidió, lo destaca.
  submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      if (this.form.controls.code.invalid) this.editingCode.set(true);
      if (this.form.controls.minimumStock.invalid || this.form.controls.productType.invalid) this.showMore.set(true);
      return;
    }

    if (!this.validatePresentations()) {
      this.errorMessage.set('Revisa las presentaciones marcadas en rojo.');
      return;
    }

    const value = this.form.getRawValue();

    const discountStartsAt = fromDatetimeLocalInput(value.discountStartsAt ?? '');
    const discountEndsAt = fromDatetimeLocalInput(value.discountEndsAt ?? '');
    if (discountStartsAt && discountEndsAt && discountEndsAt <= discountStartsAt) {
      this.errorMessage.set('El fin del descuento tiene que ser después del inicio.');
      return;
    }

    this.errorMessage.set(null);
    this.submitting.set(true);

    const basePayload = {
      code: value.code!,
      name: value.name!,
      description: value.description || null,
      productType: value.productType!,
      categoryId: value.categoryId || null,
      unitOfMeasureId: value.unitOfMeasureId || this.defaultUnitId(),
      tracksStock: value.tracksStock!,
      hasVariants: value.hasVariants!,
      minimumStock: value.minimumStock!,
      salePrice: value.salePrice,
      discountPrice: value.discountPrice,
      discountStartsAt,
      discountEndsAt,
      shelfLifeMonths: value.shelfLifeMonths,
      attributes: this.attributesPayload(),
    };

    const id = this.currentProductId();
    const request = id ? this.productsService.update(id, basePayload) : this.productsService.create(basePayload);
    // Movimiento de stock que acompaña al guardado: entrada al crear o al "Agregar", ajuste al "Corregir".
    const qty = Number(value.initialStock) || 0;
    const hasQty = value.initialStock !== null && (value.initialStock as unknown) !== '';
    const mode = id ? this.stockMode() : 'add';
    const stockOp: 'in' | 'set' | null = !this.asksStock() ? null
      : mode === 'add' && qty > 0 ? 'in'
      : mode === 'set' && hasQty && qty !== this.currentStock() ? 'set'
      : null;
    let stockFailed = false;
    let presentationsError: string | null = null;

    let savedProduct: Product | null = null;

    request
      .pipe(
        switchMap(product => {
          savedProduct = product;
          // Si después falla una foto, el reintento actualiza en vez de crear otro (y no repite el stock).
          this.currentProductId.set(product.id);
          if (!stockOp) return of(null);
          // El movimiento exige unidad (el producto no): sin unidad no se puede mover stock.
          const unitOfMeasureId = product.unitOfMeasureId ?? basePayload.unitOfMeasureId;
          if (!unitOfMeasureId) { stockFailed = true; return of(null); }
          const common = { date: localToday(this.companyContext.timeZone()), warehouseId: null, productId: product.id, variantId: null, unitOfMeasureId };
          const op$ = stockOp === 'in'
            ? this.movementsService.create({
                ...common, movementType: 'In', quantity: qty, unitCost: value.unitCost ?? null,
                lotOrSerial: null, supplierId: null, notes: id ? 'Entrada desde la ficha del producto' : 'Stock inicial',
              })
            : this.movementsService.adjust({ ...common, newStock: qty, notes: 'Corrección desde la ficha del producto' });
          return op$.pipe(
            // Ya aplicado: un reintento (p. ej. por una foto) no lo repite.
            map(() => {
              this.currentStock.set(stockOp === 'in' ? (this.currentStock() ?? 0) + qty : qty);
              this.stockMode.set('none');
              this.form.patchValue({ initialStock: null, unitCost: null });
              return null;
            }),
            catchError(() => { stockFailed = true; return of(null); }),
          );
        }),
        switchMap(() =>
          this.savePresentations(savedProduct!.id).pipe(
            catchError((err: HttpErrorResponse) => {
              presentationsError = this.mapError(err);
              return of(null);
            }),
          ),
        ),
        switchMap(() => this.uploadPending(savedProduct!.id)),
        switchMap(() =>
          this.featureOnSave() && !this.isFeatured() ? this.productsService.feature(savedProduct!.id) : of(null),
        ),
        last(),
        map(() => savedProduct!),
      )
      .subscribe({
        next: product => {
          this.submitting.set(false);
          if (presentationsError) {
            // El producto quedó guardado: se recargan las presentaciones para ver cuáles entraron.
            this.productsService.listPresentations(product.id).pipe(catchError(() => of([]))).subscribe(list => this.setPresentations(list));
            this.errorMessage.set(`El producto se guardó, pero no todas las presentaciones: ${presentationsError}`);
            this.saved.emit(product);
            return;
          }
          if (stockFailed) this.toast.error('El producto se guardó, pero no se pudo actualizar el stock. Revisa que tenga unidad (Más opciones → Se cuenta en) o hazlo desde Movimientos.');
          this.saved.emit(product);
          this.close.emit();
        },
        error: (err: HttpErrorResponse) => {
          this.submitting.set(false);
          if (savedProduct) {
            // Los datos quedaron guardados; recargar fotos para ver cuáles subieron.
            this.pending().forEach(p => URL.revokeObjectURL(p.preview));
            this.pending.set([]);
            this.loadImages(savedProduct.id);
            // Las presentaciones ya se crearon: recargarlas con su id para que un segundo "Guardar" no las cree de nuevo.
            this.productsService.listPresentations(savedProduct.id).pipe(catchError(() => of([]))).subscribe(list => this.setPresentations(list));
            this.errorMessage.set(`El producto se guardó, pero una foto no se pudo subir: ${this.mapError(err)}`);
          } else {
            this.errorMessage.set(this.mapError(err));
          }
        },
      });
  }

  private mapError(err: HttpErrorResponse): string {
    if (typeof err.error?.error === 'string') {
      return err.error.error;
    }
    return 'Ocurrió un error al guardar. Intenta nuevamente.';
  }
}
