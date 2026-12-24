# Tempo — registro de tiempo personal

Clon minimalista de Clockify en modo oscuro. El frontend sigue siendo HTML, CSS y JavaScript puro; ahora corre junto a un backend Node.js muy pequeño que guarda todo en un archivo JSON persistente.

## Ejecutar (un contenedor)

Requiere Docker con Compose:

```bash
docker compose up -d --build
```

`--build` hace falta solo la primera vez. El contenedor lee el código de esta carpeta: los cambios en `public/` se ven al recargar la página, y si cambia `server.js` o se cae, el servidor se reinicia solo (lo hace `watch.js`, que revisa el archivo cada segundo; también funciona al cambiar de rama con git). Si cambia `watch.js`, hay que correr `docker compose restart`.

Luego abre <http://localhost:43871>.

Para detenerlo:

```bash
docker compose down
```

Los datos **no se pierden** al detener, reiniciar o recrear el contenedor: viven en el volumen `tempo-data`, montado en `/data/tempo.json` dentro del contenedor.

### Quién puede entrar

Al correrlo en tu PC, Tempo solo se abre desde ese mismo equipo, en <http://localhost:43871>. Cada PC tiene su propio Tempo con sus propios datos.

### Deploy: entrar desde celulares y otros equipos

En el equipo o servidor donde se haga el deploy, Tempo **tiene que permitir la entrada desde celulares y otros dispositivos**. Viene cerrado, así que hay que abrirlo:

1. Crea un archivo `.env` junto a `docker-compose.yml` (no se sube a git) con esta línea:

   ```
   TEMPO_BIND=0.0.0.0
   ```

2. Aplica el cambio (`restart` no alcanza):

   ```bash
   docker compose up -d
   ```

3. Permite el puerto TCP 43871 en el firewall del equipo.
4. Desde el celular, en la misma red, abre `http://IP-DEL-EQUIPO:43871`. La IP se ve con `ipconfig` (Windows), `ip addr` (Linux) o en los ajustes de red (Mac).

Si se entra con un dominio (por ejemplo, `tempo.miempresa.com`), agrégalo también al `.env`; varios van separados por comas. Sin eso, Tempo responde "Dominio no permitido". Las IP y los nombres de la red local (`mi-pc`, `mi-mac.local`) ya funcionan.

```
TEMPO_HOSTS=tempo.miempresa.com
```

Sin Docker, arranca con la variable `HOST=0.0.0.0` (y `TEMPO_HOSTS` si hace falta) en lugar de los pasos 1 y 2.

**Antes de abrirlo, ten en cuenta:**

- Tempo no tiene usuarios ni contraseña: quien pueda entrar ve y cambia todos los datos. Ábrelo solo en una red de confianza.
- Todos los que entren a un mismo deploy comparten un solo registro. Si cada persona quiere el suyo, necesita su propio Tempo.
- **No lo publiques directo en internet.** Para entrar desde fuera de la red, usa una VPN (por ejemplo, Tailscale) o ponlo detrás de un proxy con HTTPS y contraseña.

### Ejecutar sin Docker

También puedes correrlo directamente con Node 18+:

```bash
npm start
```

Abre <http://localhost:43871>. En este modo el archivo es `./data/tempo.json`.

## ¿JSON o base de datos?

Para un uso personal mantengo **JSON como base de datos**:

- es exactamente el mismo formato que descarga/importa la app;
- no hay dependencias ni migraciones;
- con un solo archivo en un volumen es fácil copiarlo, respaldarlo o moverlo;
- escrituras atómicas (temporal + rename) para no corromperlo si se corta la energía.

SQLite sería útil si fueran muchos usuarios o consultas complejas; aquí no aporta lo suficiente.

## Importar tus datos actuales

1. Corre el contenedor y abre <http://localhost:43871>.
2. Pulsa **Importar** en la barra lateral.
3. Selecciona tu JSON guardado.
4. Tempo combina entradas y temas con los actuales. Lo que está igual no se toca. Si un registro es distinto (mismo `id`, o mismo día y hora de inicio), eliges cuál dejar y puedes juntar las etiquetas de los dos.

Al importar y al exportar eliges el periodo: todo, hoy, 7 o 30 días, un día o un rango de fechas. Importar un periodo solo combina esos días; el resto de tu registro no cambia.

El JSON incluye siempre tu biblioteca completa y las etiquetas en uso. Las etiquetas nuevas se guardan solas en la biblioteca al registrar o importar.

### Usar Tempo en dos PCs

Exporta el JSON en un PC e impórtalo en el otro. Cada tema y etiqueta tiene un id que no cambia, así que:

- Si renombras un tema en un PC, al importar se renombra también en el otro (gana el cambio más reciente), sin conflictos en los registros.
- Si el mismo tema se creó en los dos PCs, queda uno solo con el mismo id en ambos.
- Si quitas algo de la biblioteca en un PC, el otro también lo quita al importar.
- `PayComp` y `paycomp` son el mismo tema: se escribe como está en la biblioteca.

## Formato del archivo (versión 3)

Cada tema y etiqueta se guarda una vez; los registros apuntan a su `id`.

```jsonc
{
  "version": 3,
  "settings": { "goalHours": 8 },               // meta diaria
  "themes": [                                    // temas generales y específicos
    { "id": "…", "type": "general", "name": "PayComp", "saved": true, "updatedAt": "…" }
  ],
  "tags": [ { "id": "…", "name": "Jira", "saved": true, "updatedAt": "…" } ],
  "records": [
    // entrada: fin menor que el inicio = termina al día siguiente; puede llevar segundos (temporizador)
    { "id": "…", "kind": "entry", "date": "2026-12-14", "start": "09:00", "end": "10:00",
      "generalId": "…", "specificId": null, "description": "…", "tagIds": ["…"],
      "createdAt": "…", "updatedAt": "…" },
    // bloque ajustable: las partes no se guardan, se calculan al abrir
    { "id": "…", "kind": "block", "date": "2026-12-14", "start": "08:00", "end": "17:00", "lunch": "auto", … }
  ],
  "recurring": [ { "id": "…", "name": "Daily PayComp", "start": "09:30", "end": "09:40", "generalId": "…", … } ],
  "activeTimer": null,
  "createdAt": "…",
  "updatedAt": "…"
}
```

- `saved`: está en la biblioteca. Lo que no está guardado ni se usa desaparece solo. Lo que se quita de la biblioteca queda con `"removed": true` para que el otro PC se entere.
- Los archivos viejos (versión 1 y 2, con `entries`, `blocks` y `library`) se convierten solos al abrir o importar. La primera vez que se guarda en versión 3, el servidor deja una copia del archivo viejo en `tempo.v2-backup.json`, junto a `tempo.json`.
- Una versión de Tempo anterior a esta no sabe leer el formato 3.

## Registrar rápido

### Horas

Escribe la hora como te salga: `8`, `830`, `5pm`, `5:30 pm` o `15:00`. Sin AM/PM, de 1 a 6 se toma como tarde y de 7 a 11 como mañana. Las exportaciones a Excel y CSV siguen en 24 horas.

### Bloques ajustables

Activa **Ajustar a los huecos del día** para registrar un rango largo (por ejemplo, de 8 AM a 5 PM). Tempo guarda el bloque y calcula sus partes dejando fuera el almuerzo y las demás entradas del día.

- Las partes se recalculan con cada cambio: si agregas, mueves o borras una reunión, el bloque se acomoda.
- Editar o eliminar una parte afecta al bloque completo.
- El almuerzo dura 1 hora. En automático es a la 1 PM, o a las 12 PM si hay algo registrado a la 1. También puedes fijar otra hora o quitarlo.
- Para convertir una entrada ya guardada, edítala y activa la misma opción.
- Dos entradas fijas, o dos bloques, que se pisan no se reparten solos: Tempo avisa.

### Pegar texto

**Pegar texto** acepta una línea por registro y uno o varios días. Muestra cómo quedaría todo antes de guardar.

```
14/12/2026
almuerzo 1pm
8:00-8:30am | Onix interno | Reuniones | Reunion daily | #Daily
9:30-9:40am | PayComp | Reuniones | Reunion daily | #Daily
8am-5pm* | PayComp | Desarrollo de tareas Jira | Ajustes del módulo | #Jira #Backend
```

- Orden: `horas | tema general | tema específico | descripción | #etiquetas`. Solo son obligatorios las horas y el tema general.
- `*` después de las horas: bloque ajustable.
- Fecha: `14/12/2026`, `14/12`, `hoy` o `ayer`. Sin fecha se usa la del formulario.
- Almuerzo (opcional): `almuerzo 12pm`, `almuerzo no`. Sin esa línea es automático.

**Con una IA:** en ese diálogo, **Copiar instrucciones para la IA** copia el formato con tus temas, etiquetas y tareas repetidas. Pégalo en el chat de la IA, cuéntale qué hiciste y pega su respuesta en Tempo.

## Funcionalidades

- Entradas con fecha, inicio, fin, duración calculada, tema general, tema específico, descripción y **etiquetas opcionales** (palabras clave separadas por comas).
- Cronómetro en vivo.
- Tareas repetidas (dailies, reunión con Andrés…) que creas, editas y eliminas. Cada una es un botón que rellena el formulario; solo ajustas la hora.
- Meta diaria configurable (8 h por defecto), con lo que falta o sobra cada día.
- Deshacer al guardar, editar, pegar o eliminar.
- Totales por día, total de hoy, semana actual y media diaria.
- Distribución por temas.
- Búsqueda y filtros por texto, tema y periodo (Hoy, 7 días, 30 días, Todo).
- Selector de etiquetas con búsqueda: separa las generales de los tickets (`SCRUM-260`), con los más recientes primero, y crea las que falten.
- Etiquetas opcionales por entrada: se muestran como palabras clave en una fila aparte de la card, no junto a los temas principales.
- Biblioteca de temas y etiquetas: guardar, renombrar, eliminar, vaciar y reutilizar. Las etiquetas se guardan por separado y puedes aplicar varias a la vez con un clic.
- Reutilizar una entrada mantiene su fecha original.
- Editar y eliminar entradas.
- Guardado automático en servidor; se recarga al volver a la pestaña. Si el servidor no responde, los cambios se guardan solos cuando vuelve (sin cerrar la pestaña).
- Varias pestañas a la vez: si otra guardó antes, se combinan los cambios. Si las dos tocaron el mismo registro, gana el cambio más reciente.
- Atajos: `Ctrl/Cmd + Enter` guarda entrada, `Enter` en un tema o etiqueta lo guarda en la biblioteca, `Ctrl/Cmd + K` enfoca búsqueda.

## Estructura

```
tempo-app/
├── Dockerfile
├── docker-compose.yml
├── server.js                  # servidor HTTP + API /api/db
├── package.json
├── data/                      # JSON local cuando corres sin Docker (no se sube)
├── test/                      # pruebas de la lógica y del armado de la página (npm test)
└── public/
    ├── index.html             # esqueleto: dice dónde va cada parte
    ├── views/                 # partes de la página (el servidor las junta)
    │   ├── styles.html        # lista de hojas de estilo, en orden
    │   ├── scripts.html       # carga js/app.js (módulo)
    │   ├── sidebar.html, topbar.html, timer.html, composer.html, filters.html, log.html
    │   └── dialogs/           # edit, paste, library, export, import, merge, recurring, theme, confirm
    ├── css/
    │   ├── base/              # variables (colores, espacios) y reset
    │   ├── layout/            # app, sidebar y main
    │   └── components/        # un archivo por componente
    └── js/
        ├── core/              # lógica pura, sin pantalla ni datos guardados
        │   ├── utils.js       # fechas, duraciones, comparar y limpiar nombres
        │   ├── schedule.js    # horas AM/PM, bloques ajustables y cruces
        │   ├── paste.js       # leer registros pegados como texto
        │   └── prompt.js      # instrucciones para que una IA los escriba
        ├── data/              # la base: reglas, carga y guardado
        │   ├── registry.js    # temas y etiquetas con id (una sola vez cada uno)
        │   ├── storage.js     # formato del archivo, migración, leer y guardar
        │   ├── export.js      # JSON, CSV y Excel
        │   ├── queries.js     # filtros, grupos por día y totales
        │   ├── library.js     # biblioteca de temas y etiquetas
        │   ├── records.js     # entradas, bloques y vista previa al guardar
        │   ├── recurring.js   # tareas repetidas
        │   ├── importer.js    # comparar y combinar al importar
        │   ├── merge.js       # combinar cambios de varias pestañas al guardar
        │   └── state.js       # estado: guardar, recargar, deshacer, preferencias
        ├── ui/                # pantalla: un archivo por parte
        │   ├── ui.js          # avisos y confirmaciones
        │   ├── render.js      # resumen, filtros, temas y registro por día
        │   ├── form.js        # campos compartidos por registrar y editar
        │   ├── composer.js    # formulario principal y cronómetro
        │   ├── tags.js        # selector de etiquetas
        │   ├── timer.js       # cronómetro en vivo
        │   └── dialogs/
        │       ├── edit.js        # editar y eliminar
        │       ├── paste.js       # pegar registros
        │       ├── recurring.js   # tareas repetidas
        │       ├── library.js     # biblioteca de temas y etiquetas
        │       └── data.js        # exportar, importar y borrar
        └── app.js             # arranque: conecta los módulos
```

Los módulos de `data/` (salvo `state.js`) reciben la base y no guardan: `state.js` aplica sus cambios y guarda. Así la lógica se prueba sin navegador.

### Módulos de JavaScript

Cada archivo de `js/` es un módulo: arriba dice qué usa (`import { Storage } from "./storage.js";`) y exporta lo suyo (`export const Library = { … }`). La página carga solo `js/app.js` y el navegador trae el resto siguiendo los `import`, en el orden correcto. No hay variables globales.

Las pruebas importan los módulos directo (`test/schedule.test.mjs`). `public/js/package.json` le dice a Node que esos archivos son módulos.

### Cómo se arma la página

`index.html` es solo el esqueleto. Donde va cada parte tiene una línea como `<!-- include views/composer.html -->`, y al pedir la página el servidor (`renderHTML` en `server.js`) la reemplaza por ese archivo. El navegador recibe una sola página completa, igual que antes. Por eso la app se abre siempre a través del servidor, no abriendo el archivo directo.

Para agregar un diálogo: crea `views/dialogs/nombre.html`, agrega su línea `include` en `index.html` y, si necesita estilos o código, su archivo en `css/components/` (sumándolo a `views/styles.html`) y en `js/ui/dialogs/` (importándolo desde quien lo use).

Cada archivo de `css/` tiene todo lo de su parte, incluidos al final sus ajustes para pantallas chicas (`/* Pantallas chicas */`). El orden de `views/styles.html` importa: si dos reglas chocan, gana la que se carga después.

## Pruebas

```bash
npm test
```

## API

- `GET /api/health` → `{ "ok": true }`
- `GET /api/db` → documento JSON completo, con su versión en la cabecera `ETag`
- `PUT /api/db` → guarda el documento completo; responde `{ "ok": true, "updatedAt": "..." }` y el nuevo `ETag`. Requiere la cabecera `If-Match` con el `ETag` leído: sin ella responde `428`, y si los datos cambiaron desde entonces, `409` sin guardar nada

`GET /api/db` acepta `If-None-Match` con el último `ETag`: si nada cambió, responde `304` sin datos. Las respuestas van comprimidas (gzip) si el navegador lo acepta. El tope por guardado es de 32 MB, unos 65.000 registros.

Si el archivo de datos no se puede leer o está dañado, la API responde con error y no lo modifica.

El frontend usa esos endpoints como única fuente de verdad. Ya no depende de `localStorage` ni de vincular un archivo con el navegador, así que desaparece el problema del watcher/Live Server recargando la página.

## Copias automáticas

Antes del primer guardado de cada día, el servidor copia los datos como estaban en `backups/tempo-AAAA-MM-DD.json`, junto a `tempo.json`, y conserva las últimas 7. Están en el mismo disco: no reemplazan un respaldo en otro lugar.

Para volver a una, con Docker:

```bash
docker compose exec tempo ls /data/backups
docker compose exec tempo cp /data/backups/tempo-2026-12-14.json /data/tempo.json
```

Luego recarga la página. Sin Docker están en `./data/backups/`.

## Respaldo manual

El volumen se puede respaldar directamente:

```bash
docker compose exec tempo cat /data/tempo.json > tempo-backup.json
```

O desde la app con **Descargar JSON**.
