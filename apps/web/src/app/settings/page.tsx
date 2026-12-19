import { getSettings, listAudit } from '@chosview/database';
import { LoginForm, LogoutButton, SettingsForm } from '@/components/AdminForms';
import { LocalTime } from '@/components/LocalTime';
import { Mono, Notice, PageHeader, Panel } from '@/components/ui';
import { currentUser } from '@/lib/server/auth';
import { db } from '@/lib/server/db';
import { credentialStatus } from '@/lib/server/env';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Configuración' };

const FIELDS = [
  {
    key: 'monitoring.max_active_jobs',
    label: 'Canales monitorizados como máximo',
    help: 'Límite global para visitantes anónimos.',
    type: 'number' as const,
  },
  {
    key: 'monitoring.visitor_requests_per_hour',
    label: 'Nuevas monitorizaciones por visitante y hora',
    help: 'Protección contra abuso (por IP anonimizada).',
    type: 'number' as const,
  },
  {
    key: 'monitoring.default_live_interval_s',
    label: 'Intervalo de muestreo en directo (s)',
    help: 'Mínimo 15 s. Las APIs agrupan hasta 100 (Twitch) y 50 (Kick) canales por petición.',
    type: 'number' as const,
  },
  {
    key: 'monitoring.default_offline_interval_s',
    label: 'Intervalo de comprobación offline (s)',
    help: 'Para detectar el inicio de las retransmisiones.',
    type: 'number' as const,
  },
  {
    key: 'analysis.live_interval_minutes',
    label: 'Análisis provisional cada (min)',
    help: 'Durante el directo; el definitivo se hace al terminar.',
    type: 'number' as const,
  },
  {
    key: 'alerts.significant_min_confidence',
    label: 'Confianza mínima para alertar',
    help: 'Entre 0 y 1.',
    type: 'number' as const,
    step: 0.05,
  },
  {
    key: 'retention.raw_samples_days',
    label: 'Retención de muestras brutas (días)',
    help: 'Después se conservan agregados horarios.',
    type: 'number' as const,
  },
  {
    key: 'retention.chat_metrics_days',
    label: 'Retención de métricas de chat (días)',
    help: 'Solo agregados; nunca hay mensajes.',
    type: 'number' as const,
  },
  {
    key: 'retention.archive_before_delete',
    label: 'Archivar antes de borrar',
    help: 'Exporta las muestras a NDJSON comprimido (CHOSVIEW_ARCHIVE_DIR).',
    type: 'boolean' as const,
  },
  {
    key: 'experimental.twitch_anonymous_irc',
    label: 'Experimental: chat anónimo de Twitch',
    help: 'No documentado por Twitch. Requiere además CHOSVIEW_EXPERIMENTAL_TWITCH_ANON_IRC=true y activar la fuente en Research Lab.',
    type: 'boolean' as const,
  },
];

const STEPS: { title: string; body: React.ReactNode }[] = [
  {
    title: 'Registra una aplicación de Twitch',
    body: (
      <>
        En <Mono>dev.twitch.tv/console/apps</Mono> crea una aplicación de categoría «Analytics Tool» con URL
        de redirección <Mono>http://localhost</Mono>. Copia el Client ID y genera un Client Secret en{' '}
        <Mono>TWITCH_CLIENT_ID</Mono> y <Mono>TWITCH_CLIENT_SECRET</Mono>. Con esto funcionan la búsqueda, los
        perfiles, el directo y el archivo.
      </>
    ),
  },
  {
    title: 'Registra una aplicación de Kick',
    body: (
      <>
        En los ajustes de tu cuenta de Kick, pestaña «Developer» (requiere 2FA), crea una app y copia sus
        credenciales en <Mono>KICK_CLIENT_ID</Mono> y <Mono>KICK_CLIENT_SECRET</Mono>. Para webhooks,
        configura la URL <Mono>https://tu-dominio/api/webhooks/kick</Mono> y define{' '}
        <Mono>KICK_WEBHOOKS_ENABLED=true</Mono>.
      </>
    ),
  },
  {
    title: 'Opcional: chat, seguidores y EventSub de Twitch',
    body: (
      <>
        Un token de usuario con el scope <Mono>chat:read</Mono> (<Mono>TWITCH_CHAT_LOGIN</Mono>,{' '}
        <Mono>TWITCH_CHAT_TOKEN</Mono>) activa las métricas de chat; cualquier token de usuario (
        <Mono>TWITCH_USER_ACCESS_TOKEN</Mono> o <Mono>TWITCH_USER_REFRESH_TOKEN</Mono>) habilita el total de
        seguidores. EventSub necesita HTTPS público en el puerto 443:{' '}
        <Mono>TWITCH_EVENTSUB_CALLBACK_URL</Mono> y <Mono>TWITCH_EVENTSUB_SECRET</Mono>.
      </>
    ),
  },
  {
    title: 'Reinicia los servicios',
    body: (
      <>
        Las credenciales se leen al arrancar: <Mono>docker compose up -d</Mono>. Comprueba el resultado en
        «Fuentes y APIs».
      </>
    ),
  },
];

export default async function Settings() {
  const user = await currentUser();
  const creds = credentialStatus();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Configuración"
        lead="Ajustes de la instancia y asistente de credenciales. Los cambios requieren una sesión de operador."
        actions={user ? <LogoutButton /> : null}
      />
      <Panel title="Asistente de configuración de credenciales">
        <ol className="space-y-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="grid grid-cols-[28px_1fr] gap-2">
              <span className="num mt-0.5 flex size-6 items-center justify-center rounded-full border border-line-strong text-[12.5px] text-muted">
                {i + 1}
              </span>
              <div>
                <div className="font-medium">{s.title}</div>
                <p className="mt-0.5 max-w-[80ch] text-[13.5px] text-text-2">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-[13px] text-muted">
          Estado actual: Twitch {creds.twitchApp ? 'configurado' : 'sin configurar'}, Kick{' '}
          {creds.kickApp ? 'configurado' : 'sin configurar'}. Los secretos se guardan solo en variables de
          entorno del servidor; nunca se envían al navegador ni se registran en los logs.
        </p>
      </Panel>
      {!user ? (
        <Panel title="Acceso de operador">
          {creds.adminPassword ? (
            <LoginForm />
          ) : (
            <Notice tone="warn">
              No hay cuenta de operador: define CHOSVIEW_ADMIN_PASSWORD (12+ caracteres) y reinicia la web.
            </Notice>
          )}
        </Panel>
      ) : (
        <>
          <Panel title={`Ajustes de la instancia (sesión de ${user.username})`}>
            <SettingsForm
              values={(await getSettings(db())) as unknown as Record<string, number | boolean>}
              fields={FIELDS}
              csrf={user.csrf}
            />
          </Panel>
          <Panel title="Registro de auditoría" pad={false}>
            <table className="data">
              <tbody>
                {(await listAudit(db(), 60)).map((e) => (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap text-text-2">
                      <LocalTime iso={e.at.toISOString()} />
                    </td>
                    <td>{e.actor}</td>
                    <td>
                      <Mono>{e.action}</Mono>
                    </td>
                    <td className="text-[12.5px] text-muted">{e.target ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </>
      )}
    </div>
  );
}
