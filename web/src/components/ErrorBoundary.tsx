import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/** Catches a render error anywhere below it and offers a reload instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode; inline?: boolean }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Weekend Bell render error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className={this.props.inline ? 'card empty' : 'page'} role="alert">
        <div className="empty">
          <p className="empty-title">Something went wrong on this page.</p>
          <p className="muted small">Your bets and test money are safe on Stellar testnet.</p>
          <p>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              Reload
            </button>{' '}
            <a className="btn btn-ghost" href="#/" onClick={() => this.setState({ error: null })}>
              Home
            </a>
          </p>
        </div>
      </div>
    );
  }
}
