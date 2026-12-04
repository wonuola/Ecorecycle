// ============================================================================
// PRODUCTION LINE — one batch at a time, machines in order, labels at the dryer
// ----------------------------------------------------------------------------
// Water makes wet weights unreliable, so the true output is what comes off the
// dryer: every bag is weighed there and gets a label (batch, weight, lots, QR).
// Closing the batch reconciles every kilo and gives it an A–D rating.
// ============================================================================
import { useMemo, useRef, useState } from 'react';
import { db } from '@/services/database';
import { useAuth } from '@/hooks/useAuth';
import { PageHeader, Card, Stat, Field, TextInput, NumberInput, Choice, Button, Badge, Notice, Empty, Modal, useAsync, kg, pct, dtm } from '@/components/simple';
import { printLabels } from '@/components/bagLabel';
import { Reconciliation, ratingTone } from '@/sections/BatchesModule';
import { Printer, CheckCircle2, Circle, PlayCircle } from 'lucide-react';

const STEPS = [
  { key: 'sorting', label: 'Sorted' }, { key: 'grinding', label: 'Grinding' }, { key: 'washing', label: 'Washing' },
  { key: 'drying', label: 'Drying cycles' }, { key: 'bagging', label: 'Bagging' },
];
const MACHINES: Record<string, string[]> = { grinding: ['GRD-01', 'GRD-02'], washing: ['WSH-01', 'WSH-02'], drying: ['DRY-01', 'DRY-02'] };

export function ProductionLine() {
  const { hasPermission } = useAuth();
  const canRun = hasPermission('run_production');
  const { data: batches, reload } = useAsync(() => db.getBatches(), []);
  const onLine = (batches || []).find((b: any) => b.status === 'in_production');
  const ready = (batches || []).filter((b: any) => b.status === 'ready');
  const [pick, setPick] = useState('');
  const [closed, setClosed] = useState<any>(null);
  const current = onLine || (pick ? ready.find((b: any) => b.id === pick) : null);

  return (
    <div className="space-y-5">
      <PageHeader title="Production line" subtitle="One batch at a time. Record each machine run; weigh and label every bag at the dryer." />
      {closed && <ClosedSummary closed={closed} onDone={() => { setClosed(null); setPick(''); reload(); }} />}
      {!current && !closed && (
        <Card>
          <h2 className="font-bold text-lg mb-2">Nothing on the line</h2>
          {ready.length === 0 ? <Empty>No complete batches are waiting. Batches become ready when they reach the owner's target weight.</Empty> : (
            <div className="space-y-3">
              <p className="text-sm text-gray-600">Choose the next complete batch to run. Oldest first is best.</p>
              <div className="grid sm:grid-cols-3 gap-3">
                {ready.map((b: any) => (
                  <button key={b.id} onClick={() => setPick(b.id)} className="text-left border-2 rounded-xl p-4 hover:border-green-600">
                    <p className="font-bold">{b.batchNumber}</p>
                    <p className="text-sm text-gray-600">{kg(b.inputKg)} · {b.lotCount} lots</p>
                    <p className="text-xs mt-1">{b.unsortedLotsKg > 0 && b.sortingOutputKg === 0 ? <span className="text-amber-700">Needs sorting first ({kg(b.unsortedLotsKg)} unsorted)</span> : <span className="text-green-700">Ready: {kg(b.productionInputKg)} sorted PET</span>}</p>
                  </button>))}
              </div>
            </div>
          )}
        </Card>
      )}
      {current && !closed && <BatchOnLine key={current.id} batch={current} canRun={canRun} onChanged={reload} onClosed={(r: any) => { setClosed(r); reload(); }} />}
    </div>
  );
}

function BatchOnLine({ batch, canRun, onChanged, onClosed }: any) {
  const { data, reload } = useAsync(() => db.getBatchDetail(batch.id), [batch.id, batch.bagCount, batch.status]);
  const [stageForm, setStageForm] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const b = data?.batch || batch;
  const stages = data?.stages || [];
  const bags = (data?.bags || []).filter((g: any) => !g.voided);
  const done = useMemo(() => ({
    sorting: b.unsortedLotsKg === 0 || b.sortingOutputKg > 0,
    grinding: stages.some((s: any) => s.stage === 'grinding'), washing: stages.some((s: any) => s.stage === 'washing'),
    drying: stages.some((s: any) => s.stage === 'drying'), bagging: bags.length > 0,
  }), [b, stages, bags]);
  const refresh = () => { reload(); onChanged(); };
  const nextStage = !done.grinding ? 'grinding' : !done.washing ? 'washing' : !done.drying ? 'drying' : null;

  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><p className="text-xs font-semibold uppercase text-purple-700">{b.status === 'in_production' ? 'On the line' : 'Selected — not started'}</p><h2 className="text-2xl font-bold">{b.batchNumber}</h2>
            <p className="text-sm text-gray-600">{kg(b.inputKg)} received from {b.lotCount} lots · {kg(b.productionInputKg)} sorted PET for the line</p></div>
          {b.status === 'in_production' && canRun && <Button variant="secondary" onClick={() => setClosing(true)} disabled={!bags.length}>Close batch…</Button>}
        </div>
        <div className="grid grid-cols-5 gap-2 mt-5">
          {STEPS.map(s => (
            <div key={s.key} className={`rounded-lg p-3 text-center ${(done as any)[s.key] ? 'bg-green-50 text-green-800' : s.key === nextStage ? 'bg-purple-50 text-purple-800 ring-2 ring-purple-300' : 'bg-gray-50 text-gray-400'}`}>
              {(done as any)[s.key] ? <CheckCircle2 className="w-6 h-6 mx-auto" /> : s.key === nextStage ? <PlayCircle className="w-6 h-6 mx-auto" /> : <Circle className="w-6 h-6 mx-auto" />}
              <p className="text-xs sm:text-sm font-semibold mt-1">{s.label}</p>
            </div>))}
        </div>
        {done.washing && (
          <div className="mt-4 rounded-lg bg-gray-50 p-3">
            <div className="flex flex-wrap justify-between text-sm mb-1.5"><span>Dried so far <b>{kg(b.driedKg)}</b> of {kg(b.productionInputKg)} sorted PET</span><span>Left in batch <b>{kg(b.remainingKg)}</b></span></div>
            <div className="h-3 rounded-full bg-gray-200 overflow-hidden"><div className="h-full bg-green-600" style={{ width: `${Math.min(100, b.productionInputKg ? 100 * b.driedKg / b.productionInputKg : 0)}%` }} /></div>
            <p className="text-xs text-gray-500 mt-1.5">Each drying cycle's dry weight is deducted from the batch. What is left when you close the batch is counted as process loss.</p>
          </div>)}
        {!done.sorting && <Notice tone="warn"><span className="block mt-3">This batch has {kg(b.unsortedLotsKg)} of unsorted material. The sorting supervisor must record sorting (Yard & Logistics → Sorting) before the line can start.</span></Notice>}
        {canRun && done.sorting && (
          <div className="flex flex-wrap gap-2 mt-4">
            {(['grinding', 'washing', 'drying'] as const).map(st => {
              const allowed = st === 'grinding' || (st === 'washing' && done.grinding) || (st === 'drying' && done.washing);
              return <Button key={st} variant={st === nextStage || (st === 'drying' && done.washing) ? 'primary' : 'secondary'} disabled={!allowed} onClick={() => setStageForm(st)}>{st === 'drying' ? 'Record drying cycle' : `Record ${st}${(done as any)[st] ? ' (another run)' : ''}`}</Button>;
            })}
          </div>
        )}
      </Card>

      {done.drying && canRun && b.status === 'in_production' && <BaggingStation batch={b} onBagged={refresh} />}

      <div className="grid lg:grid-cols-2 gap-5">
        <Card>
          <h3 className="font-bold mb-2">Machine runs</h3>
          {stages.length === 0 ? <Empty>No runs recorded yet.</Empty> : (
            <table className="w-full text-sm"><thead><tr className="text-left text-gray-500 border-b"><th className="py-1.5">When</th><th>Stage</th><th>Machine</th><th className="text-right">In</th><th className="text-right">Out</th><th>QC</th></tr></thead>
              <tbody>{stages.map((s: any) => <tr key={s.id} className="border-b last:border-0"><td className="py-1.5">{dtm(s.createdAt)}</td><td className="capitalize">{s.stage}</td><td>{s.machineId}<div className="text-xs text-gray-500">{s.operatorName}</div></td>
                <td className="text-right">{kg(s.weightIn)}</td><td className="text-right">{s.weightOut != null ? kg(s.weightOut) : '—'}</td><td><Badge tone={s.qualityCheck === 'pass' ? 'green' : s.qualityCheck === 'fail' ? 'red' : 'gray'}>{s.qualityCheck}</Badge></td></tr>)}</tbody></table>
          )}
          <p className="text-xs text-gray-500 mt-2">Washing adds water, so wet weights go up. The dry weight at the bagging station is what counts.</p>
        </Card>
        <Reconciliation b={b} />
      </div>

      {stageForm && <StageForm batch={b} stage={stageForm} onClose={() => setStageForm(null)} onSaved={() => { setStageForm(null); refresh(); }} />}
      {closing && <CloseBatch batch={b} onClose={() => setClosing(false)} onClosed={(r: any) => { setClosing(false); onClosed(r); }} />}
    </div>
  );
}

function ClosedSummary({ closed, onDone }: any) {
  return (
    <Card>
      <div className="flex items-center gap-3 mb-4"><CheckCircle2 className="w-8 h-8 text-green-700" /><div><h2 className="text-xl font-bold">{closed.batch_number} closed</h2><p className="text-gray-600">{closed.bag_count} bags · {kg(closed.bagged_kg)} · yield {pct(closed.yield_pct)}</p></div>
        <Badge tone={ratingTone(closed.rating)}>Rating {closed.rating}</Badge></div>
      {closed.rating === 'C' || closed.rating === 'D' ? <Notice tone="bad">Yield is below the owner's minimum. The owner has been alerted to investigate this batch's lots, sorting and line losses.</Notice> : <Notice tone="good">Batch reconciled. The next complete batch can now go on the line.</Notice>}
      <div className="mt-4"><Button onClick={onDone}>Continue</Button></div>
    </Card>
  );
}

function StageForm({ batch, stage, onClose, onSaved }: any) {
  const [f, setF] = useState<any>({ machineId: MACHINES[stage][0], operatorName: '', weightIn: stage === 'grinding' ? String(batch.productionInputKg || '') : '', weightOut: '', moistureIn: '', moistureOut: '', qualityCheck: 'pass', notes: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const save = async () => { setBusy(true); setError(''); try { await db.recordStage({ batchId: batch.id, stage, ...f }); onSaved(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal open onClose={onClose} title={stage === 'drying' ? `Drying cycle — ${batch.batchNumber}` : `Record ${stage} — ${batch.batchNumber}`}>
      <div className="space-y-4">
        <Field label="Machine"><Choice value={f.machineId} onChange={v => set('machineId', v)} options={MACHINES[stage].map(m => ({ value: m, label: m }))} /></Field>
        <Field label="Operator" required><TextInput value={f.operatorName} onChange={e => set('operatorName', e.target.value)} /></Field>
        {stage === 'drying' ? <>
          <Field label="Dry weight out of this cycle" required hint={`Will be deducted from the batch — ${kg(batch.remainingKg)} left before this cycle`}><NumberInput value={f.weightOut} onChange={e => set('weightOut', e.target.value)} suffix="kg" className="text-2xl font-bold h-14" /></Field>
          {Number(f.weightOut) > 0 && <p className="text-sm text-gray-600 -mt-2">After this cycle: <b>{kg(Math.max(0, batch.remainingKg - Number(f.weightOut)))}</b> left in {batch.batchNumber}</p>}
          <Field label="Moisture of dried flakes (optional)"><NumberInput value={f.moistureOut} onChange={e => set('moistureOut', e.target.value)} suffix="%" /></Field>
        </> : <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Weight going in" required hint={stage === 'grinding' ? `Batch has ${kg(batch.productionInputKg)} sorted PET` : undefined}><NumberInput value={f.weightIn} onChange={e => set('weightIn', e.target.value)} suffix="kg" /></Field>
            <Field label="Weight coming out" hint="If weighed"><NumberInput value={f.weightOut} onChange={e => set('weightOut', e.target.value)} suffix="kg" /></Field>
          </div>
          {stage === 'washing' && <Field label="Moisture out"><NumberInput value={f.moistureOut} onChange={e => set('moistureOut', e.target.value)} suffix="%" /></Field>}
        </>}
        <Field label="Quality check"><Choice value={f.qualityCheck} onChange={v => set('qualityCheck', v)} options={[{ value: 'pass', label: 'Pass' }, { value: 'fail', label: 'Fail' }, { value: 'pending', label: 'Not checked yet' }]} /></Field>
        <Field label="Notes"><TextInput value={f.notes} onChange={e => set('notes', e.target.value)} /></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={save}>Save</Button></div>
      </div>
    </Modal>
  );
}

function BaggingStation({ batch, onBagged }: any) {
  const [weight, setWeight] = useState('25');
  const [operator, setOperator] = useState('');
  const [moisture, setMoisture] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<any>(null);
  const ref = useRef<HTMLInputElement>(null);
  const bag = async () => {
    setBusy(true); setError('');
    try {
      const label = await db.createBagLabel(batch.id, Number(weight), operator, moisture);
      setLast(label); printLabels([label]); onBagged();
      setTimeout(() => ref.current?.select(), 50);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Card className="border-green-300">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="font-bold text-lg flex items-center gap-2"><Printer className="w-5 h-5 text-green-700" />Bagging station — dryer line</h3>
        <div className="flex gap-3"><Stat label="Bags" value={batch.bagCount} /><Stat label="Bagged" value={kg(batch.baggedKg)} /><Stat label="Dried, not bagged" value={kg(batch.toBagKg)} tone={batch.toBagKg > 0 ? 'warn' : 'default'} /><Stat label="Yield so far" value={pct(batch.productionInputKg ? 100 * batch.baggedKg / batch.productionInputKg : null)} /></div>
      </div>
      <div className="grid sm:grid-cols-4 gap-3 items-end">
        <Field label="Weight of THIS bag" required><NumberInput ref={ref} value={weight} onChange={e => setWeight(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') bag(); }} suffix="kg" className="text-2xl font-bold h-14" /></Field>
        <Field label="Operator"><TextInput value={operator} onChange={e => setOperator(e.target.value)} /></Field>
        <Field label="Moisture (optional)"><NumberInput value={moisture} onChange={e => setMoisture(e.target.value)} suffix="%" /></Field>
        <Button busy={busy} onClick={bag} className="h-14 text-base"><Printer className="w-5 h-5" />Save & print label</Button>
      </div>
      {error && <div className="mt-3"><Notice tone="bad">{error}</Notice></div>}
      {last && <p className="text-sm text-green-800 mt-3">Label printed for <b>{last.bag_number}</b> · {last.weight_kg} kg. Stick it on the bag before the next one.</p>}
      <p className="text-xs text-gray-500 mt-2">Each bag is numbered in order and cannot be deleted. A mis-weighed bag can only be voided by the owner, with a reason. Bags can only be filled from dried weight already recorded — record each drying cycle first.</p>
    </Card>
  );
}

function CloseBatch({ batch, onClose, onClosed }: any) {
  const [notes, setNotes] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); setError(''); try { onClosed(await db.closeBatch(batch.id, notes)); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal open onClose={onClose} title={`Close ${batch.batchNumber}`}>
      <div className="space-y-4">
        <Notice tone="warn">Close only when the last bag from this batch is labelled and the dryer is empty. Closing reconciles the batch, gives it a rating and frees the line.</Notice>
        {batch.toBagKg > 2 && <Notice tone="warn">{kg(batch.toBagKg)} has been dried but not bagged yet.</Notice>}
        {batch.remainingKg > 0 && <Notice tone="info">{kg(batch.remainingKg)} of this batch was not recorded as dried. Closing counts it as process loss.</Notice>}
        {batch.productionInputKg > 0 && 100 * batch.baggedKg / batch.productionInputKg < 60 && <Notice tone="bad">Only {pct(100 * batch.baggedKg / batch.productionInputKg)} of the material has been bagged. Are all bags done? Closing now will rate this batch D and alert the owner.</Notice>}
        <Reconciliation b={batch} />
        <Field label="Notes (optional)"><TextInput value={notes} onChange={e => setNotes(e.target.value)} /></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={save}>Close and rate batch</Button></div>
      </div>
    </Modal>
  );
}
