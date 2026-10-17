import { describe, expect, it } from "vitest";
import type { AceternalEvent, AgentRef } from "@/types/events";
import { applyEvent, bubbleText, emptyOffice, propForTool, removeAgent, type OfficeState } from "./model";

const ace: AgentRef = { id: "a1", role: "ace", name: "Ace" };
const dev2: AgentRef = { id: "d2", role: "developer", name: "Dev 2" };
let seq = 0;

function ev<T extends AceternalEvent["type"]>(type: T, payload: Extract<AceternalEvent, { type: T }>["payload"]): AceternalEvent {
  return { run_id: "r", seq: ++seq, timestamp: new Date().toISOString(), type, payload } as AceternalEvent;
}
const entry = (agent: AgentRef, kind: string, text = "", tool: string | null = null) =>
  ev("session_entry", { agent, kind: kind as never, text, tool, tool_use_id: null, is_error: false, data: null });

const fold = (events: AceternalEvent[], live = true, start: OfficeState = emptyOffice()) =>
  events.reduce((s, e) => applyEvent(s, e, live, 1000), start);

describe("office model", () => {
  it("builds the team from agent_hired, one desk each", () => {
    const s = fold([ev("agent_hired", { agent: ace, engine: "claude", model: "sonnet" }),
                    ev("agent_hired", { agent: dev2, engine: "claude", model: "sonnet" })]);
    expect(Object.keys(s.agents)).toEqual(["a1", "d2"]);
    expect(s.agents.a1!.seat).toBe(0);
    expect(s.agents.d2!.seat).toBe(1);
    expect(s.agents.d2!.presence).toBe("entering");
    expect(s.mode).toBe("build");
  });

  it("history (not live) lands agents at their desks with no walk-in or bubbles", () => {
    const s = fold([ev("agent_hired", { agent: ace, engine: "claude", model: "sonnet" }), entry(ace, "text", "Hello there")], false);
    expect(s.agents.a1!.presence).toBe("here");
    expect(s.agents.a1!.bubble).toBeNull();
  });

  it("a Build Mode turn: thinking → cabinet for file tools → back to desk → done", () => {
    let s = fold([ev("agent_hired", { agent: ace, engine: "claude", model: "sonnet" }), entry(ace, "turn_started")]);
    expect(s.agents.a1!.status).toBe("thinking");
    s = fold([entry(ace, "tool_use", "greet.py", "Read")], true, s);
    expect(s.agents.a1!.spot).toEqual({ kind: "prop", prop: "cabinet" });
    expect(s.agents.a1!.status).toBe("tool");
    s = fold([entry(ace, "tool_result", "ok"), entry(ace, "text", "I added a docstring.\nMore detail")], true, s);
    expect(s.agents.a1!.spot).toEqual({ kind: "desk" });
    expect(s.agents.a1!.bubble?.text).toBe("I added a docstring.");
    s = fold([entry(ace, "turn_completed", "done")], true, s);
    expect(s.agents.a1!.status).toBe("done");
  });

  it("errors make the agent blocked and frustrated", () => {
    const s = fold([entry(ace, "error", "timed out")]);
    expect(s.agents.a1!.status).toBe("blocked");
    expect(s.agents.a1!.mood).toBe("frustrated");
  });

  it("firing walks the agent out (live) and frees the desk", () => {
    let s = fold([ev("agent_hired", { agent: ace, engine: "claude", model: "sonnet" }),
                  ev("agent_hired", { agent: dev2, engine: "claude", model: "sonnet" }),
                  ev("agent_removed", { agent: dev2 })]);
    expect(s.agents.d2!.presence).toBe("leaving");
    expect(s.agents.d2!.spot).toEqual({ kind: "door" });
    s = removeAgent(s, "d2");
    expect(s.agents.d2).toBeUndefined();
    const replay = fold([ev("agent_hired", { agent: dev2, engine: "claude", model: "sonnet" }),
                         ev("agent_removed", { agent: dev2 })], false);
    expect(replay.agents.d2).toBeUndefined();
  });

  it("experiment runs create agents from any AgentRef and use equipment", () => {
    const tester: AgentRef = { id: "tester", role: "tester", name: "Tester" };
    let s = fold([ev("run_started", { task: "t", mode: "agile" }),
                  ev("tool_call", { agent: tester, tool: "run_tests", args_summary: "pytest" })]);
    expect(s.mode).toBe("agile");
    expect(s.agents.tester!.spot).toEqual({ kind: "prop", prop: "test_runner" });
    s = fold([ev("run_completed", { metrics: {} as never, outcome: "success" })], true, s);
    expect(s.agents.tester!.mood).toBe("celebrate");
  });

  it("does not mutate the previous state", () => {
    const before = fold([ev("agent_hired", { agent: ace, engine: "claude", model: "sonnet" })]);
    const snapshot = JSON.stringify(before);
    applyEvent(before, entry(ace, "turn_started"), true, 1);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it("maps tools to equipment and trims bubbles", () => {
    expect(propForTool("Edit")).toBe("cabinet");
    expect(propForTool("Bash")).toBe("test_runner");
    expect(propForTool("quality_report")).toBe("scanner");
    expect(propForTool("WebSearch")).toBeNull();
    expect(bubbleText("# **Done** with `x`")).toBe("Done with x");
    expect(bubbleText("a".repeat(200)).length).toBe(90);
  });
});
