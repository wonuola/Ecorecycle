// ============================================================================
// BILLS — anyone can request; owner/admin approve; finance pays with reference
// ----------------------------------------------------------------------------
// Maker-checker: nobody approves their own bill, nothing is paid unapproved,
// and the amount/payee lock once approved. Every step records who and when.
// ============================================================================
import { useState } from 'react';
import { db } from '@/services/database';
import { useAuth } from '@/hooks/useAuth';
import { PageHeader, Card, Stat, Field, TextInput, NumberInput, Select, Choice, Button, Badge, Notice, Empty, Modal, useAsync, naira, dt } from '@/components/simple';
import { Plus } from 'lucide-react';

const CATS = [['fuel', 'Diesel / fuel'], ['power', 'Electricity'], ['maintenance', 'Repairs & maintenance'], ['labour', 'Labour / wages'], ['logistics', 'Transport'],
  ['handling', 'Offloading / loading'], ['packaging', 'Bags & packaging'], ['chemicals', 'Washing chemicals'], ['utilities', 'Water & utilities'], ['admin', 'Office & admin'], ['other', 'Other']];
const catLabel = (c: string) => CATS.find(x => x[0] === c)?.[1] || c;
type Tab = 'requested' | 'approved' | 'paid' | 'rejected';
const TABS: [Tab, string][] = [['requested', 'Waiting approval'], ['approved', 'Approved — to pay'], ['paid', 'Paid'], ['rejected', 'Rejected']];

export function BillsModule() {
  const { user, hasPermission } = useAuth();
  const { data, reload } = useAsync(async () => {
    const [bills, batches] = await Promise.all([db.getExpenses(), db.getBatches()]);
    return { bills, batches };
  });
  const [tab, setTab] = useState<Tab>(hasPermission('approve_bills') ? 'requested' : hasPermission('pay_bills') ? 'approved' : 'requested');
  const [showNew, setShowNew] = useState(false);
  const [act, setAct] = useState<{ bill: any; kind: 'reject' | 'pay' } | null>(null);
  const [error, setError] = useState('');
  const bills = data?.bills || [];
  const sum = (st: string) => bills.filter((b: any) => b.approvalStatus === st).reduce((s: number, b: any) => s + b.amount, 0);
  const overdue = bills.filter((b: any) => b.approvalStatus === 'approved' && b.dueDate && b.dueDate < new Date().toISOString().slice(0, 10));
  const approve = async (b: any) => { setError(''); try { await db.approveBill(b.id); reload(); } catch (e: any) { setError(e.message); } };

  return (
    <div className="space-y-5">
      <PageHeader title="Bills & payments" subtitle="Request → approve → pay. Every step is signed with a name and time."
        action={hasPermission('request_bill') && <Button onClick={() => setShowNew(true)}><Plus className="w-4 h-4" />Request a payment</Button>} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Waiting approval" value={naira(sum('requested'))} hint={`${bills.filter((b: any) => b.approvalStatus === 'requested').length} bills`} />
        <Stat label="Approved, not paid" value={naira(sum('approved'))} tone={sum('approved') ? 'warn' : 'default'} />
        <Stat label="Overdue" value={overdue.length} tone={overdue.length ? 'bad' : 'good'} hint="Approved and past due date" />
        <Stat label="Paid (all time)" value={naira(sum('paid'))} />
      </div>
      <Card>
        <div className="flex gap-2 mb-4 flex-wrap">{TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`px-4 h-10 rounded-lg text-sm font-semibold ${tab === k ? 'bg-green-700 text-white' : 'bg-gray-100 text-gray-700'}`}>{l}</button>)}</div>
        {error && <div className="mb-3"><Notice tone="bad">{error}</Notice></div>}
        {bills.filter((b: any) => b.approvalStatus === tab).length === 0 ? <Empty>Nothing here.</Empty> : (
          <div className="space-y-2">
            {bills.filter((b: any) => b.approvalStatus === tab).map((b: any) => (
              <div key={b.id} className="border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap"><span className="font-bold text-lg">{naira(b.amount)}</span><Badge>{catLabel(b.category)}</Badge>
                    {b.dueDate && <span className={`text-xs ${b.approvalStatus === 'approved' && b.dueDate < new Date().toISOString().slice(0, 10) ? 'text-red-600 font-semibold' : 'text-gray-500'}`}>due {dt(b.dueDate)}</span>}</div>
                  <p className="text-sm text-gray-800 mt-0.5">{b.description}</p>
                  <p className="text-xs text-gray-500 mt-0.5">Pay to: {b.payee || '—'}{b.accountNumber ? ` · ${b.accountNumber}` : ''}{b.bankName ? ` · ${b.bankName}` : ''}</p>
                  <p className="text-xs text-gray-500">Requested by {b.requestedByName || '—'} {dt(b.createdAt)}{b.approvedByName ? ` · ${b.approvalStatus === 'rejected' ? 'rejected' : 'approved'} by ${b.approvedByName}` : ''}{b.paidByName ? ` · paid by ${b.paidByName} (${b.paymentMethod}${b.paymentReference ? ' ' + b.paymentReference : ''})` : ''}</p>
                  {b.rejectReason && <p className="text-xs text-red-600 mt-0.5">Reason: {b.rejectReason}</p>}
                </div>
                <div className="flex gap-2 shrink-0">
                  {b.approvalStatus === 'requested' && hasPermission('approve_bills') && (b.createdBy !== user?.id || user?.role === 'owner') && <>
                    <Button variant="secondary" onClick={() => setAct({ bill: b, kind: 'reject' })}>Reject</Button><Button onClick={() => approve(b)}>Approve</Button></>}
                  {b.approvalStatus === 'requested' && b.createdBy === user?.id && user?.role !== 'owner' && <span className="text-xs text-gray-500">Someone else must approve your request</span>}
                  {b.approvalStatus === 'approved' && hasPermission('pay_bills') && <Button onClick={() => setAct({ bill: b, kind: 'pay' })}>Mark paid</Button>}
                </div>
              </div>))}
          </div>
        )}
      </Card>
      {showNew && <NewBill batches={data?.batches || []} onClose={() => setShowNew(false)} onSaved={() => { setShowNew(false); setTab('requested'); reload(); }} />}
      {act && <ActBill {...act} onClose={() => setAct(null)} onSaved={() => { setAct(null); reload(); }} />}
    </div>
  );
}

function NewBill({ batches, onClose, onSaved }: any) {
  const [f, setF] = useState<any>({ category: 'maintenance', amount: '', description: '', payee: '', accountNumber: '', bankName: '', dueDate: '', batchId: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const save = async () => { setBusy(true); setError(''); try { if (!f.description) throw new Error('Say what the payment is for'); await db.createExpense(f); onSaved(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal open onClose={onClose} title="Request a payment">
      <div className="space-y-4">
        <Field label="What is it for?" required><TextInput value={f.description} onChange={e => set('description', e.target.value)} placeholder="e.g. Grinder blade sharpening" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount" required><NumberInput value={f.amount} onChange={e => set('amount', e.target.value)} suffix="₦" /></Field>
          <Field label="Type"><Select value={f.category} onChange={e => set('category', e.target.value)}>{CATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
          <Field label="Pay to (name)"><TextInput value={f.payee} onChange={e => set('payee', e.target.value)} /></Field>
          <Field label="Account number"><TextInput value={f.accountNumber} onChange={e => set('accountNumber', e.target.value)} inputMode="numeric" /></Field>
          <Field label="Bank"><TextInput value={f.bankName} onChange={e => set('bankName', e.target.value)} /></Field>
          <Field label="Needed by"><TextInput type="date" value={f.dueDate} onChange={e => set('dueDate', e.target.value)} /></Field>
        </div>
        <Field label="Charge to batch (optional)" hint="Costs charged to a batch show in its cost per kg."><Select value={f.batchId} onChange={e => set('batchId', e.target.value)}><option value="">General factory cost</option>{batches.filter((b: any) => b.status !== 'completed').map((b: any) => <option key={b.id} value={b.id}>{b.batchNumber}</option>)}</Select></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={save}>Send for approval</Button></div>
      </div>
    </Modal>
  );
}

function ActBill({ bill, kind, onClose, onSaved }: any) {
  const [reason, setReason] = useState(''); const [method, setMethod] = useState('transfer'); const [ref, setRef] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError('');
    try { if (kind === 'reject') await db.rejectBill(bill.id, reason); else await db.payBill(bill.id, method, ref); onSaved(); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={kind === 'reject' ? 'Reject bill' : `Pay ${naira(bill.amount)}`}>
      <div className="space-y-4">
        <Notice>{bill.description} · {bill.payee} {bill.accountNumber}</Notice>
        {kind === 'reject' ? <Field label="Reason" required><TextInput value={reason} onChange={e => setReason(e.target.value)} /></Field> : <>
          <Field label="Paid by"><Choice value={method} onChange={setMethod} options={[{ value: 'transfer', label: 'Bank transfer' }, { value: 'cash', label: 'Cash' }, { value: 'pos', label: 'POS' }]} /></Field>
          {method !== 'cash' && <Field label="Transfer / POS reference" required><TextInput value={ref} onChange={e => setRef(e.target.value)} /></Field>}
        </>}
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} variant={kind === 'reject' ? 'danger' : 'primary'} onClick={save}>{kind === 'reject' ? 'Reject' : 'Confirm payment'}</Button></div>
      </div>
    </Modal>
  );
}
