# App Roquitas

App para el celular que anota los ingresos y egresos de Roquitas, la producción, el stock y los pedidos, todo en la planilla de Google Sheets. Es una PWA (una página web que se instala como app) y la planilla es su única base de datos.

- **La app** (`index.html`, `app.js`, etc.) se publica en GitHub Pages.
- **El backend** (`apps-script/`) es un Google Apps Script que se pega dentro de la planilla.

## Despliegue

### 1. Pegar el script en la planilla

1. Abrí la planilla → **Extensiones → Apps Script**.
2. Borrá lo que haya en `Código.gs` y pegá el contenido de `apps-script/Code.gs`.
3. Creá otro archivo de secuencia de comandos llamado `Setup` y pegá `apps-script/Setup.gs`.
4. En **Configuración del proyecto** (el engranaje) tildá "Mostrar el archivo de manifiesto appsscript.json". Volvé al editor y reemplazá su contenido por `apps-script/appsscript.json`.

### 2. Configurar el PIN

En **Configuración del proyecto → Propiedades del script** agregá una propiedad:

- Propiedad: `PIN`
- Valor: el PIN que van a usar Mili y Diego. Que tenga **6 caracteres o más**.

El PIN vive solo ahí. No lo escribas en ningún archivo.

### 3. Correr `setup()`

1. En el editor elegí la función `setup` y tocá **Ejecutar**. La primera vez Google pide permisos: aceptalos.
2. Mirá el **Registro de ejecución**: lista lo que hizo y avisa si alguna fórmula da error.

Qué hace `setup()`:

| Pestaña | Qué pasa |
|---|---|
| Movimientos | Se crea. Acá escribe la app, una fila por movimiento. La columna O "Pedido ID" dice de qué pedido es cada entrega. |
| Producción | Se crea. Una fila por tanda fabricada: ID, Cargado el, Fecha, Producto, Cantidad, Cargado por. |
| Pedidos | Se crea. Una fila por pedido: ID, Cargado el, Cliente, Producto, Cantidad, Fecha de entrega, Canal, Nota, Cargado por. Lo entregado y lo que falta no está acá: lo calcula el script. |
| Config | Se crea con productos, precios de referencia y costo unitario. Si ya existía, solo le agrega **"Stock desde"** cuando falta: la etiqueta en la primera fila libre de la columna F (desde la 6) y la fecha del día a su derecha. El registro dice en qué celda quedó. Nunca cambia esa fecha. |
| VENTAS (respaldo) | Copia de VENTAS tal como estaba. Se crea solo si no existe. |
| VENTAS | La tabla pasa a leer las ventas desde Movimientos. Se van las ventas de ejemplo y la fila TOTALES, la guía pasa a la columna O y se agrega la columna M "Canal de venta". |
| Resumen mensual | Se crea. Una fila por mes, toda calculada, con las unidades producidas de cada producto. |
| Eliminados | Si ya existe, se inserta (una sola vez) la columna O "Pedido ID": "Eliminado el" y "Eliminado por" pasan a P y Q. |
| Costos y Precios | No se toca. |

`Eliminados`, `Producción eliminada` y `Pedidos eliminados` no las crea `setup()`: aparecen solas la primera vez que se elimina algo de ese tipo desde la app. Guardan la fila eliminada tal cual, más "Eliminado el" y "Eliminado por". No entran en ningún cálculo.

Se puede correr todas las veces que haga falta: no borra datos, no pisa Config ni el respaldo.

### 4. Publicar la web app

1. **Implementar → Nueva implementación → Aplicación web**.
2. Ejecutar como: **Yo**. Quién tiene acceso: **Cualquier usuario**.
3. Copiá la **URL de la aplicación web** (termina en `/exec`).

### 5. Conectar la app

Abrí `config.js` y reemplazá `PEGAR_ACA_LA_URL_DE_LA_WEB_APP` por esa URL.

### 6. Subir a GitHub Pages

1. Creá un repositorio en GitHub y subí todos los archivos de esta carpeta.
2. En el repositorio: **Settings → Pages → Branch: `main`, carpeta `/ (root)` → Save**.
3. En un par de minutos la app queda en `https://TU-USUARIO.github.io/NOMBRE-DEL-REPO/`.

Con una cuenta gratuita el repositorio es público. No hay secretos en el código, pero la URL de la web app queda a la vista: lo único que protege la planilla es el PIN.

### 7. Probar

1. Abrí la app, poné el PIN y cargá una venta y un egreso de prueba.
2. En la planilla revisá que aparezcan en **Movimientos**, que la venta se vea en **VENTAS** y que **Resumen mensual** tenga la fila del mes.
3. Menú **Roquitas → Revisar fórmulas (diagnóstico)** (aparece al recargar la planilla): tiene que decir que ninguna fórmula da error.
4. Borrá a mano las filas de prueba de Movimientos.

Este paso importa: las fórmulas de VENTAS y Resumen mensual recién muestran datos cuando hay un movimiento cargado.

## Actualizar a la versión con producción, stock y pedidos (script 1.1.0, app v6)

Hacelo en este orden:

1. **Script:** pegá los `Code.gs` y `Setup.gs` nuevos encima de los viejos (paso 1).
2. **Correr `setup()`** (paso 3) y leer el registro: tiene que crear Producción y Pedidos, poner "Stock desde" en Config e insertar la columna "Pedido ID" en Eliminados.
3. **Publicar el script:** **Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar**. La URL no cambia.
4. **Subir la app** a GitHub (todos los archivos, incluidos los nuevos `calculos.js` y `deslizar.js`).
5. **Revisar** con **Roquitas → Revisar fórmulas (diagnóstico)** que ninguna fórmula dé error.
6. **Stock inicial:** contá las bolsas que hay y cargalas desde la app como una producción por producto, con la fecha de "Stock desde".

Si la app nueva llega a un celular antes de que el script esté publicado, no se pierde nada: la producción, los pedidos y las entregas quedan guardados en el celular, con un cartel que lo explica, y se mandan solos cuando la planilla tiene el script 1.1.0.

## Instalar en el celular

**Android (Chrome)**

1. Abrí la URL de la app en Chrome.
2. Menú ⋮ → **Agregar a la pantalla principal** (o **Instalar app**).
3. Abrila desde el ícono, poné el PIN y elegí quién carga.

**iPhone (Safari)**

1. Abrí la URL en **Safari** (desde Chrome no se puede instalar).
2. Botón **Compartir** → **Agregar a inicio**.
3. Abrila desde el ícono, poné el PIN y elegí quién carga.

El PIN y el nombre se piden una sola vez por celular. En iPhone se piden de nuevo al instalarla, aunque ya los hayas puesto en Safari.

## Uso diario

La barra de abajo tiene cuatro pestañas: **Inicio**, **Movimientos**, **Stock** y **Pedidos**. El botón "atrás" de Android y el gesto de atrás del iPhone vuelven de un formulario a la pestaña, y de cualquier pestaña a Inicio.

- **Inicio:** totales del mes, stock de cada producto, el botón para anotar, el resumen de pedidos y el historial del mes actual.
- **Movimientos:** el historial de cualquier mes (botón del calendario), con filtros y búsqueda.
- **Sin señal:** lo que se carga queda guardado en el celular con la etiqueta "sin enviar" y se manda solo al recuperar conexión. En iPhone se manda cuando abrís la app, no en segundo plano. Si abrís la app sin señal, muestra lo último que trajo de la planilla con el aviso "Sin conexión · datos de las HH:MM".
- **Corregir un error:** deslizá la fila hacia la izquierda (en el historial, en la producción o en los pedidos), tocá **Eliminar** y confirmá. Después anotalo de nuevo bien. Cualquiera de los dos puede eliminar cualquier cosa. Lo eliminado no se pierde: pasa a su pestaña de eliminados con la fecha y quién lo eliminó. Para recuperar un movimiento, copiá la fila de vuelta a Movimientos (columnas A a O). Si ya está en la planilla, eliminar necesita conexión; si todavía está "sin enviar", se borra solo del celular.
- **Cambiar precios o agregar productos:** editá la pestaña Config. Si agregás un producto, corré `setup()` otra vez para que aparezca en Resumen mensual.
- **Ganancia y caja:** la ganancia es ventas menos costo de lo vendido; la caja es ingresos menos egresos. La materia prima solo resta en la caja.
- **Ahorro acumulado:** 50% de toda la ganancia histórica menos los egresos de categoría "Retiro de ahorro".
- **Costo de cada venta:** se guarda al momento de cargarla (columna N de Movimientos). Si después sube el chocolate, las ventas viejas no cambian.
- **PIN equivocado 5 veces:** la app se bloquea 15 minutos para todos y después se libera sola.

### Producción y stock

- **Registrar producción:** desde **Anotar un movimiento → PRODUCCIÓN**, o desde la pestaña **Stock**. La producción no mueve plata: no aparece en Movimientos, ventas, caja ni ganancia.
- **Stock de cada producto** = unidades producidas − unidades vendidas, contando solo lo que tiene fecha desde **"Stock desde"** (Config). La app no deja cargar producción con fecha anterior.
- **Stock inicial:** se carga como una producción con la fecha de "Stock desde". Las ventas de ese mismo día también se restan, así que contá las bolsas al empezar el día (o poné "Stock desde" al día siguiente).
- **Vender sin stock:** la venta se guarda igual y la app avisa "Stock insuficiente: quedarían N bolsas". El stock negativo se ve en rojo.
- Si falta "Stock desde" en Config, el stock cuenta todo lo cargado y la pestaña Stock lo avisa.
- Stock, pedidos y resumen cruzan por el nombre del producto. Si lo renombrás en Config, lo viejo deja de sumar.

### Pedidos

- **Registrar pedido:** cliente, producto, cantidad de bolsas, fecha de entrega, canal (para precargar el precio) y una nota opcional.
- **Entregar:** abre la venta ya cargada con el cliente, el producto, lo que falta y el precio del canal. Todo se puede cambiar. Se pueden hacer entregas parciales: el pedido muestra el avance y lo que falta.
- **Entregado** = suma de las ventas vinculadas al pedido. Cuando no falta nada, pasa a **Entregados** (abajo, por mes). Si se entregó de más, dice por ejemplo "22 de 20".
- **Vencidos:** los pendientes con la fecha de entrega pasada se ven en rojo y quedan primero.
- **Ficha:** tocá un pedido para ver sus datos y sus entregas, y para **Entregar** o **Editar**. Editar mantiene el mismo pedido, así las entregas siguen vinculadas. Si bajás la cantidad por debajo de lo ya entregado, la app avisa antes de guardar.
- **Eliminar un pedido** no borra sus ventas. **Eliminar una venta** de un pedido hace que el pedido vuelva a mostrar lo que falta.
- **Debajo de los pedidos**, una tarjeta por producto compara el stock con las bolsas que faltan entregar ("85 / 100"): verde si alcanza.
- El mes de la pestaña Pedidos elige qué **Entregados** se ven; los pendientes se ven siempre todos.

## Mantenimiento

- **Cambiar el PIN:** editá la propiedad `PIN` del script. La app lo va a pedir de nuevo en cada celular.
- **Cambiar el script:** después de editar, **Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar**. Así la URL no cambia. Si creás una implementación nueva, cambia la URL y hay que actualizar `config.js`.
- **Cambiar la app:** subí los archivos y aumentá el número de `CACHE` en `sw.js` (`roquitas-v6` → `roquitas-v7`) y el de `VERSION` en `app.js` (`v6` → `v7`). Si agregás un archivo, sumalo a la lista de `sw.js`. Los celulares toman la versión nueva la segunda vez que abren la app. Para saber qué versión está corriendo, mirá el pie de Inicio ("Cargando como Diego · v6").
- **No escribir a mano** en la tabla de VENTAS ni en Resumen mensual: son calculadas y un valor suelto bloquea las fórmulas.

## Archivos

| Archivo | Para qué |
|---|---|
| `index.html`, `styles.css` | Pantallas y estilo |
| `app.js` | Pantallas, navegación, formularios e historial |
| `calculos.js` | Stock y avance de los pedidos en el celular (lo de la planilla más lo que falta enviar) |
| `deslizar.js` | Deslizar una fila para eliminar |
| `api.js` | Llamadas al Apps Script |
| `cola.js` | Cola de lo que falta enviar |
| `formato.js` | Montos y fechas en formato argentino |
| `config.js` | URL de la web app |
| `sw.js`, `manifest.webmanifest`, `icons/` | Instalación y uso sin señal |
| `apps-script/Code.gs` | `doPost` (agregar, listar, borrar, producción, pedidos), validación, PIN, cálculo de stock y pedidos |
| `apps-script/Setup.gs` | `setup()` y diagnóstico |
