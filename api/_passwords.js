// Contraseñas de las cuentas del panel.
// Formato nuevo: "scrypt$<sal hex>$<hash hex>", con una sal aleatoria por cuenta.
// Formato viejo: solo el hash, con ADMIN_SESSION_SECRET como sal compartida.
// Las cuentas viejas siguen entrando y se pasan al formato nuevo al iniciar sesión.
const crypto = require('node:crypto');
const KEYLEN = 64;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, KEYLEN).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function safeEqualHex(a, b) {
  const x = Buffer.from(String(a), 'utf8'), y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Devuelve { ok, needsUpgrade }.
function verifyPassword(password, stored) {
  const value = String(stored || '');
  if (value.startsWith('scrypt$')) {
    const [, salt, hash] = value.split('$');
    if (!salt || !hash) return { ok: false, needsUpgrade: false };
    const actual = crypto.scryptSync(String(password), salt, KEYLEN).toString('hex');
    return { ok: safeEqualHex(actual, hash), needsUpgrade: false };
  }
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || !value) return { ok: false, needsUpgrade: false };
  const legacy = crypto.scryptSync(String(password), secret, KEYLEN).toString('hex');
  const ok = safeEqualHex(legacy, value);
  return { ok, needsUpgrade: ok };
}

// Compara dos textos sin revelar por el tiempo de respuesta cuánto coinciden.
function safeEqualText(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

module.exports = { hashPassword, verifyPassword, safeEqualText };
