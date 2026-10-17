import { useNavigate } from "react-router";
import { RotateCw } from "lucide-react";
import { saveEngine } from "@/app/settings";
import { useTitle } from "@/app/useTitle";
import { CodeBox } from "@/components/CodeBox";
import { Button } from "@/components/ui/button";
import { NextDotFillButton } from "@/components/microkit/next-dot-fill-button";
import { BackLink, InstallSteps, OS_NAME, SkipLink, useSetupInfo } from "./SetupPages";
import { Step } from "./Step";
import { getJson, useCheck, type CheckResult } from "./useCheck";

export function ClaudeChecklist() {
  useTitle("Set up Claude Code");
  const navigate = useNavigate();
  const info = useSetupInfo();
  const cli = useCheck(() => getJson<CheckResult>("/api/setup/cli"));
  const auth = useCheck(() => getJson<CheckResult>("/api/setup/auth"), { enabled: cli.ok });
  // A real (tiny) agent turn: run once when ready, re-run only on request, never on a timer.
  const test = useCheck(
    () => getJson<CheckResult>("/api/setup/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine: "claude" }),
    }),
    { enabled: cli.ok && auth.ok, autoRetry: false },
  );
  const allOk = cli.ok && auth.ok && test.ok;

  return (
    <div>
      <BackLink />
      <h1 className="mt-6 text-2xl font-semibold tracking-tight">Set up Claude Code</h1>
      <p className="mt-2 text-muted-foreground">
        Three quick checks. Failed steps re-check every 5 seconds, so they turn green on their own once you are done.
      </p>

      <ol className="mt-6 rounded-lg border px-5">
        <Step n={1} title="Claude Code CLI installed" status={cli.status} detail={cli.result?.detail} onRecheck={cli.run}>
          <p>
            Install it on {info ? OS_NAME[info.os] : "your computer"}, then open a <em>new</em> terminal and check with{" "}
            <code className="font-mono">claude --version</code>.
          </p>
          {info && <InstallSteps steps={info.claude_install} />}
        </Step>
        <Step n={2} title="Logged in" status={auth.status} detail={auth.result?.detail} onRecheck={auth.run}>
          <p>Open a terminal, run <code className="font-mono">claude</code>, and log in with your Claude account in the browser.</p>
          <CodeBox command="claude" />
          <p className="text-xs text-muted-foreground">Claude Code needs a Pro, Max, Team or Enterprise plan. Aceternal never sees your credentials.</p>
        </Step>
        <Step
          n={3}
          title="Test connection"
          status={test.status}
          detail={test.status === "checking" ? "running one tiny agent turn…" : test.result?.detail}
          onRecheck={test.run}
        >
          <p className="text-status-blocked">{test.result?.detail}</p>
        </Step>
      </ol>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <NextDotFillButton disabled={!allOk} onClick={() => void saveEngine("claude").then(() => navigate("/"))}>
          Continue to office
        </NextDotFillButton>
        <Button
          variant="outline"
          onClick={() => {
            void cli.run();
            if (cli.ok) void auth.run();
            if (cli.ok && auth.ok) void test.run();
          }}
        >
          <RotateCw /> Re-check all
        </Button>
        <span className="ml-auto">
          <SkipLink />
        </span>
      </div>
    </div>
  );
}
