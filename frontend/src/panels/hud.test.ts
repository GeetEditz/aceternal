import { describe, expect, it } from "vitest";
import type { AceternalEvent } from "@/types/events";
import { formatElapsed, hudState } from "./MetricsHud";

let seq = 0;
function ev<T extends AceternalEvent["type"]>(type: T, payload: Extract<AceternalEvent, { type: T }>["payload"], timestamp = "2026-10-19T10:00:00Z"): AceternalEvent {
  return { run_id: "r", seq: ++seq, timestamp, type, payload } as AceternalEvent;
}
const none = { tests_passed: null, tests_failed: null, coverage: null, quality_score: null, bugs_open: null, fix_rounds: null, sprint: null, llm_calls: null, elapsed_s: null };

describe("metrics HUD", () => {
  it("keeps the latest known value of each metric (partial updates don't erase others)", () => {
    const h = hudState([
      ev("run_started", { task: "t", mode: "agile" }),
      ev("phase_changed", { phase: "testing" }),
      ev("metrics_update", { metrics: { ...none, tests_passed: 10, tests_failed: 2, coverage: 0.81, llm_calls: 7 } }),
      ev("metrics_update", { metrics: { ...none, bugs_open: 1, llm_calls: 9 } }),
    ]);
    expect(h.phase).toBe("testing");
    expect(h.metrics).toEqual({ tests_passed: 10, tests_failed: 2, coverage: 0.81, llm_calls: 9, bugs_open: 1 });
    expect(h.outcome).toBeNull();
    expect(h.startedAt).toBe(Date.parse("2026-10-19T10:00:00Z"));
  });

  it("the final numbers and outcome come from run_completed", () => {
    const h = hudState([
      ev("run_started", { task: "t", mode: "waterfall" }, "2026-10-19T10:00:00Z"),
      ev("run_completed", { outcome: "success", metrics: { ...none, tests_passed: 17, tests_failed: 0, elapsed_s: 312 } }, "2026-10-19T10:05:12Z"),
    ]);
    expect(h.outcome).toBe("success");
    expect(h.metrics.tests_passed).toBe(17);
    expect(h.endedAt! - h.startedAt!).toBe(312_000);
  });

  it("formats elapsed time", () => {
    expect(formatElapsed(7)).toBe("0:07");
    expect(formatElapsed(312)).toBe("5:12");
    expect(formatElapsed(3725)).toBe("1h 2m");
  });
});
