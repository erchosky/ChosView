# Credenciales y registro de aplicaciones

ChosView usa **tus propias credenciales de desarrollador**. Los visitantes nunca necesitan credenciales: todas las llamadas se hacen desde el servidor.

## Twitch (necesario para Twitch)

1. Entra en <https://dev.twitch.tv/console/apps> (requiere 2FA) y pulsa _Register Your Application_.
2. Nombre a tu elección; _OAuth Redirect URL_: `http://localhost` (no se usa para el token de aplicación); categoría _Analytics Tool_; tipo _Confidential_.
3. Copia el _Client ID_ y genera un _Client Secret_:

```
TWITCH_CLIENT_ID=...
TWITCH_CLIENT_SECRET=...
```

Habilita: búsqueda, perfiles, estado en directo, top de directos y archivo de VODs (token de aplicación, flujo _client credentials_, validado al arrancar y cada hora).

### Opcional

| Variable                                                  | Requisito                                                                                                                   | Habilita                                                                |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `TWITCH_USER_ACCESS_TOKEN` / `TWITCH_USER_REFRESH_TOKEN`  | Token de usuario (cualquier cuenta; sin scopes especiales para el total) obtenido con el flujo Authorization Code de tu app | Total de seguidores                                                     |
| `TWITCH_CHAT_LOGIN` + `TWITCH_CHAT_TOKEN`                 | Token de usuario con scope `chat:read` (cuenta dedicada recomendada)                                                        | Métricas de chat agregadas (IRC documentado; máx. 100 salas por cuenta) |
| `TWITCH_EVENTSUB_CALLBACK_URL` + `TWITCH_EVENTSUB_SECRET` | URL HTTPS pública en el puerto 443 terminando en `/api/webhooks/twitch`; secreto ASCII de 10–100 caracteres                 | Inicio/fin de directo y raids en tiempo real (contexto para el motor)   |

## Kick (necesario para Kick)

1. En kick.com → Ajustes → _Developer_ (requiere 2FA) crea una aplicación y acepta los términos de desarrollador de Kick.
2. Copia sus credenciales:

```
KICK_CLIENT_ID=...
KICK_CLIENT_SECRET=...
```

Habilita: perfiles por nombre exacto, estado y espectadores en directo, top de directos (token de aplicación vía `https://id.kick.com/oauth/token`).

### Webhooks de Kick (opcional)

En la misma pestaña activa los webhooks con la URL `https://<tu-dominio>/api/webhooks/kick` y define `KICK_WEBHOOKS_ENABLED=true`. El recopilador suscribe `livestream.status.updated` para cada canal monitorizado y `chat.message.sent` para los que tengan chat activado (Kick limita a 1.000 suscripciones de chat a las apps no verificadas).

## Sin credenciales

- La web y el recopilador arrancan y marcan cada plataforma como «sin credenciales»; búsqueda y fichas devuelven un mensaje claro.
- Para pruebas y demos: `CHOSVIEW_SIMULATED_PLATFORMS=true` con una base de datos **separada** (`pnpm dev -- --sim` usa `chosview_sim`). Todo dato simulado se etiqueta y la interfaz muestra un banner permanente.

## Qué requiere qué

| Funcionalidad                            | Twitch                                          | Kick                                                   |
| ---------------------------------------- | ----------------------------------------------- | ------------------------------------------------------ |
| Búsqueda                                 | App token (búsqueda aproximada + exacta)        | App token (solo nombre exacto: Kick no tiene búsqueda) |
| Espectadores en directo / monitorización | App token                                       | App token                                              |
| Seguidores                               | Token de usuario                                | No disponible en la API                                |
| Fecha de creación                        | App token                                       | No disponible en la API                                |
| Histórico oficial                        | App token (solo duraciones de VODs conservados) | No disponible                                          |
| Chat                                     | Token de usuario `chat:read`                    | Webhooks + `KICK_WEBHOOKS_ENABLED`                     |
| Eventos en tiempo real                   | EventSub (HTTPS público)                        | Webhooks (HTTPS público)                               |
