import { Component, type ErrorInfo, type ReactNode } from "react";
import { buildSanitizedCrashReport, type SanitizedCrashReport } from "./workspaceGuards.ts";

interface Props {
  children: ReactNode;
}

interface State {
  report: SanitizedCrashReport | null;
  copied: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { report: null, copied: false };

  static getDerivedStateFromError(error: Error): State {
    return {
      report: buildSanitizedCrashReport(error, {
        schemaVersion: 2,
        log: [],
        termsVersions: [],
        billVersions: [],
      }),
      copied: false,
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Intentionally kept local; never sends telemetry anywhere.
  }

  private handleCopy = async () => {
    if (!this.state.report) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(this.state.report, null, 2));
      this.setState({ copied: true });
    } catch {
      this.setState({ copied: false });
    }
  };

  render(): ReactNode {
    if (!this.state.report) return this.props.children;
    return (
      <div className="card stack" role="alert" style={{ maxWidth: 680, margin: "40px auto" }}>
        <h2>Something went wrong</h2>
        <p className="small muted">
          No fund data left this computer. Investor IDs and dollar amounts were removed from the report below.
        </p>
        <pre className="mono message">{JSON.stringify(this.state.report, null, 2)}</pre>
        <div className="row">
          <button className="btn primary" onClick={() => void this.handleCopy()}>
            {this.state.copied ? "Copied" : "Copy sanitized report"}
          </button>
          <button className="btn" onClick={() => window.location.reload()}>
            Reload app
          </button>
        </div>
      </div>
    );
  }
}
