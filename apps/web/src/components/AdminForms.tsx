'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/client/local';
import { btn, cx } from './ui';

export function LoginForm() {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="max-w-[340px] space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        setErr(null);
        try {
          await api('/api/auth/login', {
            method: 'POST',
            json: { username: f.get('username'), password: f.get('password') },
          });
          router.refresh();
        } catch (er) {
          setErr((er as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block text-[13px] text-muted">
        Usuario
        <input
          name="username"
          autoComplete="username"
          required
          maxLength={64}
          className="mt-1 h-9 w-full rounded-[6px] border border-line-strong bg-surface px-3 text-text"
        />
      </label>
      <label className="block text-[13px] text-muted">
        Contraseña
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={256}
          className="mt-1 h-9 w-full rounded-[6px] border border-line-strong bg-surface px-3 text-text"
        />
      </label>
      {err && (
        <p role="alert" className="text-[13px] text-danger">
          {err}
        </p>
      )}
      <button disabled={busy} className={cx(btn.base, btn.primary)}>
        {busy ? 'Entrando…' : 'Iniciar sesión'}
      </button>
    </form>
  );
}

export function LogoutButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      className={cx(btn.base, btn.ghost)}
      onClick={async () => (await api('/api/auth/logout', { method: 'POST', json: {} }), router.refresh())}
    >
      Cerrar sesión
    </button>
  );
}

type Field = { key: string; label: string; help: string; type: 'number' | 'boolean'; step?: number };

export function SettingsForm({
  values,
  fields,
  csrf,
}: {
  values: Record<string, number | boolean>;
  fields: Field[];
  csrf: string;
}) {
  const [state, setState] = useState(values);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setMsg(null);
        try {
          await api('/api/settings', { method: 'PUT', json: state, csrf });
          setMsg({
            ok: true,
            text: 'Configuración guardada. El recopilador aplica los cambios en su siguiente ciclo.',
          });
        } catch (er) {
          setMsg({ ok: false, text: (er as Error).message });
        }
      }}
    >
      <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
        {fields.map((f) => (
          <label key={f.key} className="block">
            <span className="text-[13.5px] font-medium text-text">{f.label}</span>
            <span className="block text-[12.5px] text-muted">{f.help}</span>
            {f.type === 'boolean' ? (
              <input
                type="checkbox"
                className="mt-1.5"
                checked={Boolean(state[f.key])}
                onChange={(e) => setState({ ...state, [f.key]: e.target.checked })}
              />
            ) : (
              <input
                type="number"
                step={f.step ?? 1}
                className="mt-1.5 h-9 w-40 rounded-[6px] border border-line-strong bg-surface px-3 text-text"
                value={Number(state[f.key])}
                onChange={(e) => setState({ ...state, [f.key]: Number(e.target.value) })}
              />
            )}
          </label>
        ))}
      </div>
      <button className={cx(btn.base, btn.primary)}>Guardar configuración</button>
      {msg && (
        <p role="status" className={cx('text-[13px]', msg.ok ? 'text-ok' : 'text-danger')}>
          {msg.text}
        </p>
      )}
    </form>
  );
}

export function SourceToggle({ id, enabled, csrf }: { id: string; enabled: boolean; csrf: string }) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [err, setErr] = useState<string | null>(null);
  return (
    <label className="inline-flex items-center gap-1.5 text-[12.5px]">
      <input
        type="checkbox"
        checked={on}
        onChange={async (e) => {
          const v = e.target.checked;
          try {
            await api(`/api/sources/${id}`, { method: 'PUT', json: { enabled: v }, csrf });
            setOn(v);
            router.refresh();
          } catch (er) {
            setErr((er as Error).message);
          }
        }}
      />
      {on ? 'activada' : 'desactivada'}
      {err && <span className="text-danger">{err}</span>}
    </label>
  );
}
