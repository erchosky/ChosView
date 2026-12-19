# Roadmap

## 1.1

- Validar las integraciones reales de Twitch y Kick con credenciales y ajustar los esquemas de respuesta si difieren de la documentación.
- Calibrar `low_variability` con la cadencia y el ruido reales medidos en el Research Lab (índice de ruido por plataforma y tamaño de canal).
- Chat de Twitch vía EventSub `channel.chat.message` (recomendado por Twitch frente a IRC) para canales que autoricen la app.
- Particionado mensual de `audience_samples` y agregados diarios.

## 1.2

- Cuentas de analista con listas de seguimiento propias y alertas por usuario (OAuth con Twitch/Kick).
- Publicación periódica (y firma) del hash de cabeza del ledger para anclaje externo.
- Notificaciones por correo/Telegram/Discord configurables por el operador.
- Exportación de informes firmados (firma digital del PDF/JSON).

## 2.0

- Validación con un conjunto etiquetado de casos documentados públicamente (sanciones confirmadas por las plataformas) y estudio de falsos positivos.
- Detección de cambios de régimen bayesiana (BOCPD) y modelos de estacionalidad por horario del canal.
- Comparación con canales de características similares (misma categoría, idioma y franja) como línea base adicional.
- Soporte de más plataformas mediante nuevos adaptadores.
