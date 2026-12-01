const { neon }=require('@neondatabase/serverless');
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
  const address=url+'?offset=0&pageSize=10&siteOperationId='+encodeURIComponent(order.gateway_operation_id)+'&merchantId='+encodeURIComponent(site);
  let payload={};
  try{
   const response=await fetch(address,{method:'GET',headers:{apikey:String(key),accept:'application/json'},signal:AbortSignal.timeout(8500)});
   if(!response.ok)return res.status(200).json({status:'pending'});
   payload=await response.json();
  }catch{return res.status(200).json({status:'pending'})}
  const list=Array.isArray(payload.results)?payload.results:Array.isArray(payload.data?.results)?payload.data.results:Array.isArray(payload.payments)?payload.payments:[];
  const match=list.find(p=>{
   const tx=String(p.site_transaction_id||p.site_operation_id||p.siteOperationId||p.operation_id||'');
   const merchant=String(p.site_id||p.site||p.merchant_id||'');
   return tx===String(order.gateway_operation_id)&&merchant===String(site)
     &&String(p.currency||'ARS').toUpperCase()==='ARS'
     &&Number(p.amount)===Number(order.total_cents)
     &&String(p.id||'').length>0;
  });
  if(!match)return res.status(200).json({status:'pending'});
  const state=String(match.status||'').toLowerCase();
  if(state==='rejected'){
   await sql.query("UPDATE online_payway_orders SET status='rejected' WHERE id=$1 AND status='link_created'",[id]);
   return res.status(200).json({status:'rejected'});
  }
  if(state!=='approved')return res.status(200).json({status:'pending'});
  const settled=await sql.query(settleSQL,[id,String(match.id)]);
  if(settled.length)return res.status(200).json({status:settled[0].status});
  const latest=await sql.query("SELECT status FROM online_payway_orders WHERE id=$1",[id]);
  return res.status(200).json({status:safe(latest[0]?.status)});
 }catch(error){
  console.warn('payway_verify_failed',String(error?.code||error?.name||'unknown').slice(0,50));
  return res.status(200).json({status:'pending'});
 }
};