import React from 'react';
import ReactDOM from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles/app.css';
import { App } from './App';

interface ErrorBoundaryState {
  error: Error | null;
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override render() {
    if (this.state.error) {
      return (
        <div
          style={{
            height: '100%',
            display: 'grid',
            placeItems: 'center',
            padding: 24,
            background: 'var(--bg)',
            color: 'var(--ink)',
          }}
        >
          <div
            style={{
              maxWidth: 420,
              width: '100%',
              padding: 20,
              borderRadius: 12,
              background: 'var(--surface)',
              border: '1px solid var(--line)',
              boxShadow: 'var(--shadow-md)',
              textAlign: 'center',
            }}
          >
            <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>伴学导图渲染遇到异常</h2>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--ink-2)', wordBreak: 'break-word' }}>
              {this.state.error.message || '未知界面错误'}
            </p>
            <button
              type="button"
              className="btn pri"
              onClick={() => window.location.reload()}
            >
              重新加载导图
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
