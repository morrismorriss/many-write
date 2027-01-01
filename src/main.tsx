import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/literata/400.css";
import "@fontsource/literata/400-italic.css";
import "@fontsource/literata/700.css";
import "@fontsource/courier-prime/400.css";
import "@fontsource/courier-prime/400-italic.css";
import "@fontsource/courier-prime/700.css";
import "./styles.css";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { leaveProject, session } from "./lib/session";

/** After a crash of the whole window: close the project, then start the app again on its start screen. */
async function backToProjects() {
  if (!(await leaveProject(session.store))) return false;
  session.store = null;
  session.left = true;
  return true;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary area="Many Write" store={() => session.store} onProjects={backToProjects}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
