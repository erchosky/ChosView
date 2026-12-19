import { listJobs } from '@chosview/database';
import { LiveBoard } from '@/components/LiveBoard';
import { ButtonLink, Empty, PageHeader } from '@/components/ui';
import { db } from '@/lib/server/db';
import { sparklines } from '@/lib/server/queries';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Monitorización en directo' };

export default async function Live() {
  const jobs = await listJobs(db());
  const spark = await sparklines(
    jobs.map((j) => j.channel_id),
    120,
  );
  // Live channels first (most viewers on top), then the rest alphabetically.
  const ordered = [...jobs].sort(
    (a, b) =>
      Number(Boolean(b.is_live)) - Number(Boolean(a.is_live)) ||
      (b.last_viewer_count ?? 0) - (a.last_viewer_count ?? 0) ||
      a.display_name.localeCompare(b.display_name, 'es'),
  );
  const tiles = ordered.map((j) => ({
    channelId: j.channel_id,
    platform: j.platform_id,
    login: j.login,
    displayName: j.display_name,
    avatarUrl: j.avatar_url,
    isLive: Boolean(j.is_live),
    viewers: j.last_viewer_count,
    values: spark.get(j.channel_id) ?? [],
    status: j.status,
    intervalS: j.live_interval_s,
    lastError: j.last_error,
    chat: j.chat_enabled,
  }));
  return (
    <div>
      <PageHeader
        title="Monitorización en directo"
        lead={`${jobs.filter((j) => j.status === 'active').length} canales monitorizados por el recopilador, que sigue funcionando aunque cierres el navegador. ${jobs.filter((j) => j.is_live).length} están en directo.`}
      />
      {tiles.length ? (
        <LiveBoard tiles={tiles} />
      ) : (
        <Empty
          title="No hay canales monitorizados"
          action={
            <ButtonLink href="/" variant="primary">
              Buscar un canal
            </ButtonLink>
          }
        >
          Abre la ficha de cualquier canal y pulsa «Monitorizar».
        </Empty>
      )}
    </div>
  );
}
