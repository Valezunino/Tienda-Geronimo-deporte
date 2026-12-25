# Gerónimo Deportes

Tienda web conectada a Neon y publicada en Vercel.

## Estructura

- `angular-preview/`: tienda pública (Angular). Lo que está en `angular-preview/public/` se publica tal cual, incluido el panel `admin.html`, la plantilla CSV y la librería de Excel en `vendor/`.
- `api/`: funciones del servidor en Vercel (catálogo, checkout con Payway y panel).

## Panel de catálogo

Ingresá en `/admin.html`, descargá la plantilla, completá una fila por producto, subí el archivo `.xlsx` o `.csv`, revisá la vista previa y confirmá. La importación actualiza los productos existentes por código, agrega los nuevos y oculta los que no estén en el archivo; el historial de ventas y las fotos se conservan.

Columnas: `nombre`, `categoria`, `precio`, `descripcion`, `talles`, `colores`, `stock`, `imagen`, `etiqueta`. Los campos imagen deben contener una URL pública. Nombre, categoría, precio y stock son obligatorios.

Las variables privadas de acceso y conexión se mantienen en Vercel, no en el repositorio.
