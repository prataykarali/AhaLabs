import React from 'react';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error?.message || 'Unexpected workspace error.' };
  }

  componentDidCatch(error: Error) {
    console.error('Owlet Studio ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[var(--bg-canvas)] text-[var(--text-ink)]">
          <div className="pixar-card max-w-md w-full rounded-3xl p-8 text-center space-y-4">
            <h1 className="font-display text-2xl font-bold">Workspace Paused</h1>
            <p className="text-sm text-[var(--text-muted)] leading-relaxed">{this.state.errorMessage}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-xl bg-[var(--accent-gold)] text-[#070B14] font-bold text-sm hover:brightness-105"
            >
              Reload Studio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
