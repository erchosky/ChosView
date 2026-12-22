import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Instrument_Sans } from 'next/font/google';
import { headers } from 'next/headers';
import Script from 'next/script';
import type { ReactNode } from 'react';
import { Sidebar } from '@/components/Sidebar';
import { TopbarSearch } from '@/components/TopbarSearch';
import { ThemeToggle } from '@/components/ThemeToggle';
import './globals.css';

const sans = Instrument_Sans({
  subsets: ['latin', 'latin-ext'],
  variable: '--font-instrument',
  display: 'swap',
});
const mono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-plex-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: { default: 'ChosView — Streaming Audience Intelligence', template: '%s · ChosView' },
  description:
    'Investigación, monitorización y auditoría estadística de audiencias de Twitch y Kick con fuentes oficiales.',
};

export const viewport: Viewport = { themeColor: '#0e1424', width: 'device-width', initialScale: 1 };

const THEME_SCRIPT = `try{var t=localStorage.getItem('chosview.theme');if(!t)t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';document.documentElement.dataset.theme=t}catch(e){}`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const simulated = process.env.CHOSVIEW_SIMULATED_PLATFORMS === 'true';
  return (
    <html
      lang="es"
      data-theme="dark"
      className={`${sans.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <Script id="chosview-theme" strategy="beforeInteractive" nonce={nonce}>
          {THEME_SCRIPT}
        </Script>
      </head>
      <body className="font-sans">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-accent focus:px-3 focus:py-1 focus:text-accent-ink"
        >
          Saltar al contenido
        </a>
        {simulated && (
          <div role="status" className="bg-danger px-4 py-1.5 text-center text-[13px] font-medium text-white">
            Modo simulado: todos los canales y cifras de esta instancia son sintéticos y no corresponden a
            streamers reales.
          </div>
        )}
        <div className="lg:flex">
          <Sidebar />
          <div className="min-w-0 flex-1">
            <div className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-bg/90 px-4 backdrop-blur lg:px-8">
              <TopbarSearch />
              <div className="flex shrink-0 items-center gap-2">
                {simulated && (
                  <span
                    title="Instancia en modo simulado: los datos son sintéticos"
                    className="rounded-full border border-danger/60 px-2 max-sm:hidden text-[11.5px] leading-5 font-medium text-danger"
                  >
                    simulado
                  </span>
                )}
                <ThemeToggle />
              </div>
            </div>
            <main id="main" className="mx-auto max-w-[1400px] px-4 py-7 lg:px-8">
              {children}
            </main>
            <footer className="mx-auto max-w-[1400px] px-4 pb-8 text-[12.5px] text-muted lg:px-8">
              ChosView es software libre (licencia MIT). No está afiliado a Twitch ni a Kick. La puntuación de
              anomalías mide desviación estadística, no prueba el uso de bots.
            </footer>
          </div>
        </div>
      </body>
    </html>
  );
}
