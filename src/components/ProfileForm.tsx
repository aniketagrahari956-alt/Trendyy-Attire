'use client';
import { useActionState } from 'react';
import { saveProfile } from '@/app/(shop)/account/actions';

export function ProfileForm({ name, wa, mk, ps }: { name: string; wa: boolean; mk: boolean; ps: boolean }) {
  const [state, action, pending] = useActionState(saveProfile, { ok: false } as { ok: boolean; error?: string });
  return (
    <form action={action} style={{ display: 'grid', gap: 10 }}>
      <label className="field">Name<input name="full_name" defaultValue={name} maxLength={80} autoComplete="name" /></label>
      <label className="check"><input type="checkbox" name="whatsapp_opt_in" defaultChecked={wa} />Order updates on WhatsApp</label>
      <label className="check"><input type="checkbox" name="marketing_opt_in" defaultChecked={mk} />Offers, new drops and restock alerts on WhatsApp and email (stop anytime, or reply STOP)</label>
      <label className="check"><input type="checkbox" name="personalise_opt_in" defaultChecked={ps} />Suggest products based on what I browse here (switching this off deletes that history)</label>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><button className="btn small" disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
        {state.ok && <span className="ok">Saved</span>}{state.error && <span className="err">{state.error}</span>}</div>
    </form>
  );
}
