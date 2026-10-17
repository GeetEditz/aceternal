// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { guardRedirect, resetSettingsCache, type AppSettings } from "./settings";

// The 3D canvas needs WebGL and the stream a server: stub both for routing tests.
vi.mock("@/office/OfficeCanvas", () => ({
  OfficeCanvas: ({ runId }: { runId: string }) => <div data-testid="office">office {runId}</div>,
}));
vi.mock("@/ws/client", () => ({ connectRunStream: () => () => undefined }));

const { routes } = await import("./routes");

const CONFIGURED: AppSettings = { configured: true, engine: "claude", ollama_model: null, claude_model: "sonnet" };
const UNCONFIGURED: AppSettings = { configured: false, engine: null, ollama_model: null, claude_model: "sonnet" };

const project = { id: "p1", name: "hello-h1", path: "/x/hello-h1", run_id: "r1", created_at: "", last_opened_at: "2026-10-17T00:00:00" };
const ace = { id: "a1", project_id: "p1", name: "Ace", role: "ace", engine: "claude", model: "sonnet", session_id: "s",
              session_started: true, status: "idle", turns: 2, cost_usd: 0.02, busy: false };

function mockApi(settings: AppSettings) {
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/api/settings")) return json(settings);
    if (url === "/api/projects") return json([project]);
    if (url === "/api/projects/p1") return json(project);
    if (url === "/api/projects/p1/agents") return json([ace]);
    if (url === "/api/health") return json({ status: "ok", version: "0", engine: { engine: "claude", model: "sonnet", cli_found: true, logged_in: true, detail: "ok" } });
    if (url.startsWith("/api/setup/")) return json({ status: "checking" });
    if (url.startsWith("/api/runs")) return json([]);
    return Promise.resolve(new Response("not found", { status: 404 }));
  }));
}

async function open(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  await act(async () => {
    render(<RouterProvider router={router} />);
  });
  return router;
}

beforeEach(() => {
  resetSettingsCache();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("guardRedirect", () => {
  it("sends everything except /setup and /dev to /setup until an engine is saved", () => {
    for (const p of ["/", "/projects", "/projects/p1/agents/a1", "/runs/r1", "/settings", "/nope"]) {
      expect(guardRedirect(p, UNCONFIGURED)).toBe("/setup");
    }
    for (const p of ["/setup", "/setup/claude", "/setup/ollama", "/dev", "/dev/model"]) {
      expect(guardRedirect(p, UNCONFIGURED)).toBeNull();
    }
    expect(guardRedirect("/setupx", UNCONFIGURED)).toBe("/setup");
    expect(guardRedirect("/projects/p1", CONFIGURED)).toBeNull();
  });
});

describe("router", () => {
  it("redirects a deep link to /setup when no engine is configured", async () => {
    mockApi(UNCONFIGURED);
    const router = await open("/projects/p1/agents/a1");
    await waitFor(() => expect(router.state.location.pathname).toBe("/setup"));
    expect(await screen.findByText("Choose your engine")).toBeTruthy();
  });

  it("leaves /setup and /dev reachable without an engine", async () => {
    mockApi(UNCONFIGURED);
    const router = await open("/setup/ollama");
    expect(router.state.location.pathname).toBe("/setup/ollama");
    expect(await screen.findByText("Set up Ollama")).toBeTruthy();
  });

  it("/ opens the last project once configured", async () => {
    mockApi(CONFIGURED);
    const router = await open("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/projects/p1"));
  });

  it("deep-links straight into an agent's drawer over the office", async () => {
    mockApi(CONFIGURED);
    const router = await open("/projects/p1/agents/a1");
    expect(router.state.location.pathname).toBe("/projects/p1/agents/a1");
    expect(await screen.findByTestId("office")).toBeTruthy();
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getAllByText("Ace").length).toBeGreaterThan(0);
    expect(document.title).toBe("Ace · hello-h1 — Aceternal");

    // Closing the drawer is a navigation; the office (and its stream) stays mounted.
    const office = screen.getByTestId("office");
    await act(async () => {
      await router.navigate("/projects/p1");
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("office")).toBe(office);
  });

  it("shows a 404 for unknown paths", async () => {
    mockApi(CONFIGURED);
    await open("/definitely/not/here");
    expect(await screen.findByText("404")).toBeTruthy();
  });
});
