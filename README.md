# ChosView — Streaming Audience Intelligence

Plataforma de código abierto para **investigar, monitorizar y auditar estadísticamente** las audiencias de Twitch y Kick a partir de fuentes oficiales.

Busca cualquier canal por nombre o URL, consulta sus datos públicos, empieza a registrar su audiencia (el recopilador sigue funcionando aunque cierres el navegador) y deja que el **ChosView Forensic Engine** detecte y _explique_ desviaciones estadísticas con un registro de evidencias verificable.

> La **Audience Anomaly Score** (0–100) mide el grado de desviación estadística observado. **No** es la probabilidad de que un streamer use bots ni el porcentaje de espectadores falsos. ChosView nunca acusa a nadie ni presenta cifras de espectadores humanos o artificiales como confirmadas.

## Qué hace

| Área                   | Funcionalidad                                                                                                                                                                                                                                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Buscador universal     | Nombre de usuario, nombre visible o URL de Twitch/Kick; ambas plataformas a la vez; autocompletado con avatar, estado, espectadores, categoría y título; historial y favoritos locales (solo en el navegador); canales inexistentes con mensaje útil. Las URLs se **parsean**, nunca se descargan (anti-SSRF).                     |
| Ficha del streamer     | Información general con la procedencia de cada dato (oficial / calculado / estimado / no disponible), estadísticas por periodo (actual, pico, media, mediana, desviación, crecimiento, horas emitidas, horas de visualización estimadas), traza temporal, sesiones, archivo oficial de VODs (Twitch).                              |
| Monitorización         | Recopilador persistente con cola en PostgreSQL (`FOR UPDATE SKIP LOCKED`), lotes de 100 (Twitch) / 50 (Kick) canales por petición, presupuesto de peticiones compartido entre procesos, detección de inicio/fin, muestras deduplicadas, marcado de valores en caché, huecos, reintentos con backoff, EventSub/webhooks opcionales. |
| Motor forense (Python) | Z-score modificado (mediana/MAD), índice de ruido de rotación, segmentación de cambios de régimen + CUSUM, autocorrelación, histórico del canal (z robusto + IQR), relación chat/audiencia, repetición de chat, entropía e Isolation Forest (experimentales). Solo los detectores validados puntúan.                               |
| Evidencias             | Cada hallazgo final queda en un registro **append-only encadenado con SHA-256**, verificable desde la interfaz; distingue observaciones, inferencias e hipótesis.                                                                                                                                                                  |
| Chat                   | Métricas agregadas (mensajes, participantes únicos y nuevos, repetición, similitud MinHash, solo-emotes). Sin texto ni identificadores: solo huellas con sal.                                                                                                                                                                      |
| Comparador             | Hasta 6 canales de cualquier plataforma, normalización (absoluto, % de su media, índice), avisos de medición entre plataformas, cobertura.                                                                                                                                                                                         |
| Histórico y alertas    | 24 h / 7 / 30 / 90 días / personalizado / sesiones individuales; seguimiento permanente con alertas en tiempo real (SSE) y webhook opcional.                                                                                                                                                                                       |
| Informes               | PDF, HTML, CSV y JSON reproducible (incluye la petición exacta al motor y hashes).                                                                                                                                                                                                                                                 |
| Research Lab           | Catálogo documentado de fuentes, cadencia medida de los contadores, fuentes experimentales separadas y desactivadas.                                                                                                                                                                                                               |

13 páginas: Inicio y buscador · Explorador · Perfil · En directo · Análisis forense · Histórico · Comparador · Alertas · Informes · Research Lab · Metodología · Configuración · Estado de fuentes y APIs.

## Arquitectura

```
apps/web                    Next.js 16 (React 19, TypeScript estricto, Tailwind 4, ECharts 6) — UI + API HTTP + webhooks + SSE
services/collector          Node 24 — sondeo persistente, chat, tareas (análisis), retención, alertas
services/forensic-engine    Python 3.13 + FastAPI + NumPy/SciPy/scikit-learn — motor estadístico sin estado
packages/platform-adapters  Adaptadores Twitch/Kick/simulado con interfaz común
packages/database           Esquema, migraciones SQL y repositorios (PostgreSQL 17)
packages/shared-types       Tipos y esquemas zod compartidos
research                    Catálogo de fuentes, procedimiento del laboratorio, informes de validación
tests                       Unitarios, integración (PostgreSQL real) y E2E (Playwright)
infrastructure              Dockerfiles
docs                        Documentación
```

Detalle en [docs/architecture.md](docs/architecture.md).

## Instalación rápida

Requisitos: Node 22.12+, pnpm 12, [uv](https://docs.astral.sh/uv/), Docker (o un PostgreSQL 15+ propio).

```bash
scripts/setup.sh          # macOS / Linux  (Windows: pwsh scripts/setup.ps1)
```

El instalador crea `.env` con secretos aleatorios, instala dependencias, arranca PostgreSQL y aplica migraciones. Después:

```bash
pnpm dev                  # web en http://localhost:3000 + recopilador + motor
```

¿Aún sin credenciales? Prueba la **demo simulada** (canales sintéticos claramente marcados, base de datos separada `chosview_sim`):

```bash
pnpm dev -- --sim
```

Producción con Docker:

```bash
docker compose up -d --build
```

Configura las credenciales siguiendo [docs/credentials.md](docs/credentials.md). Despliegue, actualizaciones y recuperación: [docs/deployment.md](docs/deployment.md).

## Calidad

```bash
pnpm lint && pnpm typecheck && pnpm test     # ESLint, TS estricto, tests unitarios
pnpm test:integration                         # PostgreSQL real + motor real
pnpm test:e2e                                 # Playwright (modo simulado)
pnpm test:engine                              # pytest + puertas de validación del motor
```

Resultados actuales en [docs/testing.md](docs/testing.md). CI en `.github/workflows/ci.yml`.

## Documentación

- [Arquitectura](docs/architecture.md)
- [API HTTP](docs/api.md)
- [Metodología del motor forense](docs/forensic-methodology.md)
- [Informe de seguridad](docs/security.md)
- [Resultados de pruebas](docs/testing.md)
- [Credenciales y registro de aplicaciones](docs/credentials.md)
- [Despliegue y operación](docs/deployment.md)
- [Limitaciones verificadas y funcionalidades pendientes](docs/limitations.md)
- [Roadmap](docs/roadmap.md)
- [Research Lab](research/README.md)

## Licencia

MIT. ChosView no está afiliado a Twitch ni a Kick. Respeta sus condiciones de uso: usa tus propias credenciales de desarrollador y no utilices la herramienta para acosar a creadores.
