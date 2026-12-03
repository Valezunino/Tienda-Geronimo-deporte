// Habilitación segura de cuotas para Gerónimo Deportes.
// Solo publicar plazos confirmados en la cuenta real del comercio en Payway.
// La tasa, el CFT y la elegibilidad por tarjeta NO se infieren desde estos plazos.
const SUPPORTED = Object.freeze([1,3,6,9]);

function availableInstallments(env=process.env) {
  if (String(env.PAYWAY_INSTALLMENTS_CONFIRMED||'').toLowerCase() !== 'true') return [1];
  const configured = String(env.PAYWAY_ALLOWED_INSTALLMENTS||'1')
    .split(',')
    .map(x=>x.trim())
    .filter(x=>/^(1|3|6|9)$/.test(x))
    .map(Number);
  return [...new Set([1,...configured])]
    .filter(n=>SUPPORTED.includes(n))
    .sort((a,b)=>a-b);
}

function validateInstallments(value,env=process.env) {
  // Ninguna elección enviada por el navegador puede habilitar planes nuevos.
  if (value===null||value===undefined||value==='') return 1;
  const number=Number(value);
  return Number.isSafeInteger(number)&&availableInstallments(env).includes(number) ? number : null;
}

module.exports = { availableInstallments, validateInstallments };
