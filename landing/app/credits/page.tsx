/* Credits: every third-party asset and component in the app and on this site, with source and licence. */
import type { Metadata } from "next";
import Link from "next/link";

import { GitHubIcon } from "@/components/icons";
import { SiteHeader } from "@/components/site-header";
import { REPO } from "@/lib/site";

export const metadata: Metadata = {
  title: "Credits · Aceternal",
  description: "The 3D assets, components and fonts Aceternal is built with, and their licences.",
};

type Row = { name: string; detail?: string; source: string; href: string; licence: string };

const ASSETS: Row[] = [
  { name: "Furniture Kit 2.0", detail: "35 models, compressed", source: "Kenney", href: "https://kenney.nl", licence: "CC0 1.0" },
  { name: "Universal Base Characters", detail: "bodies and hair", source: "Quaternius", href: "https://quaternius.itch.io/universal-base-characters", licence: "CC0 1.0" },
  { name: "Modular Character Outfits: Fantasy", detail: "peasant outfits", source: "Quaternius", href: "https://quaternius.itch.io/modular-character-outfits-fantasy", licence: "CC0 1.0" },
  { name: "Universal Animation Library", detail: "43 clips", source: "Quaternius", href: "https://quaternius.itch.io/universal-animation-library", licence: "CC0 1.0" },
  { name: "HDRI “Studio Small 09”", detail: "1k", source: "Poly Haven", href: "https://polyhaven.com/a/studio_small_09", licence: "CC0 1.0" },
];

const COMPONENTS: Row[] = [
  {
    name: "Sliding Underline Tabs, Next Dot Fill Button, Focus Input, Spotlight Indicator",
    source: "MicroKit UI",
    href: "https://microkit.co",
    licence: "MIT",
  },
  {
    name: "Create New, Hold to Delete",
    source: "atomix/ui",
    href: "https://atomixui.mihircodes.in",
    licence: "No licence stated; used at the project owner’s request",
  },
];

const SITE: Row[] = [
  { name: "Blaze", detail: "the firelight over this site", source: "Canvas UI", href: "https://canvasui.dev/docs/components/blaze", licence: "See canvasui.dev" },
  { name: "Geist and Geist Mono", detail: "typefaces", source: "Vercel", href: "https://vercel.com/font", licence: "SIL OFL 1.1" },
  { name: "Next.js, React", source: "Vercel, Meta", href: "https://nextjs.org", licence: "MIT" },
  { name: "Tailwind CSS", source: "Tailwind Labs", href: "https://tailwindcss.com", licence: "MIT" },
  { name: "GSAP", detail: "scroll animation", source: "GreenSock / Webflow", href: "https://gsap.com", licence: "GSAP Standard License (no charge)" },
];

export default function CreditsPage() {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-[1100px] px-4 pt-32 pb-24 sm:px-10">
        <p className="font-mono text-xs font-medium tracking-[0.2em] text-neutral-500 uppercase">Credits</p>
        <h1 className="mt-4 text-[clamp(2.8rem,6vw,4.8rem)] leading-[0.95] font-black tracking-[-0.05em]">Built on good work.</h1>
        <p className="mt-6 max-w-[52ch] text-xl leading-[1.5] text-neutral-400">
          The office, its people and this site stand on assets and components made by others. Thank you.
        </p>

        <CreditTable id="assets" title="3D office" note="Models, characters, animation and lighting in the app." rows={ASSETS} />
        <CreditTable id="components" title="UI components" note="Adapted into the app's interface, then restyled." rows={COMPONENTS} />
        <CreditTable id="site" title="This website" note="What the page you are reading is made with." rows={SITE} />

        <section className="mt-16 rounded-2xl border border-white/15 bg-white/[0.03] p-6 sm:p-8">
          <h2 className="text-xl font-extrabold tracking-[-0.03em]">Local-only assets</h2>
          <p className="mt-2 max-w-[70ch] text-neutral-400">
            One office model, “free Loft 18 mini office v.optimization” by dasy444 on Sketchfab, is under the Sketchfab Standard
            licence. It is git-ignored and never redistributed; you can download it yourself if you want to use it.
          </p>
        </section>

        <div className="mt-16 flex flex-wrap items-center gap-4 border-t border-white/15 pt-10">
          <a
            href={`${REPO}/blob/main/CREDITS.md`}
            className="inline-flex h-12 items-center gap-2.5 rounded-full bg-white px-6 font-semibold text-black transition-colors hover:bg-neutral-300"
          >
            <GitHubIcon className="size-5" />
            CREDITS.md on GitHub
          </a>
          <Link href="/" className="text-neutral-400 underline underline-offset-4 hover:text-white">
            Back to the home page
          </Link>
        </div>
      </main>
    </>
  );
}

function CreditTable({ id, title, note, rows }: { id: string; title: string; note: string; rows: Row[] }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mt-20">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b-4 border-white pb-4">
        <h2 id={`${id}-title`} className="text-[clamp(1.8rem,3vw,2.4rem)] leading-none font-black tracking-[-0.04em]">
          {title}
        </h2>
        <p className="text-sm text-neutral-500">{note}</p>
      </div>
      <ul>
        {rows.map((row) => (
          <li
            key={row.name}
            className="grid gap-x-8 gap-y-1 border-b border-white/12 py-5 transition-[padding] duration-300 hover:pl-2 md:grid-cols-[1.4fr_1fr_1fr] md:items-baseline"
          >
            <div>
              <span className="font-bold tracking-[-0.02em]">{row.name}</span>
              {row.detail ? <span className="ml-2 text-sm text-neutral-500">{row.detail}</span> : null}
            </div>
            <a href={row.href} className="text-neutral-300 underline decoration-neutral-600 underline-offset-4 hover:decoration-white">
              {row.source}
            </a>
            <span className="font-mono text-[13px] text-neutral-400">{row.licence}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
