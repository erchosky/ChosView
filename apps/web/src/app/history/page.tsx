import Link from 'next/link';
import { listKnownChannels } from '@chosview/database';
import { LocalTime } from '@/components/LocalTime';
import { Avatar, Empty, PageHeader, Panel, PlatformMark } from '@/components/ui';
import { compact } from '@/lib/format';
import { db } from '@/lib/server/db';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Histórico' };

export default async function HistoryIndex() {
  const rows = (
    await listKnownChannels(db(), {
      platform: 'all',
      liveOnly: false,
      monitoredOnly: false,
      q: '',
      sort: 'recent',
      limit: 200,
      offset: 0,
    })
  ).filter((r) => r.samples > 0);
  return (
    <div>
      <PageHeader
        title="Histórico"
        lead="El histórico de cada canal empieza el día en que ChosView comenzó a recopilarlo; no existe una fuente oficial de audiencias pasadas. Elige un canal."
      />
      <Panel pad={false}>
        {rows.length ? (
          <ul className="divide-y divide-line">
            {rows.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/history/${c.id}`}
                  className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2"
                >
                  <Avatar src={c.avatar_url} name={c.display_name} platform={c.platform_id} size={30} />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{c.display_name}</div>
                    <PlatformMark platform={c.platform_id} />
                  </div>
                  <div className="text-right text-[13px] text-muted">
                    <div className="num">
                      {c.sessions} sesiones, {compact(c.samples)} muestras
                    </div>
                    <div>
                      desde <LocalTime iso={c.first_seen_at.toISOString()} mode="date" />
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="p-4">
            <Empty title="Todavía no hay histórico">
              Monitoriza un canal para empezar a acumular muestras.
            </Empty>
          </div>
        )}
      </Panel>
    </div>
  );
}
