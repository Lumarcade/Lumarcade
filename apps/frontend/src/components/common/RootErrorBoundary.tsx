import React from "react";
import { reportBrowserError } from "../../service/errorReporting/reportBrowserError";

type RootErrorBoundaryProps = Readonly<{
  children: React.ReactNode;
}>;

type RootErrorBoundaryState = {
  hasError: boolean;
  error: unknown;
  copied: boolean;
};

function formatErrorSummary(error: unknown): string {
  if (error instanceof Error) {
    const name = error.name || "Error";
    const message = error.message || "(no message)";
    return `${name}: ${message}`;
  }
  return String(error || "Unknown error");
}

function fallbackCopy(text: string, onDone: () => void): void {
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.cssText = "position:fixed;left:-9999px;top:0;";
    (document.body || document.documentElement).appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.parentNode?.removeChild(textarea);
    onDone();
  } catch {
    // Ignore clipboard fallback errors.
  }
}

/**
 * Top-level render crash boundary outside MantineProvider and i18n context.
 * Uses only inline styles and bilingual fallback text so it always renders
 * cleanly even when theme/i18n initialization fails.
 */
export class RootErrorBoundary extends React.Component<RootErrorBoundaryProps, RootErrorBoundaryState> {
  override state: RootErrorBoundaryState = {
    hasError: false,
    error: undefined,
    copied: false,
  };

  static getDerivedStateFromError(error: unknown): RootErrorBoundaryState {
    return { hasError: true, error, copied: false };
  }

  override componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error("[RootErrorBoundary]", error, info.componentStack);
    reportBrowserError(error);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  handleCopy = (): void => {
    const summary = formatErrorSummary(this.state.error);
    const url = typeof window !== "undefined" ? window.location.href : "";
    const ua = typeof navigator !== "undefined" ? navigator.userAgent : "unknown";
    const text = `Lumarcade Root Error\n${summary}\nURL: ${url}\nUA: ${ua}`;
    const markCopied = () => this.setState({ copied: true });

    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(markCopied, () => fallbackCopy(text, markCopied));
    } else {
      fallbackCopy(text, markCopied);
    }
  };

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    const summary = formatErrorSummary(this.state.error);
    return (
      <div
        role="alert"
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 20,
          boxSizing: "border-box",
          backgroundColor: "#121214",
          color: "#f4f4f5",
          fontFamily:
            '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", -apple-system, BlinkMacSystemFont, sans-serif',
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 560,
            padding: 20,
            borderRadius: 14,
            backgroundColor: "#1e1e22",
            border: "1px solid #3f3f46",
            boxSizing: "border-box",
            wordBreak: "break-word",
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 700, color: "#fca5a5", marginBottom: 10 }}>
            页面渲染出错 / Something went wrong
          </div>
          <div style={{ fontSize: 13, color: "#d4d4d8", marginBottom: 12 }}>
            应用遇到未捕获的渲染异常，请刷新重试或复制下方错误信息用于排查。
          </div>
          <pre
            style={{
              margin: "0 0 16px 0",
              padding: 12,
              borderRadius: 8,
              backgroundColor: "#121214",
              border: "1px solid #27272a",
              whiteSpace: "pre-wrap",
              fontSize: 12,
              color: "#e4e4e7",
              maxHeight: "40vh",
              overflow: "auto",
            }}
          >
            {summary}
          </pre>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                padding: "9px 14px",
                borderRadius: 8,
                border: 0,
                backgroundColor: "#f4f4f5",
                color: "#121214",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              刷新重试 / Reload
            </button>
            <button
              type="button"
              onClick={this.handleCopy}
              style={{
                padding: "9px 14px",
                borderRadius: 8,
                border: "1px solid #52525b",
                backgroundColor: "#27272a",
                color: "#f4f4f5",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {this.state.copied ? "已复制 / Copied" : "复制错误信息 / Copy"}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
