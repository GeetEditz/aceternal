// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { applyEvent, emptyOffice } from "@/office/model";
import type { AceternalEvent, AgentRef } from "@/types/events";
import { highlight, numbered } from "./CodeView";

describe("code view", () => {
  it("numbers diff lines on both sides", () => {
    const lines = numbered("@@ -1,3 +1,4 @@\n line one\n-old two\n+new two\n+added\n line three\n");
    expect(lines.map((l) => [l.kind, l.old ?? null, l.new ?? null])).toEqual([
      ["hunk", null, null], ["ctx", 1, 1], ["del", 2, null], ["add", null, 2], ["add", null, 3], ["ctx", 3, 4],
    ]);
  });

  it("highlights keywords, strings and comments without touching the text", () => {
    const { container } = render(<code>{highlight("def greet(name):  # say hi", "py")}</code>);
    expect(container.textContent).toBe("def greet(name):  # say hi");
    expect(container.querySelector(".font-semibold")?.textContent).toBe("def");
    expect(container.querySelector(".italic")?.textContent).toBe("# say hi");
    const js = render(<code>{highlight('const url = "http://x"; // ok', "ts")}</code>).container;
    expect(js.querySelector(".text-status-done")?.textContent).toBe('"http://x"'); // "//" inside a string is not a comment
  });
});

describe("preview in the office", () => {
  const dev: AgentRef = { id: "d", role: "developer", name: "Dev" };
  let seq = 0;
  const ev = <T extends AceternalEvent["type"]>(type: T, payload: Extract<AceternalEvent, { type: T }>["payload"]) =>
    ({ run_id: "r", seq: ++seq, timestamp: new Date().toISOString(), type, payload }) as AceternalEvent;
  it("tracks live previews by agent", () => {
    let s = applyEvent(emptyOffice(), ev("preview_ready", { agent: dev, url: "http://localhost:5180", command: "npm run dev" }), true, 0);
    expect(s.previews).toEqual({ d: "http://localhost:5180" });
    s = applyEvent(s, ev("preview_stopped", { agent: dev, url: "http://localhost:5180", reason: "stopped" }), true, 0);
    expect(s.previews).toEqual({});
  });
});
