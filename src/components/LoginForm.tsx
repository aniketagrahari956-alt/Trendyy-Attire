'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { Icon } from '@/components/icons';
import { publicEnv } from '@/lib/public-env';

// Phone OTP (SMS) and Google sign-in through Supabase Auth.
// Supabase limits OTP requests per number and per IP (Auth → Rate limits). If you later switch on CAPTCHA
// in Supabase, add the Turnstile widget here and pass its token as options.captchaToken, or sign-in will fail.
export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [waOptIn, setWaOptIn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const sb = supabaseBrowser();

  const google = async () => {
    setBusy(true); setErr('');
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${publicEnv.siteUrl}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    if (error) { setErr('Google sign-in is not available right now.'); setBusy(false); }
  };

  const sendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[6-9]\d{9}$/.test(phone)) { setErr('Enter a valid 10-digit mobile number.'); return; }
    setBusy(true); setErr('');
    const { error } = await sb.auth.signInWithOtp({ phone: `+91${phone}`, options: { channel: 'sms', data: { whatsapp_opt_in: waOptIn } } });
    setBusy(false);
    if (error) setErr(error.status === 429 ? 'Too many requests. Please wait a minute and try again.' : 'Could not send the code. Check the number and try again.');
    else setStep('otp');
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) { setErr('Enter the 6-digit code.'); return; }
    setBusy(true); setErr('');
    const { data, error } = await sb.auth.verifyOtp({ phone: `+91${phone}`, token: code, type: 'sms' });
    if (error || !data.user) { setBusy(false); setErr('That code is wrong or has expired.'); return; }
    if (waOptIn) await sb.from('profiles').update({ whatsapp_opt_in: true }).eq('id', data.user.id);
    router.replace(next);
    router.refresh();
  };

  if (step === 'otp') return (
    <form onSubmit={verify} style={{ display: 'grid', gap: 14 }}>
      <button type="button" className="link" style={{ justifySelf: 'start' }} onClick={() => { setStep('phone'); setCode(''); setErr(''); }}>← Change number</button>
      <label className="field">Enter the 6-digit code sent to +91 {phone}
        <input className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />
      </label>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="btn solid wide" disabled={busy}>{busy ? 'Checking…' : 'Verify and continue'}</button>
    </form>
  );

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <button className="gbtn" onClick={google} disabled={busy}><span style={{ width: 20, height: 20 }}><Icon name="google" /></span>Continue with Google</button>
      <div className="or">or use your mobile number</div>
      <form onSubmit={sendOtp} style={{ display: 'grid', gap: 14 }}>
        <label className="field">Mobile number
          <div className="phone"><span>+91</span><input inputMode="numeric" autoComplete="tel-national" maxLength={10} placeholder="10-digit mobile number" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} /></div>
        </label>
        <label className="check"><input type="checkbox" checked={waOptIn} onChange={(e) => setWaOptIn(e.target.checked)} />Send order updates on WhatsApp</label>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="btn solid wide" disabled={busy}>{busy ? 'Sending…' : 'Send OTP'}</button>
      </form>
    </div>
  );
}
