'use client';
import { Empty, btn, cx } from '@/components/ui';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <Empty
      title="No se pudo cargar esta página"
      action={
        <button className={cx(btn.base, btn.ghost)} onClick={reset}>
          Reintentar
        </button>
      }
    >
      Puede que la base de datos o una plataforma no estén respondiendo. Consulta «Fuentes y APIs» si el
      problema persiste.
    </Empty>
  );
}
