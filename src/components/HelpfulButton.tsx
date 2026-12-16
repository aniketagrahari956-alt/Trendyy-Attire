'use client';
import { useState, useTransition } from 'react';
import { voteHelpful } from '@/app/(shop)/actions';

export function HelpfulButton({ id, count, signedIn }: { id: string; count: number; signedIn: boolean }) {
  const [n, setN] = useState(count);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  if (!signedIn) return <span className="muted">Helpful ({n})</span>;
  return (
    <button className="link" disabled={done || pending} onClick={() => start(async () => { const r = await voteHelpful(id); if (r !== null) setN(r); setDone(true); })}>
      Helpful ({n})
    </button>
  );
}
