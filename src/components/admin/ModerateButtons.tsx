'use client';
import { useTransition } from 'react';
import { moderate } from '@/app/admin/actions';
export function ModerateButtons({ id, status }: { id: string; status: string }) {
  const [pending, start] = useTransition();
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      {status !== 'published' && <button className="btn small solid" disabled={pending} onClick={() => start(async () => { await moderate(id, 'published'); })}>Approve</button>}
      {status !== 'rejected' && <button className="btn small danger" disabled={pending} onClick={() => start(async () => { await moderate(id, 'rejected'); })}>Reject</button>}
    </div>
  );
}
