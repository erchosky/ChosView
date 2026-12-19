# Despliegue y operación

## Opciones

| Entorno                            | Recomendación                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Docker / VPS** (recomendado)     | `docker compose up -d --build` levanta PostgreSQL, motor, recopilador y web con health checks y reinicio automático. Pon delante un proxy con TLS (Caddy/Nginx) y define `CHOSVIEW_TRUST_PROXY=true` y `CHOSVIEW_PUBLIC_ORIGIN=https://tu-dominio`.                                                                                         |
| macOS / Linux / Windows sin Docker | Instala PostgreSQL 15+ y apunta `DATABASE_URL`; `pnpm install`, `pnpm db:migrate`, `cd services/forensic-engine && uv sync`; arranca los tres procesos (`pnpm dev` o los comandos de producción de abajo) con un supervisor (systemd, launchd, NSSM).                                                                                       |
| Vercel (solo la web)               | Posible: la web es Next.js estándar (`output: standalone` se ignora en Vercel). Requiere una base de datos accesible desde Vercel. **El recopilador y el motor no pueden ejecutarse en Vercel** (procesos persistentes): despliégalos en un VPS o contenedor. Las rutas SSE quedan limitadas por la duración máxima de funciones de Vercel. |

### Comandos de producción sin Docker

```bash
pnpm --filter @chosview/web build && node apps/web/.next/standalone/apps/web/server.js   # web (copiar .next/static como en el Dockerfile)
node --import tsx services/collector/src/index.ts                                           # recopilador
cd services/forensic-engine && uv run uvicorn chosview_forensics.app:app --host 127.0.0.1 --port 8000 --workers 2
```

## Proxy con TLS (ejemplo Caddy)

```
chosview.example.com {
  encode zstd gzip
  reverse_proxy 127.0.0.1:3000 {
    header_up X-Forwarded-For {remote_host}
  }
}
```

EventSub exige HTTPS en el puerto 443 y una IP pública IPv4.

## Health checks y logs

- Web: `GET /api/health` (BD). Recopilador: `GET :8081/health` (BD, bucles, sondeadores, chat). Motor: `GET :8000/health`.
- Los tres escriben logs JSON en stdout (`docker compose logs -f <servicio>`), sin secretos. Nivel con `LOG_LEVEL`.
- La página **Fuentes y APIs** resume latidos, errores por fuente, cola y presupuesto.

## Actualización

```bash
git pull
scripts/backup.sh                 # siempre antes de actualizar
docker compose up -d --build      # las migraciones se aplican solas al arrancar (con bloqueo consultivo)
```

Las migraciones son de solo avance y con checksum: si un archivo aplicado cambia, el arranque se detiene. Un cambio de algoritmo exige un nuevo `ALGORITHM_VERSION`; los análisis antiguos conservan su versión y siguen siendo reproducibles con la versión anterior del motor (etiqueta de Git).

## Recuperación ante fallos

| Situación                  | Qué ocurre / qué hacer                                                                                                                                                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Caída del recopilador      | Los _leases_ caducan (120 s) y otra réplica (o el reinicio) recoge los trabajos. Las sesiones que terminaron mientras estaba caído se cierran por timeout (15 min) y se analizan; los huecos quedan registrados como eventos `collector.gap`. |
| Caída del motor            | Las tareas de análisis reintentan con backoff exponencial (hasta 5 intentos) y se pueden reencolar desde la interfaz.                                                                                                                         |
| Límite de la API (429)     | El bucket compartido se bloquea hasta `Ratelimit-Reset`; los trabajos se reprograman, no se pierden.                                                                                                                                          |
| Credencial revocada        | Las fuentes muestran errores consecutivos en «Fuentes y APIs»; tras 20 fallos un trabajo pasa a estado `error` (reanudable).                                                                                                                  |
| Corrupción o pérdida de BD | `scripts/restore.sh <backup>`; después verifica el ledger de cada canal desde «Análisis forense» → «Verificar integridad».                                                                                                                    |

## Copias de seguridad

`scripts/backup.sh` (diaria con cron: `0 4 * * * cd /opt/chosview && scripts/backup.sh /var/backups/chosview`). Guarda 14 copias con su SHA-256. Copia también el directorio de archivo (`CHOSVIEW_ARCHIVE_DIR`) fuera del servidor.
