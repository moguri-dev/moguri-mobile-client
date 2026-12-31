import { clearSavedState } from "../gateway/saved-state.ts";
import { Component, type ErrorInfo, type ReactNode } from "react";

/** Keeps a rendering bug from leaving a blank installed app, which has no browser reload button. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("The phone app could not render.", error, info.componentStack);
    // Saved state that breaks a screen would break it again after every reload until the computer answers.
    void clearSavedState();
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="loading">
        <p role="alert">Something went wrong: {this.state.error.message}</p>
        <button className="primary" onClick={() => location.reload()}>Reload</button>
      </main>
    );
  }
}
