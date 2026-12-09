import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
import './responsive-fixes.css';

const CHUNK_RELOAD_KEY = 'lbsti_chunk_reload_at';

function triggerSingleReloadOnce() {
  try {
    const now = Date.now();
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
    if (last && now - last < 15000) {
      return;
    }
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    window.location.reload();
  } catch (e) {
    window.location.reload();
  }
}

function isChunkLoadMessage(msg) {
  const text = String(msg || '').toLowerCase();
  return (
    text.includes('chunkloaderror') ||
    text.includes('loading chunk') ||
    text.includes('failed to fetch dynamically imported module') ||
    text.includes('importing a module script failed') ||
    text.includes('error loading dynamically imported module')
  );
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    triggerSingleReloadOnce();
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (isChunkLoadMessage(event?.reason?.message || event?.reason)) {
      triggerSingleReloadOnce();
    }
  });

  window.addEventListener('error', (event) => {
    if (isChunkLoadMessage(event?.message || event?.error?.message)) {
      triggerSingleReloadOnce();
    }
  });
}

class RootErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('RootErrorBoundary caught fatal render error:', error, errorInfo);
  }

  handleClearCacheAndReload = async () => {
    try {
      sessionStorage.clear();
    } catch (e) {}
    try {
      localStorage.removeItem('lbstimn_active_tab');
      localStorage.removeItem('lbsti_cleared_notif_ids');
      localStorage.removeItem('lbsti_seen_admission_ids');
      localStorage.removeItem('lbsti_sidebar_groups_v1');
      localStorage.removeItem('lbsti_followup_lang');
    } catch (e) {}
    try {
      if ('caches' in window) {
        const names = await window.caches.keys();
        await Promise.all(names.map((name) => window.caches.delete(name)));
      }
    } catch (e) {}
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch (e) {}
    window.location.replace(`${window.location.pathname}?reload=${Date.now()}${window.location.hash || ''}`);
  };

  render() {
    if (this.state.error) {
      const msg = this.state.error?.message || String(this.state.error) || 'An unexpected error occurred.';
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            background: '#f1f5f9',
            fontFamily: 'Manrope, system-ui, -apple-system, sans-serif'
          }}
        >
          <div
            role="alert"
            style={{
              width: '100%',
              maxWidth: '520px',
              background: '#ffffff',
              borderRadius: '14px',
              border: '1px solid #e2e8f0',
              boxShadow: '0 10px 30px rgba(15, 23, 42, 0.08)',
              padding: '24px'
            }}
          >
            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#b91c1c', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              LBSTI Admin Portal
            </div>
            <h1 style={{ margin: '6px 0 8px', fontSize: '1.25rem', fontWeight: 800, color: '#0f172a' }}>
              Unable to render this page
            </h1>
            <p style={{ margin: '0 0 14px', fontSize: '0.9rem', color: '#475569', lineHeight: 1.5 }}>
              A client error interrupted rendering. Clearing cached UI state and reloading usually resolves stale bundle or session state issues.
            </p>
            <pre
              style={{
                margin: '0 0 18px',
                padding: '12px',
                borderRadius: '8px',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                fontSize: '0.82rem',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'
              }}
            >
              {msg}
            </pre>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={this.handleClearCacheAndReload}
                style={{
                  background: '#1e3a8a',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '8px',
                  padding: '10px 16px',
                  fontSize: '0.88rem',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Clear Cache &amp; Reload
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{
                  background: '#ffffff',
                  color: '#0f172a',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  padding: '10px 16px',
                  fontSize: '0.88rem',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Reload
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>
);
