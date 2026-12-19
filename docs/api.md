# API HTTP

Base: la URL pública de la web. Respuestas JSON. Errores: `{ "error": "mensaje", "code"?: "...", "platform"?: "..." }` con el código HTTP apropiado; nunca incluyen trazas ni respuestas de las plataformas. Límites por IP anonimizada (HMAC con sal) indicados en cada ruta; al superarlos: `429` + `Retry-After`.

Las peticiones que modifican estado exigen **mismo origen** (`Origin`/`Referer`) y `Content-Type: application/json`. Las de operador exigen además la cookie de sesión y la cabecera `x-chosview-csrf` (devuelta por el login).

## Públicas

| Método y ruta                                                              | Descripción                                                                                                                                                                                        | Límite                                  |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `GET /api/health`                                                          | Liveness/readiness (BD)                                                                                                                                                                            | —                                       |
| `GET /api/search?q=&platform=all\|twitch\|kick`                            | Búsqueda universal. Acepta login, nombre visible, `twitch:login`, URLs `twitch.tv/…` y `kick.com/…`. Devuelve `hits[]` (`origin`: official/local/simulated), `errors[]` por plataforma y `parsed`. | 60/min                                  |
| `GET /api/channels/{platform}/{login}`                                     | Resuelve y refresca (TTL 10 min) el perfil; lo registra en el índice local                                                                                                                         | 60/min                                  |
| `GET /api/series/{channelId}?from=&to=`                                    | Serie temporal agregada en el servidor                                                                                                                                                             | 120/min                                 |
| `POST /api/monitoring` `{platform, login, chat}`                           | Inicia o reanuda la monitorización                                                                                                                                                                 | 10 nuevas/h por visitante + tope global |
| `POST /api/analysis/{sessionId}`                                           | Encola un (re)análisis                                                                                                                                                                             | 20/h                                    |
| `GET /api/ledger/{channelId}`                                              | Recalcula y verifica la cadena de evidencias: `{valid, entries, firstBrokenIndex, reason, headHash}`                                                                                               | 30/min                                  |
| `GET /api/alerts?open=1&type=`                                             | Últimas 200 alertas                                                                                                                                                                                | 60/min                                  |
| `GET /api/stream?channels=id,id&alerts=1`                                  | Server-Sent Events: `sample` `{c, v, t, s}`, `alert`, `ready`                                                                                                                                      | 30/min, 300 conexiones/proceso          |
| `GET /api/reports?channel=&session=&from=&to=&format=pdf\|html\|csv\|json` | Informe descargable; cabecera `X-ChosView-Content-SHA256`                                                                                                                                          | 30/10 min                               |
| `GET /api/status`                                                          | Salud de fuentes, credenciales (booleanos), colas, buckets, motor                                                                                                                                  | 30/min                                  |

## Operador

| Método y ruta                                          | Descripción                                                                                |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `POST /api/auth/login` `{username, password}`          | Crea sesión (cookie HttpOnly, SameSite=Strict, 8 h). Devuelve `csrf`. 8 intentos / 15 min. |
| `POST /api/auth/logout`                                | Cierra la sesión                                                                           |
| `PUT /api/settings`                                    | Actualiza ajustes con validación de tipo y rango                                           |
| `PATCH /api/monitoring/{channelId}` `{status?, chat?}` | Pausa/reanuda, activa chat                                                                 |
| `PUT/DELETE /api/watchlist/{channelId}`                | Seguimiento permanente con alertas                                                         |
| `POST /api/alerts/{id}`                                | Marca una alerta como revisada                                                             |
| `PUT /api/sources/{id}` `{enabled}`                    | Activa/desactiva una fuente (incluidas experimentales)                                     |

Todas las acciones de operador quedan en `audit_logs`.

## Webhooks entrantes

| Ruta                        | Verificación                                                                                                                                                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/webhooks/twitch` | HMAC-SHA256 (`Twitch-Eventsub-Message-Signature`), rechazo > 10 min, deduplicación por `Twitch-Eventsub-Message-Id`, responde al challenge de verificación. Desactivada (404) si no hay `TWITCH_EVENTSUB_SECRET`. |
| `POST /api/webhooks/kick`   | RSA-SHA256 (`Kick-Event-Signature`) con la clave pública de Kick, rechazo > 10 min, deduplicación por `Kick-Event-Message-Id`. Desactivada si `KICK_WEBHOOKS_ENABLED` no es `true`.                               |

## Motor forense (interno)

| Ruta                | Descripción                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /health`       | `{status, engine_version, algorithm_version}`                                                                                                                                                                                                                                                                                                                                                                                              |
| `GET /v1/algorithm` | Detectores, pesos, estado de validación y parámetros                                                                                                                                                                                                                                                                                                                                                                                       |
| `POST /v1/analyze`  | Entrada: `channel_id, platform, session_id, interval_seconds, samples[{t, viewers, stale}], chat[], events[], history[], chat_available`. Salida: `score` (null si datos insuficientes), `confidence`, `classification`, `coverage`, `factors[]`, `findings[]` (detector, kind, ventana, severidad, confianza, explicación, alternativas, evidencia, validated), `limitations[]`, `summary_stats`, `baseline`, `input_hash`. Determinista. |

Con `FORENSIC_ENGINE_TOKEN` definido exige `Authorization: Bearer <token>`. Documentación OpenAPI interactiva en `/docs` del motor (no exponerlo públicamente).
