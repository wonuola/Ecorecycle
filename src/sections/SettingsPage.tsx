// ============================================================================
// OWNER CONTROLS — the numbers every rule in the system uses
// ============================================================================
import { useEffect, useState } from 'react';
import { db } from '@/services/database';
import { PageHeader, Card, Field, NumberInput, Choice, Button, Notice, useAsync } from '@/components/simple';

const GROUPS: { title: string; items: [string, string, string, string?][] }[] = [
  { title: 'Buying', items: [
    ['price_floor_per_kg', 'Lowest price buyers may pay', '₦'], ['price_ceiling_per_kg', 'Highest price buyers may pay', '₦'],
    ['weight_tolerance_pct', 'Allowed gap: field weight vs gate weight', '%', 'Above this the delivery is flagged and you are alerted'],
  ] },
  { title: 'Gate quality', items: [
    ['moisture_allowance_pct', 'Moisture accepted without deduction', '%', 'Payable kg is reduced for moisture above this'],
    ['moisture_max_pct', 'Flag deliveries wetter than', '%'], ['contamination_max_pct', 'Flag deliveries dirtier than', '%'],
  ] },
  { title: 'Batching', items: [['batch_target_kg', 'Batch size', 'kg', 'The lot that takes a batch to this weight completes it — lots are never split']] },
  { title: 'Production', items: [
    ['yield_good_pct', 'Rating A when yield is at least', '%'], ['yield_min_pct', 'Alert when yield is below', '%'],
    ['bag_tolerance_kg', 'Allowed gap: dryer reading vs bags', 'kg'],
  ] },
];

export function SettingsPage() {
  const { data, reload } = useAsync(() => db.getSettings(), []);
  const [f, setF] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: any; text: string } | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (data) setF(data); }, [data]);
  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const changed = Object.entries(f).filter(([k, v]) => data && String(data[k]) !== String(v));
      for (const [k, v] of changed) await db.updateSetting(k, v);
      setMsg({ tone: 'good', text: changed.length ? `Saved ${changed.length} change(s). They apply immediately.` : 'Nothing changed.' }); reload();
    } catch (e: any) { setMsg({ tone: 'bad', text: e.message }); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-5 max-w-3xl">
      <PageHeader title="Owner controls" subtitle="Only the owner can change these. Every change is kept in the audit trail." action={<Button busy={busy} onClick={save}>Save changes</Button>} />
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {GROUPS.map(g => (
        <Card key={g.title}>
          <h2 className="font-bold mb-3">{g.title}</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            {g.items.map(([k, label, unit, hint]) => <Field key={k} label={label} hint={hint}><NumberInput value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} suffix={unit} /></Field>)}
          </div>
        </Card>
      ))}
      <Card>
        <h2 className="font-bold mb-3">Line & alerts</h2>
        <div className="space-y-4">
          <Field label="Run one batch at a time on the line"><Choice value={f.one_batch_at_a_time || 'true'} onChange={v => setF({ ...f, one_batch_at_a_time: v })} options={[{ value: 'true', label: 'Yes (recommended)' }, { value: 'false', label: 'No' }]} /></Field>
          <Field label="E-mail alerts of this level and above"><Choice value={f.alert_email_min_severity || 'high'} onChange={v => setF({ ...f, alert_email_min_severity: v })} options={[{ value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'critical', label: 'Critical only' }]} /></Field>
        </div>
      </Card>
    </div>
  );
}
