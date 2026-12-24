# ChosView

**¿Cuántas veces habéis escuchado eso de «ese streamer lleva bots»?**

![Ficha de un canal con sus estadísticas y audiencia](docs/capturas/canal.webp)

| Estado | Dónde funciona | Hecho con |
| --- | --- | --- |
| 👌🏼 Hecho y funcionando | Navegador (Docker) | Next.js, TypeScript, PostgreSQL, Python y ECharts |

Con los años que le he echado al streaming, siempre me ha llamado la atención el tema de los viewers en Twitch y Kick. Hay gente que ve una gráfica rara y ya está diciendo que fulanito lleva bots, pero ¿en qué se está basando?

Así que me dio por hacer ChosView. La idea es que puedas buscar un canal, dejarlo monitorizando y ver cómo va cambiando su audiencia. No tienes que quedarte con la web abierta: el programa sigue recogiendo datos por detrás.

Lo que más me interesaba era ver si podía hacer una herramienta que detectase cosas raras en las gráficas y, sobre todo, que te explicase por qué le parecen raras, en vez de soltarte un numerito sin más.

**Ojo:** que un canal tenga una puntuación alta de anomalías (de 0 a 100) no significa que lleve bots. No es un porcentaje de espectadores falsos ni una probabilidad de que esté usando bots. Lo que mide es cuánto se salen los datos de lo habitual. Aquí no me voy a inventar cuántos viewers son reales ni a acusar a nadie porque lo diga una gráfica.

[Así se ve](#así-se-ve) · [Qué puedes hacer](#qué-puedes-hacer) · [Cómo arrancarlo](#cómo-arrancarlo) · [Cómo está hecho](#cómo-está-hecho) · [Pruebas](#pruebas) · [Documentación](#documentación)

## Así se ve

**Análisis de un directo**

![Puntuación de anomalías y hallazgos de una sesión](docs/capturas/analisis.webp)

**Comparar canales**

![Dos canales comparados sobre su propia media](docs/capturas/comparado.webp)

**Canales en directo**

![Canales monitorizados con su audiencia reciente](docs/capturas/directo.webp)

**Explorador de canales**

![Lista de canales con su último análisis](docs/capturas/explorar.webp)

**Buscador**

![Buscador de canales](docs/capturas/inicio.webp)

**En el móvil**

<img src="docs/capturas/movil.webp" alt="Ficha de un canal en el móvil" width="300">

*Las capturas son de la demo. Tanto los canales como los datos son inventados para probar la herramienta, y la propia web te lo avisa en rojo.*

## Qué puedes hacer

- **Buscar streamers de Twitch y Kick.** Por nombre, usuario o pegando directamente el enlace. Puedes buscar en las dos plataformas a la vez, ver quién está en directo y guardar tus favoritos e historial en el navegador.
- **Ver las estadísticas de un canal.** Cuántos viewers tiene, su pico, media, mediana, crecimiento, horas de directo, horas de visualización estimadas y sus sesiones anteriores. En Twitch también puedes consultar sus VODs mediante la fuente oficial. La herramienta te dice qué datos vienen de la API, cuáles calcula y cuáles no están disponibles.
- **Dejar un canal monitorizando.** ChosView va guardando las muestras de audiencia, detecta cuándo empieza y acaba un directo y tiene en cuenta los huecos o datos que no se han podido recoger. Aunque cierres el navegador, el recopilador sigue trabajando.
- **Analizar qué cosas raras pasan en un directo.** Cambios bruscos de audiencia, periodos que no cuadran con su histórico, patrones que se repiten o diferencias entre la actividad del chat y los viewers. Tienes los hallazgos y su explicación, no solo una puntuación.
- **Consultar el chat.** Puedes ver cuánta gente participa, cuántos mensajes se mandan o si se repiten demasiado. No se guarda el texto ni los identificadores de los usuarios, sino métricas agregadas y huellas con sal.
- **Comparar hasta seis canales.** De Twitch, de Kick o mezclados. No tiene mucho sentido comparar a uno de 100 viewers con otro de 10.000 sin más, así que también puedes comparar cómo se comportan respecto a su propia media. Te avisa de las diferencias entre plataformas y de la cobertura de los datos.
- **Consultar el histórico y recibir alertas.** Últimas 24 horas, 7, 30 o 90 días, fechas que elijas tú o un directo concreto. También puedes dejar avisos en tiempo real y configurar un webhook.
- **Sacar informes.** En PDF, HTML, CSV o JSON. El JSON conserva los datos y la petición que recibió el motor para poder repetir el análisis.
- **Research Lab.** Una parte donde consultar de dónde sale la información, cada cuánto se actualiza y qué fuentes están todavía en pruebas.

Todo esto está repartido en 13 páginas, desde el buscador y el explorador hasta el análisis forense, los informes, la metodología y el estado de las APIs.

## Cómo funciona por dentro

Para recoger la audiencia utilizo fuentes oficiales de Twitch y Kick. El recopilador guarda las muestras en PostgreSQL, evita duplicados, controla el límite de peticiones entre procesos y reintenta cuando falla una consulta. Trabaja por lotes de hasta 100 canales en Twitch y 50 en Kick; también admite EventSub y webhooks opcionales. Los enlaces introducidos en el buscador se interpretan, no se descargan.

El análisis lo hace un motor en Python con métodos estadísticos como la mediana/MAD, z-score modificado, CUSUM, autocorrelación, cambios de régimen, histórico del canal e indicadores de rotación y chat. También hay pruebas con entropía e Isolation Forest, pero solo los detectores que han pasado la validación cuentan para la puntuación.

Los hallazgos quedan en un registro encadenado con SHA-256 que puedes verificar desde la propia interfaz. Así se distingue lo que se ha observado de lo que se ha deducido o simplemente es una hipótesis.

Si quieres meterte en todo ese fregado, está explicado con mucho más detalle en la [metodología del motor](docs/forensic-methodology.md) y el [Research Lab](research/README.md).

## Cómo arrancarlo

Necesitas Node 22.12 o posterior, pnpm 12, [uv](https://docs.astral.sh/uv/) y Docker (o tener tu propio PostgreSQL 15+).

En Mac o Linux:

```bash
scripts/setup.sh
```

En Windows:

```powershell
pwsh scripts/setup.ps1
```

Eso prepara el `.env` con secretos aleatorios, instala las dependencias, arranca PostgreSQL y aplica las migraciones. Después:

```bash
pnpm dev
```

La web se abre en http://localhost:3000 y también arrancan el recopilador y el motor de análisis.

### Si solo quieres cotillear cómo funciona

No hace falta que te pongas a crear aplicaciones en Twitch y Kick para probarlo. Le he metido un modo simulado con una base de datos distinta (`chosview_sim`):

```bash
pnpm dev -- --sim
```

Y si no te apetece esperar a que registre datos, puedes arrancar con 48 horas de histórico simulado:

```bash
pnpm dev -- --sim --history
```

### Para tenerlo funcionando con Docker

```bash
docker compose up -d --build
```

Aquí tienes cómo [configurar las credenciales](docs/credentials.md) de las plataformas y cómo [desplegarlo, actualizarlo y recuperarlo](docs/deployment.md).

## Cómo está hecho

| Parte | Qué lleva |
| --- | --- |
| `apps/web` | Next.js 16, React 19, TypeScript, Tailwind 4 y ECharts 6. Interfaz, API, webhooks y SSE. |
| `services/collector` | Node 24. Recopilador de audiencia, chat, tareas y alertas. |
| `services/forensic-engine` | Python 3.13, FastAPI, NumPy, SciPy y scikit-learn. Motor estadístico. |
| `packages/platform-adapters` | Adaptadores de Twitch, Kick y modo simulado. |
| `packages/database` | Esquema, migraciones y repositorios de PostgreSQL 17. |
| `packages/shared-types` | Tipos y esquemas Zod compartidos. |
| `research` | Fuentes, laboratorio y validación. |
| `tests` | Pruebas unitarias, de integración y Playwright. |
| `infrastructure` y `docs` | Dockerfiles y documentación. |

Más información en [Arquitectura](docs/architecture.md).

## Pruebas

Por si quieres comprobarlo tú mismo:

```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm test:integration
pnpm test:e2e
pnpm test:engine
```

Hay pruebas con PostgreSQL y el motor reales, y pruebas de la interfaz con Playwright en modo simulado. Los resultados están en [docs/testing.md](docs/testing.md) y la CI en `.github/workflows/ci.yml`.

## Documentación

- [Arquitectura](docs/architecture.md)
- [API HTTP](docs/api.md)
- [Metodología del motor](docs/forensic-methodology.md)
- [Seguridad](docs/security.md)
- [Pruebas](docs/testing.md)
- [Credenciales](docs/credentials.md)
- [Despliegue](docs/deployment.md)
- [Limitaciones y cosas pendientes](docs/limitations.md)
- [Roadmap](docs/roadmap.md)
- [Research Lab](research/README.md)

## Licencia

MIT. Esto es un proyecto mío, no tiene nada que ver oficialmente con Twitch ni Kick. Utiliza tus propias credenciales de desarrollador, respeta las condiciones de las plataformas y, por favor, no uses la herramienta para ir a tocarle las narices a otro streamer.
