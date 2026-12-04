// ============================================================================
// BATCHES — the backbone of quality and theft control
// ----------------------------------------------------------------------------
// A batch starts at 0 kg. Received lots are added whole. The lot that takes it
// to (or past) the owner's target — 5,000 kg by default — completes it. Every
// kilo is then traced: lots → sorting → machines → bags → rating.
// ============================================================================
import { useState } from 'react';
import { db } from '@/services/database';
import { useAuth } from '@/hooks/useAuth';
import { PageHeader, Card, Stat, Badge, Progress, Notice, Empty, Modal, Button, Field, TextInput, useAsync, kg, naira, pct, dt, dtm } from '@/components/simple';
import { printLabels } from '@/components/bagLabel';
import { Layers } from 'lucide-react';

export const STATUS: Record<string, { label: string; tone: any }> = {
  filling: { label: 'Filling', tone: 'amber' }, ready: { label: 'Complete — waiting', tone: 'blue' },
  in_production: { label: 'On the line', tone: 'purple' }, completed: { label: 'Finished', tone: 'green' },
  dispatched: { label: 'Dispatched', tone: 'gray' }, archived: { label: 'Archived', tone: 'gray' },
};
export const ratingTone = (r?: string | null) => (r === 'A' ? 'green' : r === 'B' ? 'blue' : r === 'C' ? 'amber' : r === 'D' ? 'red' : 'gray') as any;

export function BatchesModule() {
  const { hasPermission } = useAuth();
  const { data: batches, reload } = useAsync(() => db.getBatches(), []);
  const [open, setOpen] = useState<string | null>(null);
  const [closeEarly, setCloseEarly] = useState<any>(null);
  const list = batches || [];
  const filling = list.filter((b: any) => b.status === 'filling');
  const done = list.filter((b: any) => b.status === 'completed' && b.yieldPct != null);
  const avgYield = done.length ? done.reduce((s: number, b: any) => s + b.yieldPct, 0) / done.length : null;

  return (
    <div className="space-y-5">
      <PageHeader title="Batches" subtitle="Every batch is built from whole lots and tracked from purchase to bag." />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Filling now" value={filling.length} />
        <Stat label="Complete, waiting" value={list.filter((b: any) => b.status === 'ready').length} />
        <Stat label="On the line" value={list.filter((b: any) => b.status === 'in_production').map((b: any) => b.batchNumber).join(', ') || '—'} />
        <Stat label="Average yield (finished)" value={pct(avgYield)} tone={avgYield == null ? 'default' : avgYield >= 80 ? 'good' : avgYield >= 70 ? 'warn' : 'bad'} hint="Bagged dry flake ÷ material into production" />
      </div>

      {filling.map((b: any) => (
        <Card key={b.id} className="border-amber-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="text-xs font-semibold text-amber-700 uppercase">Filling</p><p className="text-xl font-bold">{b.batchNumber}</p></div>
            <div className="text-right"><p className="text-2xl font-bold">{kg(b.inputKg)}</p><p className="text-sm text-gray-500">of {kg(b.targetKg)} · {b.lotCount} lots</p></div>
          </div>
          <div className="my-3"><Progress value={b.fillPct} tone="amber" /></div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-gray-600">The next lot that takes this batch to {kg(b.targetKg)} or more completes it. Lots are never split.</p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setOpen(b.id)}>See lots</Button>
              {hasPermission('close_batch_early') && <Button variant="ghost" onClick={() => setCloseEarly(b)}>Close early…</Button>}
            </div>
          </div>
        </Card>
      ))}

      <Card>
        <h2 className="font-bold text-lg mb-3 flex items-center gap-2"><Layers className="w-5 h-5 text-green-700" />All batches</h2>
        {list.length === 0 ? <Empty>No batches yet. The first delivery received at the gate starts batch 1.</Empty> : (
          <div className="overflow-x-auto -mx-4 sm:mx-0">
            <table className="w-full text-sm min-w-[860px]">
              <thead><tr className="text-left text-gray-500 border-b">
                <th className="py-2 px-2">Batch</th><th className="px-2">Status</th><th className="px-2 text-right">Lots</th><th className="px-2 text-right">Received</th>
                <th className="px-2 text-right">Into production</th><th className="px-2 text-right">Bagged</th><th className="px-2 text-right">Yield</th><th className="px-2">Rating</th><th className="px-2">Opened</th><th></th>
              </tr></thead>
              <tbody>{list.map((b: any) => (
                <tr key={b.id} className="border-b last:border-0 hover:bg-gray-50 cursor-pointer" onClick={() => setOpen(b.id)}>
                  <td className="py-2.5 px-2 font-semibold">{b.batchNumber}</td>
                  <td className="px-2"><Badge tone={STATUS[b.status]?.tone}>{STATUS[b.status]?.label || b.status}</Badge></td>
                  <td className="px-2 text-right">{b.lotCount}</td><td className="px-2 text-right">{kg(b.inputKg)}</td>
                  <td className="px-2 text-right">{b.productionInputKg ? kg(b.productionInputKg) : '—'}</td>
                  <td className="px-2 text-right">{b.bagCount ? `${kg(b.baggedKg)} (${b.bagCount})` : '—'}</td>
                  <td className="px-2 text-right">{pct(b.yieldPct)}</td>
                  <td className="px-2">{b.rating ? <Badge tone={ratingTone(b.rating)}>{b.rating}</Badge> : '—'}</td>
                  <td className="px-2 text-gray-500">{dt(b.openedAt)}</td>
                  <td className="px-2 text-right text-green-700 font-semibold">Open ›</td>
                </tr>))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-gray-500 mt-3">Rating: A = yield at or above the owner's "good" level with no flagged lots · B = acceptable · C/D = below minimum, owner alerted to investigate.</p>
      </Card>

      {open && <BatchDetail id={open} onClose={() => setOpen(null)} />}
      {closeEarly && <CloseEarly batch={closeEarly} onClose={() => setCloseEarly(null)} onSaved={() => { setCloseEarly(null); reload(); }} />}
    </div>
  );
}

function CloseEarly({ batch, onClose, onSaved }: any) {
  const [reason, setReason] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); setError(''); try { await db.closeBatchFilling(batch.id, reason); onSaved(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal open onClose={onClose} title={`Close ${batch.batchNumber} early`}>
      <div className="space-y-4">
        <Notice tone="warn">The batch has {kg(batch.inputKg)} of {kg(batch.targetKg)}. Closing early makes it ready for production now. This is recorded with your name.</Notice>
        <Field label="Reason" required><TextInput value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Low supply this week, line idle" /></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={save}>Close batch</Button></div>
      </div>
    </Modal>
  );
}

export function BatchDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, reload } = useAsync(() => db.getBatchDetail(id), [id]);
  const { hasPermission } = useAuth();
  const [printErr, setPrintErr] = useState('');
  const print = async (bags: any[]) => {
    setPrintErr('');
    try { const labels = []; for (const g of bags) labels.push(await db.reprintBag(g.bagNumber)); await printLabels(labels); reload(); }
    catch (e: any) { setPrintErr(e.message); }
  };
  const b = data?.batch;
  return (
    <Modal open onClose={onClose} title={b ? `Batch ${b.batchNumber}` : 'Batch'} wide>
      {!b ? <Empty>Loading…</Empty> : (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2 items-center">
            <Badge tone={STATUS[b.status]?.tone}>{STATUS[b.status]?.label}</Badge>
            {b.rating && <Badge tone={ratingTone(b.rating)}>Rating {b.rating}</Badge>}
            <span className="text-sm text-gray-500">Opened {dt(b.openedAt)}{b.filledAt ? ` · complete ${dt(b.filledAt)}` : ''}{b.closedAt ? ` · closed ${dt(b.closedAt)} by ${b.closedByName}` : ''}</span>
          </div>

          <Reconciliation b={b} />

          <section>
            <h3 className="font-bold mb-2">1 · Purchase history ({data.lots.length} lots)</h3>
            <div className="overflow-x-auto"><table className="w-full text-sm min-w-[720px]"><thead><tr className="text-left text-gray-500 border-b">
              <th className="py-1.5">Lot</th><th>Supplier</th><th>Bought by</th><th>Type</th><th className="text-right">Paid for</th><th className="text-right">Gate</th><th className="text-right">Gap</th><th className="text-right">Moisture</th><th className="text-right">₦/kg</th></tr></thead>
              <tbody>{data.lots.map((l: any) => <tr key={l.id} className="border-b last:border-0">
                <td className="py-1.5 font-semibold">{l.lotNumber}<div className="text-xs text-gray-500 font-normal">{dt(l.purchaseDate)}</div></td><td>{l.vendorName}</td><td>{l.buyerName}</td>
                <td>{l.sortStatus === 'sorted' ? 'Sorted' : 'Unsorted'}</td><td className="text-right">{kg(l.fieldWeightKg)}</td><td className="text-right">{kg(l.receivedKg)}</td>
                <td className="text-right">{l.variancePct == null ? '—' : <Badge tone={l.qcStatus === 'flagged' ? 'red' : 'green'}>{pct(l.variancePct)}</Badge>}</td>
                <td className="text-right">{pct(l.moisturePct)}</td><td className="text-right">{naira(l.pricePerKg)}</td></tr>)}</tbody></table></div>
          </section>

          <section>
            <h3 className="font-bold mb-2">2 · Sorting in the yard</h3>
            {data.sorting.length === 0 ? <p className="text-sm text-gray-500">{b.unsortedLotsKg > 0 ? 'Not sorted yet.' : 'All lots were bought sorted.'}</p> :
              <table className="w-full text-sm"><thead><tr className="text-left text-gray-500 border-b"><th className="py-1.5">Date</th><th>Sorter</th><th className="text-right">Good PET</th><th className="text-right">Waste</th><th className="text-right">Wage</th></tr></thead>
                <tbody>{data.sorting.map((s: any) => <tr key={s.id} className="border-b last:border-0"><td className="py-1.5">{dt(s.date)}</td><td>{s.workerName}</td><td className="text-right">{kg(s.kgSorted)}</td><td className="text-right">{kg(s.wasteKg)}</td><td className="text-right">{naira(s.wageAmount)}</td></tr>)}</tbody></table>}
          </section>

          <section>
            <h3 className="font-bold mb-2">3 · Production line</h3>
            {data.stages.length === 0 ? <p className="text-sm text-gray-500">Not started.</p> :
              <table className="w-full text-sm"><thead><tr className="text-left text-gray-500 border-b"><th className="py-1.5">When</th><th>Stage</th><th>Machine</th><th>Operator</th><th className="text-right">In</th><th className="text-right">Out</th><th className="text-right">Moisture out</th><th>QC</th></tr></thead>
                <tbody>{data.stages.map((s: any) => <tr key={s.id} className="border-b last:border-0"><td className="py-1.5">{dtm(s.createdAt)}</td><td className="capitalize">{s.stage}</td><td>{s.machineId}</td><td>{s.operatorName}</td>
                  <td className="text-right">{kg(s.weightIn)}</td><td className="text-right">{s.weightOut != null ? kg(s.weightOut) : '—'}</td><td className="text-right">{s.moistureOut != null ? pct(s.moistureOut) : '—'}</td>
                  <td><Badge tone={s.qualityCheck === 'pass' ? 'green' : s.qualityCheck === 'fail' ? 'red' : 'gray'}>{s.qualityCheck}</Badge></td></tr>)}</tbody></table>}
          </section>

          <section>
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-bold">4 · Bags ({data.bags.filter((g: any) => !g.voided).length})</h3>
              {data.bags.length > 0 && hasPermission('run_production') && <Button variant="secondary" className="h-9" onClick={() => print(data.bags.filter((g: any) => !g.voided))}>Print all labels</Button>}
            </div>
            {printErr && <div className="mb-2"><Notice tone="bad">{printErr}</Notice></div>}
            {hasPermission('run_production') && data.bags.length > 0 && <p className="text-xs text-gray-500 mb-2">Tap a bag to print its label again (with barcode and QR). Every reprint is counted.</p>}
            {data.bags.length === 0 ? <p className="text-sm text-gray-500">No bags yet.</p> :
              <div className="flex flex-wrap gap-1.5">{data.bags.map((g: any) => <button key={g.id} disabled={g.voided || !hasPermission('run_production')} onClick={() => print([g])} title={`${g.bagNumber} · ${g.weightKg} kg${g.reprintCount ? ` · reprinted ${g.reprintCount}×` : ''}${g.voided ? ' · VOID: ' + g.voidReason : ''}`}
                className={`text-xs rounded px-2 py-1 ${g.voided ? 'bg-red-50 text-red-400 line-through' : g.dispatched ? 'bg-gray-100 text-gray-500' : 'bg-green-50 text-green-800 hover:bg-green-100'}`}>#{g.seq} · {g.weightKg}kg</button>)}</div>}
          </section>
        </div>
      )}
    </Modal>
  );
}

export function Reconciliation({ b }: { b: any }) {
  const rows: [string, any, string?][] = [
    ['Received at the gate (all lots)', kg(b.inputKg)],
    ['   of which bought sorted', kg(b.sortedLotsKg)],
    ['   of which bought unsorted', kg(b.unsortedLotsKg)],
    ['Sorted in yard → good PET', kg(b.sortingOutputKg)],
    ['Sorted in yard → waste', kg(b.sortingWasteKg)],
    ['Unsorted not accounted for', b.unaccountedKg != null ? kg(b.unaccountedKg) : (b.unsortedLotsKg ? kg(b.unsortedLotsKg - b.sortingOutputKg - b.sortingWasteKg) : '—'), 'Should be close to zero'],
    ['Into production (sorted PET)', kg(b.productionInputKg)],
    ['Dried (all drying cycles)', b.dryerOutputKg != null ? kg(b.dryerOutputKg) : '—'],
    ['Not dried — process loss', b.productionInputKg ? kg(b.remainingKg) : '—', b.status === 'completed' ? undefined : 'so far'],
    ['Bagged dry flakes', `${kg(b.baggedKg)} in ${b.bagCount} bags`],
    ['Yield (bagged ÷ into production)', pct(b.yieldPct ?? (b.productionInputKg ? 100 * b.baggedKg / b.productionInputKg : null)), b.yieldPct == null ? 'so far' : undefined],
  ];
  return (
    <Card className="bg-gray-50">
      <h3 className="font-bold mb-2">Where every kilo went</h3>
      <dl className="text-sm divide-y">
        {rows.map(([k, v, h]) => <div key={k} className="flex justify-between py-1.5"><dt className="text-gray-600 whitespace-pre">{k}</dt><dd className="font-semibold text-right">{v}{h && <span className="block text-xs text-gray-400 font-normal">{h}</span>}</dd></div>)}
      </dl>
    </Card>
  );
}
