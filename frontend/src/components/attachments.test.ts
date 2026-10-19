import { describe, expect, it } from "vitest";
import { applyEvent, emptyOffice } from "@/office/model";
import { feedItems } from "@/panels/LiveFeed";
import type { AceternalEvent, AgentRef, AttachmentRef } from "@/types/events";
import { MAX_IMAGES, rejectReason } from "./attachments";

const ace: AgentRef = { id: "a", role: "ace", name: "Ace" };
const dev: AgentRef = { id: "d", role: "developer", name: "Dev" };
const img: AttachmentRef = { id: "i1", name: "mockup.png", media_type: "image/png", width: 800, height: 600 };
let seq = 0;
function ev<T extends AceternalEvent["type"]>(type: T, payload: Extract<AceternalEvent, { type: T }>["payload"]): AceternalEvent {
  return { run_id: "r", seq: ++seq, timestamp: new Date().toISOString(), type, payload } as AceternalEvent;
}

describe("attaching images", () => {
  it("accepts PNG / JPG / WEBP / GIF up to 10 MB and 5 per message", () => {
    for (const type of ["image/png", "image/jpeg", "image/webp", "image/gif"]) expect(rejectReason({ type, size: 1000 }, 0)).toBeNull();
    expect(rejectReason({ type: "image/svg+xml", size: 10 }, 0)).toMatch(/Only PNG/);
    expect(rejectReason({ type: "application/pdf", size: 10 }, 0)).toMatch(/Only PNG/);
    expect(rejectReason({ type: "image/png", size: 10 * 1024 * 1024 + 1 }, 0)).toMatch(/10 MB/);
    expect(rejectReason({ type: "image/png", size: 10 }, MAX_IMAGES)).toMatch(/At most 5/);
  });

  it("the Live Feed keeps images on your messages, agent messages and briefs", () => {
    const items = feedItems([
      ev("session_entry", { agent: ace, kind: "user", text: "Build this", tool: null, tool_use_id: null, is_error: false, data: { source: "manager", attachments: [img] } }),
      ev("agent_message", { from: ace, to: dev, summary: "Mockup for you", full_text: "Mockup for you", attachments: [img] }),
      ev("agent_message", { from: dev, to: ace, summary: "old event", full_text: "old event" }), // recorded before images existed
      ev("session_entry", { agent: dev, kind: "user", text: "BRIEF", tool: null, tool_use_id: null, is_error: false, data: { source: "brief", attachments: [img] } }),
    ]);
    expect(items.map((i) => ("images" in i ? i.images?.length ?? 0 : -1))).toEqual([1, 1, 0, 1]);
  });

  it("an office speech bubble flags a message with an image", () => {
    const hired = (a: AgentRef) => ev("agent_hired", { agent: a, engine: "claude", model: "sonnet" });
    const s = [hired(ace), hired(dev), ev("agent_message", { from: ace, to: dev, summary: "Mockup", full_text: "Mockup", attachments: [img] })]
      .reduce((st, e) => applyEvent(st, e, true, 1000), emptyOffice());
    expect(s.agents.a!.bubble?.image).toBe(true);
    const plain = [hired(ace), hired(dev), ev("agent_message", { from: ace, to: dev, summary: "Hi", full_text: "Hi" })]
      .reduce((st, e) => applyEvent(st, e, true, 1000), emptyOffice());
    expect(plain.agents.a!.bubble?.image).toBe(false);
  });
});
