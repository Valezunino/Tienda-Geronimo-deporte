import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { StoreProduct, StoreService, Variant } from './store.service';
import { DEMO_INSTALLMENT_PLANS, InstallmentPlan, installmentQuote } from './installments';
import { AdminPanel } from './admin-panel';

type Category = 'Todo' | 'Hombre' | 'Mujer' | 'Calzado' | 'Accesorios' | 'Ofertas';
type Delivery = 'retiro' | 'coordinar';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule, AdminPanel],
  templateUrl: './app.html'
})
export class App {
  readonly isAdminRoute = location.pathname.startsWith('/admin');
  readonly store = inject(StoreService);
  readonly categories: Category[] = ['Todo', 'Hombre', 'Mujer', 'Calzado', 'Accesorios', 'Ofertas'];
  readonly filter = signal<Category>('Todo');
  readonly query = signal('');
  readonly visibleCount = signal(12);
  readonly mobileMenu = signal(false);
  readonly cartOpen = signal(false);
  readonly checkoutOpen = signal(false);
  readonly checkoutStep = signal(1);
  readonly productOpen = signal<StoreProduct | null>(null);
  readonly selectedColor = signal('');
  readonly selectedSize = signal('');
  readonly imageIndex = signal(0);
  readonly demoNotice = signal(false);
  readonly error = signal('');
  readonly paymentMethod = signal<'credito' | 'debito'>('credito');
  /** Todos estos porcentajes son DEMO y no representan planes de Payway. */
  readonly installmentPlans = DEMO_INSTALLMENT_PLANS;
  readonly selectedInstallments = signal(3);
  readonly productInstallmentCount = signal(3);
  readonly productInstallmentsOpen = signal(false);
  readonly availableInstallmentPlans = computed(() => this.paymentMethod() === 'credito' ? this.installmentPlans : [this.installmentPlans[0]]);
  readonly installmentSelection = computed(() => this.installmentPlans.find(p => p.count === this.selectedInstallments()) || this.installmentPlans[0]);
  readonly checkoutInstallments = computed(() => installmentQuote(this.store.subtotal(), this.paymentMethod() === 'debito' ? this.installmentPlans[0] : this.installmentSelection()));
  readonly productUnitPrice = computed(() => {
    const variant = this.selectedVariant();
    if (!variant) return 0;
    return variant.offer > 0 ? variant.offer : variant.price;
  });
  readonly productInstallmentPlan = computed(() => this.installmentPlans.find(p => p.count === this.productInstallmentCount()) || this.installmentPlans[0]);
  readonly productInstallments = computed(() => installmentQuote(this.productUnitPrice(), this.productInstallmentPlan()));
  quoteFor(total: number, plan: InstallmentPlan) { return installmentQuote(total, plan); }
  setPaymentMethod(method: 'credito' | 'debito'): void {
    this.paymentMethod.set(method);
    this.selectedInstallments.set(method === 'debito' ? 1 : 3);
    this.demoNotice.set(false);
  }
  selectInstallments(count: number): void {
    if (this.paymentMethod() === 'debito') return;
    if (this.installmentPlans.some(p => p.count === count)) {
      this.selectedInstallments.set(count);
      this.demoNotice.set(false);
    }
  }
  buyer = { name: '', email: '', phone: '', address: '', city: '', zip: '' };
  readonly delivery = signal<Delivery>('retiro');
  readonly filteredProducts = computed(() => {
    const selected = this.filter();
    const query = this.store.normalized(this.query().trim());
    return this.store.products().filter(product => {
      const categoryText = this.store.normalized(product.category);
      const catalogText = this.store.normalized([product.name, product.description, product.category,
        ...product.variants.map(v => [v.color, v.size, v.modelCode].join(' '))].join(' '));
      const matchingCategory = selected === 'Todo'
        || (selected === 'Ofertas' && product.variants.some(v => v.offer > 0))
        || (selected === 'Hombre' && categoryText.includes('hombre'))
        || (selected === 'Mujer' && categoryText.includes('mujer'))
        || (selected === 'Calzado' && /(calzado|zapatilla|botin|botín|tenis)/i.test(product.category + ' ' + product.name + ' ' + product.description))
        || (selected === 'Accesorios' && /(accesorios|mochila|bolso|gorra|media)/i.test(product.category + ' ' + product.name + ' ' + product.description));
      return matchingCategory && (!query || catalogText.includes(query));
    });
  });
  readonly selectedVariant = computed<Variant | null>(() => {
    const product = this.productOpen();
    if (!product) return null;
    const variants = product.variants.filter(v => !this.selectedColor() || v.color === this.selectedColor());
    return variants.find(v => v.size === this.selectedSize() && v.stock > 0)
      || variants.find(v => v.size === this.selectedSize())
      || variants.find(v => v.stock > 0)
      || variants[0] || null;
  });
  readonly productImages = computed(() => {
    const product = this.productOpen();
    if (!product) return [];
    const relevant = product.variants.find(v => v.color === this.selectedColor() && v.gallery.length)
      || product.variants.find(v => v.color === this.selectedColor()) || product.variants[0];
    return relevant?.gallery?.length ? relevant.gallery : relevant?.image ? [relevant.image] : [];
  });
  readonly currentImage = computed(() => this.productImages()[this.imageIndex()] || this.productOpen()?.image || '');
  readonly checkoutProgress = computed(() => this.checkoutStep() === 1 ? 'Datos y entrega' : this.checkoutStep() === 2 ? 'Medio de pago' : 'Vista previa');

  selectCategory(category: Category): void {
    this.filter.set(category);
    this.visibleCount.set(12);
    this.mobileMenu.set(false);
    this.scrollToCatalog();
  }
  scrollToCatalog(): void {
    setTimeout(() => document.getElementById('coleccion')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }
  onSearch(term: string): void {
    this.query.set(term);
    this.visibleCount.set(12);
  }
  openProduct(product: StoreProduct): void {
    this.productOpen.set(product);
    const preferred = product.variants.find(v => v.stock > 0) || product.variants[0];
    this.selectedColor.set(preferred?.color || product.colors[0] || '');
    this.selectedSize.set(preferred?.size || '');
    this.imageIndex.set(0);
    this.productInstallmentsOpen.set(false);
    this.productInstallmentCount.set(3);
    this.mobileMenu.set(false);
  }
  changeColor(color: string): void {
    this.selectedColor.set(color);
    const product = this.productOpen();
    const options = product?.variants.filter(v => v.color === color) || [];
    const first = options.find(v => v.stock > 0) || options[0];
    this.selectedSize.set(first?.size || '');
    this.imageIndex.set(0);
  }
  changeSize(size: string): void { this.selectedSize.set(size); }
  variantsForColor(): Variant[] {
    const product = this.productOpen();
    return product?.variants.filter(v => !this.selectedColor() || v.color === this.selectedColor()) || [];
  }
  stepImage(delta: number): void {
    const len = this.productImages().length;
    if (len) this.imageIndex.set((this.imageIndex() + delta + len) % len);
  }
  addSelected(): void {
    const variant = this.selectedVariant();
    if (!variant) return;
    if (this.store.add(variant)) {
      this.productOpen.set(null);
      this.cartOpen.set(true);
    }
  }
  buyFromCard(product: StoreProduct): void { this.openProduct(product); }
  openCart(): void { this.productOpen.set(null); this.checkoutOpen.set(false); this.cartOpen.set(true); }
  closeCart(): void { this.cartOpen.set(false); }
  openCheckout(): void {
    if (!this.store.cartItems().length) { this.store.notify('Tu carrito está vacío.'); return; }
    if (this.store.cartItems().some(item => item.qty > item.variant.stock)) {
      this.store.notify('Revisá el stock antes de continuar.'); return;
    }
    this.cartOpen.set(false);
    this.checkoutOpen.set(true);
    this.checkoutStep.set(1);
    this.error.set('');
    this.demoNotice.set(false);
    this.paymentMethod.set('credito');
    this.selectedInstallments.set(3);
  }
  closeCheckout(): void { this.checkoutOpen.set(false); this.demoNotice.set(false); }
  goBackToCart(): void { this.checkoutOpen.set(false); this.cartOpen.set(true); this.checkoutStep.set(1); }
  nextCheckoutStep(): void {
    const b = this.buyer;
    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email.trim());
    if (b.name.trim().length < 3 || !validEmail || b.phone.replace(/\D/g, '').length < 8) {
      this.error.set('Completá tu nombre, un correo válido y un WhatsApp con código de área.');
      return;
    }
    if (this.delivery() === 'coordinar' && (!b.address.trim() || !b.city.trim())) {
      this.error.set('Completá tu dirección y localidad para coordinar el envío.');
      return;
    }
    this.error.set('');
    this.checkoutStep.set(2);
  }
  previewPayment(): void {
    this.error.set('');
    this.demoNotice.set(true);
  }
  closeAll(): void {
    this.cartOpen.set(false);
    this.checkoutOpen.set(false);
    this.productOpen.set(null);
    this.mobileMenu.set(false);
  }
  hasFavorite(key: string): boolean { return this.store.favorites().includes(key); }
  currency(value: number): string { return this.store.format(value); }
  productPrice(product: StoreProduct): number {
    const cheapest = product.variants.filter(v => v.stock > 0).map(v => v.offer > 0 ? v.offer : v.price);
    return cheapest.length ? Math.min(...cheapest) : (product.offer > 0 ? product.offer : product.price);
  }
}