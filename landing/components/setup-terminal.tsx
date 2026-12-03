"use client";

import { useEffect, useState } from "react";

import { CheckIcon, CopyIcon } from "@/components/icons";

type Step = { title: string; where?: string; commands?: string[]; note?: React.ReactNode };

const REPO_GIT = "https://github.com/GeetEditz/aceternal.git";
const OPEN = (
  <>
    Go to{" "}
    <a href="http://localhost:5173" className="text-white underline underline-offset-4">
      localhost:5173
    </a>
    .
  </>
);

const SYSTEMS = {
  win: {
    label: "Windows · PowerShell",
    prompt: ">",
    steps: [
      { title: "Clone", commands: [`git clone ${REPO_GIT}`, "cd aceternal", "copy .env.example .env"] },
      {
        title: "Backend",
        where: "terminal 1",
        commands: ["cd backend", "python -m venv .venv", ".venv\\Scripts\\Activate.ps1", 'pip install -e ".[dev]"', "uvicorn app.main:app --reload --port 8000"],
      },
      { title: "Frontend", where: "terminal 2", commands: ["cd frontend", "npm install", "npm run dev"] },
      {
        title: "Open the office",
        note: (
          <>
            {OPEN} If PowerShell blocks the activate script, run <code>Set-ExecutionPolicy -Scope CurrentUser RemoteSigned</code> once.
          </>
        ),
      },
    ],
  },
  unix: {
    label: "macOS / Linux",
    prompt: "$",
    steps: [
      { title: "Clone", commands: [`git clone ${REPO_GIT}`, "cd aceternal", "cp .env.example .env"] },
      {
        title: "Backend",
        where: "terminal 1",
        commands: ["cd backend", "python3 -m venv .venv", "source .venv/bin/activate", 'pip install -e ".[dev]"', "uvicorn app.main:app --reload --port 8000"],
      },
      { title: "Frontend", where: "terminal 2", commands: ["cd frontend", "npm install", "npm run dev"] },
      { title: "Open the office", note: OPEN },
    ],
  },
} satisfies Record<string, { label: string; prompt: string; steps: Step[] }>;

type System = keyof typeof SYSTEMS;

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : "Copy commands"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        } catch {
          /* clipboard refused: nothing to do */
        }
      }}
      className="absolute top-2.5 right-2.5 grid size-[34px] place-items-center rounded-lg border border-neutral-800 bg-black text-neutral-400 transition-colors hover:border-neutral-500 hover:text-white"
    >
      {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
    </button>
  );
}

export function SetupTerminal() {
  const [system, setSystem] = useState<System>("win");

  // Start on the visitor's own system.
  useEffect(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent;
    if (!/win/i.test(platform)) setSystem("unix");
  }, []);

  const { prompt, steps } = SYSTEMS[system];

  return (
    <div className="rv mt-8 overflow-hidden rounded-[18px] bg-black text-white shadow-[14px_14px_0_0_#d4d4d4]">
      <div role="tablist" aria-label="Operating system" className="flex gap-1.5 overflow-x-auto border-b border-neutral-800 p-3">
        {(Object.keys(SYSTEMS) as System[]).map((key) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={system === key}
            onClick={() => setSystem(key)}
            className="rounded-full px-4 py-2 font-mono text-sm font-medium whitespace-nowrap text-neutral-400 transition-colors hover:text-white aria-selected:bg-white aria-selected:text-black"
          >
            {SYSTEMS[key].label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="px-[clamp(18px,3vw,36px)] pt-2 pb-9">
        {steps.map((step: Step, i) => (
          <div key={step.title} className="grid grid-cols-[56px_1fr] gap-3 pt-7">
            <span className="text-[34px] leading-none font-black tracking-[-0.06em]">{i + 1}</span>
            <div className="min-w-0">
              <h4 className="mt-0.5 mb-3 text-xl font-bold tracking-[-0.03em]">
                {step.title}
                {step.where ? <small className="ml-2.5 font-mono text-xs font-normal text-neutral-500">{step.where}</small> : null}
              </h4>
              {step.commands ? (
                <pre className="relative overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-900 py-[18px] pr-14 pl-5 font-mono text-sm leading-[1.75]">
                  {step.commands.map((line) => (
                    <span key={line} className="block">
                      <span className="text-neutral-600 select-none">{prompt} </span>
                      {line}
                    </span>
                  ))}
                  <CopyButton text={step.commands.join("\n")} />
                </pre>
              ) : (
                <p className="text-[15.5px] text-neutral-400">{step.note}</p>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
