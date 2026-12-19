# Metodología del ChosView Forensic Engine (`cfe-1.0.0`)

## Principios

1. **Explicable antes que opaco.** Cada detector produce hallazgos con ventana temporal, cifras, método y explicaciones legítimas alternativas. Los modelos difíciles de justificar (Isolation Forest) se muestran con peso 0.
2. **Sin umbrales universales de audiencia.** Las comparaciones son relativas a la propia sesión (z robusto) o al histórico del canal; los priors genéricos solo se usan cuando falta histórico, con confianza reducida y de forma conservadora.
3. **Desviación, no acusación.** La puntuación mide desviación estadística. Nunca se estiman «espectadores falsos».
4. **Validar antes de puntuar.** Un detector solo contribuye si supera las puertas de validación (`tests/test_validation_gates.py`).
5. **Reproducible.** Determinista (semillas fijas), versionado (`ALGORITHM_VERSION`), con `input_hash` sobre la entrada canónica.

## Preprocesado

- Alineación a una rejilla regular de `interval_seconds`; cobertura = muestras / huecos de la rejilla.
- Muestras `stale` (marcadas por el recopilador: ≥4 valores idénticos seguidos con audiencia > 50, o cabecera `Age` mayor que el intervalo) se excluyen de las pruebas de dinámica.
- **Interrupciones:** caída > 70 % que recupera ≥ 70 % del nivel previo en ≤ 10 min → corte o reinicio, enmascarado.
- **Calentamiento:** los primeros 15 minutos no se usan para saltos, estabilidad ni periodicidad.

## Detectores

| Detector               | Método                                                                                                                                                                                                                                                                                                                                                                                | Validado              | Peso     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | -------- |
| `robust_jumps`         | Cambios logarítmicos consecutivos menos su mediana móvil (11) → z-score modificado (0,6745·(x−mediana)/MAD). Umbral 6, cambio ≥ 15 % y ≥ max(20, 3√N). Persistencia medida 20–30 min después; atenuado ×0,15 por raid, ×0,5 por cambio de categoría, ×0,5 si el chat sube de forma coherente, ×0,5 si la subida continúa gradualmente, ×0,35 si es transitorio, ×0,6 si es una caída. | Sí                    | 0,45     |
| `low_variability`      | Índice de ruido ν = desv(Δ − mediana(Δ)) / √media por ventanas de 30 min. En un proceso nacimiento-muerte, desv(Δ) ≈ √(2μN) ⇒ ν ≈ √(2μ). Umbral: 0,35·mediana histórica (acotado) o prior 0,09. Ventanas con > 50 % de diferencias cero se excluyen como caché.                                                                                                                       | Sí                    | 0,60     |
| `step_pattern`         | Segmentación binaria de log-nivel con penalización 12·σ²·ln n (σ por MAD de diferencias), tramo mínimo 5. ≥ 3 subidas consecutivas abruptas (completadas en un intervalo), ≥ 6 %, coeficiente de variación de tamaños ≤ 0,4, sin eventos cercanos. CUSUM respecto a la primera hora como evidencia.                                                                                   | Sí                    | 0,55     |
| `periodicity`          | ACF de diferencias sin tendencia (mediana móvil 15) en el tramo continuo más largo; pico ≥ max(0,45, 4/√n) en retardo ≥ 3 con ≥ 3 repeticiones y armónicos ≥ 0,6·umbral. Omitido si > 30 % de valores repetidos (aliasing con la cadencia del contador).                                                                                                                              | Sí                    | 0,35     |
| `historical_deviation` | z modificado del log de la media frente a ≥ 5 sesiones previas (umbral 3,5) + valla exterior de Tukey. Las caídas pesan la mitad.                                                                                                                                                                                                                                                     | Sí                    | 0,30     |
| `chat_decoupling`      | Mensajes por espectador y minuto frente a la mediana histórica (≥ 5 sesiones; < 25 % y z < −3,5) o prior 0,002 con ≥ 500 espectadores. Spearman espectadores vs participantes como evidencia.                                                                                                                                                                                         | Sí                    | 0,25     |
| `chat_repetition`      | ≥ 50 % de mensajes repetidos en 5 min y similitud MinHash ≥ 0,6.                                                                                                                                                                                                                                                                                                                      | Sí                    | 0,10     |
| `increment_entropy`    | Entropía de Shannon normalizada de incrementos agrupados.                                                                                                                                                                                                                                                                                                                             | No (redundante con ν) | 0,30 → 0 |
| `isolation_forest`     | IsolationForest (200 árboles, semilla fija) sobre ventanas de 10 min.                                                                                                                                                                                                                                                                                                                 | No (no explicable)    | 0        |

Regla adicional: si solo contribuyen detectores de chat, la puntuación se limita a 30 («leve»). La ausencia de participación en el chat nunca es por sí sola evidencia.

## Puntuación, confianza y clasificación

```
score      = 100 · (1 − Π_d (1 − w_d · s_d · c_d))      (hallazgo más fuerte de cada detector validado)
confidence = min(1, cobertura/0,9) · min(1, muestras/120) · (0,6 + 0,4·min(1, sesiones_históricas/10))
             · (1 − fracción_caché) · (1 si hay chat, 0,9 si no)
```

| Clasificación            | Condición                                         |
| ------------------------ | ------------------------------------------------- |
| Datos insuficientes      | < 30 muestras o cobertura < 50 % (sin puntuación) |
| Comportamiento esperado  | < 15                                              |
| Anomalías leves          | 15–35                                             |
| Anomalías moderadas      | 35–60                                             |
| Anomalías significativas | ≥ 60 (rebajada a moderadas si la confianza < 0,4) |

## Evidencias

Cada hallazgo de un análisis **final** se inserta en `anomalies` con: id, fecha UTC, plataforma, canal, sesión, fuentes, rango de muestras, detector, tipo (observación/inferencia/hipótesis), severidad, confianza, explicación, alternativas, evidencia numérica y versión del algoritmo.

**Integridad (ledger v2):** cada registro incluye `input_hash`, el SHA-256 de la entrada canónica exacta enviada al motor (muestras, chat, eventos y línea base), de modo que la evidencia queda ligada a los datos que la produjeron y se puede recomprobar con el JSON de un informe. Las entradas v1 anteriores siguen verificándose con su formato; la verificación también señala una entrada cuyo análisis asociado ya no coincide con su `input_hash`. `content_hash = SHA-256(prev_hash ‖ "\n" ‖ JSON canónico(registro))`, cadena por canal con `chain_index` sin huecos (bloqueo consultivo por canal). La tabla rechaza `UPDATE`/`DELETE` por trigger. `GET /api/ledger/{canal}` recalcula toda la cadena y señala la primera entrada alterada, reordenada o borrada (probado en `tests/integration/pipeline.test.ts` simulando un superusuario que desactiva triggers). Los análisis provisionales no entran en el ledger.

## Validación científica

`python -m chosview_forensics.validation --runs 30` genera 13 escenarios etiquetados × 30 ejecuciones con semillas distintas, alternando con/sin histórico y con/sin chat. La audiencia orgánica se simula como proceso nacimiento-muerte (llegadas de Poisson, salidas binomiales μ = 1/40 min⁻¹); los raids llegan en bloque y se van estocásticamente.

| Escenario                                                                                                                                                      | Etiqueta   | Marcado (moderado+) |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------- |
| Orgánico estable, crecimiento orgánico, raid, evento especial, pico legítimo, caída de conexión, datos en caché, muestras ausentes (35 %), cambio de categoría | legítimo   | 0 % en todos        |
| Meseta artificial, escalones, inyección periódica, salto sostenido sin explicación                                                                             | artificial | 100 % en todos      |

Global (390 sesiones): precisión 1,00 · recall 1,00 · F1 1,00 · falsos positivos 0/270.
Robustez (40 % de muestras eliminadas al azar, 91 sesiones): precisión 1,00 · recall 0,64 · F1 0,78 · falsos positivos 0.
Sensibilidad: F1 máximo (1,00) entre umbrales 25–35; cae a 0,48 en 60 (umbral de «significativa»). Mediana de puntuación: artificial 52,8, orgánico 0; p95 orgánico 13,2.

**Advertencia:** estos resultados son optimistas por construcción: el generador sintético y el detector de estabilidad comparten el modelo nacimiento-muerte. No constituyen validación sobre audiencias reales. Las audiencias reales tienen comportamientos que el simulador no reproduce (contadores redondeados o suavizados por la plataforma, incrustaciones, cortes de CDN). La cadencia real de los contadores se mide en el Research Lab y debe revisarse antes de confiar en `low_variability` en producción.

Puertas de CI (`tests/test_validation_gates.py`): para cada detector validado, tasa de falsos positivos (contribución ≥ 15 puntos en escenarios legítimos) ≤ 5 % y recall ≥ 70 % en su escenario objetivo; F1 global ≥ 0,85 con FPR ≤ 5 %.
