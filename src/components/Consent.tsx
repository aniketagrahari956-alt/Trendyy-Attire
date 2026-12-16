'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';

declare global { interface Window { gtag?: (...a: unknown[]) => void } }

// DPDP-friendly: analytics stay off until the shopper says yes. Essential cookies (login, bag) are always on.
export function Consent({ enabled }: { enabled: boolean }) {
  const [dismissed, setDismissed] = useState(false);
  // Keep a copy of the choice in a cookie so the server can respect it too (e.g. before recording browsing).
  useEffect(() => {
    try {
      const v = localStorage.getItem('ta-consent');
      if (v && !document.cookie.includes(`ta_consent=${v}`)) document.cookie = `ta_consent=${v}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
    } catch { /* ignore */ }
  }, [dismissed]);
  const undecided = useSyncExternalStore(
    () => () => {},
    () => { try { return !localStorage.getItem('ta-consent'); } catch { return false; } },
    () => false, // server render: never show (avoids a flash and hydration mismatch)
  );
  if (dismissed || !undecided) return null;
  const choose = (yes: boolean) => {
    try { localStorage.setItem('ta-consent', yes ? 'yes' : 'no'); } catch { /* ignore */ }
    if (yes && enabled) window.gtag?.('consent', 'update', { analytics_storage: 'granted' });
    setDismissed(true);
  };
  return (
    <div role="dialog" aria-label="Cookie choice" style={{ position: 'fixed', insetInline: 16, bottom: 16, zIndex: 50, maxWidth: 520, margin: '0 auto', background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 16, padding: 18, boxShadow: '0 10px 40px rgba(0,0,0,.08)', display: 'grid', gap: 12 }}>
      <p style={{ margin: 0, fontSize: 14 }}>We use essential cookies to keep you signed in and remember your bag. May we also use analytics and personalisation cookies to understand what you like and suggest better picks? See our <a className="link" href="/privacy">Privacy Policy</a>.</p>
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn solid small" onClick={() => choose(true)}>Allow</button>
        <button className="btn small" onClick={() => choose(false)}>Only essential</button>
      </div>
    </div>
  );
}
