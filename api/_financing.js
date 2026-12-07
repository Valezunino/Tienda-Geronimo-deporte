// 3 cuotas únicamente tras homologación de las condiciones comerciales
// y de exhibición financiera (CFT/TEA). Sin eso se compra en 1 pago.
const threeVerified=(env=process.env)=>{
  const tea=Number(env.PAYWAY_3_TEA),cft=Number(env.PAYWAY_3_CFT);
  return env.PAYWAY_INSTALLMENTS_CONFIRMED==='true'
    &&env.PAYWAY_3_CHARGE_MODE==='merchant_total'
    &&String(env.PAYWAY_3_TEA||'').trim()!==''
    &&String(env.PAYWAY_3_CFT||'').trim()!==''
    &&Number.isFinite(tea)&&tea>=0&&tea<=1000
    &&Number.isFinite(cft)&&cft>=0&&cft<=1000;
};
const unavailable=()=>({available:false,percentage:null,tea:null,cft:null});
// Configuración comercial válida para un ensayo REAL, solo con sesión propietaria.
// No implica que la TEA/CFT ni la modalidad estén homologadas en el checkout.
async function configuredQuote(sql) {
  const rows=await sql`SELECT enabled,surcharge_percent FROM store_financing_settings WHERE installments=3 LIMIT 1`;
  const p=rows?.[0],percentage=Number(p?.surcharge_percent);
  if(p?.enabled!==true||!Number.isFinite(percentage)||percentage<0||percentage>100)
    return {enabled:false,percentage:null};
  return {enabled:true,percentage};
}
async function financing(sql,env=process.env){
  if(!threeVerified(env))return unavailable();
  const rows=await sql`SELECT surcharge_percent,enabled
    FROM store_financing_settings WHERE installments=3 LIMIT 1`;
  const p=rows?.[0];
  const percent=Number(p?.surcharge_percent);
  if(!p||p.enabled!==true||!Number.isFinite(percent)||percent<0||percent>100)return unavailable();
  return {available:true,percentage:percent,tea:Number(env.PAYWAY_3_TEA),cft:Number(env.PAYWAY_3_CFT)};
}
function financeUnitCents(unitCents,percent){
  if(!Number.isSafeInteger(unitCents)||unitCents<=0||
     !Number.isFinite(percent)||percent<0||percent>100)throw new Error('Importe financiado inválido');
  const financed=Math.round(unitCents*(100+percent)/100);
  if(!Number.isSafeInteger(financed)||financed<=0)throw new Error('Importe financiado inválido');
  return financed;
}
module.exports={financing,configuredQuote,financeUnitCents,threeVerified,unavailable};
