const { neon } = require('@neondatabase/serverless');
const { identity } = require('../_auth');

const COUNTS = Object.freeze([3,6,9]);
const isOwner = req => identity(req)?.role === 'owner';
function db() {
  if (!process.env.DATABASE_URL) throw new Error('Base de datos no configurada.');
  return neon(process.env.DATABASE_URL);
}
async function setup(sql) {
  await sql`CREATE TABLE IF NOT EXISTS store_financing_settings (
    installments INTEGER PRIMARY KEY CHECK (installments IN (3,6,9)),
    surcharge_percent NUMERIC(6,2) NOT NULL DEFAULT 0
      CHECK (surcharge_percent >= 0 AND surcharge_percent <= 100),
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    actor TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`INSERT INTO store_financing_settings (installments) VALUES (3),(6),(9)
    ON CONFLICT (installments) DO NOTHING`;
}
const getPlan = rows => COUNTS.map(count => {
  const record = rows.find(row=>Number(row.installments)===count);
  return {
    installments:count,
    percentage:Number(record?.surcharge_percent||0),
    enabled:record?.enabled===true
  };
});
function validatePlan(value,n) {
  if (!value||typeof value!=='object'||Number(value.installments)!==n||
      typeof value.enabled!=='boolean') return null;
  const percent=Number(value.percentage);
  if (!Number.isFinite(percent)||percent<0||percent>100||
      Math.round(percent*100)!==percent*100) return null;
  return {installments:n,percentage:percent,enabled:value.enabled};
}

module.exports = async function financing(req,res) {
  res.setHeader('Cache-Control','no-store, private');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  if (!isOwner(req)) return res.status(403).json({error:'Solo la cuenta propietaria puede configurar la financiación.'});
  if (!['GET','POST'].includes(req.method))
    return res.status(405).json({error:'Método no permitido.'});
  if (req.method==='POST' && !/^application\/json(?:;|$)/i.test(String(req.headers?.['content-type']||'')))
    return res.status(415).json({error:'La configuración debe enviarse como JSON.'});
  try {
    const sql=db();
    await setup(sql);
    if (req.method==='GET') {
      const rows=await sql`SELECT installments,surcharge_percent,enabled
        FROM store_financing_settings ORDER BY installments`;
      return res.status(200).json({
        plans:getPlan(rows),
        checkoutActivated:process.env.PAYWAY_INSTALLMENTS_CONFIRMED==='true',
        message:'El precio de contado y el pago con tarjeta en una cuota nunca llevan recargo.'
      });
    }
    const values=req.body?.plans;
    if (!Array.isArray(values)||values.length!==3)
      return res.status(400).json({error:'Configurá los planes de 3, 6 y 9 cuotas.'});
    const ordered=COUNTS.map(count=>values.find(v=>Number(v?.installments)===count));
    const plans=ordered.map((v,i)=>validatePlan(v,COUNTS[i]));
    if (plans.some(p=>!p)||new Set(values.map(v=>Number(v?.installments))).size!==3)
      return res.status(400).json({error:'Revisá las cuotas y los porcentajes (entre 0% y 100%, hasta dos decimales).'});
    const actor=String(identity(req)?.email||'propietario').slice(0,160);
    const [a,b,c]=plans;
    const updated=await sql`
      INSERT INTO store_financing_settings(installments,surcharge_percent,enabled,actor)
      VALUES (3,${a.percentage},${a.enabled},${actor}),
             (6,${b.percentage},${b.enabled},${actor}),
             (9,${c.percentage},${c.enabled},${actor})
      ON CONFLICT (installments) DO UPDATE SET
        surcharge_percent=EXCLUDED.surcharge_percent,
        enabled=EXCLUDED.enabled,
        actor=EXCLUDED.actor,
        updated_at=NOW()
      RETURNING installments,surcharge_percent,enabled`;
    try {
      await sql`INSERT INTO admin_audit(actor,action,detail) VALUES
        (${actor},'financing.update',${plans.map(p=>p.installments+' cuotas: '+p.percentage+'% ('+(p.enabled?'configurado':'desactivado')+')').join('; ').slice(0,500)})`;
    } catch(error) {
      console.warn('financing_audit_write_failed',String(error?.code||'unknown').slice(0,35));
    }
    return res.status(200).json({
      saved:true,
      plans:getPlan(updated),
      checkoutActivated:process.env.PAYWAY_INSTALLMENTS_CONFIRMED==='true',
      message:'Porcentajes guardados. No se aplican a los cobros reales hasta homologar los planes con Payway.'
    });
  } catch(error) {
    console.error('financing_settings_error',String(error?.code||error?.name||'unknown').slice(0,60));
    return res.status(503).json({error:'No pudimos cargar la configuración. Intentá nuevamente.'});
  }
};
