const { identity } = require('../_auth');
module.exports = (req,res) => {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  if(req.method!=='GET')return res.status(405).json({error:'Método no permitido.'});
  const user=identity(req);
  if(!user)return res.status(401).json({authenticated:false});
  return res.status(200).json({
    authenticated:true,
    role:String(user.role||''),
    permissions:Array.isArray(user.permissions)?user.permissions:[]
  });
};
// Revalida la sesión del panel contra la base antes de atender la petición.
module.exports=require('../_auth').withSession(module.exports);
