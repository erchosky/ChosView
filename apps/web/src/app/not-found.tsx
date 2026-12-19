import { ButtonLink, Empty } from '@/components/ui';

export default function NotFound() {
  return (
    <Empty title="Esta página no existe" action={<ButtonLink href="/">Ir al buscador</ButtonLink>}>
      Comprueba la dirección o busca el canal directamente.
    </Empty>
  );
}
