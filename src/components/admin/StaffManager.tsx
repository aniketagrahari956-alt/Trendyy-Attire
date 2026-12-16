'use client';
import { useState, useTransition } from 'react';
import { addStaff, setStaff } from '@/app/admin/actions';

const ROLES = ['owner', 'manager', 'packer', 'accountant'] as const;

export function StaffManager({ people }: { people: { user_id: string; role: string; active: boolean; label: string; me: boolean }[] }) {
  const [who, setWho] = useState('');
  const [role, setRole] = useState<string>('packer');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) => start(async () => { const r = await fn(); setMsg(r.ok ? { ok: true, text: 'Saved' } : { ok: false, text: r.error ?? 'Failed' }); });
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="table-wrap"><table className="table"><thead><tr><th>Person</th><th>Role</th><th>Status</th><th></th></tr></thead>
        <tbody>{people.map((p) => (
          <tr key={p.user_id}><td>{p.label}{p.me && ' (you)'}</td>
            <td><select className="input" defaultValue={p.role} disabled={pending} onChange={(e) => run(() => setStaff(p.user_id, e.target.value, p.active))}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></td>
            <td>{p.active ? 'Active' : 'Disabled'}</td>
            <td><button className="link small" disabled={pending} onClick={() => run(() => setStaff(p.user_id, p.role, !p.active))}>{p.active ? 'Disable' : 'Enable'}</button></td></tr>))}</tbody></table></div>
      <form className="toolbar" onSubmit={(e) => { e.preventDefault(); run(() => addStaff(who, role)); }}>
        <label className="field">Mobile (10 digits) or email<input value={who} onChange={(e) => setWho(e.target.value)} required /></label>
        <label className="field">Role<select value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
        <button className="btn small solid" disabled={pending}>Add staff member</button>
      </form>
      <p className="small muted">They must sign in to the shop once first. Removing access takes effect on their next page load.</p>
      {msg && <p className={msg.ok ? 'ok' : 'err'}>{msg.text}</p>}
    </div>
  );
}
