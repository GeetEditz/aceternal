import { Outlet, redirect, type LoaderFunctionArgs, type RouteObject } from "react-router";
import { NotFound, ProjectsPage, ResultsPage, RunsPage, SettingsPage } from "@/pages/Pages";
import { ChooseEngine, SetupLayout } from "@/pages/setup/SetupPages";
import { ClaudeChecklist } from "@/pages/setup/ClaudeChecklist";
import { OllamaChecklist } from "@/pages/setup/OllamaChecklist";
import { AppLayout } from "./AppLayout";
import { RouteLoading } from "./RouteLoading";
import { guardRedirect, lastProject, loadSettings } from "./settings";

/** Root loader: the setup guard runs before every navigation. */
async function guardLoader({ request }: LoaderFunctionArgs) {
  const settings = await loadSettings();
  const target = guardRedirect(new URL(request.url).pathname, settings);
  return target ? redirect(target) : null;
}

/** "/": the last opened project, else the project list (demo mode: the runs). */
async function homeLoader() {
  const settings = await loadSettings();
  if (settings.engine === "demo") return redirect("/runs");
  const projects = (await fetch("/api/projects").then((r) => (r.ok ? r.json() : []))) as { id: string }[];
  const last = lastProject();
  const target = projects.find((p) => p.id === last) ?? projects[0];
  return redirect(target ? `/projects/${target.id}` : "/projects");
}

// Heavy routes (3D office, run views) load on demand.
const office = () => import("@/pages/ProjectOffice");
const runViews = () => import("@/pages/RunViews");

export const routes: RouteObject[] = [
  {
    id: "root",
    loader: guardLoader,
    // Re-run the guard on every navigation (cheap: settings are cached).
    shouldRevalidate: () => true,
    element: <Outlet />,
    HydrateFallback: RouteLoading,
    children: [
      { index: true, loader: homeLoader, element: null },
      {
        path: "setup",
        element: <SetupLayout />,
        children: [
          { index: true, element: <ChooseEngine /> },
          { path: "claude", element: <ClaudeChecklist /> },
          { path: "ollama", element: <OllamaChecklist /> },
        ],
      },
      { path: "dev", lazy: async () => ({ Component: (await import("@/pages/SkeletonPage")).SkeletonPage }) },
      { path: "dev/model", lazy: async () => ({ Component: (await import("@/pages/ModelViewer")).ModelViewer }) },
      { path: "dev/people", lazy: async () => ({ Component: (await import("@/pages/DevPeople")).DevPeople }) },
      {
        element: <AppLayout />,
        children: [
          { path: "projects", element: <ProjectsPage /> },
          {
            path: "projects/:projectId",
            lazy: async () => ({ Component: (await office()).ProjectOffice }),
            children: [
              { index: true, element: null },
              { path: "agents/:agentId", lazy: async () => ({ Component: (await office()).AgentDrawerRoute }) },
              { path: "tasks", lazy: async () => ({ Component: (await office()).TasksRoute }) },
              { path: "code", lazy: async () => ({ Component: (await office()).CodeRoute }) },
            ],
          },
          { path: "runs", element: <RunsPage /> },
          { path: "runs/:runId", lazy: async () => ({ Component: (await runViews()).RunOffice }) },
          { path: "race/:raceId", lazy: async () => ({ Component: (await runViews()).RacePage }) },
          { path: "results", element: <ResultsPage /> },
          { path: "settings", element: <SettingsPage /> },
        ],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
];
