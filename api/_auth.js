const crypto=require('node:crypto');
function secret(){if(!process.env.ADMIN_SESSION_SECRET)throw new Error('Falta ADMIN_SESSION_SECRET');return process.env.ADMIN_SESSION_SECRET}
function sign(v){return crypto.createHmac('sha256',secret()).update(v).digest('base64url')}
function issue(res,user={}){const data=Buffer.from(JSON.stringify({exp:Date.now()+8*3600000,...user})).toString('base64url');res.setHeader('Set-Cookie',`gd_admin=${data}.${sign(data)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=28800`)}
function clearCookie(res){res.setHeader('Set-Cookie','gd_admin=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0')}
// Correo de la cuenta propietaria. Se configura con ADMIN_EMAIL en Vercel.
function ownerEmail(){return String(process.env.ADMIN_EMAIL||'geronimodeporte@gmail.com').trim().toLowerCase()}
// Lee la cookie firmada, sin consultar la base.
function cookieIdentity(req){try{const t=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('gd_admin='))?.slice(9);if(!t)return null;const[d,s]=t.split('.'),a=Buffer.from(s||''),b=Buffer.from(sign(d||''));if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return null;const u=JSON.parse(Buffer.from(d,'base64url').toString());return u.exp>Date.now()?u:null}catch{return null}}
// Si la petición pasó por withSession, devuelve el usuario ya revalidado en la base.
function identity(req){return req&&req.__gdVerified?req.__gdUser:cookieIdentity(req)}
function authorized(req){return !!identity(req)}
function allowed(req,p){const u=identity(req);return !!u&&(u.role==='owner'||u.permissions?.includes('*')||u.permissions?.includes(p))}
// Las cuentas de empleados se revalidan en cada petición: si la cuenta se
// desactivó, cambió de correo o de rol, la sesión vieja deja de valer o toma
// los permisos actuales. La cuenta propietaria viene de variables de Vercel.
async function verifySession(req,load){
  if(!req||req.__gdVerified)return identity(req);
  const u=cookieIdentity(req);
  let result=null;
  if(u&&u.role==='owner'&&String(u.email||'').toLowerCase()===ownerEmail())result=u;
  else if(u&&u.email&&process.env.DATABASE_URL){
    try{
      const rows=load?await load(u.email):await defaultLoad(u.email);
      const row=rows?.[0];
      if(row&&row.active===true){
        const name=String(row.role||'');
        // Un rol de la base nunca puede hacerse pasar por la cuenta propietaria.
        result={...u,role:name.trim().toLowerCase()==='owner'?'Rol owner':name,permissions:(Array.isArray(row.permissions)?row.permissions:[]).filter(p=>p!=='*')};
      }
    }catch(e){console.warn('admin_session_check_failed',String(e?.code||e?.name||'unknown').slice(0,40));result=null}
  }
  req.__gdVerified=true;req.__gdUser=result;
  return result;
}
async function defaultLoad(email){
  const {neon}=require('@neondatabase/serverless');
  const sql=neon(process.env.DATABASE_URL);
  return sql`SELECT u.active,r.name AS role,r.permissions FROM admin_users u JOIN admin_roles r ON r.id=u.role_id WHERE lower(u.email)=lower(${String(email)}) LIMIT 1`;
}
function withSession(handler){return async function(req,res){await verifySession(req);return handler(req,res)}}
module.exports={issue,clearCookie,authorized,allowed,identity,verifySession,withSession,cookieIdentity,ownerEmail};
