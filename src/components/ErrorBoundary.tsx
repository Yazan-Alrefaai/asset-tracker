import { Copy, RotateCw, TriangleAlert } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useT } from '../i18n';
import { APP_VERSION } from '../lib/version';
import { toast } from '../state/store';
import { Button } from './ui';

/** Text for a bug report: what failed, where, and which version. No personal data. */
export function crashDetails(error: Error, componentStack = ''): string {
  return [
    `Asset Tracker ${APP_VERSION}`,
    `${error.name}: ${error.message}`,
    error.stack?.split('\n').slice(1, 8).join('\n') ?? '',
    componentStack.trim().split('\n').slice(0, 6).join('\n'),
  ]
    .filter(Boolean)
    .join('\n');
}

function CrashScreen({ error, stack }: { error: Error; stack: string }) {
  const t = useT();
  return (
    <div role="alert" className="mx-auto mt-10 max-w-lg rounded-xl border border-neg/30 bg-surface p-6 text-center shadow-card">
      <TriangleAlert className="mx-auto h-8 w-8 text-neg" aria-hidden />
      <h1 className="mt-3 text-lg font-semibold text-ink">{t.common.crashTitle}</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">{t.common.crashBody}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button variant="primary" icon={<RotateCw className="h-4 w-4" />} onClick={() => window.location.reload()}>
          {t.common.reload}
        </Button>
        <Button
          icon={<Copy className="h-4 w-4" />}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(crashDetails(error, stack));
              toast(t.common.copied);
            } catch {
              toast(t.common.somethingWrong, 'error');
            }
          }}
        >
          {t.common.copyDetails}
        </Button>
      </div>
    </div>
  );
}

/**
 * Shows a calm "this page hit a problem" screen instead of a blank window when a page fails to draw.
 * Give it a `key` per page so moving to another page starts fresh.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; stack: string }> {
  state = { error: null as Error | null, stack: '' };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({ stack: info.componentStack ?? '' });
    console.error('Asset Tracker page error', error);
  }

  render() {
    return this.state.error ? <CrashScreen error={this.state.error} stack={this.state.stack} /> : this.props.children;
  }
}
