/* Black and white, with the type doing the work. Colour only appears when you hover a screenshot. */
import Image, { type StaticImageData } from "next/image";
import Link from "next/link";

import agile from "@/assets/agile.jpg";
import mission from "@/assets/mission.jpg";
import office from "@/assets/office.jpg";
import tasks from "@/assets/tasks.jpg";
import tower from "@/assets/tower.jpg";
import { Blaze } from "@/components/canvasui/Blaze";
import { ChapterRail } from "@/components/chapter-rail";
import { GitHubIcon } from "@/components/icons";
import { LiveFeed } from "@/components/live-feed";
import { Motion } from "@/components/motion";
import { SetupTerminal } from "@/components/setup-terminal";
import { SiteHeader } from "@/components/site-header";
import { SwapLabel } from "@/components/swap-label";
import { Typewriter } from "@/components/typewriter";
import { Wordmark } from "@/components/wordmark";
import { REPO } from "@/lib/site";

const STAFF = [
  { short: "Ac", name: "Ace", tag: "Lead", body: "Turns your goal into small tasks with owners and dependencies." },
  { short: "An", name: "Analyst", tag: "Specs", body: "Writes requirements and acceptance criteria before anyone builds." },
  { short: "Ar", name: "Architect", tag: "Design", body: "Plans files, modules and interfaces, and keeps them simple." },
  { short: "De", name: "Developer", tag: "Build", body: "Implements tasks in small steps and hands them to the Tester." },
  { short: "Te", name: "Tester", tag: "Quality", body: "Writes and runs tests, and reports bugs with exact steps." },
  { short: "Re", name: "Reviewer", tag: "Sign-off", body: "Approves the mission only when the work is really done." },
];

const RUNS = [
  { title: "Write one goal", body: "Brief each agent, attach screenshots if you like, and pick Free, Agile or Waterfall.", flow: "you" },
  { title: "Ace splits it up", body: "The goal becomes tasks with owners and dependencies on a shared board.", flow: "ace → team" },
  { title: "The team gets to work", body: "Each agent works on its own git branch. Commands outside the safe list wait for you.", flow: "agent/* branches" },
  { title: "Approved work lands", body: "The Reviewer signs off and the work is merged into main. Conflicts go back to the author.", flow: "main" },
];

const SHOTS: { src: StaticImageData; alt: string; title: string; note: string; wide: boolean }[] = [
  { src: mission, alt: "New mission panel with process models and per-agent instructions", title: "One goal, a whole team", note: "mission panel", wide: true },
  { src: tasks, alt: "Task board with To do, Doing and Done columns", title: "One board for every task", note: "drag cards yourself", wide: false },
  { src: agile, alt: "Open Studio during an Agile simulation with the Live Feed", title: "Every reply, live", note: "scripted simulation", wide: false },
  { src: tower, alt: "The Waterfall Tower with one agent per floor", title: "Waterfall becomes a tower", note: "scripted simulation", wide: true },
];

const SPEC: [string, React.ReactNode][] = [
  ["Branch per agent", <>Approved work is merged into <code>main</code>. Conflicts go back to the author.</>],
  ["Approvals", "Commands outside the safe list wait for Approve, Deny or Always allow."],
  ["Circuit breaker", "A looping agent is steered, then paused, then stopped."],
  ["Code view", "Read-only file tree and diffs for every branch."],
  ["Previews", "Open the dev server an agent started."],
  ["Images", "Paste screenshots and mockups into messages and briefs."],
  ["Local models", "Ollama models are rated against your hardware, with memory protection."],
  ["Replay", "Scripted runs, Race and Replay play events with no LLM calls."],
];

const RULES: [string, React.ReactNode][] = [
  ["Confined", <>Claude Code runs with <code>--restricted</code>, keeping file tools inside the project folder.</>],
  ["Safe list", "Tests, linters, builds and local git commands run without asking."],
  ["You decide", "Everything else waits for Approve, Deny or Always allow for this project."],
  ["Deny list", <>Disk formatting, force-push and access to <code>~/.ssh</code> are always refused.</>],
];

const NEEDS = [
  { name: "Python", version: "3.11+" },
  { name: "Node.js", version: "20+" },
  { name: "Git", version: "any" },
  { name: "Claude Code CLI", version: "recent", href: "https://code.claude.com/docs/en/setup" },
  { name: "Ollama", version: "0.14+, optional", href: "https://ollama.com", optional: true },
];

const FIRST = [
  ["Pick an engine", "and pass the setup checks."],
  ["Create a project", "or open a folder."],
  ["Hire Ace,", "then a Developer, Tester and Reviewer."],
  ["New mission:", "goal, process, start."],
  ["Approve", "requests as they appear."],
];

/* Blaze in the site's black and white: soot, then grey smoke, then white-hot embers (cool to hot). */
const EMBERS = ["#000000", "#1c1c1c", "#5c5c5c", "#bdbdbd", "#ffffff"];

/* The last word of the headline cycles through what the team does. */
const WORDS = ["build.", "plan.", "test.", "review.", "ship."];

const BAND = ["Plan", "Build", "Test", "Review", "Merge", "Ship"];

const H2 = "split mt-4 text-[clamp(2.4rem,5.6vw,5.2rem)] leading-[0.95] font-black tracking-[-0.055em]";
const SECTION = "px-4 py-[clamp(80px,10vw,140px)] sm:px-10";
const BUTTON = "group inline-flex items-center justify-center rounded-full font-semibold tracking-tight transition-colors";

export default function LandingPage() {
  return (
    <>
      <Motion />
      <SiteHeader />
      {/*
        Firelight over the whole site, pinned to the viewport; it never blocks clicks.
        "difference" blending inverts it over white sections, so embers read white on black and black on white.
      */}
      <Blaze
        fixed
        layer="foreground"
        colors={EMBERS}
        height={0.5}
        intensity={0.7}
        glow={0.4}
        smoke={0.25}
        sparks={0.55}
        style={{ mixBlendMode: "difference" }}
      />

      <ChapterRail fontFamily="var(--font-geist-sans)" monoFamily="var(--font-geist-mono)" />

      <main>
        {/* ---------- hero ---------- */}
        <section data-chapter="Aceternal" className="flex min-h-dvh flex-col justify-center px-4 pt-32 pb-18 sm:px-10">
          <div className="mx-auto w-full max-w-[1400px]">
            <p className="inline-flex items-center gap-2.5 font-mono text-[13px] font-medium text-neutral-400">
              <span className="animate-blink size-2 rounded-full bg-white" />
              Free &amp; open source · runs on your machine · no account
            </p>
            <h1 className="mt-7 text-[clamp(3.2rem,10.4vw,10.5rem)] leading-[0.9] font-black tracking-[-0.052em]">
              <span className="block overflow-hidden pb-[0.06em]">
                <span className="animate-rise inline-block">Hire a team.</span>
              </span>
              <span className="block overflow-hidden pb-[0.06em]">
                <span className="animate-rise inline-block [animation-delay:.1s]">
                  <span className="text-neutral-600">Watch it</span> <Typewriter words={WORDS} />
                </span>
              </span>
            </h1>

            <div className="mt-[clamp(32px,4vw,56px)] grid items-start gap-x-16 gap-y-10 border-t border-white/15 pt-[clamp(28px,3vw,40px)] lg:grid-cols-[1fr_minmax(340px,460px)]">
              <div className="flex flex-col gap-8">
                <p className="animate-fade-up max-w-[34ch] text-[clamp(1.2rem,1.8vw,1.5rem)] leading-[1.38] font-medium tracking-[-0.02em] [animation-delay:.3s]">
                  A software team of AI agents that works in your project, shown as a live 3D office.{" "}
                  <span className="text-neutral-500">
                    Ace leads. The rest plan, build, test and review, and ask you before anything risky.
                  </span>
                </p>
                <div className="animate-fade-up [animation-delay:.45s]">
                  <a href={REPO} className={`${BUTTON} h-14 gap-3 bg-white px-7 text-lg text-black hover:bg-neutral-300`}>
                    <GitHubIcon className="size-5" />
                    <SwapLabel from="Star on GitHub" to="Open the repo" />
                  </a>
                </div>
              </div>
              <LiveFeed />
            </div>
          </div>
        </section>

        {/* ---------- office ---------- */}
        <div className="px-4 pb-[clamp(80px,9vw,130px)] [perspective:1400px] sm:px-10">
          <figure data-flatten className="shot mx-auto max-w-[1400px] origin-top">
            {/* A sleek grey frame: a dark bezel, a fine grey border and a soft highlight on the inner edge. */}
            <div className="rounded-[24px] border border-neutral-700 bg-gradient-to-b from-neutral-800 to-neutral-900 p-2 shadow-[0_40px_100px_-40px_rgba(0,0,0,.9),inset_0_1px_0_0_rgba(255,255,255,.08)] sm:p-3">
            <Image
              src={office}
              alt="The Aceternal office during a mission: Dev knocks to ask before installing a package, Tess runs tests, Ana briefs Ace, and the Live Feed shows a merge and a failing test"
              priority
              sizes="(min-width: 1480px) 1400px, 100vw"
              className="w-full rounded-[16px] border border-neutral-600/60"
            />
            </div>
            <figcaption className="mt-4 flex justify-between gap-4 font-mono text-[13px] text-neutral-500">
              <span>Open Studio · a mission in progress (sample events)</span>
              <span>hover for colour</span>
            </figcaption>
          </figure>
        </div>

        {/* ---------- word band ---------- */}
        <div aria-hidden className="group/band overflow-hidden border-y border-black bg-white py-[22px] text-black">
          <div className="animate-slide flex w-max group-hover/band:[animation-play-state:paused]">
            {[...BAND, ...BAND].map((word, i) => (
              <span
                key={i}
                className={`pr-[0.5em] text-[clamp(2.4rem,6vw,5.6rem)] leading-none font-black tracking-[-0.055em] whitespace-nowrap ${
                  i % 2 ? "text-neutral-300" : ""
                }`}
              >
                {word}
              </span>
            ))}
          </div>
        </div>

        {/* ---------- staff ---------- */}
        <section id="team" data-chapter="The team" className={`${SECTION} bg-white text-black`}>
          <div className="mx-auto max-w-[1400px]">
            <div className="rv grid items-end gap-x-16 gap-y-8 lg:grid-cols-[1.2fr_1fr]">
              <div>
                <p className="label">The staff</p>
                <h2 className={H2}>Six desks. Fill the ones your mission needs.</h2>
              </div>
              <p className="max-w-[38ch] text-[19px]">
                Every agent is its own Claude Code session with a role and a brief. They hand work to each other through a
                shared team server, and you see every message.
              </p>
            </div>
            <div className="mt-16 grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-6">
              {STAFF.map((agent, i) => {
                const lead = i === 0;
                return (
                  <article
                    key={agent.name}
                    className={`rv flex min-h-[280px] flex-col rounded-[14px] border-2 border-black px-4 pt-[18px] pb-5 transition-[background-color,color,transform,box-shadow] duration-300 hover:-translate-x-1 hover:-translate-y-1 hover:shadow-[8px_8px_0_0_#000] ${
                      lead ? "bg-black text-white hover:bg-white hover:text-black" : "hover:bg-black hover:text-white"
                    }`}
                  >
                    <div className="flex justify-between font-mono text-[11px] font-medium tracking-[0.12em] uppercase opacity-60">
                      <span>0{i + 1}</span>
                      <span>{agent.tag}</span>
                    </div>
                    <div aria-hidden className="mt-5 mb-auto text-[64px] leading-none font-black tracking-[-0.07em]">
                      {agent.short}
                    </div>
                    <h3 className="mt-5 text-[22px] font-extrabold tracking-[-0.04em]">{agent.name}</h3>
                    <p className="mt-1.5 text-sm leading-[1.45] opacity-75">{agent.body}</p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* ---------- how a mission runs ---------- */}
        <section aria-labelledby="runs" data-chapter="Missions" className={`${SECTION} bg-white pt-0! text-black`}>
          <div className="mx-auto max-w-[1400px]">
            <h2 id="runs" className="rv label">
              How a mission runs
            </h2>
            <ol className="mt-14 border-t-4 border-black">
              {RUNS.map((step, i) => (
                <li
                  key={step.title}
                  className="rv grid items-baseline gap-x-10 gap-y-4 border-b-2 border-black py-[clamp(28px,3.5vw,44px)] md:grid-cols-[7rem_1.25fr_1fr]"
                >
                  <span aria-hidden className="text-[clamp(3.4rem,6vw,5rem)] leading-[0.8] font-black tracking-[-0.07em]">
                    {i + 1}
                  </span>
                  <h3 className="text-[clamp(1.8rem,3.4vw,3rem)] leading-[1.02] font-black tracking-[-0.05em]">{step.title}</h3>
                  <p className="max-w-[40ch] text-lg">
                    {step.body}
                    <span className="mt-3 block font-mono text-[13px] text-neutral-500">→ {step.flow}</span>
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ---------- inside the office ---------- */}
        <section id="office" data-chapter="The office" className={SECTION}>
          <div className="mx-auto max-w-[1400px]">
            <div className="rv">
              <p className="label">Inside the office</p>
              <h2 className={H2}>
                Stop reading logs.
                <br />
                Watch the work.
              </h2>
            </div>
            <div className="mt-16 grid grid-cols-1 gap-5 md:grid-cols-12">
              {SHOTS.map((shot) => (
                <figure key={shot.title} className={`rv shot m-0 ${shot.wide ? "md:col-span-7" : "md:col-span-5 md:self-end"}`}>
                  <Image
                    src={shot.src}
                    alt={shot.alt}
                    sizes="(min-width: 768px) 60vw, 100vw"
                    className="w-full rounded-[14px] border border-white/20"
                  />
                  <figcaption className="flex justify-between gap-4 pt-3.5">
                    <b className="text-[19px] font-bold tracking-[-0.03em]">{shot.title}</b>
                    <span className="text-right font-mono text-[12.5px] text-neutral-500">{shot.note}</span>
                  </figcaption>
                </figure>
              ))}
            </div>

            <div className="mt-[clamp(80px,9vw,120px)] grid gap-x-16 gap-y-10 lg:grid-cols-[1fr_1.6fr]">
              <div className="rv">
                <p className="label">Spec sheet</p>
                <h2 className={H2}>And the details.</h2>
              </div>
              <dl className="rv m-0 border-t border-white/25">
                {SPEC.map(([term, detail]) => (
                  <div
                    key={term}
                    className="grid gap-x-6 gap-y-2 border-b border-white/10 py-[18px] transition-[padding] duration-300 hover:pl-3 sm:grid-cols-[220px_1fr]"
                  >
                    <dt className="font-bold tracking-[-0.02em]">{term}</dt>
                    <dd className="m-0 text-neutral-400">{detail}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        {/* ---------- engines + safety ---------- */}
        <section id="safety" data-chapter="Safety" className={`${SECTION} bg-white text-black`}>
          <div className="mx-auto max-w-[1400px]">
            <div className="rv">
              <p className="label">Engines</p>
              <h2 className={H2}>Your subscription, or your own GPU.</h2>
            </div>
            <div className="mt-14 grid gap-5 md:grid-cols-2">
              <Engine
                dark
                tag="Default"
                name="Claude Code"
                body="Uses your logged-in Claude subscription. The fast, capable choice for real missions."
                lines={["ACETERNAL_ENGINE=claude", "CLAUDE_MODEL=sonnet"]}
                watermark="Claude"
              />
              <Engine
                tag="Free & local"
                name="Ollama"
                body="No subscription, and nothing leaves your PC. Expect much slower turns than Claude."
                lines={["ACETERNAL_ENGINE=ollama", "OLLAMA_CONTEXT_LENGTH=16384", "ollama pull qwen3:8b"]}
                watermark="Local"
              />
            </div>

            <div className="mt-[clamp(80px,9vw,120px)] grid items-start gap-x-16 gap-y-10 lg:grid-cols-[1fr_1.3fr]">
              <div className="rv">
                <p className="label">Safety</p>
                <h2 className={H2}>Real tools. Your computer.</h2>
                <div className="mt-8 -rotate-[1.5deg] rounded-sm border-2 border-black bg-white p-7 shadow-[12px_12px_0_0_#000]">
                  <strong className="mb-2.5 block text-[26px] leading-[1.1] font-black tracking-[-0.045em]">
                    This is not a sandbox.
                  </strong>
                  <p>Use projects under version control, and never expose the backend to a network.</p>
                </div>
              </div>
              <ul className="rv border-t-4 border-black">
                {RULES.map(([name, body]) => (
                  <li key={name} className="grid gap-x-6 gap-y-1.5 border-b-2 border-black py-5 sm:grid-cols-[170px_1fr]">
                    <b className="text-xl font-black tracking-[-0.04em]">{name}</b>
                    <span>{body}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* ---------- setup ---------- */}
        <section id="setup" data-chapter="Setup" className={`${SECTION} bg-white pt-0! text-black`}>
          <div className="mx-auto max-w-[1400px]">
            <div className="rv">
              <p className="label">Setup</p>
              <h2 className={H2}>The office opens in four steps.</h2>
            </div>
            <ul className="rv mt-10 flex flex-wrap gap-2.5">
              {NEEDS.map((need) => (
                <li
                  key={need.name}
                  className={`inline-flex items-baseline gap-2.5 rounded-full border-2 border-black px-4 py-2.5 text-[15px] font-semibold ${
                    need.optional ? "border-dashed" : ""
                  }`}
                >
                  {need.href ? (
                    <a href={need.href} className="underline underline-offset-[3px]">
                      {need.name}
                    </a>
                  ) : (
                    need.name
                  )}
                  <span className="font-mono text-[12.5px] font-medium opacity-60">{need.version}</span>
                </li>
              ))}
            </ul>

            <SetupTerminal />

            <ol className="rv mt-14 grid border-t-4 border-black sm:grid-cols-2 lg:grid-cols-5">
              {FIRST.map(([lead, rest], i) => (
                <li key={lead} className="border-b-2 border-black py-5 pr-5 text-[15.5px]">
                  <span className="mb-2 block font-mono text-[13px] font-semibold opacity-55">0{i + 1}</span>
                  <strong className="font-extrabold tracking-[-0.02em]">{lead}</strong> {rest}
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ---------- closing ---------- */}
        <section aria-label="Get Aceternal" data-chapter="Get started" className={`${SECTION} bg-white pt-0! text-black`}>
          <a
            href={REPO}
            className="rv group mx-auto block max-w-[1400px] rounded-[28px] border-4 border-black px-5 py-[clamp(36px,5vw,64px)] text-center text-[clamp(2.6rem,7.5vw,6.5rem)] leading-none font-black tracking-[-0.065em] transition-colors hover:bg-black hover:text-white"
          >
            <span className="flex items-center justify-center gap-[0.25em]">
              <GitHubIcon className="size-[0.8em] shrink-0" />
              <SwapLabel from="Get Aceternal" to="Open on GitHub" />
            </span>
          </a>
          <p className="mt-5 text-center font-mono text-sm text-neutral-500">
            Free and open source ·{" "}
            <Link href="/docs" className="text-black underline underline-offset-4">
              read the docs
            </Link>
          </p>
        </section>
      </main>

      <Wordmark text="ACETERNAL" />

      <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-white/10 px-4 py-6 text-sm text-neutral-400 sm:px-10">
        <span translate="no">Aceternal</span>
        <span>Agents run on your machine. Nothing is hosted.</span>
        <a href={REPO} className="inline-flex items-center gap-1.5 underline underline-offset-4 hover:text-white">
          <GitHubIcon className="size-4" />
          GitHub
        </a>
        <Link href="/credits" className="underline underline-offset-4 hover:text-white">
          Credits
        </Link>
      </footer>
    </>
  );
}

function Engine({
  dark = false,
  tag,
  name,
  body,
  lines,
  watermark,
}: {
  dark?: boolean;
  tag: string;
  name: string;
  body: string;
  lines: string[];
  watermark: string;
}) {
  return (
    <div className={`rv relative overflow-hidden rounded-[18px] border-2 border-black p-[clamp(24px,3vw,40px)] ${dark ? "bg-black text-white" : ""}`}>
      <p className="label">{tag}</p>
      <h3 className="my-3.5 text-[clamp(2rem,3.6vw,3.2rem)] leading-none font-black tracking-[-0.055em]">{name}</h3>
      <p className="max-w-[40ch]">{body}</p>
      <ul className="mt-5 font-mono text-sm">
        {lines.map((line) => (
          <li key={line} className="border-t border-neutral-500/35 py-2.5">
            {line}
          </li>
        ))}
      </ul>
      <span
        aria-hidden
        className="pointer-events-none absolute -right-[0.06em] -bottom-[0.22em] text-[clamp(6rem,12vw,11rem)] leading-none font-black tracking-[-0.08em] opacity-[0.07]"
      >
        {watermark}
      </span>
    </div>
  );
}
