// ============================================================================
// ALERTS — raised by the database rules (short weight, low yield, shared bank
// accounts, QC fails…). Serious ones are also e-mailed (notify-alert function).
// ============================================================================
import { useState } from 'react';
import { db } from '@/services/database';
import { useAuth } from '@/hooks/useAuth';
import { PageHeader, Card, Badge, Button, Empty, Modal, Field, TextInput, Notice, useAsync, dtm } from '@/components/simple';

const TONE: Record<string, any> = { critical: 'red', high: 'amber', medium: 'blue', low: 'gray' };

export function AlertsPage() {
  const { hasRole } = useAuth();
  const { data, reload } = useAsync(() => db.getAlerts(), []);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const [resolve, setResolve] = useState<any>(null);
  const list = (data || []).filter((a: any) => show === 'all' || !a.resolved);
  return (
    <div className="space-y-5">
      <PageHeader title="Alerts" subtitle="Things the system caught that someone should look at. High and critical alerts are also sent by e-mail." />
      <Card>
        <div className="flex gap-2 mb-4">{([['open', 'Open'], ['all', 'All']] as const).map(([k, l]) => <button key={k} onClick={() => setShow(k)} className={`px-4 h-10 rounded-lg text-sm font-semibold ${show === k ? 'bg-green-700 text-white' : 'bg-gray-100 text-gray-700'}`}>{l}</button>)}</div>
        {list.length === 0 ? <Empty>No open alerts.</Empty> : (
          <div className="space-y-2">
            {list.map((a: any) => (
              <div key={a.id} className={`border rounded-xl p-4 flex gap-3 ${a.resolved ? 'opacity-60' : ''}`} onMouseEnter={() => !a.read && db.markAlertRead(a.id)}>
                <div className="pt-0.5"><Badge tone={TONE[a.severity]}>{a.rawSeverity}</Badge></div>
                <div className="flex-1">
                  <p className="font-semibold">{a.title}</p>
                  <p className="text-sm text-gray-700">{a.message}</p>
                  <p className="text-xs text-gray-500 mt-1">{dtm(a.createdAt)}{a.resolved ? ` · resolved: ${a.resolvedNote}` : ''}</p>
                </div>
                {!a.resolved && hasRole(['owner', 'admin']) && <Button variant="secondary" className="h-9 self-start" onClick={() => setResolve(a)}>Resolve</Button>}
              </div>))}
          </div>
        )}
      </Card>
      {resolve && <Resolve alert={resolve} onClose={() => setResolve(null)} onSaved={() => { setResolve(null); reload(); }} />}
    </div>
  );
}

function Resolve({ alert, onClose, onSaved }: any) {
  const [note, setNote] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); try { if (!note) throw new Error('Write what was found or done'); await db.resolveAlert(alert.id, note); onSaved(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal open onClose={onClose} title="Resolve alert">
      <div className="space-y-4">
        <Notice>{alert.title} — {alert.message}</Notice>
        <Field label="What was found / done" required><TextInput value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Re-weighed: supplier scale faulty, vendor credited 80 kg" /></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={save}>Resolve</Button></div>
      </div>
    </Modal>
  );
}
