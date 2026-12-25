// Ejecuta una preparación de la base (CREATE TABLE IF NOT EXISTS, etc.) una sola
// vez por instancia de la función, en lugar de en cada petición. Si falla, se
// vuelve a intentar en la próxima petición.
function once(fn) {
  let pending = null;
  return sql => (pending ??= Promise.resolve().then(() => fn(sql)).catch(error => { pending = null; throw error; }));
}
module.exports = { once };
