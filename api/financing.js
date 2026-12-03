const { neon } = require('@neondatabase/serverless');
const { financing, unavailable } = require('./_financing');
const noQuote = () => ({enabled:false,percentage:null});
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','public, max-age=0, s-maxage=30');
  if(req.method!=='GET')return res.status(405).json({error:'Método no permitido.'});
  try {
    if(!process.env.DATABASE_URL)return res.status(200).json({installments:[1,3],three:unavailable(),quote:noQuote()});
    const sql=neon(process.env.DATABASE_URL);
    const three=await financing(sql);
    // Mostrar la simulación configurada en el panel sin afirmar que Payway ya homologó las cuotas.
    const rows=await sql`SELECT enabled,surcharge_percent FROM store_financing_settings WHERE installments=3 LIMIT 1`;
    const plan=rows?.[0],percentage=Number(plan?.surcharge_percent);
    const quote=plan?.enabled===true && Number.isFinite(percentage) && percentage>=0 && percentage<=100
      ? {enabled:true,percentage} : noQuote();
    return res.status(200).json({installments:[1,3],three,quote});
  }catch(error){
    console.warn('financing_public_unavailable',String(error?.code||error?.name||'unknown').slice(0,40));
    return res.status(200).json({installments:[1,3],three:unavailable(),quote:noQuote()});
  }
};
