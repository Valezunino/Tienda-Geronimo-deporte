const { randomUUID } = require('node:crypto');
const { neon } = require('@neondatabase/serverless');
const { identity } = require('./_auth');
const { financing, configuredQuote, financeUnitCents } = require('./_financing');
const { siteDomain } = require('./_site');
// En modo piloto únicamente la sesión propietaria puede iniciar pagos reales; el importe siempre se recalcula en Neon.
const live = () => process.env.VERCEL_ENV === 'production';
const pilot = () => live() && process.env.PAYWAY_MODE === 'pilot';
const publicLive = () => live() && process.env.PAYWAY_MODE === 'live';
const ownerPilot = req => pilot() && identity(req)?.role === 'owner';
const cfg = () => live() ? {
  gateway:'https://ventasonline.payway.com.ar/api/v1/checkout-payment-button/link',
  publicKey:process.env.PAYWAY_PROD_PUBLIC_KEY,privateKey:process.env.PAYWAY_PROD_PRIVATE_KEY,
  site:process.env.PAYWAY_PROD_SITE_ID,template:process.env.PAYWAY_PROD_CHECKOUT_TEMPLATE_ID,
  checkoutHost:'live.decidir.com',mode:'pilot_real'
} : {
  gateway:'https://developers.decidir.com/api/v1/checkout-payment-button/link',
  publicKey:process.env.PAYWAY_TEST_PUBLIC_KEY,privateKey:process.env.PAYWAY_TEST_PRIVATE_KEY,
  site:process.env.PAYWAY_TEST_SITE_ID,template:process.env.PAYWAY_TEST_CHECKOUT_TEMPLATE_ID,
  checkoutHost:'developers.decidir.com',mode:'sandbox'
};
const ready = req => {
  if (!['production','preview'].includes(process.env.VERCEL_ENV)) return false;
  if (live() && !publicLive() && (!pilot() || identity(req)?.role !== 'owner')) return false;
  const c=cfg();
  return !!String(process.env.DATABASE_URL||'').trim()
    && [c.publicKey,c.privateKey,c.site,c.template].every(x=>!!String(x||'').trim())
    && [1,2].includes(Number(c.template));
};
const run = (sql,statement,args=[]) => sql.query(statement,args);

module.exports = async function checkout(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method==='GET')return res.status(200).json({
    enabled:ready(req),mode:publicLive()?'live':(live()?'pilot_real':'sandbox'),
    pilotThree:ready(req) && ownerPilot(req),
    publicThree:ready(req) && publicLive(),
    siteDomain:siteDomain()
  });
  if(req.method!=='POST')return res.status(405).json({error:'Método no permitido.'});
  if(!ready(req))return res.status(503).json({error:live()?'El pago con tarjeta todavía no está disponible. Podés consultar por WhatsApp.':'El checkout de prueba no está habilitado.'});
  const host=String(process.env.VERCEL_URL||'');
  if(!live() && !/^tienda-geronimo-deporte-[a-z0-9-]+\.vercel\.app$/.test(host))
    return res.status(503).json({error:'No está disponible el dominio de prueba.'});
  const config=cfg();
  if(!/^application\/json(?:;|$)/i.test(String(req.headers?.['content-type']||'')))return res.status(415).json({error:'El pedido debe enviarse como JSON.'});
  const buyer=req.body?.customer||{};
  const buyerName=String(buyer.name||'').trim().slice(0,120),
        buyerEmail=String(buyer.email||'').trim().toLowerCase().slice(0,160),
        buyerPhone=String(buyer.phone||'').trim().slice(0,30);
  if(buyerName.length<3||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail)||buyerPhone.replace(/\D/g,'').length<8)
    return res.status(400).json({error:'Completá tu nombre, correo electrónico y WhatsApp para continuar.'});
  const fulfillment=req.body?.delivery||{};
  const deliveryMethod=String(fulfillment.method||'retiro').trim();
  const deliveryAddress=String(fulfillment.address||'').trim().slice(0,240),
        deliveryCity=String(fulfillment.city||'').trim().slice(0,120),
        deliveryZip=String(fulfillment.zip||'').trim().slice(0,30);
  if(!['retiro','coordinar'].includes(deliveryMethod)
    ||(deliveryMethod==='coordinar'&&(!deliveryAddress||!deliveryCity)))
    return res.status(400).json({error:'Completá los datos de entrega o seleccioná retiro a coordinar.'});
  const installments=req.body?.installments===undefined?1:Number(req.body.installments);
  if(!Number.isSafeInteger(installments)||![1,3].includes(installments))
    return res.status(400).json({error:'Seleccioná 1 pago o 3 cuotas.'});
  const items=req.body?.items;
  if(!Array.isArray(items)||!items.length||items.length>20)
    return res.status(400).json({error:'Agregá de 1 a 20 artículos.'});
  const selected=new Map();
  for(const item of items){
    const id=Number(item?.id),qty=Number(item?.qty);
    if(!Number.isSafeInteger(id)||id<1||!Number.isInteger(qty)||qty<1||qty>10||selected.has(id))
      return res.status(400).json({error:'Revisá los talles y cantidades.'});
    selected.set(id,qty);
  }
  try{
    const sql=neon(process.env.DATABASE_URL);
    const rows=await run(sql,
      "SELECT p.id,p.name,p.sizes,p.colors,p.price,p.stock,"+
      "(SELECT MIN(o.offer_price) FROM product_promotions o WHERE LOWER(o.product_name)=LOWER(p.name) "+
      "AND LOWER(o.category)=LOWER(p.category) AND o.starts_at<=NOW() AND o.ends_at>=NOW()) AS offer_price "+
      "FROM products p WHERE p.id = ANY($1::bigint[]) AND p.active=TRUE AND p.deleted_at IS NULL",
      [[...selected.keys()]]);
    if(rows.length!==selected.size)return res.status(409).json({error:'Un producto ya no está disponible. Actualizá el carrito.'});
    // El total financiado debe calcularse en el servidor y coincidir exactamente
    // con el importe enviado a Payway y luego registrado en venta e inventario.
    // Solo se habilita tras homologación comercial, técnica y de CFT con Payway.
    const three=installments===3?await financing(sql):null;
    // Sin TEA/CFT cargadas se usa el recargo configurado en el panel:
    // en modo live para todo el público, en modo piloto solo para la cuenta propietaria.
    const pilotQuote=installments===3&&!three?.available&&(publicLive()||ownerPilot(req))
      ?await configuredQuote(sql):null;
    if(installments===3&&!three?.available&&!pilotQuote?.enabled)
      return res.status(409).json({error:'El pago en 3 cuotas no está disponible en este momento. Podés pagar en 1 pago.'});
    const threeRate=three?.available?three.percentage:pilotQuote?.percentage;
    let cents=0;const detail=[];
    for(const p of rows){
      const qty=selected.get(Number(p.id));
      if(Number(p.stock)<qty)return res.status(409).json({error:'Stock insuficiente para '+p.name+' · '+(p.sizes||'Único')});
      // La oferta solo se aplica si baja el precio de esta variante.
      const price=Number(p.offer_price)>0&&Number(p.offer_price)<Number(p.price)?Number(p.offer_price):Number(p.price);
      const cashUnitCents=Math.round(price*100);
      const unitCents=installments===3?financeUnitCents(cashUnitCents,threeRate):cashUnitCents;
      if(!Number.isSafeInteger(unitCents)||unitCents<=0)return res.status(409).json({error:'Un producto no tiene precio válido.'});
      cents+=unitCents*qty;
      detail.push({id:Number(p.id),name:p.name,size:p.sizes||'',color:p.colors||'',qty,unitCents});
    }
    if(!Number.isSafeInteger(cents)||cents<1||cents>99999999999)return res.status(400).json({error:'Total inválido.'});
    const id=randomUUID();
    await run(sql,"INSERT INTO online_payway_orders(id,status,total_cents,items,payway_environment,buyer_name,buyer_email,buyer_phone,delivery_method,delivery_address,delivery_city,delivery_zip) VALUES($1,'initiated',$2,$3::jsonb,$4,$5,$6,$7,$8,$9,$10,$11)",
      [id,cents,JSON.stringify(detail),publicLive()?'live':config.mode,buyerName,buyerEmail,buyerPhone,deliveryMethod,deliveryAddress,deliveryCity,deliveryZip]);
    const base=live()?'https://'+siteDomain():'https://'+host;
    const payload={
      origin_platform:'Web Geronimo Deportes',currency:'ARS',
      products:detail.map(p=>({id:p.id,value:p.unitCents/100,
        description:(p.name+' '+p.color+' '+p.size).trim().slice(0,120),quantity:p.qty})),
      total_price:cents/100,site:String(config.site),
      success_url:base+'/?payway=pendiente&order='+id,
      cancel_url:base+'/?payway=cancelado',
      notifications_url:base+'/api/payway-notify',
      template_id:Number(config.template),
      installments:[installments],plan_gobierno:installments===3,auth_3ds:false,
      public_apikey:String(config.publicKey)
    };
    let response,data={};
    try{
      response=await fetch(config.gateway,{method:'POST',
        headers:{apikey:config.privateKey,'Content-Type':'application/json'},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(9000)});
      data=await response.json();
    }catch{
      await run(sql,"UPDATE online_payway_orders SET status='gateway_error' WHERE id=$1",[id]);
      return res.status(502).json({error:'No pudimos conectar con Payway. Intentá nuevamente.'});
    }
    const paymentId=String(data?.payment_id||data?.id||data?.payment?.id||data?.result?.payment_id||'');
    const operationId=String(data?.operation_id||'').slice(0,100);
    const urlText=String(data?.payment_link||data?.data?.payment_link||data?.url||data?.checkout_url||data?.link||'');
    let paymentUrl='';
    if(response.ok&&/^[a-zA-Z0-9_-]{3,120}$/.test(paymentId))
      paymentUrl='https://'+config.checkoutHost+'/web/checkout/'+encodeURIComponent(paymentId);
    else if(response.ok&&urlText){
      try{const url=new URL(urlText);
        const allowedHosts=live()?['live.decidir.com','ventasonline.payway.com.ar','checkout.payway.com.ar']:['developers.decidir.com'];
        const validPath=/^\/web\/checkout\/[A-Za-z0-9_-]{8,130}\/?$/.test(url.pathname);
        if(url.protocol==='https:'&&allowedHosts.includes(url.hostname.toLowerCase())&&validPath&&!url.username&&!url.password&&!url.search&&!url.hash)paymentUrl=url.href;
      }catch{}
    }
    if(!paymentUrl){
      await run(sql,"UPDATE online_payway_orders SET status='gateway_error' WHERE id=$1",[id]);
      const status=Number(response?.status)||502;
      const providerCode=String(data?.code||data?.error_code||data?.error_type||data?.status||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,35);
      const providerDescription=String(data?.description||'')
        .replace(/https?:\/\/[^\s]+/gi,'[url]')
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[email]')
        .replace(/\b[A-Z0-9_-]{20,}\b/gi,'[token]')
        .replace(/\b(?:\d[ -]?){12,19}\b/g,'[digits]')
        .slice(0,160);
      let returnedLinkHost='',returnedLinkPath='';
      try{if(urlText){const u=new URL(urlText);returnedLinkHost=u.hostname;returnedLinkPath=u.pathname.slice(0,28)}}catch{}
      console.warn('payway_checkout_unavailable',JSON.stringify({httpStatus:status,providerCode,providerDescription,validation:(Array.isArray(data?.validation_errors)?data.validation_errors:[]).slice(0,8).map(x=>({code:String(x.code||'').slice(0,40),param:String(x.param||'').slice(0,60)})),keys:Object.keys(data||{}).slice(0,12),returnedLinkHost,returnedLinkPath}));
      return res.status(502).json({error:response?.ok?
        'Payway generó una respuesta pero no pudimos abrir el enlace de checkout. Contactá al comercio.':
        'Payway no pudo preparar el pago en este momento. Tu tarjeta no fue cobrada; podés consultar con el comercio.'});
    }
    await run(sql,"UPDATE online_payway_orders SET status='link_created',gateway_payment_id=$2,gateway_operation_id=$3 WHERE id=$1",
      [id,paymentId||paymentUrl,operationId]);
    return res.status(200).json({ok:true,mode:publicLive()?'live':config.mode,payment_url:paymentUrl,order_id:id,total:cents/100,installments,pilot:installments===3&&!three?.available});
  }catch{
    return res.status(500).json({error:'No pudimos preparar la compra. Revisá los datos e intentá nuevamente.'});
  }
};
// Revalida la sesión del panel contra la base antes de atender la petición.
module.exports=require('./_auth').withSession(module.exports);
