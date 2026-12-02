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
