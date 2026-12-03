import type { Metadata, Viewport } from "next";

import { SITE } from "@/lib/site";

import { mono, sans } from "./fonts";

import "./globals.css";

const description =
  "A multi-agent software team that works on your computer, shown as a live 3D office. Free and open source. Runs on Claude Code or local Ollama models.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  alternates: { canonical: "/" },
  title: "Aceternal: hire a team of AI agents and watch them build",
  description,
  openGraph: {
    title: "Aceternal: hire a team of AI agents. Watch them build.",
    description,
    type: "website",
    url: SITE,
    siteName: "Aceternal",
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#000000" };

/* Marks the page as scripted before paint, so reveal-on-scroll content starts hidden only when JS can show it. */
const jsFlag = "document.documentElement.classList.add('js')";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: jsFlag }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
