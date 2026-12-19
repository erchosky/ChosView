import { listAlerts } from '@chosview/database';
import { AlertsFeed } from '@/components/AlertsFeed';
import { Notice, PageHeader, Panel } from '@/components/ui';
import { currentUser } from '@/lib/server/auth';
import { db } from '@/lib/server/db';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Alertas' };

export default async function Alerts() {
  const [alerts, user] = await Promise.all([
    listAlerts(db(), { limit: 200, unacknowledgedOnly: false }),
    currentUser(),
  ]);
  const webhook = Boolean(process.env.ALERT_WEBHOOK_URL);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Alertas"
        lead="Avisos de inicio y fin de retransmisión y de anomalías significativas de los canales en seguimiento permanente. Llegan en tiempo real mientras esta página está abierta."
      />
      <Notice>
        {webhook
          ? 'Las alertas también se envían al webhook configurado por el operador.'
          : 'Sin webhook externo configurado (ALERT_WEBHOOK_URL): las alertas solo se muestran aquí.'}{' '}
        Una anomalía significativa indica desviación estadística, no una prueba de bots.
      </Notice>
      <Panel pad={false}>
        <AlertsFeed
          initial={alerts.map((a) => ({
            ...a,
            created_at: a.created_at.toISOString(),
            acknowledged_at: a.acknowledged_at?.toISOString() ?? null,
          }))}
          csrf={user?.role === 'admin' ? user.csrf : null}
        />
      </Panel>
    </div>
  );
}
