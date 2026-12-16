'use client';
import { useTransition } from 'react';
import { setQty } from '@/app/(shop)/actions';

export function QtyControl({ variantId, qty }: { variantId: string; qty: number }) {
  const [pending, start] = useTransition();
  const set = (n: number) => start(() => setQty(variantId, n));
  return (
    <div style={{ display: 'grid', gap: 6, justifyItems: 'end' }}>
      <div className="qty" aria-busy={pending}>
        <button aria-label="One less" onClick={() => set(qty - 1)} disabled={pending}>−</button>
        <span style={{ minWidth: 24, textAlign: 'center' }} aria-live="polite">{qty}</span>
        <button aria-label="One more" onClick={() => set(qty + 1)} disabled={pending || qty >= 10}>+</button>
      </div>
      <button className="link small" onClick={() => set(0)} disabled={pending}>Remove</button>
    </div>
  );
}
