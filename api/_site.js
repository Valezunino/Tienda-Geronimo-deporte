// Dominio público de la tienda. Se configura con SITE_DOMAIN en Vercel
// (solo el dominio, sin https:// ni barras, por ejemplo geronimodeportes.com.ar).
const FALLBACK='tienda-geronimo-deporte.vercel.app';
function siteDomain(env=process.env){
  const value=String(env.SITE_DOMAIN||'').trim().toLowerCase()
    .replace(/^https?:\/\//,'').replace(/\/.*$/,'');
  return /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)?value:FALLBACK;
}
module.exports={siteDomain,FALLBACK};
