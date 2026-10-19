import { describe, expect, it } from "vitest";
import { agentState, currentTask, doingNow, sessionLines, taskNumbers } from "@/build/session";
import { applyEvent, emptyOffice, visitDone, type OfficeState } from "@/office/model";
import { huddleSpot, visitSpot } from "@/office/layout";
import type { AceternalEvent, AgentRef, MissionView, TaskView } from "@/types/events";
import { feedItems, toolLabel } from "./LiveFeed";

const ace: AgentRef = { id: "a", role: "ace", name: "Ace" };
const dev: AgentRef = { id: "d", role: "developer", name: "Dev" };
const tess: AgentRef = { id: "t", role: "tester", name: "Tess" };
let seq = 0;

function ev<T extends AceternalEvent["type"]>(type: T, payload: Extract<AceternalEvent, { type: T }>["payload"]): AceternalEvent {
  return { run_id: "r", seq: ++seq, timestamp: new Date().toISOString(), type, payload } as AceternalEvent;
}
const entry = (agent: AgentRef, kind: string, text = "", tool: string | null = null, data: Record<string, unknown> | null = null) =>
  ev("session_entry", { agent, kind: kind as never, text, tool, tool_use_id: null, is_error: false, data });
const hired = (a: AgentRef) => ev("agent_hired", { agent: a, engine: "claude", model: "sonnet" });
const msg = (from: AgentRef, to: AgentRef | "team" | "manager", text: string) =>
  ev("agent_message", { from, to, summary: text, full_text: text });
const fold = (events: AceternalEvent[], live = true, start: OfficeState = emptyOffice()) =>
  events.reduce((s, e) => applyEvent(s, e, live, 1000), start);
const task = (id: string, status: TaskView["status"], assignee: AgentRef | null = null): TaskView =>
  ({ id, title: `Task ${id}`, description: "", status, assignee, depends_on: [], order: 0 });

describe("office: agents talk in person", () => {
  it("A walks to B's desk, B answers once A is there, A walks back after the visit", () => {
    let s = fold([hired(ace), hired(dev), msg(ace, dev, "T1 is yours")]);
    expect(s.agents.a!.spot).toEqual({ kind: "visit", seat: s.agents.d!.seat, who: "d" });
    expect(s.agents.a!.bubble?.text).toBe("T1 is yours");
    expect(s.agents.d!.bubble!.at).toBeGreaterThan(1000); // the reply is scheduled for later
    // Finishing the tool call does not cut the visit short.
    s = fold([entry(ace, "tool_result"), entry(ace, "turn_completed")], true, s);
    expect(s.agents.a!.spot.kind).toBe("visit");
    s = visitDone(s, "a");
    expect(s.agents.a!.spot).toEqual({ kind: "desk" });
  });

  it("team messages gather the sender and free teammates at the stand-up circle", () => {
    const s = fold([hired(ace), hired(dev), hired(tess), entry(tess, "turn_started"), msg(ace, "team", "Stand-up!")]);
    expect(s.agents.a!.spot).toEqual({ kind: "huddle", slot: 0, of: 2 });
    expect(s.agents.d!.spot).toEqual({ kind: "huddle", slot: 1, of: 2 });
    expect(s.agents.t!.spot).toEqual({ kind: "desk" }); // busy working, stays put
  });

  it("a message to the manager is a walk to the glass door; history never walks", () => {
    expect(fold([hired(ace), msg(ace, "manager", "Done")]).agents.a!.spot).toEqual({ kind: "visit", seat: -1 });
    expect(fold([hired(ace), hired(dev), msg(ace, dev, "x")], false).agents.a!.spot).toEqual({ kind: "desk" });
  });

  it("an answered approval sends the agent back from the Manager's door", () => {
    const s = fold([hired(dev), ev("approval_request", { agent: dev, action: "npm i", reason: "" }),
                    ev("approval_resolved", { agent: dev, action: "npm i", decision: "approved" })]);
    expect(s.agents.d!.spot).toEqual({ kind: "desk" });
    expect(s.agents.d!.status).toBe("thinking");
  });

  it("visit and huddle spots are near the right people", () => {
    const v = visitSpot(0, 6);
    expect(Math.hypot(v.point[0], v.point[1])).toBeGreaterThan(3.4);
    const h = huddleSpot(0, 4);
    expect(Math.hypot(h.point[0], h.point[1])).toBeLessThan(1.2);
  });
});

describe("live feed", () => {
  it("folds a burst of tool steps into one row and keeps messages as cards", () => {
    const items = feedItems([
      entry(ace, "user", "What is this project?", null, { source: "manager" }),
      entry(ace, "tool_use", "*", "Glob"), entry(ace, "tool_use", "README*", "Glob"), entry(ace, "tool_use", "app.py", "Read"),
      entry(ace, "text", "**Aceternal** is a web app."),
      msg(dev, tess, "app.js is ready to test"),
      entry(dev, "tool_use", JSON.stringify({ to: "Tess", text: "x" }), "mcp__team__send_message"),
      entry(ace, "user", "brief text", null, { source: "mail" }),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["manager", "tools", "say", "say"]);
    const tools = items[1] as Extract<(typeof items)[number], { kind: "tools" }>;
    expect(tools.tools.map((t) => t.tool)).toEqual(["Glob", "Glob", "Read"]);
    const handoff = items[3] as Extract<(typeof items)[number], { kind: "say" }>;
    expect(handoff.from.name).toBe("Dev");
    expect(handoff.to).toEqual(tess);
    expect(toolLabel("mcp__team__create_task")).toBe("Create task");
  });

  it("shows mission cards, approvals with their answer, and the brief", () => {
    const mission: MissionView = { id: "m", goal: "Greeter", process: "agile", status: "running", outcome: null,
      briefs: [{ agent: ace, instructions: "Plan" }], turns_used: 0, turn_budget: 10, summary: null };
    const items = feedItems([
      ev("mission_started", { mission }),
      entry(dev, "user", "MISSION BRIEF", null, { source: "brief" }),
      ev("approval_request", { agent: dev, action: "npm install", reason: "deps" }),
      ev("approval_resolved", { agent: dev, action: "npm install", decision: "approved" }),
      ev("mission_updated", { mission: { ...mission, status: "paused" } }),
      ev("mission_completed", { mission: { ...mission, status: "completed", outcome: "success", summary: "All done" } }),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["mission", "brief", "approval", "note", "mission"]);
    expect((items[2] as { decision: string | null }).decision).toBe("approved");
    expect((items[3] as { text: string }).text).toBe("Mission paused");
  });
});

describe("agent cards: doing now", () => {
  it("says what the agent does and for which task", () => {
    const events = [
      ev("task_created", { task: task("x1", "todo", dev) }),
      ev("task_created", { task: task("x2", "todo", dev) }),
      ev("task_updated", { task: task("x2", "doing", dev) }),
      entry(dev, "turn_started"), entry(dev, "tool_use", "src/app.js", "Write"),
    ];
    expect(taskNumbers(events).get("x2")).toBe(2);
    const t = currentTask(events, "d");
    expect(t?.ref).toBe("T2");
    expect(doingNow(sessionLines(events, "d"), t)).toBe("Writing app.js · T2");
  });

  it("knows queued and waiting-for-approval", () => {
    const queued = [entry(dev, "system", "queued", null, { queued: true })];
    expect(agentState(sessionLines(queued, "d"))).toBe("queued");
    const asking = [entry(dev, "turn_started"), entry(dev, "system", "waiting", null, { approval: "p1" })];
    expect(doingNow(sessionLines(asking, "d"), null)).toBe("Waiting for your approval");
    expect(agentState(sessionLines([...asking, entry(dev, "turn_completed")], "d"))).toBe("idle");
  });
});
