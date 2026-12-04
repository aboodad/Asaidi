import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/500.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import '@fontsource/ibm-plex-sans-arabic/700.css';
import { App } from './app/App';
import { applyTheme, initialTheme } from './lib/theme';
import { queryClient } from './lib/queryClient';
import { cachedIdentity } from './auth/identityCache';
import { persistQueryCache, restoreQueryCache } from './lib/offline/persist';
import { configureOutbox, startSync } from './lib/offline/outbox';
import { initNativeShell, isNative } from './lib/native';
import './styles.css';

// Older Android WebViews (before Chrome 92) lack crypto.randomUUID.
if (typeof crypto !== 'undefined' && !('randomUUID' in crypto)) {
  (crypto as Crypto & { randomUUID: () => string }).randomUUID = () => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
  };
}

applyTheme(initialTheme()); // before first paint: no light flash in dark mode

async function boot() {
  // Last reads of this user come back from the device first, so the app opens without internet.
  await restoreQueryCache(queryClient, cachedIdentity()?.userId ?? null);
  persistQueryCache(queryClient, () => cachedIdentity()?.userId ?? null);
  configureOutbox(queryClient);
  startSync();

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

  void initNativeShell();
  // In the Android app the files are already on the device; the service worker is for the website only.
  if (import.meta.env.PROD && !isNative() && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }
}

void boot();
