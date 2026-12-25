import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';

export interface CatalogRecord {
  id: string | number;
  name: string;
  model_code?: string;
  category?: string;
  description?: string;
  sizes?: string;
  colors?: string;
  price: number | string;
  offer_price?: number | string | null;
  stock: number | string;
  image?: string | null;
  images?: string[];
  active?: boolean;
}
export interface Variant {
  id: number;
  name: string;
  modelCode: string;
  category: string;
  description: string;
  size: string;
  color: string;
  price: number;
  offer: number;
  stock: number;
  image: string;
  gallery: string[];
}
export interface StoreProduct {
  key: string;
  name: string;
  category: string;
  description: string;
  price: number;
  offer: number;
  image: string;
  variants: Variant[];
  gallery: string[];
  colors: string[];
  available: boolean;
}
export interface CartLine { id: number; qty: number; }
export interface CartDisplay { variant: Variant; qty: number; total: number; product: StoreProduct; }

function picture(input: string | null | undefined): string {
  if (!input) return '';
  const value = input.trim();
  if (/^https:\/\//i.test(value)) return value;
  // Rutas propias (/api/product-image...) se cargan del mismo dominio de la tienda.
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  return '';
}
function moneyNum(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}
function normalize(value: string): string {
  return value.toLocaleLowerCase('es-AR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

@Injectable({ providedIn: 'root' })
export class StoreService {
  private http = inject(HttpClient);
  readonly records = signal<Variant[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly cart = signal<CartLine[]>(this.readSavedCart());
  readonly favorites = signal<string[]>([]);
  readonly toast = signal('');
  private toastTimer?: ReturnType<typeof setTimeout>;
  readonly products = computed<StoreProduct[]>(() => {
    const groups = new Map<string, Variant[]>();
    for (const row of this.records()) {
      // Un modelo puede tener descripciones ligeramente distintas por talle o color.
      // No fragmentar la ficha del modelo por esas diferencias o se ocultan sus colores.
      const key = [row.modelCode || (row.name + ' ' + row.description), row.name, row.category].join('|').toLocaleLowerCase();
      const existing = groups.get(key);
      if (existing) existing.push(row);
      else groups.set(key, [row]);
    }
    return [...groups.entries()].map(([key, variants]) => {
      const first = variants[0];
      const ordered = [...variants].sort((a, b) => b.stock - a.stock);
      const image = ordered.find(v => v.image)?.image || first.image;
      const gallery = ordered.find(v => v.gallery.length)?.gallery ?? [];
      return {
        key, name: first.name, category: first.category, description: first.description,
        price: first.price, offer: first.offer, image, variants, gallery,
        colors: [...new Map(variants.filter(v => v.color.trim()).map(v => [normalize(v.color.trim()),v.color.trim()])).values()],
        available: variants.some(v => v.stock > 0),
      };
    });
  });
  readonly cartItems = computed<CartDisplay[]>(() => {
    const products = this.products();
    return this.cart().flatMap(item => {
      for (const p of products) {
        const variant = p.variants.find(v => v.id === item.id);
        if (variant) return [{ product: p, variant, qty: item.qty, total: (variant.offer > 0 ? variant.offer : variant.price) * item.qty }];
      }
      return [];
    });
  });
  readonly cartCount = computed(() => this.cart().reduce((sum, item) => sum + item.qty, 0));
  readonly subtotal = computed(() => this.cartItems().reduce((sum, line) => sum + line.total, 0));
  readonly searchCount = computed(() => this.products().length);

  constructor() {
    effect(() => {
      const cart = this.cart();
      try { localStorage.setItem('geronimo-angular-cart', JSON.stringify(cart)); } catch {}
    });
    this.refresh();
  }
  refresh(): void {
    this.loading.set(true);
    this.error.set('');
    this.http.get<{ products: CatalogRecord[] }>('/api/products').subscribe({
      next: response => {
        const rows = Array.isArray(response?.products) ? response.products : [];
        this.records.set(rows.filter(r => r && r.id && r.name && moneyNum(r.price) > 0).map(row => {
          const gallery = (Array.isArray(row.images) ? row.images : [])
            .map(image => picture(image)).filter((value): value is string => Boolean(value));
          const main = picture(row.image) || gallery[0] || '';
          return {
            id: Number(row.id), name: String(row.name || ''),
            modelCode: String(row.model_code || ''), category: String(row.category || 'Indumentaria'),
            description: String(row.description || ''), size: String(row.sizes || ''),
            color: String(row.colors || ''), price: moneyNum(row.price),
            offer: moneyNum(row.offer_price), stock: Math.max(0, moneyNum(row.stock)),
            image: main, gallery: gallery.length ? gallery : main ? [main] : []
          };
        }));
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('No pudimos cargar el catálogo. Probá nuevamente.');
      },
    });
  }
  normalized(value: string): string { return normalize(value); }
  format(value: number): string {
    return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 2 }).format(value);
  }
  add(variant: Variant, quantity = 1): boolean {
    const existing = this.cart().find(item => item.id === variant.id);
    const next = (existing?.qty || 0) + quantity;
    if (variant.stock < next || next < 1) {
      this.notify('No hay stock suficiente para este talle.');
      return false;
    }
    this.cart.update(lines => existing
      ? lines.map(line => line.id === variant.id ? { ...line, qty: next } : line)
      : [...lines, { id: variant.id, qty: quantity }]);
    return true;
  }
  change(id: number, delta: number): void {
    const item = this.cart().find(i => i.id === id);
    if (!item) return;
    const next = item.qty + delta;
    if (next <= 0) { this.remove(id); return; }
    const variant = this.records().find(v => v.id === id);
    if (!variant || next > variant.stock) { this.notify('Llegaste al stock disponible.'); return; }
    this.cart.update(lines => lines.map(i => i.id === id ? { ...i, qty: next } : i));
  }
  remove(id: number): void { this.cart.update(lines => lines.filter(i => i.id !== id)); }
  clear(): void { this.cart.set([]); }
  toggleFavorite(key: string): void {
    this.favorites.update(keys => keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]);
  }
  notify(message: string): void {
    if(this.toastTimer)clearTimeout(this.toastTimer);
    this.toast.set(message);
    this.toastTimer=setTimeout(()=>this.toast.set(''),3200);
  }
  private readSavedCart(): CartLine[] {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('geronimo-angular-cart') || localStorage.getItem('gd-cart') || '[]');
      if (!Array.isArray(saved)) return [];
      return saved.filter((x): x is CartLine => typeof x === 'object' && x !== null &&
        Number.isSafeInteger(x.id) && Number.isInteger(x.qty) && x.qty > 0 && x.qty <= 10)
        .slice(0, 20);
    } catch { return []; }
  }
}