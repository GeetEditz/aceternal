import { describe, expect, it } from "vitest";
import type { AceternalEvent, AgentRef, MissionView } from "@/types/events";
import { applyEvent, emptyOffice, MAX_DOCS, type OfficeState } from "./model";
import { CHUTE, STAIRS, TOWER, floorOfPhase, floorOfRole, stairPoint, towerDesk, towerProps } from "./towerLayout";

const ref = (role: AgentRef["role"]): AgentRef => ({ id: role, role, name: role });
let seq = 0;
function ev<T extends AceternalEvent["type"]>(type: T, payload: Extract<AceternalEvent, { type: T }>["payload"]): AceternalEvent {
  return { run_id: "r", seq: ++seq, timestamp: new Date().toISOString(), type, payload } as AceternalEvent;
}
const fold = (events: AceternalEvent[], live = true, start: OfficeState = emptyOffice()) =>
  events.reduce((s, e) => applyEvent(s, e, live, 1000), start);

describe("Tower layout", () => {
  it("phases run top to bottom, each role on its phase's floor", () => {
    expect(floorOfPhase("requirements")).toBe(4);
    expect(floorOfPhase("review")).toBe(0);
    expect(floorOfPhase("sprint planning")).toBeNull();
    expect(["analyst", "architect", "developer", "tester", "reviewer"].map(floorOfRole)).toEqual([4, 3, 2, 1, 0]);
    expect(floorOfRole("ace")).toBe(4);
  });

  it("desks fit the floor, never overlap, and stay clear of the chute, stairs and equipment", () => {
    const hw = TOWER.width / 2;
    for (let n = 1; n <= 4; n++) {
      const desks = Array.from({ length: n }, (_, i) => towerDesk(i, n));
      for (const d of desks) {
        expect(Math.abs(d.desk[0]) + 0.8).toBeLessThan(hw);
        expect(Math.hypot(d.desk[0] - CHUTE.x, d.desk[1] - CHUTE.z)).toBeGreaterThan(CHUTE.radius + 1.2); // clear of the chute
        expect(d.sit[0] + 0.5).toBeLessThan(STAIRS.x - STAIRS.width / 2);
      }
      for (let i = 1; i < desks.length; i++) expect(desks[i]!.desk[0] - desks[i - 1]!.desk[0]).toBeGreaterThan(1.9);
      for (let f = 0; f < TOWER.floors.length; f++) {
        for (const p of towerProps(f)) for (const d of desks) expect(Math.hypot(p.at[0] - d.desk[0], p.at[1] - d.desk[1])).toBeGreaterThan(1.0);
      }
    }
    expect(towerProps(1).map((p) => p.prop)).toContain("test_runner");
    expect(towerProps(0).map((p) => p.prop)).toContain("scanner");
  });

  it("each flight of stairs climbs exactly one floor", () => {
    for (let f = 0; f < TOWER.floors.length - 1; f++) {
      expect(stairPoint(f, 1)[1] - stairPoint(f, 0)[1]).toBeCloseTo(TOWER.floorH);
      expect(stairPoint(f, 1)[2]).toBeCloseTo(stairPoint(f + 1, 0)[2]); // the next flight starts where this one ends
    }
  });
});

describe("Tower in the office model", () => {
  it("handoffs drop documents (a few at a time), bugs come and go, the verdict stamps", () => {
    const msgs = Array.from({ length: 8 }, () => ev("agent_message", { from: ref("architect"), to: ref("developer"), summary: "Design", full_text: "Design" }));
    let s = fold(msgs);
    expect(s.docs).toHaveLength(MAX_DOCS);
    expect(s.docs[0]).toMatchObject({ fromRole: "architect", toRole: "developer" });
    s = fold([ev("bug_found", { id: "BUG-1", description: "x", test_name: "t" })], true, s);
    expect(s.bugs["BUG-1"]).toMatchObject({ at: 1000, fixedAt: null });
    s = fold([ev("bug_fixed", { id: "BUG-1" }), ev("review_verdict", { verdict: "approve", reasons: [] })], true, s);
    expect(s.bugs["BUG-1"]!.fixedAt).toBe(1000);
    expect(s.verdict).toEqual({ verdict: "approve", at: 1000 });
  });

  it("history never drops documents; Waterfall missions move the team into the Tower", () => {
    const s = fold([ev("agent_message", { from: ref("analyst"), to: ref("architect"), summary: "R", full_text: "R" })], false);
    expect(s.docs).toEqual([]);
    const m: MissionView = { id: "m", goal: "g", process: "waterfall", status: "running", outcome: null, briefs: [], turns_used: 0, turn_budget: 9, summary: null };
    expect(fold([ev("mission_started", { mission: m })]).mode).toBe("waterfall");
    expect(fold([ev("mission_started", { mission: { ...m, process: "free" } })]).mode).toBe("build");
  });
});
