const { neon }=require('@neondatabase/serverless');
const { records, uniqueVerifiedPayment, stateOf }=require('./_payway-matcher');
const settleSQL="\nWITH current_order AS MATERIALIZED (\n SELECT id,total_cents,items,buyer_name FROM online_payway_orders WHERE id=$1::uuid AND status='link_created' FOR UPDATE\n),\nitems_wanted AS MATERIALIZED (\n SELECT (x->>'id')::bigint AS product_id,(x->>'qty')::int AS qty,(x->>'unitCents')::bigint AS unit_cents\n FROM current_order o CROSS JOIN LATERAL jsonb_array_elements(o.items) x\n),\nlocked AS MATERIALIZED (\n SELECT p.id,p.name,p.sizes,p.colors,p.stock,w.qty,w.unit_cents\n FROM products p JOIN items_wanted w ON p.id=w.product_id\n WHERE p.active=TRUE AND p.deleted_at IS NULL ORDER BY p.id FOR UPDATE OF p\n),\nvalid AS (\n SELECT ((SELECT COUNT(*) FROM items_wanted)=(SELECT COUNT(*) FROM locked)\n AND (SELECT COUNT(*) FROM items_wanted)>0\n AND COALESCE((SELECT BOOL_AND(qty>0 AND stock>=qty AND unit_cents>0) FROM locked),false)\n AND (SELECT COALESCE(SUM(qty*unit_cents),0) FROM items_wanted)=(SELECT total_cents FROM current_order)) AS ok\n),\nnew_sale AS (\n INSERT INTO admin_sales(actor,customer_name,payment_method,total)\n SELECT 'Payway online',COALESCE(o.buyer_name,''),'Payway',o.total_cents/100.0\n FROM current_order o CROSS JOIN valid v WHERE v.ok RETURNING id\n),\nupdated_stock AS (\n UPDATE products p SET stock=p.stock-l.qty,updated_at=NOW()\n FROM locked l CROSS JOIN new_sale s WHERE p.id=l.id RETURNING p.id\n),\nsale_lines AS (\n INSERT INTO admin_sale_items(sale_id,product_id,product_name,quantity,unit_price,line_total)\n SELECT s.id,l.id,CONCAT_WS(' · ',l.name,NULLIF(l.sizes,''),NULLIF(l.colors,'')),\n l.qty,l.unit_cents/100.0,l.qty*l.unit_cents/100.0\n FROM locked l CROSS JOIN new_sale s RETURNING id\n),\nmovements AS (\n INSERT INTO inventory_movements(product_id,product_name,actor,movement,quantity,reason,sale_id)\n SELECT l.id,CONCAT_WS(' · ',l.name,NULLIF(l.sizes,''),NULLIF(l.colors,'')),\n 'Payway online','salida',l.qty,'Venta online aprobada por Payway',s.id\n FROM locked l CROSS JOIN new_sale s RETURNING id\n),\nmarked AS (\n UPDATE online_payway_orders o\n SET status=CASE WHEN EXISTS(SELECT 1 FROM new_sale) THEN 'paid' ELSE 'paid_stock_review' END,\n paid_at=NOW(),gateway_tx_id=$2,sale_id=(SELECT id FROM new_sale)\n FROM current_order q WHERE o.id=q.id\n RETURNING o.status,o.sale_id\n)\nSELECT status,sale_id FROM marked";
const conf=()=>process.env.VERCEL_ENV==='production'?
 {url:'https://ventasonline.payway.com.ar/api/v2/payments',key:process.env.PAYWAY_PROD_PRIVATE_KEY,site:process.env.PAYWAY_PROD_SITE_ID}:
 {url:'https://developers.decidir.com/api/v2/payments',key:process.env.PAYWAY_TEST_PRIVATE_KEY,site:process.env.PAYWAY_TEST_SITE_ID};
const safe=s=>['paid','paid_stock_review','rejected'].includes(s)?s:'pending';
module.exports=async function status(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET')return res.status(405).json({error:'Método no permitido.'});
 if(!['production','preview'].includes(process.env.VERCEL_ENV))return res.status(404).json({error:'No disponible.'});
 const id=String(req.query?.order||'');
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
  return res.status(400).json({error:'Pedido inválido.'});
 try{
  const sql=neon(process.env.DATABASE_URL);
  const rows=await sql.query("SELECT id,status,total_cents,gateway_operation_id,verified_at FROM online_payway_orders WHERE id=$1",[id]);
  if(!rows.length)return res.status(404).json({error:'Pedido no encontrado.'});
  const order=rows[0];
  if(order.status!=='link_created'||!order.gateway_operation_id)return res.status(200).json({status:safe(order.status)});
  const {url,key,site}=conf();
  if(!key||!site)return res.status(200).json({status:'pending'});
  const last=order.verified_at?new Date(order.verified_at).getTime():0;
  if(Date.now()-last<15000)return res.status(200).json({status:'pending'});
  const check=await sql.query("UPDATE online_payway_orders SET verified_at=NOW() WHERE id=$1 AND (verified_at IS NULL OR verified_at<NOW()-INTERVAL '15 seconds') RETURNING id",[id]);
  if(!check.length)return res.status(200).json({status:'pending'});
  // The redirect or webhook is not evidence of approval: only the authenticated API is.
  const base=url+'?offset=0&pageSize=100&merchantId='+encodeURIComponent(site);
  const addresses=[
    base+'&siteOperationId='+encodeURIComponent(order.gateway_operation_id),
    base
  ];
  const providerResponses=await Promise.allSettled(addresses.map(async address=>{
    const response=await fetch(address,{
      method:'GET',headers:{apikey:String(key),accept:'application/json'},
      signal:AbortSignal.timeout(6800)
    });
    if(!response.ok)throw new Error('payway_http_'+response.status);
    return response.json();
  }));
  const payloads=providerResponses.filter(r=>r.status==='fulfilled').map(r=>r.value);
  if(!payloads.length){
    console.warn('payway_verify_provider_unavailable',{order:id});
    return res.status(200).json({status:'pending'});
  }
  const byId=new Map();
  for(const payload of payloads)for(const payment of records(payload).slice(0,100)){
    const paymentId=String(payment?.id||'');
    if(paymentId)byId.set(paymentId,payment);
  }
  const verification=uniqueVerifiedPayment([...byId.values()],order,site);
  if(!verification.matched){
    const shape=[...byId.values()].slice(0,5).map(p=>({
      keys:Object.keys(p||{}).filter(k=>!/(card|email|phone|name|address|customer|token|bin|holder|account)/i.test(k)).slice(0,32),
      status:String(p?.status||'').slice(0,24),
      amount:Number(p?.amount),currency:String(p?.currency||'').slice(0,6),
      hasMerchant:Boolean(p?.site_id||p?.merchant_id||p?.site),
      paymentIdType:typeof p?.id,
      referenceFields:['site_transaction_id','site_operation_id','siteOperationId','operation_id','checkout_operation_id','payment_description','description'].filter(k=>p?.[k]!=null),
      siteTransactionPrefix:String(p?.site_transaction_id||'').slice(0,4),
      siteTransactionSuffix:String(p?.site_transaction_id||'').slice(-5),
      hasMatchingOrderDescription:[p?.description,p?.payment_description].some(v=>String(v||'').toLowerCase().includes('gd'+id.replace(/-/g,'')))
    }));
    console.info('payway_verification_no_match',{order:id,reason:verification.reason,records:byId.size,shape});
    return res.status(200).json({status:'pending'});
  }
  const decision=stateOf(verification.status);
  if(decision==='rejected'){
    await sql.query("UPDATE online_payway_orders SET status='rejected',gateway_tx_id=$2 WHERE id=$1 AND status='link_created'",[id,verification.paymentId]);
    return res.status(200).json({status:'rejected'});
  }
  if(decision!=='approved')return res.status(200).json({status:'pending'});
  const settled=await sql.query(settleSQL,[id,verification.paymentId]);
  if(settled.length)return res.status(200).json({status:settled[0].status});
  const latest=await sql.query("SELECT status FROM online_payway_orders WHERE id=$1",[id]);
  return res.status(200).json({status:safe(latest[0]?.status)});
 }catch(error){
  console.warn('payway_verify_failed',String(error?.code||error?.name||'unknown').slice(0,50));
  return res.status(200).json({status:'pending'});
 }
};