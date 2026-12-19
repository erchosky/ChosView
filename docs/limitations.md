# Limitaciones verificadas y funcionalidades pendientes

## Verificadas en la documentación oficial (2026-12-18)

- **Sin histórico oficial de audiencias.** Ninguna API ofrece espectadores pasados. El histórico de ChosView empieza cuando empieza a recopilar. Twitch solo ofrece duraciones de VODs conservados (`GET /videos?type=archive`); Kick nada.
- **Kick no tiene búsqueda de canales.** Solo se puede resolver un nombre exacto (slug). El autocompletado de Kick se complementa con el índice local de canales ya conocidos.
- **Kick no expone seguidores, fecha de creación ni verificación** en su API pública; se muestran como «no disponible».
- **Seguidores en Twitch** requieren un token de usuario (con token de aplicación la API no los devuelve).
- **Lista de chatters de Twitch** exige ser moderador del canal: ChosView no la usa. La métrica de chat se basa en quienes escriben, no en quienes están conectados.
- **Cadencia del contador** no documentada por ninguna plataforma. ChosView la mide (Research Lab) y excluye valores repetidos como posible caché. Con el simulador se ve que un muestreo de 15 s produce ~24 % de valores repetidos: no conviene bajar de 60 s en producción.
- **Diferencias de medición entre plataformas** (sesiones sin login, incrustaciones, pestañas en segundo plano) no están documentadas; las comparaciones Twitch–Kick son orientativas y la interfaz lo advierte.
- **Endpoint obsoleto:** el top de Kick ordenado por espectadores usa `GET /public/v1/livestreams`, marcado como obsoleto.
- **Límites de Kick** no documentados: presupuesto conservador configurable.
- **IRC anónimo de Twitch** no documentado: solo experimental y desactivado.

## Del motor forense

- Umbrales calibrados con datos sintéticos que comparten supuestos con los detectores: resultados optimistas, no validados con audiencias reales etiquetadas (no existen públicamente).
- Detecta patrones _estadísticos_. Inyecciones de bots que imiten la rotación natural, crezcan gradualmente y vengan acompañadas de chat no se distinguen de audiencia orgánica.
- La comparación histórica necesita ≥ 5 sesiones recopiladas del canal; antes se usan priors conservadores con menos confianza.
- El chat solo se analiza cuando hay fuente de chat configurada y el canal tiene el chat activado.

## Pendiente de credenciales o permisos (no probado contra producción)

Las integraciones se implementaron según la documentación oficial y se probaron con respuestas simuladas, pero **no se han ejecutado contra las APIs reales** porque esta instalación no tiene credenciales:

| Funcionalidad                                | Necesita                                    |
| -------------------------------------------- | ------------------------------------------- |
| Búsqueda, perfiles, monitorización de Twitch | `TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET` |
| Búsqueda, perfiles, monitorización de Kick   | `KICK_CLIENT_ID` / `KICK_CLIENT_SECRET`     |
| Seguidores de Twitch                         | Token de usuario                            |
| Chat de Twitch                               | Token `chat:read`                           |
| EventSub (Twitch) y webhooks (Kick)          | Dominio HTTPS público + secretos            |

Al configurarlas, comprueba en «Fuentes y APIs» que cada fuente registra éxitos y revisa la cadencia medida en el Research Lab.
