/**
 * TEMPORARY sandbox-only diagnostic. No customer data, database writes,
 * purchases or charges. Remove after validation.
 */
module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET'||process.env.VERCEL_ENV!=='preview')return res.status(404).json({error:'Unavailable'});
 const env=process.env;
 const host=String(env.VERCEL_URL||'');
 if(!/^tienda-geronimo-deporte-[a-z0-9-]+\.vercel\.app$/.test(host))return res.status(404).json({error:'Unknown preview'});
 const base='https://'+host;
 const body={
  origin_platform:'Web Geronimo Deportes',
  currency:'ARS',
  products:[{id:11,value:100,description:'Articulo de prueba',quantity:1}],
  total_price:100,
  site:String(env.PAYWAY_TEST_SITE_ID||''),
  success_url:base+'/?payway=pendiente',
  cancel_url:base+'/?payway=cancelado',
  notifications_url:base+'/api/payway-notify?order=diagnostic',
  template_id:Number(env.PAYWAY_TEST_TEMPLATE_ID),
  installments:[1],
  plan_gobierno:false,
  public_apikey:String(env.PAYWAY_TEST_PUBLIC_KEY||''),
  auth_3ds:false
 };
 const templateRaw=String(env.PAYWAY_TEST_TEMPLATE_ID||'').trim();
 const variant=String(req.query?.variant||'original');
 if(variant==='oneNumber')body.template_id=1;
 if(variant==='oneString')body.template_id='1';
 if(variant==='actualString')body.template_id=templateRaw;
 const templateInfo={present:templateRaw.length>0, numericOnly:/^[0-9]+$/.test(templateRaw),length:templateRaw.length,asNumberFinite:Number.isFinite(Number(templateRaw))};
 const endpoint='https://developers.decidir.com/api/v1/checkout-payment-button/link';
 const sanitize=(value)=>{
  if(value===null||value===undefined)return value;
  if(typeof value==='string'){
   let cleaned=value.slice(0,600);
   for(const secret of [env.PAYWAY_TEST_PRIVATE_KEY,env.PAYWAY_TEST_PUBLIC_KEY,env.DATABASE_URL].filter(Boolean)){
    cleaned=cleaned.replaceAll(secret,'[redacted]');
   }
   return cleaned;
  }
  if(Array.isArray(value))return value.slice(0,15).map(sanitize);
  if(typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>/^(field|param|parameter|message|description|code|error|error_type|validation_errors|details|type|value|reason)$/i.test(k)).slice(0,15).map(([k,v])=>[k, k==='value'?'[redacted]':sanitize(v)]));
  return value;
 };
 try{
 const result=await fetch(endpoint,{method:'POST',
  headers:{'apikey':String(env.PAYWAY_TEST_PRIVATE_KEY||''),'Content-Type':'application/json'},
  body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 const raw=await result.text();let data={};
 try{data=JSON.parse(raw)}catch{data={message:raw.slice(0,500)}}
 return res.status(200).json({httpStatus:result.status,
  error_type:sanitize(data.error_type),description:sanitize(data.description),
  validation_errors:sanitize(data.validation_errors),fields:Object.keys(data||{}).slice(0,12),
  inputFields:Object.keys(body),templateInfo,variant,
  paymentLinkInfo:(()=>{
    const u=String(data?.payment_link||'');if(!u)return null;
    try{const parsed=new URL(u);return {protocol:parsed.protocol,hostname:parsed.hostname,pathPrefix:parsed.pathname.slice(0,35),hasQuery:!!parsed.search}}
    catch{return {relative:true,length:u.length,prefix:u.slice(0,20)}}
  })()});
 }catch(e){return res.status(502).json({error:'Sandbox diagnostic network failed',category:e?.name||'Error'})}
};