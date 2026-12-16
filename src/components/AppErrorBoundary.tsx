import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportRenderError } from "../services/frontendErrorReporter";
import { MinimalWindowHeader } from "./app/MinimalWindowHeader";

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
};

export class AppErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
  };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    reportRenderError(error, { componentStack: errorInfo.componentStack ?? undefined });
  }

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col bg-background text-foreground">
          <MinimalWindowHeader />
          <main className="flex flex-1 items-center justify-center p-6">
            <div className="max-w-md rounded-md border border-line-subtle bg-surface-panel p-6">
              <div className="text-[15px] font-semibold tracking-tight text-foreground">
                页面渲染异常
              </div>
              <div className="mt-2 text-xs leading-relaxed text-muted-foreground">
                已记录错误日志，请重启应用后重试。如果问题重复出现，请在"设置 →
                数据管理"打开数据目录并提供 logs 文件。
              </div>
              <button
                type="button"
                onClick={this.handleReload}
                className="mt-4 inline-flex h-8 items-center justify-center rounded-md bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                重新加载
              </button>
            </div>
          </main>
        </div>
      );
    }

    return this.props.children;
  }
}
