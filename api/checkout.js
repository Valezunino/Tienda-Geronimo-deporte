const { randomUUID } = require('node:crypto');
const { neon } = require('@neondatabase/serverless');
const GATEWAY = 'https://developers.decidir.com/api/v1/checkout-payment-button/link';
const CHECKOUT_BASE = 'https://developers.decidir.com/web/checkout/';
const ready = () => process.env.VERCEL_ENV === 'preview' &&
  ['DATABASE_URL','PAYWAY_TEST_PRIVATE_KEY','PAYWAY_TEST_PUBLIC_KEY','PAYWAY_TEST_SITE_ID','PAYWAY_TEST_CHECKOUT_TEMPLATE_ID']
    .every(key => !!String(process.env[key] || '').trim());
const run = (sql,statement,args=[]) => sql.query(statement,args);

module.exports = async function checkout(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(req.method==='GET')return res.status(200).json({enabled:ready(),mode:'sandbox'});
  if(req.method!=='POST')return res.status(405).json({error:'Método no permitido.'});
  if(!ready())return res.status(503).json({error:'El pago de prueba no está habilitado.'});
  if(![1,2].includes(Number(process.env.PAYWAY_TEST_CHECKOUT_TEMPLATE_ID)))return res.status(503).json({error:'Configurá el Template ID de checkout de prueba (1 o 2).'});
  const host=String(process.env.VERCEL_URL||'');
  if(!/^tienda-geronimo-deporte-[a-z0-9-]+\.vercel\.app$/.test(host))
    return res.status(503).json({error:'No está disponible el dominio de prueba.'});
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
    let cents=0;const detail=[];
    for(const p of rows){
      const qty=selected.get(Number(p.id));
      if(Number(p.stock)<qty)return res.status(409).json({error:'Stock insuficiente para '+p.name+' · '+(p.sizes||'Único')});
      const price=Number(p.offer_price)>0?Number(p.offer_price):Number(p.price);
      const unitCents=Math.round(price*100);
      if(!Number.isSafeInteger(unitCents)||unitCents<=0)return res.status(409).json({error:'Un producto no tiene precio válido.'});
      cents+=unitCents*qty;
      detail.push({id:Number(p.id),name:p.name,size:p.sizes||'',color:p.colors||'',qty,unitCents});
    }
    if(!Number.isSafeInteger(cents)||cents<1||cents>99999999999)return res.status(400).json({error:'Total inválido.'});
    await run(sql,"CREATE TABLE IF NOT EXISTS online_payway_orders ("+
      "id UUID PRIMARY KEY,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),"+
      "status TEXT NOT NULL DEFAULT 'initiated',total_cents BIGINT NOT NULL,"+
      "items JSONB NOT NULL,gateway_payment_id TEXT)");
    const id=randomUUID();
    await run(sql,"INSERT INTO online_payway_orders(id,status,total_cents,items) VALUES($1,'initiated',$2,$3::jsonb)",
      [id,cents,JSON.stringify(detail)]);
    const base='https://'+host;
    const payload={
      origin_platform:'Web Geronimo Deportes',currency:'ARS',
      products:detail.map(p=>({id:p.id,value:p.unitCents/100,
        description:(p.name+' '+p.color+' '+p.size).trim().slice(0,120),quantity:p.qty})),
      total_price:cents/100,site:String(process.env.PAYWAY_TEST_SITE_ID),
      success_url:base+'/?payway=pendiente&order='+id,
      cancel_url:base+'/?payway=cancelado',
      notifications_url:base+'/api/payway-notify',
      template_id:Number(process.env.PAYWAY_TEST_CHECKOUT_TEMPLATE_ID),
      installments:[1],plan_gobierno:false,auth_3ds:false,
      public_apikey:String(process.env.PAYWAY_TEST_PUBLIC_KEY)
    };
    let response,data={};
    try{
      response=await fetch(GATEWAY,{method:'POST',
        headers:{apikey:process.env.PAYWAY_TEST_PRIVATE_KEY,'Content-Type':'application/json'},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(9000)});
      data=await response.json();
    }catch{
      await run(sql,"UPDATE online_payway_orders SET status='gateway_error' WHERE id=$1",[id]);
      return res.status(502).json({error:'No pudimos conectar con Payway de prueba.'});
    }
    const paymentId=String(data?.payment_id||data?.id||data?.payment?.id||data?.result?.payment_id||'');
    const urlText=String(data?.payment_link||data?.data?.payment_link||data?.url||data?.checkout_url||data?.link||'');
    let paymentUrl='';
    if(response.ok&&/^[a-zA-Z0-9_-]{3,120}$/.test(paymentId))
      paymentUrl=CHECKOUT_BASE+encodeURIComponent(paymentId);
    else if(response.ok&&urlText){
      try{const url=new URL(urlText);
        if(url.protocol==='https:'&&url.hostname==='developers.decidir.com'&&url.pathname.startsWith('/web/checkout/'))paymentUrl=url.href;
      }catch{}
    }
    if(!paymentUrl){
      await run(sql,"UPDATE online_payway_orders SET status='gateway_error' WHERE id=$1",[id]);
      const status=Number(response?.status)||502;
      const providerCode=String(data?.code||data?.error_code||data?.status||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,35);
      console.warn('payway_sandbox_checkout_unavailable',JSON.stringify({httpStatus:status,providerCode,validation:(Array.isArray(data?.validation_errors)?data.validation_errors:[]).slice(0,8).map(x=>({code:String(x.code||'').slice(0,40),param:String(x.param||'').slice(0,60)})),keys:Object.keys(data||{}).slice(0,12)}));
      return res.status(502).json({error:response?.ok?
        'Payway devolvió una respuesta sin enlace de pago. Revisá la configuración del formulario.':
        'Payway rechazó el checkout de prueba (HTTP '+status+(providerCode?', código '+providerCode:'')+'). Revisá el Site ID y Template ID.'});
    }
    await run(sql,"UPDATE online_payway_orders SET status='link_created',gateway_payment_id=$2 WHERE id=$1",
      [id,paymentId||paymentUrl]);
    return res.status(200).json({ok:true,mode:'sandbox',payment_url:paymentUrl,order_id:id,total:cents/100});
  }catch{
    return res.status(500).json({error:'No pudimos preparar la compra de prueba.'});
  }
};