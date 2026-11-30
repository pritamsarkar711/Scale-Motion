import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Card } from './ui';

interface Props {
  children: ReactNode;
  /** Changing this (usually the route path) clears the error state. */
  resetKey?: string;
}

interface State {
  error: Error | null;
}

/**
 * Last line of defence: an unexpected render error should show a way out
 * instead of blanking the whole studio.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled render error', error, info.componentStack);
  }

  componentDidUpdate(previous: Props): void {
    if (previous.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  private goHome = (): void => {
    this.setState({ error: null });
    window.location.hash = '#/app';
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ minHeight: '100%', display: 'grid', placeItems: 'center', padding: 24, background: 'var(--paper)' }}>
        <Card style={{ width: '100%', maxWidth: 460 }}>
          <div className="card-body col" style={{ gap: 12 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>Something went wrong</h2>
            <p className="small muted" style={{ margin: 0 }}>
              This screen hit an unexpected error. Your files and settings are safe.
            </p>
            <pre
              className="tiny"
              style={{
                margin: 0,
                padding: 10,
                background: 'var(--surface-2)',
                border: '1px solid var(--line)',
                borderRadius: 3,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                maxHeight: 140,
                overflow: 'auto',
              }}
            >
              {this.state.error.message || 'Unknown error'}
            </pre>
            <div className="row wrap" style={{ gap: 8 }}>
              <Button icon="home" onClick={this.goHome}>
                Back to overview
              </Button>
              <Button variant="quiet" icon="refresh" onClick={() => window.location.reload()}>
                Reload studio
              </Button>
            </div>
          </div>
        </Card>
      </div>
    );
  }
}
