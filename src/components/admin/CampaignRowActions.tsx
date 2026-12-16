'use client';
import { useTransition, useState } from 'react';
import { useRouter } from 'next/navigation';
import { deleteCampaign, previewCampaign, setCampaignActive } from '@/app/admin/growth-actions';

export function CampaignRowActions({ id, active, ended }: { id: string; active: boolean; ended: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => start(async () => {
    const r = await fn(); setErr(r.ok ? null : r.error ?? 'Failed'); if (r.ok) { after?.(); router.refresh(); }
  });
  return (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
      <button className="link small" disabled={pending} onClick={() => run(() => previewCampaign(id), () => window.open('/', '_blank'))}>Preview</button>
      {!ended && <button className="link small" disabled={pending} onClick={() => run(() => setCampaignActive(id, !active))}>{active ? 'Unschedule' : 'Schedule'}</button>}
      <button className="link small" style={{ color: 'var(--bad)' }} disabled={pending}
        onClick={() => { if (confirm('Delete this theme? This cannot be undone.')) run(() => deleteCampaign(id)); }}>Delete</button>
      {err && <span className="err small">{err}</span>}
    </div>
  );
}
