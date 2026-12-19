import { Bars } from '@/components/charts';
import { Mono, Notice, PageHeader, Panel } from '@/components/ui';
import { fmt, nf2 } from '@/lib/format';
import { engineAlgorithm } from '@/lib/server/engine';
import { loadValidationReport } from '@/lib/server/validation-report';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Metodología' };

const DETECTORS: Record<string, { name: string; what: string; why: string }> = {
  robust_jumps: {
    name: 'Saltos bruscos (z-score modificado)',
    what: 'Calcula el cambio logarítmico entre muestras consecutivas, elimina la tendencia local con una mediana móvil y puntúa cada cambio con el z-score modificado de Iglewicz y Hoaglin (mediana y MAD). Un salto solo pesa si persiste 20–30 minutos después y no coincide con un raid, un cambio de categoría o una subida proporcional del chat.',
    why: 'La mediana y el MAD no se dejan arrastrar por los propios valores atípicos, a diferencia de la media y la desviación estándar.',
  },
  low_variability: {
    name: 'Estabilidad anómala (índice de ruido)',
    what: 'En una audiencia real entran y salen espectadores continuamente; con un modelo de nacimiento-muerte, la fluctuación entre minutos crece con la raíz cuadrada del tamaño. El índice ν = desviación de los cambios / √nivel compara cada ventana de 30 minutos con ese comportamiento esperado y con el histórico del canal. Los valores idénticos consecutivos se tratan como caché y no cuentan.',
    why: 'Un bloque constante de espectadores reduce ν muy por debajo de lo que produce la rotación natural del público.',
  },
  step_pattern: {
    name: 'Crecimiento escalonado (cambios de régimen + CUSUM)',
    what: 'Segmentación binaria de la serie logarítmica en tramos de nivel constante con penalización tipo BIC. Busca tres o más subidas consecutivas, abruptas (completadas en un intervalo) y de tamaño similar (coeficiente de variación < 0,4), sin eventos que las expliquen. Se informa también el máximo de la CUSUM respecto a la primera hora.',
    why: 'El crecimiento orgánico es gradual e irregular; los escalones idénticos y repentinos no lo son.',
  },
  periodicity: {
    name: 'Ciclos regulares (autocorrelación)',
    what: 'Autocorrelación de los cambios entre minutos (tras quitar tendencia y calentamiento). Exige un pico por encima del umbral de significación que se repita en sus múltiplos y al menos tres repeticiones.',
    why: 'Los cambios orgánicos están casi incorrelados; un patrón que se repite cada N minutos sugiere un proceso programado o un artefacto de muestreo.',
  },
  historical_deviation: {
    name: 'Desviación respecto al histórico del canal',
    what: 'Compara la media de la sesión con las últimas 30 sesiones del canal mediante el z-score modificado del logaritmo y las vallas de Tukey (Q3 + 3·IQR). Necesita al menos cinco sesiones previas.',
    why: 'Cada canal tiene su propia escala: no se usan umbrales universales de audiencia.',
  },
  chat_decoupling: {
    name: 'Relación chat / audiencia',
    what: 'Mensajes por espectador y minuto frente a la mediana histórica del canal (o a un prior muy conservador si no hay histórico) y correlación de Spearman entre espectadores y participantes. Su contribución está limitada: si solo el chat es anómalo, la clasificación no pasa de «leve».',
    why: 'Espectadores, usuarios conectados al chat y personas que escriben son poblaciones distintas. La falta de chat nunca es por sí sola una prueba.',
  },
  chat_repetition: {
    name: 'Repetición en el chat',
    what: 'Proporción de mensajes repetidos en los últimos 5 minutos y similitud media MinHash, calculadas sobre huellas con sal: el texto de los mensajes nunca se almacena.',
    why: 'Detecta spam o automatización del chat, que no equivale a espectadores artificiales.',
  },
  increment_entropy: {
    name: 'Entropía de los incrementos (experimental)',
    what: 'Entropía de Shannon normalizada de los cambios agrupados por ventana.',
    why: 'Experimental: redundante con el índice de ruido en las pruebas; no contribuye a la puntuación.',
  },
  isolation_forest: {
    name: 'Isolation Forest multivariable (experimental)',
    what: 'Bosque de aislamiento con semilla fija sobre rasgos de ventanas de 10 minutos (nivel, ruido, salto máximo, repeticiones, chat).',
    why: 'Se muestra por transparencia con peso 0: su resultado es difícil de justificar de forma explicable.',
  },
};

const SCEN_ES: Record<string, string> = {
  organic: 'Orgánico estable',
  organic_growth: 'Crecimiento orgánico',
  raid: 'Raid',
  special_event: 'Evento especial',
  legit_peak: 'Pico legítimo',
  connection_drop: 'Caída de conexión',
  stale_data: 'Datos en caché',
  missing_samples: 'Muestras ausentes',
  category_change: 'Cambio de categoría',
  flat_plateau: 'Meseta artificial',
  staircase: 'Escalones artificiales',
  periodic_injection: 'Inyección periódica',
  sustained_jump: 'Salto sostenido sin explicación',
};

export default async function Methodology() {
  const [meta, report] = await Promise.all([engineAlgorithm(), loadValidationReport()]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Metodología"
        lead="Cómo obtiene ChosView sus datos, qué mide el motor forense y qué no puede saber."
      />
      <Notice tone="warn">
        La Audience Anomaly Score (0–100) representa el grado de desviación estadística observado. No es la
        probabilidad de que un streamer use bots ni el porcentaje de espectadores falsos, y ChosView nunca
        presenta cifras de espectadores humanos o artificiales como confirmadas.
      </Notice>
      <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
        <article className="prose-cv">
          <h2>De dónde salen los datos</h2>
          <p>
            Todas las cifras de audiencia proceden de las APIs oficiales: <code>GET /helix/streams</code> de
            Twitch (hasta 100 canales por petición) y <code>GET /public/v1/channels</code> de Kick (hasta 50).
            Un recopilador persistente toma una muestra por canal cada 60 s en directo (configurable) y
            comparte con la web un único presupuesto de peticiones por plataforma.
          </p>
          <p>
            Cada valor lleva su procedencia: <strong>oficial</strong> (tal cual de la API),{' '}
            <strong>calculado</strong> (a partir de muestras oficiales), <strong>estimado</strong> (modelado,
            como las horas de visualización) o <strong>no disponible</strong>. El histórico de un canal
            comienza cuando ChosView empieza a recopilarlo; Twitch solo ofrece duraciones de VODs conservados
            y Kick no ofrece histórico.
          </p>
          <h2>Calidad de datos antes del análisis</h2>
          <ul>
            <li>
              Las muestras se alinean a una rejilla regular; la cobertura es la fracción de rejilla con dato.
            </li>
            <li>
              Cuatro valores idénticos seguidos (o una cabecera de caché más antigua que el intervalo) marcan
              la muestra como posible caché y la excluyen de las pruebas de dinámica.
            </li>
            <li>
              Una caída superior al 70 % que se recupera en menos de 10 minutos se trata como corte de
              conexión o reinicio del directo, no como comportamiento de la audiencia.
            </li>
            <li>
              Los primeros 15 minutos de cada directo (calentamiento) no se usan para detectar saltos ni
              estabilidad.
            </li>
          </ul>
          <h2>Puntuación, confianza y clasificación</h2>
          <p>
            Por cada detector validado se toma su hallazgo más fuerte y se combina:{' '}
            <code>score = 100 · (1 − Π(1 − peso · severidad · confianza))</code>. Así muchos hallazgos
            pequeños del mismo tipo no se acumulan. La confianza multiplica cobertura, número de muestras,
            antigüedad del histórico, fracción en caché y disponibilidad de chat.
          </p>
          <ul>
            <li>
              <strong>Datos insuficientes</strong>: menos de 30 muestras o cobertura inferior al 50 %; no se
              calcula puntuación.
            </li>
            <li>
              <strong>Comportamiento esperado</strong>: menos de 15.
            </li>
            <li>
              <strong>Anomalías leves</strong>: 15–35. <strong>Moderadas</strong>: 35–60.{' '}
              <strong>Significativas</strong>: 60 o más, salvo que la confianza sea menor de 0,4 (se rebaja a
              moderadas).
            </li>
          </ul>
          <h2>Evidencias e integridad</h2>
          <p>
            Cada hallazgo del análisis final se guarda como una entrada de un registro por canal con su
            identificador, fecha UTC, plataforma, sesión, fuentes, rango de muestras, algoritmo, versión,
            puntuación, confianza, explicación y causas alternativas. Las entradas distinguen{' '}
            <em>observaciones</em> (hechos medidos), <em>inferencias</em> (conclusiones estadísticas) e{' '}
            <em>hipótesis</em> (métodos experimentales). Cada entrada guarda{' '}
            <code>SHA-256(hash anterior ‖ JSON canónico)</code>; la tabla es de solo inserción y la
            verificación recalcula toda la cadena.
          </p>
          <h2>Reproducibilidad</h2>
          <p>
            El motor es determinista (incluida la semilla del Isolation Forest). La exportación JSON de un
            informe contiene la petición exacta enviada al motor; reenviarla a <code>POST /v1/analyze</code>{' '}
            con la misma versión reproduce el mismo <code>input_hash</code> y el mismo resultado.
          </p>
        </article>
        <div className="space-y-5">
          <Panel title="Versión activa del motor">
            {meta ? (
              <dl className="grid grid-cols-2 gap-2 text-[13.5px]">
                <dt className="text-muted">Algoritmo</dt>
                <dd>
                  <Mono>{meta.algorithm_version}</Mono>
                </dd>
                <dt className="text-muted">Motor</dt>
                <dd>
                  <Mono>{meta.engine_version}</Mono>
                </dd>
              </dl>
            ) : (
              <p className="text-[13.5px] text-warn">El motor forense no responde ahora mismo.</p>
            )}
          </Panel>
          {report && (
            <Panel title="Validación con datos sintéticos">
              <p className="mb-3 text-[13px] text-muted">
                {report.runs_per_scenario} ejecuciones por escenario; positivo = clasificación moderada o
                significativa. Resultados sobre simulaciones etiquetadas: no son una validación definitiva con
                audiencias reales.
              </p>
              <dl className="mb-4 grid grid-cols-3 gap-3">
                {(['precision', 'recall', 'f1'] as const).map((k) => (
                  <div key={k}>
                    <dt className="text-[12.5px] text-muted">
                      {k === 'precision' ? 'Precisión' : k === 'recall' ? 'Recall' : 'F1'}
                    </dt>
                    <dd className="num text-[1.3rem] font-semibold">{nf2.format(report.overall[k] ?? 0)}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-[13px] text-text-2">
                Falsos positivos: {fmt(report.overall.fp)} de{' '}
                {fmt((report.overall.fp ?? 0) + (report.overall.tn ?? 0))} sesiones legítimas. Falsos
                negativos: {fmt(report.overall.fn)}. Con un 40 % de muestras eliminadas: recall{' '}
                {nf2.format(report.robustness_40pct_missing.recall ?? 0)}, tasa de falsos positivos{' '}
                {nf2.format(report.robustness_40pct_missing.false_positive_rate ?? 0)}.
              </p>
              <table className="data mt-3">
                <tbody>
                  {Object.entries(report.per_scenario).map(([k, v]) => (
                    <tr key={k}>
                      <td>{SCEN_ES[k] ?? k}</td>
                      <td className="text-[12.5px] text-muted">{v.artificial ? 'artificial' : 'legítimo'}</td>
                      <td className="r num">{fmt(v.rate * 100)} % marcado</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-4">
                <div className="mb-1 text-[13px] font-medium">
                  Sensibilidad: F1 según el umbral de puntuación
                </div>
                <Bars
                  labels={report.sensitivity.map((s) => String(s.threshold))}
                  values={report.sensitivity.map((s) => Math.round((s.f1 ?? 0) * 100) / 100)}
                  height={180}
                />
              </div>
            </Panel>
          )}
        </div>
      </div>
      <Panel title="Detectores">
        <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
          {Object.entries(DETECTORS).map(([id, d]) => {
            const m = meta?.detectors.find((x) => x.id === id);
            return (
              <div key={id}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{d.name}</h3>
                  {m && (
                    <span className="text-[12px] text-muted">
                      peso {m.weight}, {m.validated ? 'validado' : 'experimental'}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[14px] text-text-2">{d.what}</p>
                <p className="mt-1 text-[13px] text-muted">{d.why}</p>
              </div>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}
