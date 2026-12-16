import 'server-only';
import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';

export type StaffRole = 'owner' | 'manager' | 'packer' | 'accountant';

// getUser() asks Supabase to verify the session (safer than trusting the cookie alone).
export async function getUser() {
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  return data.user ?? null;
}

export async function requireUser(next: string) {
  const user = await getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return user;
}

// Staff must be signed in, on the staff list, and past two-step login (aal2).
// The database checks the same three things again on every query, so this is a convenience, not the lock.
export async function getStaff() {
  const sb = await supabaseServer();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return { user: null, role: null as StaffRole | null, aal2: false };
  const [{ data: aal }, { data: role }] = await Promise.all([
    sb.auth.mfa.getAuthenticatorAssuranceLevel(),
    sb.rpc('my_staff_role'),
  ]);
  return { user: u.user, role: (role as StaffRole | null) ?? null, aal2: aal?.currentLevel === 'aal2' };
}

export async function requireStaff(roles?: StaffRole[]) {
  const s = await getStaff();
  if (!s.user) redirect('/login?next=/admin');
  if (!s.role) redirect('/');
  if (!s.aal2) redirect('/admin/mfa');
  if (roles && !roles.includes(s.role)) redirect('/admin?denied=1');
  return s as { user: NonNullable<typeof s.user>; role: StaffRole; aal2: true };
}

// For server actions: same checks, but throws instead of redirecting.
export async function assertStaff(roles: StaffRole[]) {
  const s = await getStaff();
  if (!s.user || !s.role || !s.aal2 || !roles.includes(s.role)) throw new Error('Not allowed');
  return s as { user: NonNullable<typeof s.user>; role: StaffRole; aal2: true };
}
