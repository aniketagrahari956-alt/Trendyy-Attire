'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { bookShipment, moveOrder, recordRefund, updateOrder } from '@/app/admin/actions';

type Props = {
  id: string; version: number; status: string; moves: { to: string; label: string }[]; role: string; hasAwb: boolean;
  note: string; shippingCost: number | null; flagged: boolean; total: number; refunded: number;
};

export function OrderActions(p: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [moveNote, setMoveNote] = useState('');
  const [note, setNote] = useState(p.note);
  const [cost, setCost] = useState(p.shippingCost !== null ? String(p.shippingCost / 100) : '');
  const [refund, setRefund] = useState('');
  const [refundNote, setRefundNote] = useState('');
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, ok: string) =>
    start(async () => { const r = await fn(); setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.error ?? 'Failed' }); if (r.ok) router.refresh(); });

  const manager = p.role === 'owner' || p.role === 'manager';
  return (
    <section className="panel noprint">
      <h2 style={{ fontSize: 20, margin: 0 }}>Actions</h2>
      {p.status === 'packed' && !p.hasAwb && (
        <button className="btn solid" disabled={pending} onClick={() => run(() => bookShipment(p.id), 'Courier booked. AWB saved; pickup requested.')}>Book courier (Shiprocket)</button>
      )}
      {p.moves.length > 0 && <>
        <label className="field">Note for the timeline (optional)<input value={moveNote} onChange={(e) => setMoveNote(e.target.value)} maxLength={500} /></label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {p.moves.map((m) => (
            <button key={m.to} className={`btn small${m.to === 'cancelled' ? ' danger' : ''}`} disabled={pending}
              onClick={() => {
                if (m.to === 'cancelled' && !confirm('Cancel this order? Stock goes back on sale. Refund the customer in Cashfree, then record it here.')) return;
                run(() => moveOrder(p.id, m.to, p.version, moveNote), `Moved to ${m.label.toLowerCase()}`);
              }}>{m.label}</button>
          ))}
        </div>
      </>}
      <button className="btn small" onClick={() => window.print()}>Print packing slip</button>
      <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
      <label className="field">Staff note<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} /></label>
      {manager && <label className="field">Courier cost (₹)<input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="e.g. 65" /><small>Filled in automatically when Shiprocket reports it. Used for profit.</small></label>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn small" disabled={pending} onClick={() => run(() => updateOrder(p.id, note, manager ? cost : '', false), 'Saved')}>Save note</button>
        {manager && p.flagged && <button className="btn small" disabled={pending} onClick={() => run(() => updateOrder(p.id, note, cost, true), 'Flag cleared')}>Mark issue resolved</button>}
      </div>
      {manager && p.total > p.refunded && ['cancelled', 'returned', 'return_requested', 'delivered', 'paid', 'packed'].includes(p.status) && <>
        <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
        <p className="small" style={{ margin: 0 }}><b>Record a refund</b> after you have refunded the payment in the Cashfree dashboard.</p>
        <div className="grid2">
          <label className="field">Amount (₹)<input inputMode="decimal" value={refund} onChange={(e) => setRefund(e.target.value)} /></label>
          <label className="field">Reason<input value={refundNote} onChange={(e) => setRefundNote(e.target.value)} maxLength={500} /></label>
        </div>
        <button className="btn small" disabled={pending || !refund} onClick={() => run(() => recordRefund(p.id, refund, refundNote), 'Refund recorded')}>Record refund</button>
      </>}
      {msg && <p className={msg.ok ? 'ok' : 'err'} role="status">{msg.text}</p>}
    </section>
  );
}
