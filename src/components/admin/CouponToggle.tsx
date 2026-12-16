'use client';
import { useTransition } from 'react';
import { toggleCoupon } from '@/app/admin/actions';
export function CouponToggle({ id, active }: { id: string; active: boolean }) {
  const [pending, start] = useTransition();
  return <button className="link small" disabled={pending} onClick={() => start(async () => { await toggleCoupon(id, !active); })}>{active ? 'Switch off' : 'Switch on'}</button>;
}
