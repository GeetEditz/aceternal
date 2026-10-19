import { Outlet, redirect, type LoaderFunctionArgs, type RouteObject } from "react-router";
import { NotFound, ProjectsPage, SettingsPage } from "@/pages/Pages";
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

/** "/": the last opened project, else the project list. */
async function homeLoader() {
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
      // Tuning pages for development builds only (not in production).
      ...(import.meta.env.DEV
        ? [
            { path: "dev/model", lazy: async () => ({ Component: (await import("@/pages/ModelViewer")).ModelViewer }) },
            { path: "dev/people", lazy: async () => ({ Component: (await import("@/pages/DevPeople")).DevPeople }) },
          ]
        : []),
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
              { path: "missions", lazy: async () => ({ Component: (await office()).MissionsRoute }) },
              { path: "missions/new", lazy: async () => ({ Component: (await office()).NewMissionRoute }) },
              { path: "code", lazy: async () => ({ Component: (await office()).CodeRoute }) },
            ],
          },
          // The runs list page was removed; single runs and races still open by id.
          { path: "runs", loader: () => redirect("/") },
          { path: "runs/:runId", lazy: async () => ({ Component: (await runViews()).RunOffice }) },
          { path: "race/:raceId", lazy: async () => ({ Component: (await runViews()).RacePage }) },
          // The results page was removed on request.
          { path: "results", loader: () => redirect("/") },
          { path: "settings", element: <SettingsPage /> },
        ],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
];
