const { neon } = require('@neondatabase/serverless');
const { financing, unavailable } = require('./_financing');
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','public, max-age=0, s-maxage=30');
  if(req.method!=='GET')return res.status(405).json({error:'Método no permitido.'});
  try {
    if(!process.env.DATABASE_URL)return res.status(200).json({installments:[1,3],three:unavailable()});
    const three=await financing(neon(process.env.DATABASE_URL));
    return res.status(200).json({installments:[1,3],three});
  }catch(error){
    console.warn('financing_public_unavailable',String(error?.code||error?.name||'unknown').slice(0,40));
    return res.status(200).json({installments:[1,3],three:unavailable()});
  }
};
