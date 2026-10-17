import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BuildPage } from "./pages/BuildPage";
import { SkeletonPage } from "./pages/SkeletonPage";
import "./index.css";

// Two pages, no router needed: "/" is Build Mode, "/dev" the developer test page.
const Page = window.location.pathname.startsWith("/dev") ? SkeletonPage : BuildPage;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
