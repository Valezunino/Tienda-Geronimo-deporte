import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

type Section='resumen'|'productos'|'stock'|'ventas'|'promociones'|'proveedores'|'reportes'|'usuarios'|'auditoria';
interface Variant {id:number;name:string;code:string;model_code?:string;category:string;price:number|string;stock:number;colors:string;sizes:string;image?:string;active:boolean;description?:string;tag?:string}
interface SalesRecord {id:number;customer_name:string;payment_method:string;total:number;created_at:string;items:{product_name:string;quantity:number;line_total:number}[]}
interface Promotion {id:number;product_name:string;category:string;offer_price:number;starts_at:string;ends_at:string}
interface Report {summary:{sales_count:number;revenue:number;average_ticket:number;units_sold:number};lowStock:Variant[];bestProducts:{product_name:string;units_sold:number;revenue:number}[];movements:{product_name:string;movement:string;quantity:number;created_at:string}[]}
interface Role {id:number;name:string;permissions:string[]}
interface User {id:number;email:string;active:boolean;role_id:number;role:string}
interface SupplierOrder {id:number;reference:string;file_name:string;supplier_email:string;item_count:number;total:number;created_at:string}
interface AuditEntry {id:number;actor:string;action:string;detail:string;created_at:string}

@Component({selector:'app-admin-panel',standalone:true,imports:[CommonModule,FormsModule],templateUrl:'./admin-panel.html',styleUrl:'./admin-panel.css'})
export class AdminPanel {
  private http=inject(HttpClient);
  // El prototipo consulta datos reales, pero no debe permitir cambios al servidor de producción.
  // Solo se permiten cambios desde la dirección principal (vercel.app o el dominio de SITE_DOMAIN).
  readonly restrictedPreview = signal(location.hostname !== 'tienda-geronimo-deporte.vercel.app');
  readonly authenticated=signal(false);
  readonly busy=signal(false);
  readonly section=signal<Section>('resumen');
  readonly error=signal('');
  readonly message=signal('');
  readonly products=signal<Variant[]>([]);
  readonly movements=signal<any[]>([]);
  readonly sales=signal<SalesRecord[]>([]);
  readonly promotions=signal<Promotion[]>([]);
  readonly orders=signal<SupplierOrder[]>([]);
  readonly roles=signal<Role[]>([]);
  readonly users=signal<User[]>([]);
  readonly audit=signal<AuditEntry[]>([]);
  readonly report=signal<Report|null>(null);
  readonly loading=signal(false);
  readonly filter=signal('');
  readonly role=signal('owner');
  readonly perms=signal<string[]>([]);
  readonly displayProducts=computed(()=>this.products().filter(x=>[
    x.name,x.code,x.sizes,x.colors,x.category
  ].join(' ').toLowerCase().includes(this.filter().toLowerCase())).slice(0,120));
  readonly lowStock=computed(()=>this.products().filter(p=>Number(p.stock)<=5));
  readonly stockUnits=computed(()=>this.products().reduce((n,p)=>n+Number(p.stock||0),0));
  readonly sectionTitle:Record<Section,string>={
    resumen:'Panel general',productos:'Productos y variantes',stock:'Movimientos de stock',
    ventas:'Ventas',promociones:'Promociones',proveedores:'Proveedores',
    reportes:'Reportes',usuarios:'Usuarios y roles',auditoria:'Registro de actividad'
  };
  readonly navItems:{key:Section;label:string;icon:string;permission:string}[]=[
    {key:'resumen',label:'Resumen',icon:'▦',permission:'products.view'},
    {key:'productos',label:'Productos',icon:'▣',permission:'products.view'},
    {key:'stock',label:'Inventario',icon:'▤',permission:'stock.view'},
    {key:'ventas',label:'Ventas',icon:'◈',permission:'sales.view'},
    {key:'promociones',label:'Ofertas',icon:'%',permission:'promotions.view'},
    {key:'proveedores',label:'Proveedores',icon:'▥',permission:'purchases.view'},
    {key:'reportes',label:'Reportes',icon:'▧',permission:'reports.view'},
    {key:'usuarios',label:'Usuarios',icon:'◎',permission:'users.view'},
    {key:'auditoria',label:'Auditoría',icon:'◴',permission:'audit.view'},
  ];
  login={email:'',password:''};
  newProduct={code:'',name:'',category:'Hombre',description:'',colors:'',price:0,sizes:'S,M,L,XL',stock:0,tag:''};
  productImages:string[]=[];
  imageLoading=signal(false);
  stock={productId:0,movement:'entrada',quantity:1,reason:''};
  sale={customer:'',payment:'efectivo',productId:0,quantity:1};
  saleItems:{productId:number;quantity:number;name:string}[]=[];
  promo={productName:'',category:'',offerPrice:0,startsAt:'',endsAt:''};
  roleDraft={name:'',permissions:''};
  userDraft={email:'',password:'',roleId:0};
  supplierDraft={supplierEmail:'',reference:'',fileName:'pedido-manual.csv',lines:''};
  readonly formatMoney=(v:number|string)=>new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:2}).format(Number(v||0));
  readonly date=(v:string)=>v?new Date(v).toLocaleDateString('es-AR',{day:'2-digit',month:'short',year:'numeric'}):'—';

  constructor(){ this.probe(); }
  private errorMessage(e:unknown){
    const http=e as HttpErrorResponse;
    return String(http?.error?.error||http?.error?.message||'No se pudo completar la operación.');
  }
  private async fetch<T>(url:string):Promise<T>{
    return firstValueFrom(this.http.get<T>(url,{withCredentials:true}));
  }
  private async request<T>(method:'POST'|'DELETE',url:string,data:unknown):Promise<T>{
    if(this.restrictedPreview())throw new Error('No se permiten cambios desde una dirección de revisión. Entrá al dominio principal de la tienda.');
    return firstValueFrom(this.http.request<T>(method,url,{body:data,withCredentials:true}));
  }
  can(permission:string):boolean {return this.role()==='owner'||this.perms().includes('*')||this.perms().includes(permission);}
  canSee(item:{permission:string}):boolean{
    return this.role()==='owner'||this.perms().includes('*')||this.perms().includes(item.permission)||this.perms().includes(item.permission.replace('.view','.manage'));
  }
  async probe(){
    try {
      if(this.restrictedPreview()){
        // Habilita el panel también en el dominio propio configurado en SITE_DOMAIN.
        const site=await this.fetch<{siteDomain?:string}>('/api/checkout');
        if(typeof site?.siteDomain==='string' && location.hostname===site.siteDomain.toLowerCase())this.restrictedPreview.set(false);
      }
      if(this.restrictedPreview())return; // El ingreso a producción solo se realiza desde el dominio principal.
      const session=await this.fetch<{authenticated:boolean;role:string;permissions:string[]}>('/api/admin/session');
      if(!session.authenticated)return;
      this.role.set(session.role);
      this.perms.set(session.permissions||[]);
      this.authenticated.set(true);
      await this.changeSection('resumen');
    }catch{this.authenticated.set(false);}
  }
  async signIn(){
    if(this.restrictedPreview()){this.error.set('Por seguridad, iniciá sesión únicamente en el dominio principal de Gerónimo Deportes.');return;}
    if(!this.login.email||!this.login.password){this.error.set('Ingresá tu correo y contraseña.');return;}
    this.busy.set(true);this.error.set('');
    try{
      const data=await firstValueFrom(this.http.post<{ok:boolean;role:string;permissions:string[]}>('/api/admin/login',this.login,{withCredentials:true}));
      if(!data.ok)throw new Error('Credenciales inválidas.');
      this.authenticated.set(true);this.role.set(data.role);this.perms.set(data.permissions||[]);
      this.login.password='';
      await this.changeSection('resumen');
    }catch(e){this.error.set(this.errorMessage(e))}
    finally{this.busy.set(false)}
  }
  async signOut(){
    try{await firstValueFrom(this.http.request('DELETE','/api/admin/login',{withCredentials:true}));}catch{}
    this.authenticated.set(false);this.products.set([]);this.sales.set([]);this.login.password='';
  }
  async changeSection(next:Section){
    this.section.set(next);this.error.set('');this.message.set('');this.loading.set(true);
    try{
      if(next==='resumen'||next==='productos')await this.loadProducts();
      if(next==='stock'){
        const data=await this.fetch<{products:Variant[];movements:any[]}>('/api/admin/operations?module=stock');
        this.products.set(data.products||[]);this.movements.set(data.movements||[]);
      }
      if(next==='ventas'){
        const data=await this.fetch<{products:Variant[];sales:SalesRecord[]}>('/api/admin/operations?module=sales');
        this.products.set(data.products||[]);this.sales.set(data.sales||[]);
      }
      if(next==='promociones'){
        const data=await this.fetch<{promotions:Promotion[]}>('/api/admin/promotions');
        this.promotions.set(data.promotions||[]);
        await this.loadProducts();
      }
      if(next==='proveedores'){
        const data=await this.fetch<{orders:SupplierOrder[]}>('/api/admin/supplier-orders');
        this.orders.set(data.orders||[]);
      }
      if(next==='reportes'){
        const data=await this.fetch<Report>('/api/admin/operations?module=reports');
        this.report.set(data);
      }
      if(next==='usuarios'){
        const data=await this.fetch<{users:User[];roles:Role[]}>('/api/admin/accounts?module=users');
        this.users.set(data.users||[]);this.roles.set(data.roles||[]);
      }
      if(next==='auditoria'){
        const data=await this.fetch<{audit:AuditEntry[]}>('/api/admin/accounts?module=audit');
        this.audit.set(data.audit||[]);
      }
    }catch(e){this.error.set(this.errorMessage(e))}
    finally{this.loading.set(false)}
  }
  async loadProducts(){
    const data=await this.fetch<{products:Variant[]}>('/api/products?includeDrafts=1');
    this.products.set(data.products||[]);
  }
  async execute(operation:()=>Promise<unknown>,success:string,section:Section=this.section()){
    if(this.restrictedPreview()){this.error.set('No se permiten modificaciones desde un despliegue de revisión.');return}
    this.busy.set(true);this.error.set('');this.message.set('');
    try{await operation();this.message.set(success);await this.changeSection(section);this.message.set(success)}
    catch(e){this.error.set(this.errorMessage(e))}
    finally{this.busy.set(false)}
  }
  async saveProduct(){
    const p=this.newProduct;
    const variants=p.sizes.split(',').map(s=>s.trim()).filter(Boolean).map(size=>({size,stock:Number(p.stock)}));
    if(!p.code.trim()||!p.name.trim()||!p.category.trim()||!(p.price>0)||!variants.length){this.error.set('Completá código, nombre, categoría, precio y talles.');return;}
    if(!this.productImages.length){this.error.set('Seleccioná al menos una fotografía.');return;}
    const payload={mode:'create',product:{...p,variants,images:this.productImages,image:this.productImages[0]}};
    await this.execute(()=>this.request('POST','/api/products',payload),'Producto cargado correctamente.','productos');
  }
  async uploadImages(event:Event){
    const target=event.target as HTMLInputElement;
    const files=Array.from(target.files||[]).slice(0,6);
    this.imageLoading.set(true);this.error.set('');
    try{
      const images:string[]=[];
      for(const file of files){
        if(!/^image\/(png|jpe?g|webp)$/.test(file.type))throw new Error('Solo JPG, PNG o WebP.');
        images.push(await this.optimizeImage(file));
      }
      this.productImages=images;
    }catch(e){this.error.set(e instanceof Error?e.message:'No se pudieron procesar las fotos.')}
    finally{this.imageLoading.set(false)}
  }
  private async optimizeImage(file:File):Promise<string>{
    const fileUrl=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=fileUrl;
      await img.decode();
      const width=Math.max(1,Math.round(img.width*Math.min(1,960/img.width,960/img.height)));
      const height=Math.max(1,Math.round(img.height*Math.min(1,960/img.width,960/img.height)));
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Tu navegador no permite procesar esta imagen.');
      ctx.drawImage(img,0,0,width,height);
      for(const quality of [.78,.66,.55,.43,.32]){
        const encoded=canvas.toDataURL('image/webp',quality);
        if(encoded.length<=400000)return encoded;
      }
      throw new Error('La imagen sigue siendo muy grande. Probá con otra foto.');
    }finally{URL.revokeObjectURL(fileUrl)}
  }
  async removeVariant(product:Variant){
    if(!confirm('¿Desactivar la variante '+product.name+' · '+product.sizes+'?'))return;
    await this.execute(()=>this.request('DELETE','/api/products?id='+encodeURIComponent(String(product.id))+'&variantOnly=1',{}),'Variante desactivada.','productos');
  }
  async adjustStock(){
    const p=this.stock;
    if(!p.productId||!(p.quantity>0)||!p.reason.trim()){this.error.set('Elegí un producto, cantidad y motivo.');return}
    await this.execute(()=>this.request('POST','/api/admin/operations',{action:'stock.adjust',...p}),'Movimiento registrado.','stock');
  }
  addSaleItem(){
    const p=this.products().find(x=>Number(x.id)===Number(this.sale.productId));
    if(!p||!(this.sale.quantity>0)){this.error.set('Elegí un producto y cantidad.');return}
    const current=this.saleItems.find(x=>x.productId===Number(p.id));
    if(current)current.quantity+=this.sale.quantity;
    else this.saleItems.push({productId:Number(p.id),quantity:this.sale.quantity,name:p.name+' · '+p.sizes});
    this.saleItems=[...this.saleItems];
  }
  removeSaleItem(id:number){this.saleItems=this.saleItems.filter(x=>x.productId!==id);}
  async saveSale(){
    if(!this.saleItems.length){this.error.set('Agregá productos a la venta.');return}
    await this.execute(()=>this.request('POST','/api/admin/operations',{
      action:'sales.create',customer:this.sale.customer,payment:this.sale.payment,
      items:this.saleItems
    }), 'Venta registrada y stock actualizado.','ventas');
    if(!this.error())this.saleItems=[];
  }
  async savePromotion(){
    const b=this.promo;
    if(!b.productName||!b.category||!(b.offerPrice>0)||!b.startsAt||!b.endsAt){this.error.set('Completá los datos de la oferta.');return}
    await this.execute(()=>this.request('POST','/api/admin/promotions',b),'Oferta guardada.','promociones');
  }
  async deletePromotion(id:number){
    if(!confirm('¿Eliminar esta promoción?'))return;
    await this.execute(()=>this.request('DELETE','/api/admin/promotions?id='+id,{}),'Oferta eliminada.','promociones');
  }
  async saveRole(){
    if(!this.roleDraft.name.trim()){this.error.set('Ingresá nombre del rol.');return}
    const permissions=this.roleDraft.permissions.split(',').map(x=>x.trim()).filter(Boolean);
    await this.execute(()=>this.request('POST','/api/admin/accounts',{action:'role',name:this.roleDraft.name,permissions}),'Rol creado.','usuarios');
  }
  async saveUser(){
    if(!this.userDraft.email.includes('@')||this.userDraft.password.length<10||!this.userDraft.roleId){this.error.set('Ingresá correo, rol y contraseña de al menos 10 caracteres.');return}
    await this.execute(()=>this.request('POST','/api/admin/accounts',{action:'user',...this.userDraft}),'Usuario creado.','usuarios');
  }
  async toggleUser(user:User){
    if(!confirm('¿Cambiar el acceso de '+user.email+'?'))return;
    await this.execute(()=>this.request('POST','/api/admin/accounts',{action:'user.status',id:user.id,active:!user.active}),'Estado actualizado.','usuarios');
  }
  async saveSupplierOrder(){
    const items=this.supplierDraft.lines.split('\n').map(x=>x.trim()).filter(Boolean).map(line=>{
      const [productCode,productName,quantity,unitCost]=line.split(';').map(x=>x.trim());
      return {productCode,productName,quantity:Number(quantity),unitCost:Number(unitCost?.replace(',','.'))};
    });
    if(!items.length||items.some(x=>!x.productName||!(x.quantity>0)||!(x.unitCost>=0))){this.error.set('Usá un producto por línea con formato código;producto;cantidad;costo.');return}
    await this.execute(()=>this.request('POST','/api/admin/supplier-orders',{
      supplierEmail:this.supplierDraft.supplierEmail,reference:this.supplierDraft.reference,
      fileName:this.supplierDraft.fileName,items
    }), 'Pedido a proveedor registrado.','proveedores');
  }
  async deleteSupplierOrder(id:number){
    if(!confirm('¿Eliminar este pedido de proveedor?'))return;
    await this.execute(()=>this.request('DELETE','/api/admin/supplier-orders?id='+id,{}),'Pedido eliminado.','proveedores');
  }
}