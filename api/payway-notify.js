// Solo entorno de prueba. Recibir una notificación NO confirma el pago.
module.exports = async function paywayNotify(req,res) {
  res.setHeader('Cache-Control','no-store');
  if(process.env.VERCEL_ENV!=='preview')return res.status(404).json({error:'No disponible.'});
  if(req.method!=='POST')return res.status(405).json({error:'Método no permitido.'});
  // Nunca modificar stock ni marcar la orden como abonada sin verificar el pago con Payway.
  return res.status(202).json({received:true,verified:false});
};