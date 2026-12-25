// Pedidos pagados por la tienda online (Payway): datos de contacto y entrega,
// estado del cobro y marca de "entregado". Los pagos aprobados que quedaron sin
// stock (paid_stock_review) se destacan para que no pasen desapercibidos.
const { neon } = require('@neondatabase/serverless');
const { identity, allowed, withSession } = require('../_auth');

function db() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL no está configurada');
  return neon(process.env.DATABASE_URL);
}
async function setup(sql) {
  // La tabla ya existe en producción; esto solo la crea si se arma una base nueva.
  await sql`CREATE TABLE IF NOT EXISTS online_payway_orders(
    id UUID PRIMARY KEY,
    status TEXT NOT NULL,
    total_cents BIGINT NOT NULL,
    items JSONB NOT NULL DEFAULT '[]',
    payway_environment TEXT NOT NULL DEFAULT '',
    buyer_name TEXT NOT NULL DEFAULT '',
    buyer_email TEXT NOT NULL DEFAULT '',
    buyer_phone TEXT NOT NULL DEFAULT '',
    delivery_method TEXT NOT NULL DEFAULT 'retiro',
    delivery_address TEXT NOT NULL DEFAULT '',
    delivery_city TEXT NOT NULL DEFAULT '',
    delivery_zip TEXT NOT NULL DEFAULT '',
    gateway_payment_id TEXT,
    gateway_operation_id TEXT,
    gateway_tx_id TEXT,
    verified_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    sale_id BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`ALTER TABLE online_payway_orders ADD COLUMN IF NOT EXISTS handled_at TIMESTAMPTZ`;
  await sql`ALTER TABLE online_payway_orders ADD COLUMN IF NOT EXISTS handled_by TEXT NOT NULL DEFAULT ''`;
  await sql`CREATE TABLE IF NOT EXISTS admin_audit(id BIGSERIAL PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL DEFAULT '',created_at TIMESTAMPTZ DEFAULT NOW())`;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const user = identity(req);
  if (!user) return res.status(401).json({ error: 'Iniciá sesión.' });
  if (!allowed(req, 'sales.view') && !allowed(req, 'sales.manage'))
    return res.status(403).json({ error: 'Tu rol no tiene permiso para ver los pedidos online.' });
  try {
    const sql = db();
    await setupOnce(sql);
    if (req.method === 'GET') {
      const all = String(req.query?.all || '') === '1';
      const orders = all
        ? await sql`SELECT id,status,total_cents,items,payway_environment,buyer_name,buyer_email,buyer_phone,delivery_method,delivery_address,delivery_city,delivery_zip,paid_at,sale_id,handled_at,handled_by,created_at FROM online_payway_orders ORDER BY created_at DESC LIMIT 300`
        : await sql`SELECT id,status,total_cents,items,payway_environment,buyer_name,buyer_email,buyer_phone,delivery_method,delivery_address,delivery_city,delivery_zip,paid_at,sale_id,handled_at,handled_by,created_at FROM online_payway_orders WHERE status IN ('paid','paid_stock_review') OR (status='link_created' AND created_at>NOW()-INTERVAL '3 days') ORDER BY (status='paid_stock_review') DESC, (handled_at IS NULL) DESC, created_at DESC LIMIT 300`;
      const pending = await sql`SELECT COUNT(*) FILTER (WHERE status='paid' AND handled_at IS NULL)::int AS to_deliver, COUNT(*) FILTER (WHERE status='paid_stock_review' AND handled_at IS NULL)::int AS stock_review FROM online_payway_orders`;
      return res.status(200).json({ orders, summary: pending[0] });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
    if (!allowed(req, 'sales.manage')) return res.status(403).json({ error: 'Tu rol no puede modificar pedidos.' });
    const body = req.body || {};
    const id = String(body.id || '');
    if (!UUID.test(id)) return res.status(400).json({ error: 'Pedido inválido.' });
    if (body.action === 'handled' || body.action === 'unhandled') {
      const done = body.action === 'handled';
      const actor = String(user.email || 'usuario').slice(0, 160);
      const rows = done
        ? await sql`UPDATE online_payway_orders SET handled_at=NOW(),handled_by=${actor} WHERE id=${id}::uuid AND status IN ('paid','paid_stock_review') RETURNING id,buyer_name`
        : await sql`UPDATE online_payway_orders SET handled_at=NULL,handled_by='' WHERE id=${id}::uuid RETURNING id,buyer_name`;
      if (!rows.length) return res.status(404).json({ error: 'No encontramos ese pedido pagado.' });
      await sql`INSERT INTO admin_audit(actor,action,detail) VALUES(${actor},${done ? 'online.order.handled' : 'online.order.reopened'},${'Pedido online ' + id.slice(0, 8) + ' · ' + (rows[0].buyer_name || '')})`;
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'Acción no reconocida.' });
  } catch (error) {
    console.error('online_orders_error', String(error?.code || error?.name || 'unknown').slice(0, 60));
    return res.status(500).json({ error: 'No pudimos cargar los pedidos online. Intentá nuevamente.' });
  }
}
module.exports = withSession(handler);
// Preparar las tablas una sola vez por instancia.
const setupOnce=require('../_once').once(setup);
