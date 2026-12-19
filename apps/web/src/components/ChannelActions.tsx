'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Platform } from '@chosview/shared-types';
import { api, local } from '@/lib/client/local';
import { btn, cx } from './ui';

export interface ChannelActionsProps {
  channelId: string;
  platform: Platform;
  login: string;
  displayName: string;
  avatarUrl: string | null;
  jobStatus: 'active' | 'paused' | 'error' | null;
  chatEnabled: boolean;
  watchlisted: boolean;
  admin: { csrf: string } | null;
  lastSessionId: string | null;
}

export function ChannelActions(p: ChannelActionsProps) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const fav = useSyncExternalStore(
    local.subscribe,
    () => local.isFavorite(p.platform, p.login),
    () => false,
  );
  const [chat, setChat] = useState(p.chatEnabled);
  useEffect(() => {
    local.pushHistory({
      platform: p.platform,
      login: p.login,
      displayName: p.displayName,
      avatarUrl: p.avatarUrl,
    });
  }, [p.platform, p.login, p.displayName, p.avatarUrl]);

  const act = async (key: string, fn: () => Promise<string>) => {
    setBusy(key);
    setMsg(null);
    try {
      setMsg({ tone: 'ok', text: await fn() });
      router.refresh();
    } catch (e) {
      setMsg({ tone: 'err', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const monitoring = p.jobStatus === 'active';
  return (
    <div className="flex flex-col items-start gap-2 sm:items-end">
      <div className="flex flex-wrap items-center gap-2">
        {!monitoring && (
          <>
            <label
              className="inline-flex items-center gap-1.5 text-[13px] text-text-2"
              title="Registra métricas agregadas del chat si hay una fuente de chat configurada"
            >
              <input
                type="checkbox"
                checked={chat}
                onChange={(e) => setChat(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              incluir chat
            </label>
            <button
              type="button"
              disabled={busy !== null}
              className={cx(btn.base, btn.primary)}
              onClick={() =>
                act('monitor', async () => {
                  await api('/api/monitoring', {
                    method: 'POST',
                    json: { platform: p.platform, login: p.login, chat },
                  });
                  return 'Monitorización iniciada. El recopilador tomará la primera muestra en unos segundos.';
                })
              }
            >
              {busy === 'monitor'
                ? 'Iniciando…'
                : p.jobStatus === 'paused'
                  ? 'Reanudar monitorización'
                  : 'Monitorizar'}
            </button>
          </>
        )}
        {monitoring && p.admin && (
          <button
            type="button"
            disabled={busy !== null}
            className={cx(btn.base, btn.ghost)}
            onClick={() =>
              act(
                'pause',
                async () => (
                  await api('/api/monitoring/' + p.channelId, {
                    method: 'PATCH',
                    json: { status: 'paused' },
                    csrf: p.admin!.csrf,
                  }),
                  'Monitorización en pausa.'
                ),
              )
            }
          >
            Pausar
          </button>
        )}
        {p.admin && (
          <button
            type="button"
            disabled={busy !== null}
            className={cx(btn.base, btn.ghost)}
            onClick={() =>
              act('watch', async () => {
                await api(
                  '/api/watchlist/' + p.channelId,
                  p.watchlisted
                    ? { method: 'DELETE', json: {}, csrf: p.admin!.csrf }
                    : { method: 'PUT', json: { notifyLive: true, notifyAnomaly: true }, csrf: p.admin!.csrf },
                );
                return p.watchlisted
                  ? 'Eliminado del seguimiento permanente.'
                  : 'Añadido al seguimiento permanente: recibirás alertas de inicio y anomalías significativas.';
              })
            }
          >
            {p.watchlisted ? 'Quitar del seguimiento' : 'Seguimiento con alertas'}
          </button>
        )}
        {p.lastSessionId && (
          <button
            type="button"
            disabled={busy !== null}
            className={cx(btn.base, btn.ghost)}
            onClick={() =>
              act(
                'analyze',
                async () => (
                  await api('/api/analysis/' + p.lastSessionId, { method: 'POST', json: {} }),
                  'Análisis en cola. Aparecerá en «Análisis forense» en cuanto termine.'
                ),
              )
            }
          >
            {busy === 'analyze' ? 'Encolando…' : 'Analizar última sesión'}
          </button>
        )}
        <button
          type="button"
          aria-pressed={fav}
          className={cx(btn.base, btn.quiet)}
          onClick={() =>
            void local.toggleFavorite({
              platform: p.platform,
              login: p.login,
              displayName: p.displayName,
              avatarUrl: p.avatarUrl,
            })
          }
        >
          {fav ? '★ Favorito' : '☆ Favorito'}
        </button>
      </div>
      {msg && (
        <p
          role="status"
          className={cx('max-w-[52ch] text-[13px]', msg.tone === 'ok' ? 'text-ok' : 'text-danger')}
        >
          {msg.text}
        </p>
      )}
    </div>
  );
}
