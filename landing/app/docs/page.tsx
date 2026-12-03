/* The docs: everything needed to install, run and understand Aceternal, on one page. */
import type { Metadata } from "next";
import Link from "next/link";

import { CodeBlock } from "@/components/code-block";
import { GitHubIcon } from "@/components/icons";
import { Motion } from "@/components/motion";
import { SetupTerminal } from "@/components/setup-terminal";
import { SiteHeader } from "@/components/site-header";
import { REPO } from "@/lib/site";

export const metadata: Metadata = {
  title: "Docs · Aceternal",
  description: "Install Aceternal, run your first mission, choose an engine and understand how the AI team works.",
};

const TOC = [
  ["overview", "Overview"],
  ["requirements", "Requirements"],
  ["install", "Install"],
  ["first-mission", "Your first mission"],
  ["single-server", "Single-server mode"],
  ["engines", "Engines"],
  ["how-it-works", "How a mission works"],
  ["safety", "Safety"],
  ["configuration", "Configuration"],
  ["replay", "Fake runs, Race and Replay"],
  ["architecture", "Architecture"],
  ["development", "Development"],
  ["troubleshooting", "Troubleshooting"],
] as const;

const SETTINGS: [string, string, string][] = [
  ["ACETERNAL_ENGINE", "claude", "claude or ollama"],
  ["CLAUDE_MODEL", "sonnet", "Model used by Claude agents"],
  ["OLLAMA_URL", "http://localhost:11434", "Ollama server"],
  ["OLLAMA_MODEL", "qwen3-coder", "Model used by Ollama agents"],
  ["PROJECTS_DIR", "~/AceternalProjects", "Where new projects are created"],
  ["MAX_CONCURRENT_AGENTS", "3", "Agents working at the same time"],
  ["MISSION_TURN_BUDGET", "60", "Total agent turns per mission"],
  ["AGENT_TURN_CAP", "20", "Turns per agent per mission"],
  ["APPROVAL_TIMEOUT_S", "900", "Seconds a request waits before it counts as denied"],
  ["API_URL", "http://127.0.0.1:8000", "Where agents reach the backend"],
  ["DEV_MODE", "true", "Enables /api/dev/*; set false for demos"],
];

const ROLES: [string, string][] = [
  ["Ace (lead)", "Turns the goal into small tasks with owners and dependencies, and keeps everyone unblocked."],
  ["Analyst", "Writes the requirements and acceptance criteria (REQUIREMENTS.md) before anyone builds."],
  ["Architect", "Designs the files, modules and interfaces (DESIGN.md), and keeps them simple."],
  ["Developer", "Implements tasks in small, clean steps and tells the Tester when something is ready."],
  ["Tester", "Writes and runs tests for each finished task, and reports bugs with exact steps."],
  ["Reviewer", "Reviews finished work and approves the mission only when every task is really done."],
];

const PROCESSES: [string, string][] = [
  ["Free", "No fixed phases: Ace plans and the team takes tasks as they are ready. Runs in the Open Studio."],
  ["Agile", "Work happens in sprints with stand-ups. Runs in the Open Studio, with a sprint clock."],
  ["Waterfall", "Phases run one after another. Each phase gets its own floor of the Tower, and work passes down from one to the next."],
];

export default function DocsPage() {
  return (
    <>
      <Motion />
      <SiteHeader />
      <div className="mx-auto grid max-w-[1400px] gap-x-16 px-4 pt-32 pb-24 sm:px-10 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="hidden lg:block">
          <nav aria-label="On this page" className="sticky top-28">
            <p className="mb-4 font-mono text-xs font-medium tracking-[0.2em] text-neutral-500 uppercase">On this page</p>
            <ol className="space-y-1 border-l border-white/10">
              {TOC.map(([id, label]) => (
                <li key={id}>
                  <a href={`#${id}`} className="-ml-px block border-l border-transparent py-1 pl-4 text-sm text-neutral-400 transition-colors hover:border-white hover:text-white">
                    {label}
                  </a>
                </li>
              ))}
            </ol>
            <a href={REPO} className="mt-8 inline-flex items-center gap-2 text-sm text-neutral-400 hover:text-white">
              <GitHubIcon className="size-4" />
              View on GitHub
            </a>
          </nav>
        </aside>

        <article className="docs max-w-[760px] text-[16.5px] leading-[1.75] text-neutral-300">
          <p className="font-mono text-xs font-medium tracking-[0.2em] text-neutral-500 uppercase">Documentation</p>
          <h1 className="mt-4 text-[clamp(2.8rem,6vw,4.8rem)] leading-[0.95] font-black tracking-[-0.05em] text-white">Aceternal docs</h1>
          <p className="mt-6 text-xl leading-[1.5] text-neutral-400">
            Install it, hire a team, run a mission. Everything below runs on your own computer.
          </p>

          <Section id="overview" title="Overview">
            <p>
              Aceternal is a multi-agent software team that works in your project, shown as a live 3D office. <b>Ace</b> leads;
              the other agents take tasks, hand work to each other and ask you before running anything outside the safe list.
            </p>
            <p>
              Every agent is its own <a href="https://code.claude.com">Claude Code</a> session, powered by your Claude
              subscription or by a free local model through <a href="https://ollama.com">Ollama</a>. Each one works on its own git
              branch, and approved work is merged into <code>main</code>.
            </p>
          </Section>

          <Section id="requirements" title="Requirements">
            <Table
              head={["Tool", "Version", "Needed for"]}
              rows={[
                ["Python", "3.11+", "Backend"],
                ["Node.js", "20+", "Frontend"],
                ["Git", "any recent", "Projects and agent branches"],
                ["Claude Code CLI", "recent", "Running agents, with either engine"],
                ["Ollama", "0.14.0+", "Only for local models"],
              ]}
            />
            <p>
              You do not need a Claude subscription to use local models, but you do need the{" "}
              <a href="https://code.claude.com/docs/en/setup">Claude Code CLI</a> installed.
            </p>
          </Section>

          <Section id="install" title="Install">
            <p>Clone the repository, copy the settings file, then start the backend and the frontend in two terminals.</p>
            <SetupTerminal />
          </Section>

          <Section id="first-mission" title="Your first mission">
            <ol>
              <li>Choose an engine (Claude Code or Ollama) and pass the setup checks.</li>
              <li>Create a new project, or open an existing folder.</li>
              <li>Hire <b>Ace</b>, then a few teammates such as a Developer, Tester and Reviewer.</li>
              <li>Click <b>New mission</b>, write the goal, pick a process and start.</li>
              <li>Answer approval requests as they appear.</li>
            </ol>
            <p>You can paste screenshots and mockups into the mission brief and into messages to any agent.</p>
          </Section>

          <Section id="single-server" title="Single-server mode">
            <p>To serve the app from the backend alone, build the frontend once:</p>
            <CodeBlock lines={["cd frontend && npm run build", "cd ../backend && uvicorn app.main:app --port 8000"]} />
            <p>
              Then open <code>http://localhost:8000</code>.
            </p>
          </Section>

          <Section id="engines" title="Engines">
            <h3>Claude Code (default)</h3>
            <p>
              Uses your logged-in Claude subscription. Set <code>ACETERNAL_ENGINE=claude</code> and choose the model with{" "}
              <code>CLAUDE_MODEL</code>.
            </p>
            <h3>Ollama (free, local)</h3>
            <p>
              Set the context window to at least 16k before starting Ollama. At the default size the tool definitions are cut
              off and agents cannot create or edit files.
            </p>
            <CodeBlock lines={["# set for the Ollama server, then restart Ollama", "OLLAMA_CONTEXT_LENGTH=16384", "ollama pull qwen3:8b"]} />
            <p>
              Expect local agents to be much slower than Claude: one simple <code>qwen3:8b</code> turn took about 2.5 minutes on a
              laptop with 16 GB RAM and a 6 GB GPU. A model listing tool support does not guarantee it works as an agent. Ollama
              models are rated against your hardware, with memory protection, and teams can mix both engines. Full measurements are in{" "}
              <a href={`${REPO}/blob/main/docs/results/ollama-findings.md`}>the local model findings</a>.
            </p>
          </Section>

          <Section id="how-it-works" title="How a mission works">
            <h3>Roles</h3>
            <Table head={["Agent", "Job"]} rows={ROLES} />
            <h3>Processes</h3>
            <Table head={["Process", "What happens"]} rows={PROCESSES} />
            <h3>Branches and merging</h3>
            <p>
              Each agent gets a git branch. When work is approved it is merged into <code>main</code>; if it conflicts, it goes back
              to its author. The Code view shows a read-only file tree and diffs for every branch.
            </p>
            <h3>Board, approvals and the circuit breaker</h3>
            <p>
              Agents move their own cards on the task board, and you can drag cards or add your own. Commands outside the safe list
              wait for <b>Approve</b>, <b>Deny</b> or <b>Always allow for this project</b>. A looping agent is steered, then paused,
              then stopped. When an agent starts a dev server, you can open its preview from the office.
            </p>
          </Section>

          <Section id="safety" title="Safety">
            <ul>
              <li>
                Claude Code runs with <code>--restricted</code>, which confines its file tools to the project folder.
              </li>
              <li>
                Tests, linters, builds, listing files and local git commands such as <code>status</code>, <code>diff</code>,{" "}
                <code>add</code> and <code>commit</code> run without asking.
              </li>
              <li>Other commands wait for your answer.</li>
              <li>
                A deny list always refuses dangerous patterns such as disk formatting, force-push and access to <code>~/.ssh</code>.
              </li>
            </ul>
            <div className="my-6 rounded-xl border border-white/25 bg-white/[0.04] p-5">
              <p className="m-0 text-white">
                <b>This is not a sandbox.</b> Commands run directly on your machine, and tests and build scripts execute project code
                without asking. The deny list is pattern matching and cannot catch everything. Use projects under version control,
                and do not expose the backend to a network.
              </p>
            </div>
            <p>
              The exact policy is in <a href={`${REPO}/blob/main/backend/app/build/safety.py`}>backend/app/build/safety.py</a>.
            </p>
          </Section>

          <Section id="configuration" title="Configuration">
            <p>
              Settings live in <code>.env</code> at the repository root; <a href={`${REPO}/blob/main/.env.example`}>.env.example</a>{" "}
              documents every option. The common ones:
            </p>
            <Table head={["Setting", "Default", "Meaning"]} rows={SETTINGS} mono />
            <p>
              If port 8000 is taken, start the backend on another port, set <code>API_URL</code> in <code>.env</code> to match, and set{" "}
              <code>ACETERNAL_API_PORT</code> in the frontend terminal before <code>npm run dev</code>.
            </p>
          </Section>

          <Section id="replay" title="Fake runs, Race and Replay">
            <p>These play scripted or recorded events and make no LLM calls, which is useful for demos and frontend work.</p>
            <Table
              head={["Endpoint", "What it does"]}
              rows={[
                ["POST /api/fake/runs {mode, speed, seed?, task?}", "Plays a scripted waterfall or agile run"],
                ["POST /api/fake/race {speed, seed?, task?}", "Plays both on the same task at once"],
                ["POST /api/runs/{id}/replay {speed}", "Replays a finished run from the database"],
              ]}
              mono
            />
            <p>
              <code>speed</code> is a multiplier above 0 and up to 20. Open a run at <code>/runs/&#123;id&#125;</code> or a race at{" "}
              <code>/race/&#123;race_id&#125;</code>.
            </p>
          </Section>

          <Section id="architecture" title="Architecture">
            <p>
              The React and Three.js frontend talks to a FastAPI backend over REST and receives every event over a WebSocket. Each
              event is validated, stored in SQLite and pushed to the browser, and the 3D office is driven by those events. The
              backend launches one Claude Code session per agent; agents reach each other through a team MCP server.
            </p>
            <CodeBlock
              prompt={null}
              lines={[
                "backend/",
                "  app/",
                "    main.py            REST and WebSocket entry point",
                "    claude_runner.py   the only place that launches the Claude Code CLI",
                "    build/             missions, tasks, team, git, safety, previews",
                "    setup/             first-run engine checks",
                "frontend/",
                "  src/",
                "    office/            3D scenes and characters",
                "    panels/            live feed, task board, code view, HUD",
                "    pages/             routes and setup screens",
              ]}
            />
            <p>
              <b>Stack:</b> FastAPI, Pydantic, SQLModel, SQLite · React 18, TypeScript, Vite, React Three Fiber, Tailwind CSS, Zustand.
            </p>
          </Section>

          <Section id="development" title="Development">
            <CodeBlock lines={["# backend (in backend/, with the virtual environment active)", "pytest", "# frontend (in frontend/)", "npm test", "npm run typecheck"]} />
            <p>
              The database schema still changes during development. If the backend fails to start after an update, delete{" "}
              <code>backend/aceternal.db</code>; it is recreated automatically. This erases saved run history, agents and missions.
            </p>
          </Section>

          <Section id="troubleshooting" title="Troubleshooting">
            <dl>
              <dt>PowerShell refuses to run the activate script</dt>
              <dd>
                Run <code>Set-ExecutionPolicy -Scope CurrentUser RemoteSigned</code> once, then activate again.
              </dd>
              <dt>Port 8000 is already in use</dt>
              <dd>
                Use another port, set <code>API_URL</code> to match, and set <code>ACETERNAL_API_PORT</code> for the frontend.
              </dd>
              <dt>Local agents cannot create or edit files</dt>
              <dd>
                Ollama&apos;s context window is too small. Set <code>OLLAMA_CONTEXT_LENGTH=16384</code> and restart Ollama.
              </dd>
              <dt>The backend fails to start after an update</dt>
              <dd>
                Delete <code>backend/aceternal.db</code> to recreate the database (this erases history).
              </dd>
            </dl>
          </Section>

          <div className="mt-20 flex flex-wrap items-center gap-4 border-t border-white/15 pt-10">
            <a href={REPO} className="inline-flex h-12 items-center gap-2.5 rounded-full bg-white px-6 font-semibold text-black transition-colors hover:bg-neutral-300">
              <GitHubIcon className="size-5" />
              Open on GitHub
            </a>
            <Link href="/" className="text-neutral-400 underline underline-offset-4 hover:text-white">
              Back to the home page
            </Link>
          </div>
        </article>
      </div>
    </>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mt-20 scroll-mt-28">
      <h2 className="group mb-6 border-t border-white/15 pt-8 text-[clamp(1.8rem,3vw,2.4rem)] leading-[1.05] font-black tracking-[-0.04em] text-white">
        <a href={`#${id}`} className="no-underline">
          {title}
          <span aria-hidden className="ml-3 font-mono text-base font-normal text-neutral-600 opacity-0 transition-opacity group-hover:opacity-100">
            #
          </span>
        </a>
      </h2>
      {children}
    </section>
  );
}

function Table({ head, rows, mono = false }: { head: string[]; rows: string[][]; mono?: boolean }) {
  return (
    <div className="my-6 overflow-x-auto rounded-xl border border-white/15">
      <table className="w-full border-collapse text-left text-[15px]">
        <thead>
          <tr className="border-b border-white/15 bg-white/[0.04]">
            {head.map((h) => (
              <th key={h} className="px-4 py-3 font-semibold text-white">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row[0]} className="border-b border-white/10 last:border-0">
              {row.map((cell, i) => (
                <td key={i} className={`px-4 py-3 align-top ${i === 0 ? "font-medium text-white" : ""} ${mono && i < 2 ? "font-mono text-[13px]" : ""}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
