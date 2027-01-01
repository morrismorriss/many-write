import { Component, type ReactNode } from "react";
import { crashDetails } from "../lib/crash";
import type { ProjectStore } from "../project/store";

interface Props {
  children: ReactNode;
  /** What stopped working, as the writer knows it: "editor", "binder", "preview" or "Many Write". */
  area: string;
  /** The open project, if there is one: its unsaved typing is saved before anything is said. */
  store: () => ProjectStore | null;
  /** Save, close the project and go to the start screen. False if the writer chose to stay. */
  onProjects: () => Promise<boolean>;
}

interface State {
  error: Error | null;
  /** Did the writing reach the disk? "saving" until that is known. */
  saved: "saving" | "yes" | "no" | "none";
  copied: "no" | "yes" | "show";
}

const START: State = { error: null, saved: "saving", copied: "no" };

/** Keep one broken part of the window from blanking the rest, and the writing safe. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = START;

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)), saved: "saving", copied: "no" };
  }

  componentDidCatch() {
    const store = this.props.store();
    if (!store) return this.setState({ saved: "none" });
    void store.saveAfterCrash().then(
      (ok) => this.setState({ saved: ok ? "yes" : "no" }),
      () => this.setState({ saved: "no" }),
    );
  }

  private details() {
    return crashDetails(this.state.error!, this.props.area, this.props.store()?.allWriting() ?? []);
  }

  private copy = () => {
    void navigator.clipboard.writeText(this.details()).then(
      () => this.setState({ copied: "yes" }),
      () => this.setState({ copied: "show" }),
    );
  };

  render() {
    const { error, saved, copied } = this.state;
    if (!error) return this.props.children;
    const { area, onProjects } = this.props;
    const whole = area === "Many Write";
    return (
      <div className="crash" role="alert" data-testid={`crash-${whole ? "app" : area}`}>
        <h2>{whole ? "Many Write stopped working" : `The ${area} stopped working`}</h2>
        {saved === "saving" ? (
          <p className="panel-text">Saving your work…</p>
        ) : (
          <>
            <p className="panel-text" data-testid="crash-saved">
              {saved === "yes" && "Everything you typed is saved."}
              {saved === "no" && "Some of what you typed could not be saved. Choose Try again before you close Many Write, and check the last thing you wrote."}
              {saved === "none" && "No project was open, so no writing was affected."}
              {!whole && " The rest of the window still works."}
            </p>
            <div className="crash-buttons">
              <button className="btn primary" onClick={() => this.setState(START)} data-testid="crash-retry">
                Try again
              </button>
              <button className="btn" onClick={() => void onProjects().then((left) => left && this.setState(START))} data-testid="crash-projects">
                Back to projects
              </button>
              <button className="btn ghost" onClick={this.copy} data-testid="crash-copy">
                {copied === "yes" ? "Copied" : "Copy error details"}
              </button>
            </div>
            {copied === "show" && <textarea className="crash-details" readOnly value={this.details()} onFocus={(e) => e.target.select()} aria-label="Error details" />}
          </>
        )}
      </div>
    );
  }
}
