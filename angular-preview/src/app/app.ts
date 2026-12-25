import { CommonModule } from '@angular/common';
import { Component, HostListener, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { StoreProduct, StoreService, Variant } from './store.service';
import { AdminPanel } from './admin-panel';

type Category = 'Todo' | 'Hombre' | 'Mujer' | 'Calzado' | 'Accesorios' | 'Ofertas';
type Delivery = 'retiro' | 'coordinar';
type GallerySlide = {url:string;color:string};
type ThreeFinancing = {available:boolean;percentage:number|null;tea:number|null;cft:number|null};
type ThreeQuote = {enabled:boolean;percentage:number|null};

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule, AdminPanel],
  templateUrl: './app.html'
})
export class App {
  readonly isAdminRoute = location.pathname.startsWith('/admin');
  readonly store = inject(StoreService);
  private readonly http = inject(HttpClient);
  readonly paymentEnabled = signal(false);
  readonly pilotThree = signal(false);
  readonly publicThree = signal(false);
  readonly canCheckoutThree = computed(() => this.paymentEnabled() && (this.threeFinancing().available || ((this.pilotThree() || this.publicThree()) && this.threeQuote().enabled)));
  readonly threeFinancing = signal<ThreeFinancing>({available:false,percentage:null,tea:null,cft:null});
  readonly threeQuote = signal<ThreeQuote>({enabled:false,percentage:null});
  readonly canShowThree = computed(() => this.threeFinancing().available || this.threeQuote().enabled);
  readonly checkoutInstallments = signal<1|3>(1);
  readonly directThreeCheckout = signal(false);
  private threeRate():number|null {
    const approved=this.threeFinancing();
    if(approved.available && approved.percentage!==null)return approved.percentage;
    const quote=this.threeQuote();
    return quote.enabled?quote.percentage:null;
  }
  // Valor real de la alternativa "3 cuotas", independiente de cuál está seleccionada.
  // Aplica el recargo configurado a cada variante; el backend utiliza el mismo redondeo.
  readonly threeCheckoutTotal = computed<number|null>(() => {
    const rate=this.threeRate();
    if(rate===null)return null;
    const cents=this.store.cartItems().reduce((sum,line)=>{
      const cashCents=Math.round((line.variant.offer>0?line.variant.offer:line.variant.price)*100);
      return sum+Math.round(cashCents*(100+rate)/100)*line.qty;
    },0);
    return cents/100;
  });
  // Solo el resumen del pedido refleja la modalidad elegida.
  readonly checkoutAmount = computed(() =>
    this.checkoutInstallments()===3 ? (this.threeCheckoutTotal()??this.store.subtotal()) : this.store.subtotal()
  );
  selectCheckoutInstallments(count:1|3):void {
    if(count===3&&(this.directThreeCheckout()?!this.canCheckoutThree():!this.canShowThree()))return;
    this.checkoutInstallments.set(count);
  }
  threeTotal(price:number):number|null {
    const rate=this.threeRate();
    if(rate===null)return null;
    return Math.round(Math.round(price*100)*(100+rate)/100)/100;
  }
  threePayment(price:number):number|null {
    const total=this.threeTotal(price);
    return total===null?null:total/3;
  }
  selectedCashPrice():number {
    const v=this.selectedVariant();
    return v?(v.offer>0?v.offer:v.price):this.productOpen()?this.productPrice(this.productOpen()!):0;
  }
  readonly processingPayment = signal(false);
  readonly paymentStatus = signal('');
  readonly paymentOrderId = signal('');
  // Pagos solo desde la dirección principal (vercel.app o el dominio de SITE_DOMAIN), nunca desde revisiones.
  isPublicDomain = location.hostname === 'tienda-geronimo-deporte.vercel.app';
  constructor() {
    // Mientras haya una ventana abierta (ficha, carrito, pago o menú), la página
    // de atrás queda quieta: al bajar con el mouse o el dedo solo se mueve la ventana.
    effect(() => {
      const locked = !!this.productOpen() || this.cartOpen() || this.checkoutOpen() || this.mobileMenu();
      const width = window.innerWidth - document.documentElement.clientWidth;
      document.documentElement.style.overflow = locked ? 'hidden' : '';
      document.body.style.overflow = locked ? 'hidden' : '';
      document.body.style.paddingRight = locked && width > 0 ? width + 'px' : '';
    });
    this.http.get<{installments:number[],three:ThreeFinancing,quote?:ThreeQuote}>('/api/financing').subscribe({
      next:data=>{
        if(data?.three?.available===true &&
          Number.isFinite(data.three.percentage) &&
          Number.isFinite(data.three.cft) &&
          Number.isFinite(data.three.tea) &&
          (data.installments||[]).includes(3))this.threeFinancing.set(data.three);
        else this.threeFinancing.set({available:false,percentage:null,cft:null,tea:null});
        const quote=data?.quote;
        if(quote?.enabled===true && typeof quote.percentage==='number' &&
          Number.isFinite(quote.percentage) && quote.percentage>=0 && quote.percentage<=100)
          this.threeQuote.set(quote);
        else this.threeQuote.set({enabled:false,percentage:null});
      },
      error:()=>{
        this.threeFinancing.set({available:false,percentage:null,cft:null,tea:null});
        this.threeQuote.set({enabled:false,percentage:null});
      }
    });
    this.http.get<{enabled:boolean,mode:string,pilotThree?:boolean,publicThree?:boolean,siteDomain?:string}>('/api/checkout').subscribe({
      next:data=>{
        if(typeof data.siteDomain==='string' && location.hostname===data.siteDomain.toLowerCase())this.isPublicDomain=true;
        const enabled=data.enabled===true && (data.mode==='live'||data.mode==='pilot_real') && this.isPublicDomain;
        this.paymentEnabled.set(enabled);
        this.pilotThree.set(enabled && data.pilotThree===true && data.mode==='pilot_real');
        this.publicThree.set(enabled && data.publicThree===true && data.mode==='live');
      },
      error:()=>{
        this.paymentEnabled.set(false);
        this.pilotThree.set(false);
        this.publicThree.set(false);
      }
    });
    const params = new URLSearchParams(location.search);
    const order = params.get('order');
    const returned = params.get('payway');
    if (returned === 'cancelado') this.paymentStatus.set('El pago fue cancelado. Tu carrito sigue disponible.');
    else if (returned && order && /^[0-9a-f-]{36}$/i.test(order)) {
      this.paymentOrderId.set(order);
      this.paymentStatus.set('Estamos verificando el pago con Payway. No consideres confirmada la compra todavía.');
      this.refreshPaymentStatus();
    }
  }
  async refreshPaymentStatus(): Promise<void> {
    const id=this.paymentOrderId();
    if(!id)return;
    try {
      const result=await firstValueFrom(this.http.get<{status:string}>('/api/payment-status?order='+encodeURIComponent(id)));
      if(result.status==='paid'){
        this.paymentStatus.set('¡Pago confirmado por Payway! Tu compra fue registrada.');
        this.store.clear();
        this.store.refresh();
      } else if(result.status==='rejected'){
        this.paymentStatus.set('Payway rechazó la operación. Tu carrito sigue disponible para volver a intentar.');
      } else if(result.status==='paid_stock_review'){
        this.paymentStatus.set('Pago recibido, pero tu pedido requiere revisión de disponibilidad. El comercio te contactará.');
      } else this.paymentStatus.set('El pago todavía está pendiente de confirmación por Payway. Volvé a consultar el estado.');
    } catch { this.paymentStatus.set('No pudimos consultar el estado del pago. Contactá al comercio con el número de pedido.'); }
  }
  readonly categories: Category[] = ['Todo', 'Hombre', 'Mujer', 'Calzado', 'Accesorios', 'Ofertas'];
  readonly filter = signal<Category>('Todo');
  readonly query = signal('');
  readonly searchOpen = signal(false);
  readonly searchOrigin = signal<'header'|'catalog'>('header');
  readonly highlightedSearch = signal(-1);
  readonly searchSuggestions = computed(() => {
    const term=this.store.normalized(this.query().trim());
    if(!term)return [];
    return this.store.products().filter(product => this.store.normalized(
      [product.name,product.description,product.category,...product.variants.map(v=>[v.modelCode,v.color,v.size].join(' '))].join(' ')
    ).includes(term)).slice(0,7);
  });
  readonly cardIndex = signal<Record<string,number>>({});
  private readonly slideCache = new WeakMap<StoreProduct, GallerySlide[]>();
  cardSlides(product:StoreProduct):GallerySlide[] {
    const cached=this.slideCache.get(product);
    if(cached)return cached;
    const slides:GallerySlide[]=[];
    const colors=product.colors.length?product.colors:[''];
    for(const color of colors) {
      const variants=product.variants.filter(v=>this.store.normalized(v.color)===this.store.normalized(color));
      const preferred=variants.slice().sort((a,b)=>b.gallery.length-a.gallery.length)[0];
      // La API ya entrega fotos únicas por contenido. No volver a sumar
      // la foto principal con una URL diferente si ya está en la galería.
      const images=(preferred?.gallery?.length?preferred.gallery:preferred?.image?[preferred.image]:[]).filter(Boolean);
      const used=new Set<string>();
      for(const url of images)if(!used.has(url)){slides.push({url,color});used.add(url)}
    }
    if(!slides.length&&product.image)slides.push({url:product.image,color:''});
    this.slideCache.set(product,slides);
    return slides;
  }
  cardSlide(product:StoreProduct):GallerySlide|undefined {
    const slides=this.cardSlides(product);
    return slides.length?slides[(this.cardIndex()[product.key]||0)%slides.length]:undefined;
  }
  cardSlideIndex(product:StoreProduct):number {
    const length=this.cardSlides(product).length;
    return length?(this.cardIndex()[product.key]||0)%length:0;
  }
  cycleCardPhoto(product:StoreProduct,delta:number):void {
    const count=this.cardSlides(product).length;
    if(count<2)return;
    this.cardIndex.update(state=>({...state,[product.key]:((state[product.key]||0)+delta+count)%count}));
  }
  chooseCardColor(product:StoreProduct,color:string):void {
    const idx=this.cardSlides(product).findIndex(s=>this.store.normalized(s.color)===this.store.normalized(color));
    if(idx>=0)this.cardIndex.update(state=>({...state,[product.key]:idx}));
  }
  onSearchFocus(source:'header'|'catalog'):void {
    this.searchOrigin.set(source);
    this.searchOpen.set(Boolean(this.query().trim()));
  }
  chooseSearchSuggestion(product:StoreProduct):void {
    this.searchOpen.set(false);
    this.highlightedSearch.set(-1);
    this.openProduct(product);
  }
  submitSearch():void {
    const chosen=this.searchSuggestions()[this.highlightedSearch()];
    if(chosen){this.chooseSearchSuggestion(chosen);return}
    this.searchOpen.set(false);
    this.highlightedSearch.set(-1);
    this.scrollToCatalog();
  }
  searchKeys(event:KeyboardEvent):void {
    const results=this.searchSuggestions();
    if(event.key==='Escape'){this.searchOpen.set(false);this.highlightedSearch.set(-1);return}
    if(event.key==='ArrowDown'&&results.length){event.preventDefault();this.searchOpen.set(true);this.highlightedSearch.update(i=>(i+1)%results.length)}
    else if(event.key==='ArrowUp'&&results.length){event.preventDefault();this.searchOpen.set(true);this.highlightedSearch.update(i=>(i<=0?results.length-1:i-1))}
    else if(event.key==='Enter'){event.preventDefault();this.submitSearch()}
  }
  @HostListener('document:click',['$event'])
  closeSuggestionsOnOutside(event:MouseEvent):void{
    const el=event.target as HTMLElement;
    if(!el.closest('.search-area'))this.searchOpen.set(false);
  }
  readonly visibleCount = signal(12);
  readonly mobileMenu = signal(false);
  // Forma de pago elegida en la ficha del producto (1 pago o 3 cuotas).
  readonly detailInstallments = signal<1|3>(1);
  readonly cartOpen = signal(false);
  readonly checkoutOpen = signal(false);
  readonly checkoutStep = signal(1);
  readonly productOpen = signal<StoreProduct | null>(null);
  readonly selectedColor = signal('');
  readonly selectedSize = signal('');
  readonly imageIndex = signal(0);
  readonly error = signal('');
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
    })
    // Los agotados van al final, manteniendo el orden del resto.
    .sort((a, b) => Number(b.available) - Number(a.available));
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
    const variants = product.variants.filter(v=>this.store.normalized(v.color)===this.store.normalized(this.selectedColor()));
    const relevant = variants.slice().sort((a,b)=>b.gallery.length-a.gallery.length)[0] || product.variants[0];
    return relevant?.gallery?.length ? relevant.gallery : relevant?.image ? [relevant.image] : [];
  });
  readonly currentImage = computed(() => this.productImages()[this.imageIndex()] || this.productOpen()?.image || '');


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
    this.filter.set('Todo');
    this.visibleCount.set(12);
    this.highlightedSearch.set(-1);
    this.searchOpen.set(Boolean(term.trim()));
  }
  openProduct(product: StoreProduct): void {
    this.productOpen.set(product);
    const preferred = product.variants.find(v => v.stock > 0) || product.variants[0];
    const displayedColor=this.cardSlide(product)?.color;
    const preferredColor=displayedColor ? product.variants.find(v=>this.store.normalized(v.color)===this.store.normalized(displayedColor)&&v.stock>0) : undefined;
    this.selectedColor.set(preferredColor?.color || preferred?.color || product.colors[0] || '');
    this.selectedSize.set(preferredColor?.size || preferred?.size || '');
    this.imageIndex.set(0);
    this.detailInstallments.set(1);
    this.mobileMenu.set(false);
  }
  // "Comprar ahora": agrega la prenda y va directo al pago con la forma elegida.
  buyNow(): void {
    if (this.detailInstallments() === 3) { this.tryThreeCheckout(); return; }
    const variant = this.selectedVariant();
    if (!variant || !this.store.add(variant)) return;
    this.productOpen.set(null);
    this.openCheckout();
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
  cycleProductColor(delta:number):void {
    const colors=this.productOpen()?.colors||[];
    if(colors.length<2)return;
    const current=colors.findIndex(c=>this.store.normalized(c)===this.store.normalized(this.selectedColor()));
    this.changeColor(colors[((current<0?0:current)+delta+colors.length)%colors.length]);
  }
  variantsForColor(): Variant[] {
    const product = this.productOpen();
    return product?.variants.filter(v => !this.selectedColor() || v.color === this.selectedColor()) || [];
  }
  selectProductImage(index:number):void { if(index>=0&&index<this.productImages().length)this.imageIndex.set(index); }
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
    this.directThreeCheckout.set(false);
    this.checkoutInstallments.set(1);
  }
  closeCheckout(): void { this.checkoutOpen.set(false); this.directThreeCheckout.set(false); }
  goBackToCart(): void {
    this.checkoutOpen.set(false); this.cartOpen.set(true); this.checkoutStep.set(1);
    this.directThreeCheckout.set(false);
  }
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
  productThreeLink():string {
    const product=this.productOpen();
    const variant=this.selectedVariant();
    if(!product)return 'https://wa.me/5492475481901';
    const chosen=variant?(variant.offer>0?variant.offer:variant.price):this.productPrice(product);
    const line=[
      'Hola, quiero comprar en 3 cuotas y solicitar un link de pago de Payway.',
      'Producto: '+product.name,
      'Color: '+(variant?.color||'A elegir')+' · Talle: '+(variant?.size||'A elegir'),
      'Precio de contado: '+this.currency(chosen),
      this.threeTotal(chosen)!==null ? 'Total orientativo con el recargo del comercio: '+this.currency(this.threeTotal(chosen)!) : '',
      '¿Me confirman las condiciones finales, el CFT y la disponibilidad del plan?'
    ].filter(Boolean).join('\n');
    return 'https://wa.me/5492475481901?text='+encodeURIComponent(line);
  }
  requestPaymentLink():void {
    const count=this.checkoutInstallments();
    const products=this.store.cartItems().map(line=>
      '• '+line.product.name+' · '+(line.variant.color||'Color a elegir')+' · Talle '+(line.variant.size||'Único')+
      ' · Cantidad '+line.qty+' · '+this.currency(line.total)).join('\n');
    const estimate=count===3&&this.canShowThree()
      ? 'Total orientativo con recargo: '+this.currency(this.checkoutAmount())
      : 'Total de productos: '+this.currency(this.store.subtotal());
    const lines=[
      'Hola, quiero confirmar mi pedido en '+(count===3?'3 cuotas':'1 pago')+' y solicitar un link de pago de Payway.',
      'Nombre: '+this.buyer.name.trim(),
      'WhatsApp: '+this.buyer.phone.trim(),
      'Email: '+this.buyer.email.trim(),
      products,estimate,
      this.delivery()==='coordinar'
        ? 'Entrega a coordinar: '+[this.buyer.address.trim(),this.buyer.city.trim(),this.buyer.zip.trim()].filter(Boolean).join(', ')
        : 'Entrega: retiro a coordinar',
      count===3?'Por favor, confirmen el precio definitivo, CFT y condiciones de las 3 cuotas antes de cobrar.':'',
      'No estoy realizando un pago desde la web; espero la confirmación y el link seguro.'
    ].filter(Boolean).join('\n');
    window.open('https://wa.me/5492475481901?text='+encodeURIComponent(lines),'_blank','noopener,noreferrer');
  }
  tryThreeCheckout():void {
    if(!this.paymentEnabled()){
      this.store.notify('El pago con tarjeta todavía no está habilitado.');
      return;
    }
    const variant=this.selectedVariant();
    if(!variant)return;
    if(this.store.add(variant)){
      this.productOpen.set(null);
      this.cartOpen.set(false);
      this.checkoutOpen.set(true);
      this.checkoutStep.set(1);
      // Preselecciona 3 cuotas si están disponibles; el cliente puede cambiar a 1 pago.
      this.checkoutInstallments.set(this.canCheckoutThree()?3:1);
      this.directThreeCheckout.set(true);
      this.error.set('');
    }
  }
  async payThreeDirect(): Promise<void> {
    if(this.processingPayment())return;
    if(!this.directThreeCheckout())return;
    this.checkoutStep.set(1);
    this.nextCheckoutStep();
    if(this.checkoutStep()!==2)return;
    await this.payWithPayway();
    if(this.error()&&this.checkoutOpen())this.checkoutStep.set(1);
  }
  async payWithPayway(): Promise<void> {
    if(!this.paymentEnabled()||!this.isPublicDomain){
      this.error.set('Payway todavía no está habilitado en esta versión. No se generó ningún cobro.');
      return;
    }
    if(this.checkoutInstallments()===3&&!this.canCheckoutThree()){
      this.error.set('Las 3 cuotas aún requieren validación. No se generó ningún cobro.');
      return;
    }
    if(this.processingPayment())return;
    if(!this.store.cartItems().length){this.error.set('El carrito está vacío.');return}
    // Advertencia solo al propietario, fuera del checkout comercial.
    // El ensayo de 3 cuotas puede generar un cobro real, no un pago ficticio.
    if(this.checkoutInstallments()===3 && this.pilotThree() &&
      !window.confirm('Vas a abrir el checkout real de Payway en 3 cuotas. Revisá el importe y el plan antes de confirmar cualquier pago. ¿Continuar?'))return;
    const customer={name:this.buyer.name.trim(),email:this.buyer.email.trim(),phone:this.buyer.phone.trim()};
    const items=this.store.cartItems().map(({variant,qty})=>({id:variant.id,qty}));
    const delivery={method:this.delivery(),address:this.delivery()==='coordinar'?this.buyer.address.trim():'',
      city:this.delivery()==='coordinar'?this.buyer.city.trim():'',zip:this.delivery()==='coordinar'?this.buyer.zip.trim():''};
    this.processingPayment.set(true);
    this.error.set('');
    try {
      const result=await firstValueFrom(this.http.post<{ok:boolean,mode:string,payment_url:string,order_id:string,total:number}>('/api/checkout',{items,customer,delivery,installments:this.checkoutInstallments()}));
      if(!result.ok || !['live','pilot_real'].includes(result.mode))throw new Error('Payway no devolvió una operación de producción válida.');
      const url=new URL(result.payment_url);
      if(url.protocol!=='https:'||!['live.decidir.com','ventasonline.payway.com.ar','checkout.payway.com.ar'].includes(url.hostname)
         ||!/^\/web\/checkout\/[a-zA-Z0-9_-]{8,130}\/?$/.test(url.pathname)
         ||url.username||url.password||url.search||url.hash)
        throw new Error('El enlace seguro del pago no es válido.');
      // El importe fue recalculado en Neon por el backend, no por el navegador.
      this.paymentOrderId.set(result.order_id);
      location.assign(url.href);
    } catch(e:unknown) {
      const error=e as {error?:{error?:string},message?:string};
      this.error.set(error?.error?.error||error?.message||'No pudimos iniciar el pago. Intentá nuevamente.');
      this.processingPayment.set(false);
    }
  }
  closeAll(): void {
    this.cartOpen.set(false);
    this.checkoutOpen.set(false);
    this.productOpen.set(null);
    this.mobileMenu.set(false);
  }
  hasFavorite(key: string): boolean { return this.store.favorites().includes(key); }
  currency(value: number): string { return this.store.format(value); }
  // Nombre visible de la prenda: la descripción corta ("Buzo con capucha") es lo
  // que el cliente busca; la marca ("Via Venetto") va chica, arriba.
  garmentTitle(product: StoreProduct): string { return (product.description || '').trim() || product.name; }
  brandLabel(product: StoreProduct): string { return (product.description || '').trim() ? product.name : ''; }
  totalStock(product: StoreProduct): number { return product.variants.reduce((sum, v) => sum + Math.max(0, v.stock), 0); }
  lowStock(product: StoreProduct): boolean { const n = this.totalStock(product); return product.available && n > 0 && n <= 3; }
  hoverSlide(product: StoreProduct): string {
    // Solo otra foto del MISMO color (por ejemplo, la espalda); nunca otro color.
    const slides = this.cardSlides(product), current = this.cardSlide(product);
    if (!current) return '';
    const same = slides.filter(x => x.color === current.color && x.url !== current.url);
    return same[0]?.url || '';
  }
  // Zoom de la foto en la ficha: sigue al mouse.
  zoomMove(event: MouseEvent): void {
    const el = event.currentTarget as HTMLElement, r = el.getBoundingClientRect();
    el.style.setProperty('--zx', ((event.clientX - r.left) / r.width * 100) + '%');
    el.style.setProperty('--zy', ((event.clientY - r.top) / r.height * 100) + '%');
    el.classList.add('zooming');
  }
  zoomLeave(event: MouseEvent): void { (event.currentTarget as HTMLElement).classList.remove('zooming'); }
  productPrice(product: StoreProduct): number {
    const cheapest = product.variants.filter(v => v.stock > 0).map(v => v.offer > 0 ? v.offer : v.price);
    return cheapest.length ? Math.min(...cheapest) : (product.offer > 0 ? product.offer : product.price);
  }
}