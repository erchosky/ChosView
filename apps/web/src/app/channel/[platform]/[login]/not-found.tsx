import { ButtonLink, Empty } from '@/components/ui';

export default function ChannelNotFound() {
  return (
    <Empty
      title="Ese canal no existe en la plataforma"
      action={<ButtonLink href="/">Volver a buscar</ButtonLink>}
    >
      Comprueba la ortografía. Los nombres de Twitch solo admiten letras, números y guiones bajos; en Kick el
      nombre del canal usa guiones en lugar de guiones bajos.
    </Empty>
  );
}
