// ============================================================================
// SIGN IN — e-mail + password; forgot password; set password from invite link
// ============================================================================
import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { db } from '@/services/database';
import { DEMO } from '@/services/supabase';
import { Recycle, Eye, EyeOff } from 'lucide-react';
import { Button, Field, TextInput, Notice } from '@/components/simple';
import { RecyclingScene } from '@/components/RecyclingScene';

function Shell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-br from-[#0B4D2A] via-[#0B7A34] to-[#0B4D2A] flex items-center justify-center p-4">
      <RecyclingScene className="absolute inset-0 pointer-events-none [&>canvas]:w-full [&>canvas]:h-full" />
      <div className="relative z-10 w-full max-w-md">
        <div className="flex justify-center mb-6">
          <div className="w-16 h-16 bg-white rounded-2xl flex items-center justify-center shadow-lg"><Recycle className="w-9 h-9 text-[#0B7A34]" /></div>
        </div>
        <div className="bg-white/95 backdrop-blur rounded-2xl shadow-2xl p-6">
          <h1 className="text-2xl font-bold text-center text-gray-900">{title}</h1>
          <p className="text-center text-gray-500 mb-5 mt-1 text-sm">{subtitle}</p>
          {children}
        </div>
        <p className="text-center text-xs text-green-100 mt-4">Bamboo Trybe Limited · EcoRec Factory System · Authorised staff only</p>
      </div>
    </div>
  );
}

// Field renders a <label>, and a button inside a label gets its real clicks
// double-fired by label activation — so the password field is a div, not a label.
function PasswordField({ label, hint, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const [show, setShow] = useState(false);
  const id = useState(() => `pw-${Math.random().toString(36).slice(2)}`)[0];
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-gray-700 mb-1">{label}</label>
      <div className="relative">
        <TextInput id={id} {...props} type={show ? 'text' : 'password'} className="pr-12" />
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-gray-400 hover:text-gray-700">
          {show ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
        </button>
      </div>
      {hint && <span className="block text-xs text-gray-500 mt-1">{hint}</span>}
    </div>
  );
}

export function SetPasswordPage() {
  const { passwordMode, finishPasswordSetup, user } = useAuth();
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (pw.length < 8) return setError('Use at least 8 characters.');
    if (pw !== pw2) return setError('The two passwords do not match.');
    setBusy(true);
    try { await finishPasswordSetup(pw); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Shell title={passwordMode === 'invite' ? 'Welcome — set your password' : 'Choose a new password'} subtitle={user ? `Signed in as ${user.email}` : 'Your e-mail address has been verified'}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Notice tone="bad">{error}</Notice>}
        <PasswordField label="New password" hint="At least 8 characters" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" autoFocus />
        <PasswordField label="Type it again" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" />
        <Button type="submit" busy={busy} className="w-full h-12">Save password and continue</Button>
      </form>
    </Shell>
  );
}

export function LoginPage() {
  const { login, passwordMode } = useAuth();
  const [mode, setMode] = useState<'signin' | 'forgot'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState(passwordMode ? 'Open the link from your e-mail on this device to continue.' : '');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setInfo('');
    if (!email) return setError('Enter your e-mail address.');
    setBusy(true);
    try {
      if (mode === 'forgot') {
        await db.sendPasswordReset(email);
        setInfo('If that e-mail belongs to a staff account, a reset link is on its way. Check your inbox (and spam).');
        setMode('signin');
      } else {
        if (!password) { setError('Enter your password.'); return; }
        await login({ email, password });
      }
    } catch (err: any) {
      setError(err?.message || 'Could not sign in.');
    } finally { setBusy(false); }
  };

  return (
    <Shell title="EcoRec Factory" subtitle={mode === 'forgot' ? 'We will e-mail you a link to set a new password' : 'Sign in with your work e-mail'}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Notice tone="bad">{error}</Notice>}
        {info && <Notice tone="good">{info}</Notice>}
        <Field label="E-mail"><TextInput type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" placeholder="you@company.com" autoFocus /></Field>
        {mode === 'signin' && <PasswordField label="Password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />}
        <Button type="submit" busy={busy} className="w-full h-12">{mode === 'forgot' ? 'Send reset link' : 'Sign in'}</Button>
        <button type="button" className="w-full text-sm text-green-800 font-semibold" onClick={() => { setMode(mode === 'signin' ? 'forgot' : 'signin'); setError(''); }}>
          {mode === 'signin' ? 'Forgot password?' : 'Back to sign in'}
        </button>
        {DEMO && mode === 'signin' && (
          <Notice tone="info">
            <b>Demo mode.</b> Try <code>owner@ecorecycle.com</code> / <code>owner123</code>, or procurement, warehouse, sorting, production, finance (password = role + 123; procurement uses <code>procure123</code>).
          </Notice>
        )}
      </form>
    </Shell>
  );
}
