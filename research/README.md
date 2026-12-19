# ChosView Research Lab

Módulo de investigación separado del funcionamiento principal. Su objetivo es **documentar cada fuente de datos**, medir empíricamente su comportamiento y aislar cualquier método experimental.

## Reglas

1. Las APIs oficiales tienen prioridad absoluta. El funcionamiento principal (búsqueda, perfiles, muestreo, análisis) usa exclusivamente endpoints oficiales y documentados.
2. Los métodos experimentales viven separados (`kind = experimental` en `research/endpoints.json`), están **desactivados por defecto** (doble interruptor: variable de entorno + ajuste del operador + fuente activada en el catálogo) y **nunca** contribuyen a la puntuación pública.
3. Prohibido: usar credenciales ajenas, evadir Cloudflare o cualquier protección anti-bot, eludir restricciones de acceso, recopilar información privada, depender de endpoints internos no autorizados.
4. Solo se inspecciona tráfico **propio** (navegador del investigador, cuenta propia) y respuestas que el cliente recibe legítimamente.

## Catálogo de fuentes

`research/endpoints.json` es la fuente de verdad. Se sincroniza con la tabla `data_sources` en cada migración y se muestra en la página **Research Lab** con: endpoint, plataforma, método HTTP, autenticación, frecuencia de actualización sugerida, datos disponibles, fiabilidad, limitaciones, estabilidad y condiciones de uso. La web añade en vivo contadores de peticiones, latencias y errores.

Verificado contra la documentación oficial el 2026-12-18:

| Hallazgo                                                                                                                             | Fuente                                                            | Consecuencia en ChosView                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /helix/streams` admite 100 `user_id` por llamada; `viewer_count` sin nota de caché o latencia                                   | dev.twitch.tv/docs/api/reference                                  | El recopilador agrupa hasta 100 canales por petición y **mide** la cadencia real (Research Lab → «Cadencia medida»).                                                                     |
| Bucket de puntos por client id con cabeceras `Ratelimit-Limit/Remaining/Reset`; validar el token al arrancar y cada hora             | dev.twitch.tv/docs/api/guide, docs/authentication/validate-tokens | Presupuesto compartido en PostgreSQL sincronizado con las cabeceras; validación horaria.                                                                                                 |
| `GET /channels/followers` exige **token de usuario**; sin rol de moderador solo devuelve `total`                                     | API reference                                                     | Seguidores disponibles únicamente con `TWITCH_USER_ACCESS_TOKEN`; si no, se marca «no disponible».                                                                                       |
| `GET /chat/chatters` exige que el token sea de un **moderador** del canal                                                            | API reference                                                     | No se usa: ChosView no puede listar chatters de canales ajenos. Se usan mensajes agregados.                                                                                              |
| IRC documentado solo con token de usuario (`chat:read`); el acceso anónimo «justinfan» **no aparece en la documentación**            | dev.twitch.tv/docs/chat/irc                                       | IRC autenticado como fuente oficial; anónimo solo como experimental desactivado.                                                                                                         |
| EventSub `stream.online/offline` y `channel.raid` sin autorización especial; webhooks firmados HMAC-SHA256 (id + timestamp + cuerpo) | dev.twitch.tv/docs/eventsub                                       | Receptor `/api/webhooks/twitch` con verificación, anti-replay (10 min) y deduplicación por message id.                                                                                   |
| Kick: OAuth 2.1 en `id.kick.com` con `client_credentials`; `GET /public/v1/channels` hasta 50 slugs/ids                              | docs.kick.com                                                     | Adaptador con token de aplicación y lotes de 50.                                                                                                                                         |
| Kick **no tiene búsqueda de canales** ni recuentos de seguidores ni histórico de emisiones                                           | docs.kick.com                                                     | Búsqueda por slug exacto + índice local; seguidores e histórico «no disponibles».                                                                                                        |
| Kick no documenta límites de peticiones                                                                                              | docs.kick.com                                                     | Presupuesto conservador configurable (`KICK_RATE_PER_MINUTE`).                                                                                                                           |
| Webhooks Kick firmados RSA PKCS#1 v1.5 + SHA-256 sobre `id.timestamp.cuerpo`; clave pública en `/public/v1/public-key` (rotable)     | docs.kick.com/events/webhook-security                             | Verificación con re-descarga de clave ante fallo. Nota: el ejemplo en Go de la documentación parece pasar argumentos en orden incorrecto; se implementó según la especificación textual. |
| `GET /public/v1/livestreams` (ordenable por espectadores) está marcado como obsoleto; v2 no ordena por espectadores                  | docs.kick.com                                                     | Explorador usa v1 con aviso visible y fallback a v2.                                                                                                                                     |

## Procedimiento de investigación de clientes web

Cuando se quiera estudiar cómo un cliente web obtiene un dato (p. ej. el contador visible frente a la API):

1. **Chrome DevTools / Playwright** sobre una sesión propia: pestaña Network filtrada por `fetch/xhr` y `ws`; exportar HAR. Anotar endpoint, método, autenticación, frecuencia, campos y cabeceras de caché (`Age`, `Cache-Control`, `cf-cache-status`).
2. **mitmproxy / Burp** solo sobre tráfico del propio equipo. Nunca reutilizar tokens de sesión fuera del navegador propio ni compartirlos.
3. **JavaScript público**: leer solo lo que el sitio sirve públicamente y cuando sus términos lo permitan; no desofuscar con fines de eludir protecciones.
4. **Comparación**: registrar en paralelo el valor visible y el de la API oficial para estimar retrasos y discrepancias. Documentar el resultado en `endpoints.json` (fiabilidad, limitaciones) antes de proponer cualquier uso.
5. Toda fuente nueva entra como `experimental`, desactivada, y solo puede promocionarse tras validarse y revisarse sus condiciones de uso.

Hallazgos actuales: el pusher/WebSocket del cliente web de Kick y los endpoints internos `kick.com/api/v2/channels/*` están detrás de Cloudflare y no forman parte de la API pública: **no se usan**. El chat de Kick se obtiene solo mediante el webhook oficial `chat.message.sent`.

## Proyectos de referencia

Revisados de forma pública el 2026-12-18. No se ha copiado código, interfaces ni algoritmos.

- **Detectores open source de viewbots** (p. ej. [popcorncolonel/TwitchBotDetector](https://github.com/popcorncolonel/TwitchBotDetector), [RandomSeeded/TwitchViewbotCatcher](https://github.com/RandomSeeded/TwitchViewbotCatcher), kernferm/twitch-viewbot-protection): se basan sobre todo en el **ratio chatters / espectadores** y a veces estiman «espectadores orgánicos = min(espectadores, chatters × umbral)». Limitaciones: el umbral no está validado, el ratio depende mucho del tamaño y la categoría del canal, desde 2023 la lista de chatters exige permisos de moderador, y los propios servicios de bots generan chat. ChosView no convierte nunca ratios en «espectadores falsos» y limita la evidencia solo-chat a «leve».
- **SullyGnome / TwitchTracker / Streams Charts / Stream Hatchet**: agregadores que muestrean la API periódicamente (SullyGnome publica cadencias del orden de minutos y advierte de que canales muy pequeños no son precisos). Stream Hatchet cita como señal sospechosa un ratio pico/media próximo a 1 y recuerda que ningún síntoma es concluyente. Limitación común: el histórico empieza cuando el servicio empieza a muestrear y la API no expone audiencias pasadas.
- **Social Blade**: estadísticas de crecimiento (seguidores/visualizaciones) sin análisis de anomalías de audiencia en directo.
- **Viewer Metrics, Viewer Metrics Revamp, Viewer Audit, Viewbot Analysis Tool**: no se localizó documentación técnica pública ni repositorios con esos nombres exactos, por lo que no se describen sus metodologías.
- Literatura académica: formalización de la detección de viewbots en streaming (arXiv:1610.01096) y detección de chatbots en directos (ASONAM 2019). Ambas confirman que el chat es una señal débil por sí sola.

## Validación

`research/validation/report-cfe-1.0.0.json` contiene la validación del motor con escenarios sintéticos etiquetados (ver `docs/forensic-methodology.md`). Regenerar con:

```bash
cd services/forensic-engine && uv run python -m chosview_forensics.validation --runs 30 --out ../../research/validation/report-cfe-1.0.0.json
```
