// ============================================================================
// SIMPLE UI KIT — big, plain, phone-friendly controls for factory screens
// ============================================================================
import React from 'react';
import { cn } from '@/lib/utils';
import { Loader2 } from 'lucide-react';

export const kg = (n?: number | null) => (n == null || isNaN(Number(n)) ? '—' : `${Number(n).toLocaleString('en-NG', { maximumFractionDigits: 1 })} kg`);
export const naira = (n?: number | null) => (n == null || isNaN(Number(n)) ? '—' : `₦${Number(n).toLocaleString('en-NG', { maximumFractionDigits: 0 })}`);
export const pct = (n?: number | null) => (n == null || isNaN(Number(n)) ? '—' : `${Number(n).toLocaleString('en-NG', { maximumFractionDigits: 1 })}%`);
export const dt = (s?: string | null) => (s ? new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const dtm = (s?: string | null) => (s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
        {subtitle && <p className="text-gray-500 mt-1">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('bg-white rounded-xl border border-gray-200 p-4 sm:p-5', className)}>{children}</div>;
}

export function Stat({ label, value, hint, tone = 'default', icon: Icon }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'default' | 'good' | 'warn' | 'bad'; icon?: React.ElementType }) {
  const t = { default: 'text-gray-900', good: 'text-green-700', warn: 'text-amber-600', bad: 'text-red-600' }[tone];
  const chip = { default: 'bg-gray-100 text-gray-500', good: 'bg-green-100 text-green-700', warn: 'bg-amber-100 text-amber-600', bad: 'bg-red-100 text-red-600' }[tone];
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
        {Icon && <span className={cn('w-7 h-7 rounded-lg flex items-center justify-center shrink-0', chip)}><Icon className="w-4 h-4" /></span>}
      </div>
      <p className={cn('text-2xl font-bold mt-1', t)}>{value}</p>
      {hint && <p className="text-xs text-gray-500 mt-1">{hint}</p>}
    </Card>
  );
}

export function Field({ label, hint, children, required }: { label: string; hint?: string; children: React.ReactNode; required?: boolean }) {
  return (
    <label className="block">
      <span className="block text-sm font-semibold text-gray-700 mb-1">{label}{required && <span className="text-amber-500"> *</span>}</span>
      {children}
      {hint && <span className="block text-xs text-gray-500 mt-1">{hint}</span>}
    </label>
  );
}

const inputCls = 'w-full h-12 rounded-lg border border-gray-300 px-3 text-base focus:outline-none focus:ring-2 focus:ring-green-600 focus:border-green-600 bg-white';
export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) { return <input {...props} className={cn(inputCls, props.className)} />; }
export const NumberInput = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { suffix?: string }>(function NumberInput({ suffix, ...props }, ref) {
  return (
    <div className="relative">
      <input ref={ref} type="number" inputMode="decimal" step="any" {...props} className={cn(inputCls, suffix && 'pr-12', props.className)} />
      {suffix && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-semibold">{suffix}</span>}
    </div>
  );
});
export function Select({ children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(inputCls, props.className)}>{children}</select>;
}
export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={2} {...props} className={cn('w-full rounded-lg border border-gray-300 px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-green-600', props.className)} />;
}

// Big tap-to-choose buttons (instead of tiny dropdowns)
export function Choice<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; hint?: string }[] }) {
  return (
    <div className={cn('grid gap-2', options.length === 2 ? 'grid-cols-2' : options.length === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4')}>
      {options.map(o => (
        <button type="button" key={o.value} onClick={() => onChange(o.value)}
          className={cn('rounded-lg border-2 px-3 py-2.5 text-left transition-colors min-h-12',
            value === o.value ? 'border-green-600 bg-green-50 text-green-800' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300')}>
          <span className="block font-semibold text-sm">{o.label}</span>
          {o.hint && <span className="block text-xs text-gray-500 mt-0.5">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export function Button({ children, variant = 'primary', busy, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; busy?: boolean }) {
  const v = {
    primary: 'bg-green-700 hover:bg-green-800 text-white',
    secondary: 'bg-white border border-gray-300 hover:bg-gray-50 text-gray-800',
    danger: 'bg-red-600 hover:bg-red-700 text-white',
    ghost: 'text-gray-700 hover:bg-gray-100',
  }[variant];
  return (
    <button {...props} disabled={busy || props.disabled}
      className={cn('inline-flex items-center justify-center gap-2 rounded-lg px-4 h-11 font-semibold text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed', v, className)}>
      {busy && <Loader2 className="w-4 h-4 animate-spin" />}{children}
    </button>
  );
}

export function Badge({ children, tone = 'gray' }: { children: React.ReactNode; tone?: 'gray' | 'green' | 'amber' | 'red' | 'blue' | 'purple' }) {
  const t = { gray: 'bg-gray-100 text-gray-700', green: 'bg-green-100 text-green-800', amber: 'bg-amber-100 text-amber-800', red: 'bg-red-100 text-red-700', blue: 'bg-blue-100 text-blue-700', purple: 'bg-purple-100 text-purple-700' }[tone];
  return <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', t)}>{children}</span>;
}

export function Progress({ value, tone = 'green' }: { value: number; tone?: 'green' | 'amber' }) {
  return (
    <div className="h-3 w-full rounded-full bg-gray-100 overflow-hidden">
      <div className={cn('h-full rounded-full transition-all', tone === 'green' ? 'bg-green-600' : 'bg-amber-500')} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'good' | 'warn' | 'bad'; children: React.ReactNode }) {
  const t = { info: 'bg-blue-50 border-blue-200 text-blue-900', good: 'bg-green-50 border-green-200 text-green-900', warn: 'bg-amber-50 border-amber-200 text-amber-900', bad: 'bg-red-50 border-red-200 text-red-900' }[tone];
  return <div className={cn('rounded-lg border px-4 py-3 text-sm', t)}>{children}</div>;
}

export function Empty({ children, icon: Icon }: { children: React.ReactNode; icon?: React.ElementType }) {
  return (
    <div className="text-center text-gray-500 py-10 text-sm">
      {Icon && <Icon className="w-8 h-8 mx-auto mb-2 text-gray-300" />}
      {children}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  React.useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className={cn('bg-white w-full rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-auto', wide ? 'sm:max-w-3xl' : 'sm:max-w-xl')} onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 bg-white border-b px-5 py-4 flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-2xl leading-none" aria-label="Close">×</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function useAsync<T>(fn: () => Promise<T>, deps: React.DependencyList = []) {
  const [data, setData] = React.useState<T | null>(null);
  const [loading, setLoading] = React.useState(true);
  const reload = React.useCallback(async () => {
    setLoading(true);
    try { setData(await fn()); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  React.useEffect(() => { reload(); }, [reload]);
  return { data, loading, reload, setData };
}

// Run an action, show the database's own message on failure
export async function run<T>(fn: () => Promise<T>, onError: (msg: string) => void): Promise<T | undefined> {
  try { return await fn(); } catch (e: any) { onError(e?.message || 'Something went wrong'); return undefined; }
}
