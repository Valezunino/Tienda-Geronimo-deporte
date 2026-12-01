// Payway notifications are untrusted until reconciled with the payment API.
const {neon}=require('@neondatabase/serverless');
const paymentStatus=require('./payment-status');
module.exports=async function notify(req,res){
 res.setHeader('Cache-Control','no-store');
 if(!['production','preview'].includes(process.env.VERCEL_ENV))return res.status(404).json({error:'No disponible'});
 if(req.method!=='POST')return res.status(405).json({error:'Método no permitido'});
 if(Number(req.headers?.['content-length']||0)>16384)return res.status(413).json({error:'Notificación demasiado grande'});
 const e=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)?req.body:{};
 const operation=String(e.operation_id||e.operationId||e.data?.operation_id||'').trim();
 if(!/^[a-zA-Z0-9_-]{5,100}$/.test(operation))return res.status(202).json({received:true,verified:false});
 try{
  const sql=neon(process.env.DATABASE_URL);
  const orders=await sql.query("SELECT id FROM online_payway_orders WHERE gateway_operation_id=$1 AND status='link_created' AND created_at>NOW()-INTERVAL '30 days' LIMIT 1",[operation]);
  if(!orders.length)return res.status(202).json({received:true,verified:false});
  // No trust is placed in the webhook's status: verify from Payway's authenticated API.
  let verified='pending';
  const mockRes={status(){return this},setHeader(){},json(v){verified=v?.status||'pending';return this}};
  await paymentStatus({method:'GET',query:{order:String(orders[0].id)}},mockRes);
  return res.status(202).json({received:true,verified:['paid','paid_stock_review','rejected'].includes(verified)});
 }catch{
  return res.status(202).json({received:true,verified:false});
 }
};