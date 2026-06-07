import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import ConsentScreen from './ConsentScreen';
import PairScreen from './PairScreen';
import HomeScreen from './HomeScreen';
import { loadConfig, saveConfig, clearConfig } from '../background/auth';
import { MSG } from '../shared/messages';
import type { AgentConfig, SyncStatus } from '../shared/types';

// Prod default; overridable at build time for local dev (VITE_CONNECT_SERVER_URL).
const DEFAULT_SERVER_URL = import.meta.env.VITE_CONNECT_SERVER_URL || 'https://api.restrobomb.com';

function App() {
  const [phase, setPhase] = useState<'loading' | 'consent' | 'pair' | 'home'>('loading');
  const [status, setStatus] = useState<SyncStatus>({ lastSyncedAt: null, lastResult: null });

  useEffect(() => {
    loadConfig().then((cfg) => setPhase(cfg ? 'home' : 'consent'));
    chrome.runtime.sendMessage({ type: MSG.STATUS_REQUEST }).then((r) => { if (r?.status) setStatus(r.status); }).catch(() => {});
  }, []);

  async function handlePaired(partial: Omit<AgentConfig, 'pairedAt'>) {
    await saveConfig({ ...partial, pairedAt: Date.now() });
    setPhase('home');
  }
  async function handleDisconnect() {
    await clearConfig();
    setPhase('consent');
  }

  if (phase === 'loading') return <div style={{ padding: 16 }}>…</div>;
  if (phase === 'consent') return <ConsentScreen onContinue={() => setPhase('pair')} onCancel={() => window.close()} />;
  if (phase === 'pair') return <PairScreen defaultServerUrl={DEFAULT_SERVER_URL} onPaired={handlePaired} />;
  return <HomeScreen status={status} onSyncNow={() => chrome.runtime.sendMessage({ type: MSG.SYNC_NOW })} onDisconnect={handleDisconnect} />;
}

createRoot(document.getElementById('root')!).render(<App />);
