// ============================================================================
// RECEIVING AT THE GATE — weigh every load again, independently
// ----------------------------------------------------------------------------
// Blind weighing: the gate officer does NOT see the weight the buyer paid for.
// After saving, the app shows the gap, flags it if it is over tolerance, and
// drops the lot into the open batch (the lot that crosses 5,000 kg closes it).
// ============================================================================
import { useState } from 'react';
import { db } from '@/services/database';
import { useAuth } from '@/hooks/useAuth';
import { PageHeader, Card, Stat, Field, TextInput, NumberInput, Button, Badge, Notice, Empty, Modal, Progress, useAsync, kg, pct, dt, dtm } from '@/components/simple';
import { Truck, Scale, CheckCircle2, AlertTriangle } from 'lucide-react';

export function ReceivingModule() {
  const { user } = useAuth();
  const { data, reload } = useAsync(async () => {
    const [lots, grns, batches] = await Promise.all([db.getLots(), db.getGRNs(), db.getBatches()]);
    return { lots, grns, batches };
  });
  const [lot, setLot] = useState<any>(null);
  const [result, setResult] = useState<any>(null);
  const waiting = (data?.lots || []).filter((l: any) => l.status === 'in_transit' || l.status === 'pending');
  const filling = (data?.batches || []).find((b: any) => b.status === 'filling');
  const showPaidWeight = user?.role === 'owner';

  return (
    <div className="space-y-5">
      <PageHeader title="Receive at the gate" subtitle="Weigh every truck in and out. Do not use the supplier's or buyer's weight." />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Stat label="Trucks expected" value={waiting.length} />
        <Stat label="Received today" value={(data?.grns || []).filter((g: any) => g.receiptDate === new Date().toISOString().slice(0, 10)).length} />
        <Card className="p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Batch now filling</p>
          {filling ? <>
            <p className="text-lg font-bold mt-1">{filling.batchNumber} · {kg(filling.inputKg)} <span className="text-gray-400 font-normal">/ {kg(filling.targetKg)}</span></p>
            <div className="mt-2"><Progress value={filling.fillPct} /></div>
            <p className="text-xs text-gray-500 mt-1">{filling.lotCount} lots. Closes on the lot that takes it past {kg(filling.targetKg)}.</p>
          </> : <p className="text-sm text-gray-500 mt-2">None — the next delivery starts a new batch.</p>}
        </Card>
      </div>

      <Card>
        <h2 className="font-bold text-lg mb-3 flex items-center gap-2"><Truck className="w-5 h-5 text-green-700" />Expected at the gate</h2>
        {waiting.length === 0 ? <Empty>No purchases are on the way.</Empty> : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {waiting.map((l: any) => (
              <div key={l.id} className="border rounded-xl p-4 flex flex-col gap-2">
                <div className="flex items-start justify-between"><span className="font-bold">{l.lotNumber}</span><Badge tone={l.sortStatus === 'sorted' ? 'blue' : 'gray'}>{l.sortStatus === 'sorted' ? 'Sorted' : 'Unsorted'}</Badge></div>
                <div className="text-sm text-gray-700">{l.vendorName}</div>
                <div className="text-xs text-gray-500">Bought by {l.buyerName || '—'} · {dt(l.purchaseDate)}{showPaidWeight ? ` · paid for ${kg(l.fieldWeightKg)}` : ''}</div>
                <Button className="mt-1" onClick={() => { setLot(l); setResult(null); }}><Scale className="w-4 h-4" />Weigh in</Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <h2 className="font-bold text-lg mb-3">Recent receipts</h2>
        {(data?.grns || []).length === 0 ? <Empty>No goods received yet.</Empty> : (
          <div className="overflow-x-auto -mx-4 sm:mx-0">
            <table className="w-full text-sm min-w-[760px]">
              <thead><tr className="text-left text-gray-500 border-b"><th className="py-2 px-2">GRN</th><th className="px-2">Lot</th><th className="px-2">Supplier</th><th className="px-2 text-right">Net weight</th><th className="px-2 text-right">Moisture</th><th className="px-2 text-right">Gap vs paid</th><th className="px-2">Batch</th><th className="px-2">Truck</th></tr></thead>
              <tbody>{(data?.grns || []).slice(0, 30).map((g: any) => (
                <tr key={g.id} className="border-b last:border-0">
                  <td className="py-2.5 px-2"><div className="font-semibold">{g.grnNumber}</div><div className="text-xs text-gray-500">{dtm(g.createdAt)}</div></td>
                  <td className="px-2">{g.lotNumber}</td><td className="px-2">{g.vendorName}</td>
                  <td className="px-2 text-right font-semibold">{kg(g.netWeight)}</td><td className="px-2 text-right">{pct(g.moistureContent)}</td>
                  <td className="px-2 text-right">{g.variancePct == null ? '—' : <Badge tone={g.qcStatus === 'flagged' ? 'red' : 'green'}>{g.variancePct > 0 ? 'short ' : 'over '}{pct(Math.abs(g.variancePct))}</Badge>}</td>
                  <td className="px-2">{g.batchNumber || '—'}</td><td className="px-2 text-gray-500">{g.vehicleNumber}</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {lot && <WeighIn lot={lot} result={result} onClose={() => { setLot(null); setResult(null); }} onSaved={(r: any) => { setResult(r); reload(); }} />}
    </div>
  );
}

function WeighIn({ lot, result, onClose, onSaved }: any) {
  const [f, setF] = useState<any>({ grossKg: '', tareKg: '', sampleWetKg: '', sampleDryKg: '', contaminationPct: '', vehicleNumber: '', driverName: '', driverPhone: '', storageLocation: '', notes: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const net = (Number(f.grossKg) || 0) - (Number(f.tareKg) || 0);
  const moist = Number(f.sampleWetKg) > 0 && Number(f.sampleDryKg) > 0 ? (100 * (Number(f.sampleWetKg) - Number(f.sampleDryKg)) / Number(f.sampleWetKg)) : null;
  const save = async () => {
    setError(''); setBusy(true);
    try { onSaved(await db.receiveLot({ lotId: lot.id, ...f })); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  if (result) {
    const flagged = (result.flags || []).length > 0;
    return (
      <Modal open onClose={onClose} title={`Received — ${result.lot_number}`}>
        <div className="space-y-4">
          <div className={`rounded-xl p-4 flex gap-3 ${flagged ? 'bg-red-50' : 'bg-green-50'}`}>
            {flagged ? <AlertTriangle className="w-7 h-7 text-red-600 shrink-0" /> : <CheckCircle2 className="w-7 h-7 text-green-700 shrink-0" />}
            <div>
              <p className="font-bold">{result.grn_number} saved · {kg(result.net_kg)} net</p>
              {flagged ? <ul className="text-sm text-red-800 list-disc ml-4 mt-1">{result.flags.map((x: string) => <li key={x}>{x}</li>)}</ul>
                : <p className="text-sm text-green-800">Weight matches what was paid for (gap {pct(result.variance_pct)}).</p>}
              {flagged && <p className="text-xs text-red-700 mt-2">The owner has been alerted. Keep the load aside until it is checked.</p>}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 text-center">
            <Stat label="Moisture" value={pct(result.moisture_pct)} /><Stat label="Payable weight" value={kg(result.payable_kg)} /><Stat label="Gap" value={pct(result.variance_pct)} tone={flagged ? 'bad' : 'good'} />
          </div>
          <Card className="bg-gray-50">
            <p className="text-sm font-semibold">Added to batch {result.batch_number}</p>
            <div className="my-2"><Progress value={100 * result.batch_input_kg / result.batch_target_kg} /></div>
            <p className="text-sm text-gray-600">{kg(result.batch_input_kg)} of {kg(result.batch_target_kg)}{result.batch_complete ? ' — batch is now COMPLETE and ready for sorting/production.' : ''}</p>
          </Card>
          <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title={`Weigh in ${lot.lotNumber}`}>
      <div className="space-y-4">
        <Notice>{lot.vendorName} · {lot.sortStatus === 'sorted' ? 'Sorted' : 'Unsorted'} · bought by {lot.buyerName || '—'}. Weigh the truck full, then empty after offloading.</Notice>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Truck FULL" required><NumberInput value={f.grossKg} onChange={e => set('grossKg', e.target.value)} suffix="kg" /></Field>
          <Field label="Truck EMPTY" required><NumberInput value={f.tareKg} onChange={e => set('tareKg', e.target.value)} suffix="kg" /></Field>
        </div>
        <div className="rounded-lg bg-gray-50 px-4 py-3 flex justify-between"><span className="text-gray-600">Material weight (full − empty)</span><b className={net > 0 ? '' : 'text-gray-400'}>{net > 0 ? kg(net) : '—'}</b></div>
        <p className="text-sm font-semibold text-gray-700 pt-1">Quality sample (take a handful, weigh, dry in the sun, weigh again)</p>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Sample wet"><NumberInput value={f.sampleWetKg} onChange={e => set('sampleWetKg', e.target.value)} suffix="kg" /></Field>
          <Field label="Sample dry"><NumberInput value={f.sampleDryKg} onChange={e => set('sampleDryKg', e.target.value)} suffix="kg" /></Field>
          <Field label="Dirt / non-PET"><NumberInput value={f.contaminationPct} onChange={e => set('contaminationPct', e.target.value)} suffix="%" /></Field>
        </div>
        {moist != null && <p className="text-sm text-gray-600 -mt-2">Moisture: <b>{pct(moist)}</b></p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Truck number"><TextInput value={f.vehicleNumber} onChange={e => set('vehicleNumber', e.target.value)} /></Field>
          <Field label="Driver name"><TextInput value={f.driverName} onChange={e => set('driverName', e.target.value)} /></Field>
          <Field label="Driver phone"><TextInput value={f.driverPhone} onChange={e => set('driverPhone', e.target.value)} inputMode="tel" /></Field>
          <Field label="Where offloaded"><TextInput value={f.storageLocation} onChange={e => set('storageLocation', e.target.value)} placeholder="e.g. Yard bay A" /></Field>
        </div>
        <Field label="Notes"><TextInput value={f.notes} onChange={e => set('notes', e.target.value)} /></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={save} disabled={!(net > 0)}>Save receipt</Button></div>
      </div>
    </Modal>
  );
}
