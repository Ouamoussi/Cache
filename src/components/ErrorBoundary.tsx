import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    let readable = error.message || 'Something went wrong.';
    try {
      const parsed = JSON.parse(readable) as { error?: string; path?: string; operationType?: string };
      if (parsed && parsed.error && parsed.operationType) {
        readable = `Firestore ${parsed.operationType} failed on ${parsed.path || 'database'}: ${parsed.error}`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: readable };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Cache ErrorBoundary caught:', error, info.componentStack);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh bg-[#FAFAFA] dark:bg-[#0A0A0D] text-neutral-900 dark:text-neutral-50 flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#121217] border border-neutral-200 dark:border-neutral-800 p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-rose-600 dark:text-rose-400">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <h1 className="font-display font-bold text-base">Something went wrong</h1>
            </div>
            <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full h-10 rounded-xl bg-[#0066FF] hover:bg-[#0055D6] text-white text-xs font-semibold flex items-center justify-center gap-2"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Reload Cache</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
