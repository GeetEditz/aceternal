"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { GitHubIcon, Logo } from "@/components/icons";
import { REPO } from "@/lib/site";

// Home-page sections, plus the docs. Link adds the base path when the site is served from a subfolder.
const LINKS = [
  ["Team", "/#team"],
  ["Office", "/#office"],
  ["Setup", "/#setup"],
  ["Docs", "/docs"],
] as const;

/*
 * A floating, translucent pill centred at the top. It stays dark over the white
 * sections too, so its white text always reads; once you scroll it tightens and
 * its shadow appears.
 */
export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center px-3 pt-4 sm:pt-5">
      <nav
        aria-label="Main"
        className={`pointer-events-auto flex items-center gap-1 rounded-full border border-white/15 bg-neutral-950/60 p-1.5 text-white backdrop-blur-xl backdrop-saturate-150 transition-[box-shadow,background-color,padding] duration-500 ease-[cubic-bezier(.2,.9,.2,1)] ${
          scrolled
            ? "bg-neutral-950/75 shadow-[0_12px_40px_-12px_rgba(0,0,0,.6),inset_0_1px_0_0_rgba(255,255,255,.08)]"
            : "shadow-[inset_0_1px_0_0_rgba(255,255,255,.08)] sm:px-2"
        }`}
      >
        <Link
          href="/"
          translate="no"
          className="flex items-center gap-2 rounded-full py-1 pr-3 pl-1.5 text-[17px] font-black tracking-[-0.05em]"
        >
          <Logo className="size-7" />
          Aceternal
        </Link>

        <span aria-hidden className="mx-1 hidden h-5 w-px bg-white/15 md:block" />

        {LINKS.map(([label, href]) => (
          <Link
            key={href}
            href={href}
            className="hidden rounded-full px-3.5 py-2 text-sm font-medium text-neutral-300 transition-colors hover:bg-white/10 hover:text-white md:block"
          >
            {label}
          </Link>
        ))}

        <a
          href={REPO}
          className="ml-1 inline-flex h-9 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-black transition-colors hover:bg-neutral-300"
        >
          <GitHubIcon className="size-4" />
          GitHub
        </a>
      </nav>
    </header>
  );
}
