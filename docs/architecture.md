# Arquitectura

## Visión general

```
                 ┌──────────────── Navegador ────────────────┐
                 │  Next.js (RSC + componentes cliente)       │
                 │  SSE /api/stream  ·  ECharts  ·  localStorage (historial/favoritos)
                 └───────────────┬───────────────────────────┘
                                 │ HTTPS
┌────────────────────────────────▼──────────────────────────────┐
│ apps/web (Node)                                                │
│  · Páginas server-rendered y API /api/*                        │
│  · Webhooks Twitch EventSub / Kick (firmas verificadas)        │
│  · Búsqueda interactiva vía platform-adapters                  │
└───────┬────────────────────────────┬──────────────────────────┘
        │ SQL (postgres.js)          │ (la web también consulta /health y /v1/algorithm del motor)
┌───────▼─────────────┐      ┌───────▼──────────────────────┐
│ PostgreSQL 17       │◄────►│ services/collector (Node)    │──► APIs oficiales Twitch / Kick
│ · series temporales │      │ · sondeo por lotes           │──► IRC Twitch (chat:read)
│ · colas y leases    │      │ · cola de tareas             │
│ · ledger de evidencias      │ · chat agregado              │
│ · rate buckets      │      │ · retención, alertas         │
│ · LISTEN/NOTIFY     │      └───────┬──────────────────────┘
└─────────────────────┘              │ HTTP JSON (Bearer opcional)
                             ┌───────▼──────────────────────┐
                             │ services/forensic-engine     │
                             │ FastAPI, sin estado,         │
                             │ determinista                  │
                             └──────────────────────────────┘
```

### Decisiones

- **Sin Redis.** PostgreSQL ya resuelve colas (`FOR UPDATE SKIP LOCKED` + leases), caché (`api_cache` con TTL), contadores anti-abuso, el presupuesto de peticiones compartido y el tiempo real (`LISTEN/NOTIFY` → SSE). Un servicio menos que operar. Si el volumen lo exigiera, `rate_buckets` y `api_cache` son los primeros candidatos a migrar.
- **Sin Rust.** El cuello de botella es el límite de las APIs (100 canales por petición en Twitch, 50 en Kick), no la CPU: un único recopilador Node sondea miles de canales por minuto. No había ventaja real.
- **Sin Supabase.** Se usa PostgreSQL estándar para no depender de un proveedor; el esquema es compatible si se quiere alojar allí.
- **Python solo para el motor.** NumPy/SciPy/scikit-learn y un servicio sin estado: recibe muestras, devuelve un análisis reproducible. Toda la persistencia vive en Node.
- **Adaptadores con interfaz común** (`PlatformAdapter`): Twitch, Kick y un adaptador **simulado** (solo pruebas/demo, etiquetado en todos los datos y con banner permanente).

## Flujo de datos

1. Un visitante busca un canal → la web consulta la API oficial (prioridad _interactiva_, caché 60 s) y el índice local.
2. «Monitorizar» crea un `monitoring_job`. El recopilador reclama trabajos vencidos por plataforma, en lotes, con _lease_ de 120 s (tolerante a caídas y a varias réplicas).
3. Cada respuesta genera una muestra (`audience_samples`, única por canal y segundo), abre/cierra `stream_sessions`, registra eventos (inicio, fin, cambio de categoría/título, huecos) y marca valores sospechosos de caché.
4. Al cerrarse una sesión (dos sondeos consecutivos sin directo) se encola `analyze_session`. Durante el directo se encolan análisis provisionales.
5. El recopilador arma la petición (muestras, chat agregado, eventos, resumen de hasta 30 sesiones previas), llama al motor y guarda el `analysis_run`; los hallazgos del análisis final se añaden al **ledger** encadenado.
6. Alertas (`stream.online/offline`, `anomaly.significant`) para canales en seguimiento permanente: NOTIFY → SSE y webhook opcional.

## Módulos del recopilador

- `index.ts`: composición y bucles.
- `poller.ts`: sondeo por lotes y ciclo de vida de sesiones.
- `chat.ts`: IRC de Twitch, staging de Kick y sales por sesión.
- `analysis.ts`: petición al motor y registro de evidencias.
- `subscriptions.ts`: EventSub y webhooks.
- `maintenance.ts`: sesiones huérfanas, borrado de sales (crypto-shredding) y alertas externas.
- `scheduler.ts`: bucles de retardo fijo con métricas. `health.ts`: endpoint de salud.

## Presupuesto de peticiones

`rate_buckets` implementa un token bucket atómico en SQL por plataforma. Todas las réplicas (web y recopiladores) lo comparten. El trabajo en segundo plano no consume el último 20 %, reservado para visitantes. Las cabeceras `Ratelimit-Remaining/Reset` de Twitch reajustan el bucket; un 429 lo bloquea hasta el reset indicado.

## Base de datos

Tablas principales (migración `0001_core.sql`): `platforms`, `data_sources`, `users`, `user_sessions`, `streamers`, `channels`, `stream_sessions`, `audience_samples`, `audience_rollups_hourly`, `chat_metrics`, `chat_message_staging`, `platform_events`, `algorithm_versions`, `baselines`, `analysis_runs`, `anomalies`, `monitoring_jobs`, `task_queue`, `watchlist_entries`, `alerts`, `reports`, `audit_logs`, `rate_buckets`, `request_counters`, `api_cache`, `app_settings`, `service_heartbeats`, `eventsub_subscriptions`, `webhook_receipts`.

- **Series temporales:** índice `(channel_id, sampled_at)` único + BRIN sobre `sampled_at` + índice por sesión; agregados horarios en `audience_rollups_hourly`; la API de series agrega en el servidor (máx. ~1.500 puntos) y recurre a los agregados cuando las muestras brutas ya se han retirado.
- **Restricciones:** CHECKs de dominio, una única sesión en directo por canal (índice parcial), claves de deduplicación para eventos/alertas/tareas.
- **Políticas de acceso:** `anomalies` y `audit_logs` son _append-only_ por trigger; RLS en `users` y `user_sessions`; rol `chosview_readonly` para BI (migración `0002`).
- **Retención y archivado:** muestras brutas 400 días por defecto (configurable); antes de borrar se exportan a NDJSON comprimido (`CHOSVIEW_ARCHIVE_DIR`). Se conservan agregados, sesiones, análisis y evidencias.
- **Copias de seguridad:** `scripts/backup.sh` (pg_dump custom + SHA-256, rotación de 14) y `scripts/restore.sh`.
- **Tiempo:** todo en `timestamptz` UTC (la conexión fija `TimeZone=UTC`); la interfaz convierte a la zona del visitante.

## Escalado

- Web: sin estado (sesiones en BD) → réplicas detrás de un proxy con `CHOSVIEW_TRUST_PROXY=true`.
- Recopilador: varias réplicas seguras gracias a `SKIP LOCKED` y leases; el chat IRC debería quedar en una sola réplica (límite de 100 salas por cuenta).
- Motor: sin estado, `--workers N`.
- Particionado mensual de `audience_samples` es el siguiente paso si se superan cientos de millones de filas (ver roadmap).
