// Temporary sandbox-only validation diagnostic. Returns error field names only.
module.exports=async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET'||process.env.VERCEL_ENV!=='preview')return res.status(404).json({error:'Not found'});
  const mode=String(req.query?.mode||'multi');
  if(!['multi','one','summary','singlelow','urlOrder','onlySuccess','onlyNotify','full'].includes(mode))return res.status(400).json({error:'Invalid mode'});
  const host=String(process.env.VERCEL_URL||'');
  if(!/^tienda-geronimo-deporte-[a-z0-9-]+\.vercel\.app$/.test(host))return res.status(403).json({error:'Invalid preview'});
  if(mode==='full'){
    try{
      const r=await fetch('https://'+host+'/api/checkout',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({items:[{id:31,qty:1},{id:392,qty:1},{id:396,qty:1}]}),
        signal:AbortSignal.timeout(15000)
      });
      const body=await r.json().catch(()=>({}));
      let paymentHost='';
      try{paymentHost=new URL(String(body.payment_url||'')).hostname}catch{}
      return res.status(200).json({mode,checkoutStatus:r.status,ok:body.ok===true,total:body.total||null,hasPaymentUrl:!!body.payment_url,paymentHost,error:body.error||null});
    }catch(e){return res.status(502).json({error:'Checkout test call failed',category:e.name})}
  }
  const items=[
   {id:31,value:46500,description:'Via Venetto Negro M',quantity:1},
   {id:392,value:41000,description:'Via Venetto Uva L',quantity:1},
   {id:396,value:47500,description:'Via Venetto Negro L',quantity:1}
  ];
  const body={
   origin_platform:'Web Geronimo Deportes',currency:'ARS',
   total_price:135000,site:String(process.env.PAYWAY_TEST_SITE_ID),
   success_url:'https://'+host+'/?payway=pendiente',
   cancel_url:'https://'+host+'/?payway=cancelado',
   notifications_url:'https://'+host+'/api/payway-notify?order=diagnostic',
   template_id:Number(process.env.PAYWAY_TEST_CHECKOUT_TEMPLATE_ID),
   installments:[1],plan_gobierno:false,auth_3ds:false,
   public_apikey:String(process.env.PAYWAY_TEST_PUBLIC_KEY)
  };
  if(mode==='multi')body.products=items;
  if(mode==='one'){body.products=[items[0]];body.total_price=46500}
  if(mode==='singlelow'){body.products=[{id:31,value:100,description:'Via Venetto Negro M',quantity:1}];body.total_price=100}
  if(mode==='summary')body.payment_description='Compra de indumentaria deportiva';
  if(['urlOrder','onlySuccess','onlyNotify'].includes(mode))body.products=items;
  const diagnosticId='dab309f0-29cc-466b-a38a-9bdf2a59bf56';
  if(mode==='urlOrder'||mode==='onlySuccess')body.success_url='https://'+host+'/?payway=pendiente&order='+diagnosticId;
  if(mode==='urlOrder'||mode==='onlyNotify')body.notifications_url='https://'+host+'/api/payway-notify?order='+diagnosticId;
  try{
   const response=await fetch('https://developers.decidir.com/api/v1/checkout-payment-button/link',
    {method:'POST',headers:{apikey:String(process.env.PAYWAY_TEST_PRIVATE_KEY),'Content-Type':'application/json'},
     body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
   const data=await response.json().catch(()=>({}));
   const validation=Array.isArray(data.validation_errors)?
     data.validation_errors.slice(0,12).map(v=>({
       code:String(v.code||'').slice(0,50),
       param:String(v.param||v.field||'').slice(0,70)
     })):[];
   return res.status(200).json({mode,httpStatus:response.status,errorType:data.error_type||null,validation,
      responseFields:Object.keys(data),hasPaymentLink:!!data.payment_link});
  }catch(e){return res.status(502).json({mode,error:'Request failed',type:String(e?.name||'Error')})}
};