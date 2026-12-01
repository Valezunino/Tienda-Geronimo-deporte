// Punto de recepción Payway: no confiar en avisos externos sin verificar la transacción.
module.exports = async function paywayNotify(req,res) {
  res.setHeader('Cache-Control','no-store');
  const preview=process.env.VERCEL_ENV==='preview';
  const pilot=process.env.VERCEL_ENV==='production' && process.env.PAYWAY_MODE==='pilot';
  if(!preview&&!pilot)return res.status(404).json({error:'No disponible.'});
  if(req.method!=='POST')return res.status(405).json({error:'Método no permitido.'});
  const length=Number(req.headers['content-length']||0);
  if(length>16384)return res.status(413).json({error:'Notificación demasiado grande.'});
  const body=req.body;
  const event=(body&&typeof body==='object'&&!Array.isArray(body))?body:{};
  // Solo metadatos de identificación, nunca número ni token de tarjeta.
  const operation=String(event.operation_id||event.operationId||event.data?.operation_id||'').slice(0,100);
  const payment=String(event.payment_id||event.data?.payment_id||'').slice(0,100);
  const type=String(event.status||event.type||event.event_type||'').slice(0,50);
  console.info('payway_unverified_notification',JSON.stringify({
    environment:pilot?'pilot_real':'sandbox',
    hasOperation:!!operation,hasPayment:!!payment,eventType:type.replace(/[^a-zA-Z0-9_-]/g,''),
    fields:Object.keys(event).slice(0,15)
  }));
  // No se marca como aprobado, no se crea venta y no se modifica stock acá.
  return res.status(202).json({received:true,verified:false});
};