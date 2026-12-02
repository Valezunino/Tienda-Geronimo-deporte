/**
 * Payment reconciliation matcher for Payway Argentina (Decidir 2).
 * The checkout callback and browser redirects are never proof of payment.
 * Only a result fetched with the merchant's server-side private key can settle an order.
 */
const orderReference = id => 'gd'+String(id||'').replace(/-/g,'').toLowerCase();
const str = value => value === null || value === undefined ? '' : String(value).trim();
function records(body){
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.results)) return body.results;
  if (Array.isArray(body?.data?.results)) return body.data.results;
  if (Array.isArray(body?.payments)) return body.payments;
  return [];
}
function referenceOf(payment){
  const references=[
    payment?.site_transaction_id,payment?.site_operation_id,payment?.siteOperationId,
    payment?.operation_id,payment?.checkout_operation_id,payment?.checkout_operation?.id
  ].map(str).filter(Boolean);
  const descriptions=[
    payment?.description,payment?.payment_description,payment?.order_description,
    payment?.payment?.description,payment?.payment?.payment_description
  ].map(str).filter(Boolean);
  return {references,descriptions};
}
/**
 * A match requires an unambiguous, merchant-generated reference. Never match
 * solely on amount, date, card, buyer name, payment status or webhook metadata.
 */
function identify(payment,order,site) {
  if (!payment || typeof payment !== 'object') return {matched:false,reason:'record_invalid'};
  const {references,descriptions}=referenceOf(payment);
  const checkoutOperation=str(order.gateway_operation_id);
  const uniqueReference=orderReference(order.id);
  const byOperation=Boolean(checkoutOperation&&references.includes(checkoutOperation));
  const byOrder=descriptions.some(x=>x.toLowerCase().includes(uniqueReference));
  if (!byOperation&&!byOrder)return {matched:false,reason:'reference_missing'};
  const merchant=str(payment.site_id||payment.merchant_id||payment.site);
  if(merchant&&merchant!==str(site))return {matched:false,reason:'merchant_mismatch'};
  // Decidir V2 payment.amount is in centavos, as defined in the official SDK.
  if(!Number.isSafeInteger(Number(payment.amount))||Number(payment.amount)!==Number(order.total_cents))
    return {matched:false,reason:'amount_mismatch'};
  const currency=str(payment.currency).toUpperCase();
  if(currency&&currency!=='ARS')return {matched:false,reason:'currency_mismatch'};
  const id=str(payment.id);
  if(!id||!(/^[0-9A-Za-z_-]{1,100}$/.test(id)))return {matched:false,reason:'payment_id_invalid'};
  return {matched:true,paymentId:id,status:str(payment.status).toLowerCase(),reference:byOrder?'order_description':'checkout_operation'};
}
function uniqueVerifiedPayment(list,order,site){
  const candidates=records(list).map(p=>({payment:p,check:identify(p,order,site)}))
    .filter(x=>x.check.matched);
  if(candidates.length!==1)return {matched:false,reason:candidates.length?'multiple_payments':'no_matching_payment',count:candidates.length};
  return {matched:true,payment:candidates[0].payment,...candidates[0].check};
}
function stateOf(status){
  if(status==='approved')return 'approved';
  if(['rejected','declined','denied'].includes(status))return 'rejected';
  return 'pending';
}
module.exports={records,identify,uniqueVerifiedPayment,stateOf,orderReference};
