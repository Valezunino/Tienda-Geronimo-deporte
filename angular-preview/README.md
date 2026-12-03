# Gerónimo Deportes — Angular 22

Migración de la tienda y del panel administrativo a Angular, usando las APIs existentes en Vercel y Neon.

## Estado

- El catálogo consulta el inventario real y sus imágenes a través de `/api/products`.
- El checkout Angular envía el pedido, los datos del comprador y la modalidad de entrega al backend real `/api/checkout`.
- Los datos de tarjeta se ingresan en Payway. **Las cuotas y sus tasas no se inventan**: actualmente el backend solicita únicamente un pago. No se anuncian cuotas con o sin interés que no estén habilitadas.
- El retorno de Payway consulta `/api/payment-status`; una redirección no se toma como aprobación.
- El panel Angular utiliza `/api/admin/session` y los permisos del backend existente. Los cambios están deshabilitados fuera del dominio principal por seguridad.
- El frontend Angular conserva un carrito local hasta que el backend confirme pago aprobado.
- La tienda principal sigue intacta hasta la validación y aprobación del cambio a Angular.

## Compilar

```bash
npm install
npm run build
```

En este repositorio, `vercel.json` en la raíz compila la aplicación Angular y mantiene la carpeta `/api` para funciones del servidor.

## Pendiente para producción definitiva

1. Validar el flujo de checkout **con una operación real aprobada** y su conciliación con Payway; los rechazos de montos bajos conocidos aún requieren confirmación técnica de Payway.
2. Comprobar con una compra real que venta, stock, notificación y estado se registren una sola vez.
3. Alcanzar paridad con todas las herramientas del panel anterior, incluidas importaciones y exportaciones Excel y mantenimiento completo de imágenes y variantes.
4. Confirmar o configurar los planes de cuotas reales de Payway, si el comercio los tiene habilitados.

No publicar un plan de financiación sin condiciones verificadas.


## Cuotas Payway (3, 6 y 9) — habilitación controlada

La tienda no inventa intereses, cuotas promocionales ni costos financieros.

La API de checkout entrega \`installmentOptions\` desde una lista verificada por el servidor. El comprador elige la cantidad de cuotas habilitadas y el backend vuelve a verificarla antes de generar un link de Payway con \`installments: [cantidadElegida]\`.

**Por defecto siempre se permite solo 1 pago.** Para activar cuotas adicionales en Vercel (entorno Production):

- \`PAYWAY_ALLOWED_INSTALLMENTS=1,3,6,9\`: solo plazos expresamente habilitados por Payway para el establecimiento.
- \`PAYWAY_INSTALLMENTS_CONFIRMED=true\`: activar únicamente cuando Payway confirme la habilitación, la compatibilidad del endpoint de checkout y el comportamiento de los intereses para cada tarjeta.

Configurar ambos valores en producción y **redesplegar**. Nunca cambiar esta configuración basándose solamente en un simulador o en promociones genéricas que no correspondan a la cuenta.

La tienda no muestra etiquetas “sin interés” ni un costo financiero hipotético. El interés, importe por cuota, costo financiero y total final deberán ser mostrados y confirmados en el proveedor de pagos, de acuerdo con el banco/emisor y las promociones válidas. Antes de habilitar cobros públicos, comprobar que dichos importes corresponden con lo que Payway autoriza y con la conciliación en Neon.

Mientras el cobro general está en modo \`PAYWAY_MODE=pilot\`, solo la cuenta propietaria puede iniciar un checkout real.
