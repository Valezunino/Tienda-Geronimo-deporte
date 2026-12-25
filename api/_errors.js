// Errores que se pueden mostrar al usuario (validaciones escritas por nosotros).
// Cualquier otro error (base de datos, red, etc.) se registra en los logs de
// Vercel y al navegador solo le llega un mensaje genérico.
class UserError extends Error {
  constructor(message) { super(message); this.name = 'UserError'; this.expose = true; }
}
function publicMessage(error, fallback, tag = 'api_error') {
  if (error && error.expose === true && error.message) return error.message;
  console.error(tag, String(error?.code || error?.name || 'unknown').slice(0, 60), String(error?.message || '').slice(0, 200));
  return fallback;
}
function sendError(res, error, fallback, tag) {
  const exposed = error && error.expose === true;
  return res.status(exposed ? 400 : 500).json({ error: publicMessage(error, fallback, tag) });
}
module.exports = { UserError, publicMessage, sendError };
