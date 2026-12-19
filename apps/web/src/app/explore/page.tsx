import Link from 'next/link';
import { Suspense } from 'react';
import type { LiveListing, Platform } from '@chosview/shared-types';
import { cacheGet, cacheSet, listKnownChannels } from '@chosview/database';
import { isPlatformError } from '@chosview/platform-adapters';
import {
  Avatar,
  ClassBadge,
  Empty,
  LiveDot,
  PageHeader,
  Panel,
  PlatformMark,
  Skeleton,
  channelHref,
  cx,
} from '@/components/ui';
import { compact, fmt } from '@/lib/format';
import { db } from '@/lib/server/db';
import { adapter } from '@/lib/server/platforms';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Explorador de streamers' };

type SP = {
  tab?: string;
  platform?: string;
  live?: string;
  monitored?: string;
  q?: string;
  sort?: string;
  page?: string;
  lang?: string;
};

async function topLive(
  p: Platform,
  lang: string,
): Promise<{ items: LiveListing[]; error: string | null; simulated: boolean }> {
  const a = adapter(p);
  if (!a.isConfigured()) return { items: [], error: 'Sin credenciales configuradas', simulated: false };
  const key = `top:${a.simulated ? 'sim:' : ''}${p}:${lang}`;
  const cached = await cacheGet<LiveListing[]>(db(), key);
  if (cached) return { items: cached, error: null, simulated: a.simulated };
  try {
    const items = await a.getTopLive({
      limit: 50,
      language: lang || undefined,
      priority: 'interactive',
      maxWaitMs: 3000,
    });
    await cacheSet(db(), key, items, 120);
    return { items, error: null, simulated: a.simulated };
  } catch (e) {
    return { items: [], error: isPlatformError(e) ? e.message : 'Error', simulated: a.simulated };
  }
}

export default async function Explore({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const tab = sp.tab === 'live' ? 'live' : 'known';
  const platform = sp.platform === 'twitch' || sp.platform === 'kick' ? sp.platform : 'all';
  const page = Math.max(0, Number(sp.page ?? 0) || 0);
  const lang = /^[a-z]{2}$/.test(sp.lang ?? '') ? sp.lang! : '';
  const tabLink = (t: string, label: string) => (
    <Link
      href={`/explore?tab=${t}`}
      aria-current={tab === t ? 'page' : undefined}
      className={cx(
        'border-b-2 px-1 pb-2 text-[14px]',
        tab === t ? 'border-accent font-medium text-text' : 'border-transparent text-muted hover:text-text',
      )}
    >
      {label}
    </Link>
  );
  const select = 'h-8 rounded-[6px] border border-line-strong bg-surface px-2 text-[13.5px]';

  return (
    <div>
      <PageHeader
        title="Explorador de streamers"
        lead="Canales que esta instancia ya conoce y monitoriza, y las retransmisiones con más audiencia ahora mismo según las APIs oficiales."
      />
      <nav className="mb-5 flex gap-5 border-b border-line">
        {tabLink('known', 'Canales conocidos')}
        {tabLink('live', 'En directo ahora')}
      </nav>

      {tab === 'known' ? (
        <KnownChannels sp={sp} platform={platform} page={page} select={select} />
      ) : (
        <>
          <form className="mb-4 flex flex-wrap items-end gap-3" method="get">
            <input type="hidden" name="tab" value="live" />
            <label className="flex flex-col gap-1 text-[12.5px] text-muted">
              Idioma (ISO 639-1)
              <input
                name="lang"
                defaultValue={lang}
                maxLength={2}
                pattern="[a-z]{2}"
                placeholder="es"
                className={cx(select, 'w-24')}
              />
            </label>
            <button className="h-8 rounded-[6px] border border-line-strong px-3 text-[13.5px]">
              Filtrar
            </button>
          </form>
          <div className="grid gap-5 xl:grid-cols-2">
            {(['twitch', 'kick'] as const).map((p) => (
              <Suspense key={`${p}:${lang}`} fallback={<TopLiveFallback p={p} />}>
                <TopLivePanel p={p} lang={lang} />
              </Suspense>
            ))}
          </div>
          <p className="mt-3 text-[12.5px] text-muted">
            Kick ordena por espectadores con su endpoint v1, marcado como obsoleto por Kick; si deja de
            existir, esta lista se degradará.
          </p>
        </>
      )}
    </div>
  );
}

async function KnownChannels({
  sp,
  platform,
  page,
  select,
}: {
  sp: SP;
  platform: Platform | 'all';
  page: number;
  select: string;
}) {
  const sort = (['viewers', 'name', 'score', 'recent'] as const).find((s) => s === sp.sort) ?? 'viewers';
  const rows = await listKnownChannels(db(), {
    platform,
    liveOnly: sp.live === '1',
    monitoredOnly: sp.monitored === '1',
    q: (sp.q ?? '').slice(0, 50),
    sort,
    limit: 50,
    offset: page * 50,
  });
  const qs = (patch: Record<string, string>) =>
    new URLSearchParams({
      ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v)),
      ...patch,
    }).toString();
  return (
    <>
      <form className="mb-4 flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1 text-[12.5px] text-muted">
          Filtrar por nombre
          <input name="q" defaultValue={sp.q} maxLength={50} className={cx(select, 'w-52')} />
        </label>
        <label className="flex flex-col gap-1 text-[12.5px] text-muted">
          Plataforma
          <select name="platform" defaultValue={platform} className={select}>
            <option value="all">Ambas</option>
            <option value="twitch">Twitch</option>
            <option value="kick">Kick</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[12.5px] text-muted">
          Ordenar por
          <select name="sort" defaultValue={sort} className={select}>
            <option value="viewers">Espectadores</option>
            <option value="score">Última puntuación</option>
            <option value="recent">Actualizado</option>
            <option value="name">Nombre</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-[13.5px] text-text-2">
          <input type="checkbox" name="live" value="1" defaultChecked={sp.live === '1'} /> Solo en directo
        </label>
        <label className="flex items-center gap-1.5 text-[13.5px] text-text-2">
          <input type="checkbox" name="monitored" value="1" defaultChecked={sp.monitored === '1'} /> Solo
          monitorizados
        </label>
        <button className="h-8 rounded-[6px] border border-line-strong px-3 text-[13.5px]">Aplicar</button>
      </form>
      <Panel pad={false}>
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="data">
              <thead>
                <tr>
                  <th>Canal</th>
                  <th>Estado</th>
                  <th className="r">Espectadores</th>
                  <th>Categoría</th>
                  <th className="r">Sesiones</th>
                  <th className="r">Muestras</th>
                  <th>Último análisis</th>
                  <th>Seguimiento</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link
                        href={channelHref(c.platform_id, c.login)}
                        className="flex items-center gap-2.5 hover:underline"
                      >
                        <Avatar src={c.avatar_url} name={c.display_name} platform={c.platform_id} size={28} />
                        <span>
                          <span className="block font-medium">{c.display_name}</span>
                          <PlatformMark platform={c.platform_id} />
                        </span>
                      </Link>
                    </td>
                    <td>
                      <LiveDot live={c.is_live} />
                    </td>
                    <td className="r num">{c.is_live ? fmt(c.last_viewer_count) : '—'}</td>
                    <td className="max-w-[200px] truncate text-text-2">{c.category_name ?? '—'}</td>
                    <td className="r num">{c.sessions}</td>
                    <td className="r num">{compact(c.samples)}</td>
                    <td>
                      {c.last_classification ? (
                        <ClassBadge c={c.last_classification as never} />
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="text-[13px] text-text-2">
                      {c.watchlisted ? 'con alertas' : c.monitored ? 'monitorizado' : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4">
            <Empty title="Ningún canal coincide">
              Los canales aparecen aquí en cuanto alguien los busca o los monitoriza.
            </Empty>
          </div>
        )}
      </Panel>
      <div className="mt-3 flex justify-between text-[13.5px]">
        {page > 0 ? <Link href={`/explore?${qs({ page: String(page - 1) })}`}>Anterior</Link> : <span />}
        {rows.length === 50 && <Link href={`/explore?${qs({ page: String(page + 1) })}`}>Siguiente</Link>}
      </div>
    </>
  );
}

function TopLiveFallback({ p }: { p: Platform }) {
  return (
    <Panel title={<PlatformMark platform={p} size="md" />} aside={<span>Consultando API…</span>} pad={false}>
      <ul className="divide-y divide-line" aria-busy="true" aria-label="Cargando retransmisiones">
        {Array.from({ length: 8 }, (_, i) => (
          <li key={i} className="flex items-center gap-3 px-4 py-2">
            <Skeleton className="h-3 w-6" />
            <Skeleton className="size-[30px]" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3.5 w-1/2" />
              <Skeleton className="h-3 w-1/3" />
            </div>
            <Skeleton className="h-4 w-10" />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

async function TopLivePanel({ p, lang }: { p: Platform; lang: string }) {
  const { items, error, simulated } = await topLive(p, lang);
  return (
    <Panel
      title={<PlatformMark platform={p} size="md" />}
      aside={
        <span>
          Top {items.length} {simulated ? '(simulado)' : '(API oficial)'}
        </span>
      }
      pad={false}
    >
      {error ? (
        <p className="p-4 text-[13.5px] text-muted">{error}</p>
      ) : items.length === 0 ? (
        <p className="p-4 text-[13.5px] text-muted">Sin retransmisiones.</p>
      ) : (
        <ol className="divide-y divide-line">
          {items.map((s, i) => (
            <li key={s.platformChannelId}>
              <Link
                href={channelHref(p, s.login)}
                className="flex items-center gap-3 px-4 py-2 hover:bg-surface-2"
              >
                <span className="num w-6 text-right text-[12.5px] text-muted">{i + 1}</span>
                <Avatar src={s.avatarUrl} name={s.displayName} platform={p} size={30} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{s.displayName}</div>
                  <div className="truncate text-[12.5px] text-muted">{s.categoryName ?? '—'}</div>
                </div>
                <span className="num font-semibold">{compact(s.viewerCount)}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
