'use client';
import { useState, useTransition } from 'react';
import { sendBillOnWhatsApp } from '@/app/admin/growth-actions';

export function BillActions({ orderId, number, invoiceNo }: { orderId: string; number: number; invoiceNo: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <section className="panel noprint">
      <h2 style={{ fontSize: 20, margin: 0 }}>Bill {invoiceNo}</h2>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <a className="btn small" href={`/invoice/${number}`} target="_blank" rel="noopener noreferrer">Open bill</a>
        <button className="btn small solid" disabled={pending} onClick={() => start(async () => {
          const r = await sendBillOnWhatsApp(orderId);
          setMsg(r.ok ? { ok: true, text: 'Queued. It goes out within a minute.' } : { ok: false, text: r.error ?? 'Failed' });
        })}>{pending ? 'Sending…' : 'Send bill on WhatsApp'}</button>
      </div>
      {msg && <p className={msg.ok ? 'ok' : 'err'} role="status" style={{ margin: 0 }}>{msg.text}</p>}
    </section>
  );
}
