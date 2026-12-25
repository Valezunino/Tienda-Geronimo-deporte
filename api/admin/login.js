const { neon } = require('@neondatabase/serverless');
const { issue, clearCookie, ownerEmail } = require('../_auth');
const { verifyPassword, hashPassword, safeEqualText } = require('../_passwords');

// Límite de intentos fallidos en una ventana de 15 minutos.
const MAX_PER_EMAIL = 5;
const MAX_PER_IP = 20;
const WRONG = 'Correo o contraseña incorrectos.';

function clientIp(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return (forwarded || String(req.headers?.['x-real-ip'] || '') || 'desconocida').slice(0, 64);
}

async function setupAttempts(sql) {
  await sql`CREATE TABLE IF NOT EXISTS admin_login_attempts(
    id BIGSERIAL PRIMARY KEY,
    email TEXT NOT NULL,
    ip TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;
  await sql`CREATE INDEX IF NOT EXISTS admin_login_attempts_email_idx ON admin_login_attempts(email, created_at)`;
  await sql`CREATE INDEX IF NOT EXISTS admin_login_attempts_ip_idx ON admin_login_attempts(ip, created_at)`;
}

async function isBlocked(sql, email, ip) {
  const rows = await sql`SELECT
      COUNT(*) FILTER (WHERE email=${email})::int AS by_email,
      COUNT(*) FILTER (WHERE ip=${ip})::int AS by_ip
    FROM admin_login_attempts
    WHERE created_at > NOW() - INTERVAL '15 minutes' AND (email=${email} OR ip=${ip})`;
  return rows[0].by_email >= MAX_PER_EMAIL || rows[0].by_ip >= MAX_PER_IP;
}

module.exports = async function login(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'DELETE') { clearCookie(res); return res.status(200).json({ ok: true }); }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  if (!process.env.ADMIN_PASSWORD || !process.env.ADMIN_SESSION_SECRET)
    return res.status(503).json({ error: 'Acceso no configurado.' });

  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
  const password = String(req.body?.password || '').slice(0, 200);
  const ip = clientIp(req);
  if (!email || !password) return res.status(400).json({ error: 'Ingresá tu correo y contraseña.' });

  // Si la base no responde, el límite no puede consultarse: se registra en los
  // logs y se sigue, para no dejar al dueño afuera por una caída de la base.
  let sql = null;
  try {
    sql = neon(process.env.DATABASE_URL);
    await setupAttemptsOnce(sql);
    if (await isBlocked(sql, email, ip))
      return res.status(429).json({ error: 'Demasiados intentos fallidos. Esperá 15 minutos y volvé a intentar.' });
  } catch (error) {
    console.warn('login_rate_limit_unavailable', String(error?.code || error?.name || 'unknown').slice(0, 40));
  }

  const succeed = async (user) => {
    if (sql) { try { await sql`DELETE FROM admin_login_attempts WHERE email=${email} OR created_at < NOW() - INTERVAL '1 day'`; } catch {} }
    issue(res, user);
    return res.status(200).json({ ok: true, role: user.role, permissions: user.permissions });
  };
  const fail = async () => {
    if (sql) { try { await sql`INSERT INTO admin_login_attempts(email, ip) VALUES(${email}, ${ip})`; } catch {} }
    return res.status(401).json({ error: WRONG });
  };

  // Cuenta propietaria (variables de entorno de Vercel).
  const owner = ownerEmail();
  if (safeEqualText(email, owner) && safeEqualText(password, process.env.ADMIN_PASSWORD))
    return succeed({ email: owner, role: 'owner', permissions: ['*'] });

  // Cuentas de empleados.
  if (!sql) return fail();
  try {
    const rows = await sql`SELECT u.id, u.email, u.password_hash, r.name AS role, r.permissions
      FROM admin_users u JOIN admin_roles r ON r.id=u.role_id
      WHERE lower(u.email)=lower(${email}) AND u.active=true LIMIT 1`;
    const account = rows[0];
    if (!account) return fail();
    const check = verifyPassword(password, account.password_hash);
    if (!check.ok) return fail();
    if (check.needsUpgrade) {
      try { await sql`UPDATE admin_users SET password_hash=${hashPassword(password)} WHERE id=${account.id}`; }
      catch (error) { console.warn('password_upgrade_failed', String(error?.code || 'unknown').slice(0, 40)); }
    }
    const roleName = String(account.role || '');
    return succeed({
      email: account.email,
      role: roleName.trim().toLowerCase() === 'owner' ? 'Rol owner' : roleName,
      permissions: (Array.isArray(account.permissions) ? account.permissions : []).filter(p => p !== '*')
    });
  } catch (error) {
    console.error('login_error', String(error?.code || error?.name || 'unknown').slice(0, 40));
    return res.status(401).json({ error: WRONG });
  }
};
// Preparar las tablas una sola vez por instancia.
const setupAttemptsOnce=require('../_once').once(setupAttempts);
