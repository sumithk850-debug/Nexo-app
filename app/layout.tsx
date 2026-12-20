import type { Metadata } from "next";
import { Space_Grotesk, Inter, JetBrains_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";
import "@/styles/prism-nexo.css";

const spaceGrotesk = { variable: "--font-space-grotesk", className: "font-sans" };
const inter = { variable: "--font-inter", className: "font-sans" };
const jetbrains = { variable: "--font-jetbrains", className: "font-mono" };

export const metadata: Metadata = {
  title: "KYVORIX AI — Think Beyond. Create Faster.",
  description:
    "Sri Lanka's first world-class AI chat platform. Five models, one signal — ultra fast, ultra affordable, built for Sri Lanka.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} ${inter.variable} ${jetbrains.variable}`} suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.webmanifest" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const root = document.documentElement;
                const themes = ['light','dark','nebula','emerald','matrix','amethyst','slate','system'];
                const accents = ['cyan','blue','purple','green','gold','pink'];
                const theme = localStorage.getItem('nexo_theme') || 'dark';
                const accent = localStorage.getItem('nexo_accent') || 'cyan';
                root.classList.remove('light','dark','theme-nebula','theme-emerald','theme-matrix','theme-amethyst','theme-slate');
                if (theme === 'system') root.classList.add(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
                else if (themes.includes(theme)) {
                  if (theme === 'light') root.classList.add('light');
                  else if (theme === 'dark') root.classList.add('dark');
                  else root.classList.add('dark', 'theme-' + theme);
                } else root.classList.add('dark');
                accents.forEach((value) => root.classList.remove('accent-' + value));
                root.classList.add('accent-' + (accents.includes(accent) ? accent : 'cyan'));
                matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
                  if (localStorage.getItem('nexo_theme') === 'system') {
                    root.classList.remove('light','dark');
                    root.classList.add(event.matches ? 'dark' : 'light');
                  }
                });
              } catch (e) {}
            `,
          }}
        />
      </head>
      <body className="font-body antialiased">
        {children}
        <Analytics />
      </body>
    </html>
  );
        }
