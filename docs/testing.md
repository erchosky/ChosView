# Pruebas y resultados

Ejecutado el 2026-12-19 en macOS (Apple Silicon), Node 26, Python 3.13, PostgreSQL 17 (Docker).

| Suite                                                        | Comando                             | Resultado                                         |
| ------------------------------------------------------------ | ----------------------------------- | ------------------------------------------------- |
| Formato                                                      | `pnpm format:check`                 | OK                                                |
| Lint (ESLint 10 + typescript-eslint + reglas de Next/React)  | `pnpm lint`                         | 0 errores, 0 avisos                               |
| TypeScript estricto (5 paquetes, `noUncheckedIndexedAccess`) | `pnpm typecheck`                    | 0 errores                                         |
| Unitarios TS                                                 | `pnpm test`                         | **59/59**                                         |
| Integración (PostgreSQL real + motor real)                   | `pnpm test:integration`             | **18/18**                                         |
| Motor forense (pytest + ruff)                                | `pnpm test:engine`                  | **42/42**, ruff limpio                            |
| E2E (Playwright, Chromium escritorio + Pixel 7)              | `pnpm test:e2e`                     | **13/13** (incluye el flujo completo de operador) |
| Build de producción Next.js                                  | `pnpm --filter @chosview/web build` | OK, 35 rutas                                      |
| Imágenes Docker y stack completo                             | `docker compose up -d --build`      | web, recopilador, motor y Postgres _healthy_      |
| Auditoría de dependencias                                    | `pnpm audit --prod`, `pip-audit`    | Sin vulnerabilidades conocidas                    |

## Cobertura por tipo

- **Unitarios:** parseo de entradas y defensa SSRF (21 casos, incluidos metadatos cloud, credenciales en URL, puertos, `file:`/`javascript:`), firmas de webhooks (HMAC Twitch y RSA Kick, manipulación, secreto erróneo, replay), adaptadores Twitch/Kick con respuestas HTTP simuladas (token único reutilizado, lotes de 100, reintento tras 401, 429 con `Ratelimit-Reset`, esquema inesperado → error en vez de inventar datos, timeout, recursos no disponibles, slugs de Kick, tiempo cero de Go), presupuesto con reserva, agregación de chat sin texto, emotes, parser IRC, JSON canónico, cadena de hashes, detección de caché.
- **Integración:** sales de chat por sesión (idempotencia, unicidad, borrado al terminar, purga), ledger v2 (cadena mixta v1+v2, análisis modificado detectado, restricción en BD), agregados incrementales frente a recálculo exacto, migraciones idempotentes, catálogo con experimentales desactivadas, reutilización de logins, deduplicación de muestras y estadísticas exactas (incluida la integración trapezoidal), `SKIP LOCKED` con dos trabajadores concurrentes, cola con deduplicación/backoff/fallo definitivo, bucket compartido y contador anti-abuso, ciclo de vida completo del recopilador (apertura, caché, cambio de categoría, confirmación doble de fin, tarea de análisis, alertas), ledger encadenado + bloqueo de UPDATE/DELETE + **detección de manipulación por superusuario**, análisis provisional fuera del ledger, extremo a extremo con el motor real (sesión escalonada → hallazgo `step_pattern` y ledger válido), rendimiento.
- **Motor:** preprocesado (rejilla, huecos, caché, cortes), cada detector con series construidas, determinismo y `input_hash`, límites de puntuación, detectores no validados sin peso, tope de evidencia solo-chat, degradación por baja confianza, ausencia de lenguaje acusatorio, API HTTP (422 en entradas inválidas), puertas de validación por detector, rendimiento.
- **E2E:** banner de modo simulado, autocompletado y navegación al perfil, URL pegada, canal inexistente, las 13 secciones, tema claro persistente, navegación móvil, rechazo de peticiones de otro origen, endpoints de operador sin sesión, validación de entrada, cabeceras de seguridad, webhooks sin firma, exportación de informes con hash.
- **Simulación de errores de plataforma:** 401, 403, 404, 429, 5xx, timeouts, JSON inválido y esquemas inesperados (unitarios); límites de peticiones compartidos y bloqueos (integración).

## Rendimiento

Benchmarks reproducibles: `node --import tsx scripts/bench/collector.ts 300 12` y `cd services/forensic-engine && uv run python ../../scripts/bench/engine.py`.

| Medida                                                      | Antes de optimizar | Después          |
| ----------------------------------------------------------- | ------------------ | ---------------- |
| Recopilador: consultas a la BD por muestra                  | 9,01               | **1,04**         |
| Recopilador: tiempo por muestra (300 canales, BD local)     | 2,04 ms            | **0,43–0,50 ms** |
| Explorador: 200 canales con 424k muestras                   | 277 ms             | **2–3 ms**       |
| Motor: sesión de una semana (10.080 muestras)               | 378 ms             | **193 ms**       |
| Motor: sesión de 24 h (1.440 muestras)                      | 90 ms              | **78 ms**        |
| Serie de 90 días (129.600 muestras) agregada a 1.491 puntos | 67 ms              | 67 ms            |
| Estadísticas de 90 días                                     | 81 ms              | 81 ms            |

Cambios que lo explican:

- **Recopilador:** la muestra, los agregados de la sesión (ahora incrementales en vez de recalcular toda la sesión en cada muestra, que era O(n)) y la notificación en tiempo real van en una sola sentencia; sesiones vivas, estado de canales y cierre de trabajos se leen y escriben por lotes; ajustes y últimos valores en caché del proceso. Los agregados exactos se recalculan una vez al cerrar la sesión.
- **Presupuesto de peticiones:** el bucket se crea una vez por proceso; cada llamada a la API cuesta una sentencia en lugar de dos.
- **Consultas:** el explorador cuenta muestras desde las sesiones (índice) en vez de recorrer `audience_samples`; informes sin N+1; índices nuevos para evidencias por análisis, eventos por sesión y alertas por canal (`0003_performance.sql`).
- **Recopilador (2ª pasada):** métricas de chat por lotes sin consultas por intervalo; liberación de trabajos por lotes ante límites de la API; suscripciones de eventos consultadas en bloque.
- **Web:** estado en directo y seguidores en paralelo al refrescar un perfil; archivo de VODs en paralelo con las consultas de la ficha.
- **Motor:** mediana móvil y segmentación por cambios de régimen vectorizadas con NumPy. Un snapshot de regresión (`tests/test_regression_snapshot.py`) garantiza que las salidas son idénticas bit a bit para la misma versión del algoritmo.

## Validación científica

Ver [forensic-methodology.md](forensic-methodology.md#validación-científica) y `research/validation/report-cfe-1.0.0.json`. Resumen: F1 1,00 y 0 falsos positivos en 390 sesiones sintéticas; con 40 % de muestras eliminadas, recall 0,64 y 0 falsos positivos. Estos resultados **no** son una validación sobre audiencias reales.

## Qué no se ha probado

- Llamadas reales a las APIs de Twitch y Kick (no hay credenciales en esta instalación). Ver [limitations.md](limitations.md).
- Entrega real de EventSub y webhooks de Kick (requieren dominio HTTPS público).
- Despliegue en Windows nativo y en Vercel (scripts y documentación preparados, no ejecutados).
