import { describe, expect, it } from "vitest";
import type { AceternalEvent, AgentRef, MissionView } from "@/types/events";
import { applyEvent, emptyOffice, type OfficeState } from "./model";
import { clockHands, daylight, NIGHT } from "./v2/daylight";

const ace: AgentRef = { id: "a", role: "ace", name: "Ace" };
const dev: AgentRef = { id: "d", role: "developer", name: "Dev" };
const tess: AgentRef = { id: "t", role: "tester", name: "Tess" };
let seq = 0;
function ev<T extends AceternalEvent["type"]>(type: T, payload: Extract<AceternalEvent, { type: T }>["payload"]): AceternalEvent {
  return { run_id: "r", seq: ++seq, timestamp: new Date().toISOString(), type, payload } as AceternalEvent;
}
const hired = (a: AgentRef) => ev("agent_hired", { agent: a, engine: "claude", model: "sonnet" });
const fold = (events: AceternalEvent[], live = true, start: OfficeState = emptyOffice(), now = 1000) =>
  events.reduce((s, e) => applyEvent(s, e, live, now), start);

describe("Open Studio details (3B)", () => {
  it("a sprint start sets the clock and gathers everyone for a huddle", () => {
    const s = fold([hired(ace), hired(dev), hired(tess), ev("sprint_started", { sprint: 2, backlog_items: ["B1"] })]);
    expect(s.clock).toMatchObject({ label: "Sprint 2", at: 1000, ended: false });
    expect(Object.values(s.agents).map((a) => a.spot.kind)).toEqual(["huddle", "huddle", "huddle"]);
    const ended = fold([ev("sprint_ended", { sprint: 2, backlog_items: [] })], true, s, 9000);
    expect(ended.clock).toMatchObject({ ended: true, endedAt: 9000 });
  });

  it("stand-ups gather the speakers, each with their update", () => {
    const s = fold([hired(dev), hired(tess), ev("standup", { updates: [{ agent: dev, update: "B3 today" }, { agent: tess, update: "Testing B2" }] })]);
    expect(s.agents.d!.spot).toEqual({ kind: "huddle", slot: 0, of: 2 });
    expect(s.agents.t!.bubble?.text).toBe("Testing B2");
  });

  it("history lands in the right light without animating", () => {
    const s = fold([hired(dev), ev("sprint_started", { sprint: 1, backlog_items: [] }), ev("sprint_ended", { sprint: 1, backlog_items: [] })], false);
    expect(s.clock?.endedAt).toBe(-Infinity);
    expect(daylight(s.clock, 5000)).toBe(NIGHT);
    expect(s.agents.d!.spot.kind).toBe("desk");
  });

  it("missions drive the clock in Build Mode", () => {
    const m: MissionView = { id: "m", goal: "g", process: "agile", status: "running", outcome: null, briefs: [], turns_used: 0, turn_budget: 9, summary: null };
    const s = fold([ev("mission_started", { mission: m })]);
    expect(s.clock?.label).toBe("Sprint 1");
    const done = fold([ev("mission_completed", { mission: { ...m, status: "completed" } })], true, s, 1000);
    expect(done.clock?.ended).toBe(true);
    expect(daylight(done.clock, 1000 + 10_000)).toBeCloseTo(NIGHT); // the evening after the mission
    expect(daylight(done.clock, 1000 + 60_000)).toBe(1); // a new day
    expect(fold([ev("mission_completed", { mission: { ...m, status: "completed" } })], false, s).clock).toBeNull(); // history: day
  });

  it("Developer and Tester pair by rolling over on the chair; others walk", () => {
    const s = fold([hired(ace), hired(dev), hired(tess), ev("agent_message", { from: dev, to: tess, summary: "Ready", full_text: "Ready" })]);
    expect(s.agents.d!.spot).toMatchObject({ kind: "visit", who: "t", roll: true });
    const walk = fold([hired(ace), hired(tess), ev("agent_message", { from: ace, to: tess, summary: "x", full_text: "x" })]);
    expect(walk.agents.a!.spot).not.toHaveProperty("roll");
  });

  it("asking for approval knocks on the Manager's door", () => {
    const s = fold([hired(dev), ev("approval_request", { agent: dev, action: "npm install", reason: "deps" })]);
    expect(s.agents.d!.spot).toEqual({ kind: "prop", prop: "manager" });
    expect(s.agents.d!.bubble?.text).toMatch(/^Knock, knock! May I run: npm install/);
  });

  it("daylight: dawn, day, dusk, night; clock hands sweep while a sprint runs", () => {
    expect(daylight(null, 0)).toBe(1);
    const clock = { label: "Sprint 1", at: 0, ended: false, endedAt: 0 };
    expect(daylight(clock, 0)).toBeCloseTo(NIGHT);
    expect(daylight(clock, 60_000)).toBe(1);
    const done = { ...clock, ended: true, endedAt: 60_000 };
    expect(daylight(done, 60_000)).toBe(1);
    expect(daylight(done, 120_000)).toBeCloseTo(NIGHT);
    expect(clockHands(clock, 30_000, new Date()).minute).toBeCloseTo(Math.PI);
    expect(clockHands(done, 999_999, new Date()).minute).toBeCloseTo(Math.PI * 2); // frozen at the end
  });
});

describe("night between sprints", () => {
  it("the next sprint's dawn waits for a short night", () => {
    const s1 = fold([ev("sprint_started", { sprint: 1, backlog_items: [] })], true, emptyOffice(), 0);
    const s2 = fold([ev("sprint_ended", { sprint: 1, backlog_items: [] })], true, s1, 10_000);
    const s3 = fold([ev("sprint_started", { sprint: 2, backlog_items: [] })], true, s2, 10_500);
    expect(s3.clock!.at).toBe(17_000);
    expect(daylight(s3.clock, 16_000)).toBeCloseTo(NIGHT);
    expect(daylight(s3.clock, 30_000)).toBe(1);
  });
});
