# Gerónimo Deportes — Angular 22

Frontend experimental, independiente del sitio publicado. **No procesa pagos reales ni modifica stock.**

## Ejecutar

```bash
npm install
npm start
```

## Compilar

```bash
npm run build
```

## Integración de datos

El catálogo se consulta mediante `/api/products`, que Vercel redirige en esta demo a la API pública actual de Gerónimo Deportes. Las imágenes se sirven desde la tienda original.

## Navegación

Inicio / filtros por categoría / búsqueda / ficha de producto con color, talle y fotos / carrito con cantidades / checkout demo separado.

No se incluyen claves de Payway. El checkout está deliberadamente en modo de demostración hasta completar la migración del backend y la conciliación de pagos.
