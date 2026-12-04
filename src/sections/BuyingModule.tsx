// ============================================================================
// BUYING — record every purchase at the moment you pay the supplier
// ----------------------------------------------------------------------------
// Controls built in: owner price band, buyer = signed-in person, cash float
// cannot be overspent, photo of the scale reading, and the factory gate weighs
// every load again independently (Receiving screen).
// ============================================================================
import { useMemo, useState } from 'react';
import { db } from '@/services/database';
import { useAuth } from '@/hooks/useAuth';
import { PageHeader, Card, Stat, Field, TextInput, NumberInput, Select, TextArea, Choice, Button, Badge, Notice, Empty, Modal, useAsync, kg, naira, pct, dt } from '@/components/simple';
import { Plus, Camera, Wallet } from 'lucide-react';

type Tab = 'on_the_way' | 'received' | 'all';

export function BuyingModule() {
  const { user, hasPermission } = useAuth();
  const { data, reload } = useAsync(async () => {
    const [lots, vendors, settings, floats] = await Promise.all([db.getLots(), db.getVendors(), db.getSettings(), db.getFloatBalances()]);
    return { lots, vendors: vendors.filter((v: any) => v.type !== 'buyer'), settings, floats };
  });
  const [tab, setTab] = useState<Tab>('on_the_way');
  const [showNew, setShowNew] = useState(false);
  const [showFloat, setShowFloat] = useState(false);
  const [payLot, setPayLot] = useState<any>(null);

  const lots = data?.lots || [];
  const myFloat = user?.role === 'procurement' ? data?.floats.find((f: any) => f.buyerId === user?.id) : null;
  const weekAgo = Date.now() - 7 * 86400000;
  const stats = useMemo(() => {
    const onWay = lots.filter((l: any) => l.status === 'in_transit' || l.status === 'pending');
    const week = lots.filter((l: any) => new Date(l.createdAt).getTime() > weekAgo && l.status !== 'cancelled');
    const flagged = lots.filter((l: any) => l.qcStatus === 'flagged' && new Date(l.receivedAt || 0).getTime() > Date.now() - 30 * 86400000);
    const owed = lots.filter((l: any) => l.status !== 'cancelled').reduce((s: number, l: any) => s + l.balanceOwed, 0);
    return { onWay, week, flagged, owed };
  }, [lots]);
  const shown = lots.filter((l: any) => tab === 'all' ? true : tab === 'received' ? l.status === 'received' : (l.status === 'in_transit' || l.status === 'pending'));

  return (
    <div className="space-y-5">
      <PageHeader title="Buying" subtitle="Record each purchase when you pay the supplier. The factory gate will weigh it again."
        action={<div className="flex gap-2">
          {hasPermission('issue_float') && <Button variant="secondary" onClick={() => setShowFloat(true)}><Wallet className="w-4 h-4" />Cash floats</Button>}
          {hasPermission('buy') && <Button onClick={() => setShowNew(true)}><Plus className="w-4 h-4" />New purchase</Button>}
        </div>} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="On the way to factory" value={stats.onWay.length} hint={kg(stats.onWay.reduce((s: number, l: any) => s + l.fieldWeightKg, 0))} />
        <Stat label="Bought in last 7 days" value={kg(stats.week.reduce((s: number, l: any) => s + l.fieldWeightKg, 0))} hint={naira(stats.week.reduce((s: number, l: any) => s + l.totalCost, 0))} />
        {myFloat ? <Stat label="My cash float" value={naira(myFloat.balance)} tone={myFloat.balance < 50000 ? 'warn' : 'good'} hint="Issued − spent from float" />
          : <Stat label="Still owed to suppliers" value={naira(stats.owed)} tone={stats.owed > 0 ? 'warn' : 'default'} />}
        <Stat label="Flagged deliveries (30 days)" value={stats.flagged.length} tone={stats.flagged.length ? 'bad' : 'good'} hint="Short weight, wet or dirty" />
      </div>

      <Card>
        <div className="flex gap-2 mb-4 flex-wrap">
          {([['on_the_way', 'On the way'], ['received', 'Received at factory'], ['all', 'All']] as [Tab, string][]).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`px-4 h-10 rounded-lg text-sm font-semibold ${tab === k ? 'bg-green-700 text-white' : 'bg-gray-100 text-gray-700'}`}>{l}</button>
          ))}
        </div>
        {shown.length === 0 ? <Empty>No purchases here.</Empty> : (
          <div className="overflow-x-auto -mx-4 sm:mx-0">
            <table className="w-full text-sm min-w-[860px]">
              <thead><tr className="text-left text-gray-500 border-b">
                <th className="py-2 px-2">Lot</th><th className="px-2">Supplier</th><th className="px-2">Bought by</th><th className="px-2">Type</th>
                <th className="px-2 text-right">Paid for</th><th className="px-2 text-right">Gate weight</th><th className="px-2 text-right">Gap</th>
                <th className="px-2 text-right">Value</th><th className="px-2">Payment</th><th className="px-2">Batch</th><th></th>
              </tr></thead>
              <tbody>
                {shown.map((l: any) => (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="py-2.5 px-2"><div className="font-semibold">{l.lotNumber}</div><div className="text-xs text-gray-500">{dt(l.purchaseDate)}</div></td>
                    <td className="px-2">{l.vendorName}</td>
                    <td className="px-2">{l.buyerName || '—'}</td>
                    <td className="px-2"><Badge tone={l.sortStatus === 'sorted' ? 'blue' : 'gray'}>{l.sortStatus === 'sorted' ? 'Sorted' : 'Unsorted'}</Badge></td>
                    <td className="px-2 text-right">{kg(l.fieldWeightKg)}</td>
                    <td className="px-2 text-right">{l.status === 'received' ? kg(l.receivedKg) : <Badge tone="amber">On the way</Badge>}</td>
                    <td className="px-2 text-right">{l.variancePct == null ? '—' : <Badge tone={l.qcStatus === 'flagged' ? 'red' : 'green'}>{l.variancePct > 0 ? '−' : '+'}{pct(Math.abs(l.variancePct))}</Badge>}</td>
                    <td className="px-2 text-right"><div>{naira(l.totalCost)}</div><div className="text-xs text-gray-500">@ {naira(l.pricePerKg)}/kg</div></td>
                    <td className="px-2"><Badge tone={l.paymentStatus === 'paid' ? 'green' : l.paymentStatus === 'partial' ? 'amber' : 'gray'}>{l.paymentStatus}</Badge>
                      <div className="text-xs text-gray-500 mt-0.5">{({ bank_transfer: 'Transfer', cash_float: 'Cash float', pay_on_delivery: 'Pay on delivery' } as any)[l.paymentChannel]}</div></td>
                    <td className="px-2">{l.batchNumber || '—'}</td>
                    <td className="px-2 text-right">{hasPermission('pay_bills') || hasPermission('buy') ? (l.balanceOwed > 0 && l.status !== 'cancelled' ? <Button variant="secondary" className="h-9" onClick={() => setPayLot(l)}>Pay</Button> : null) : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {shown.some((l: any) => l.qcStatus === 'flagged') && <p className="text-xs text-gray-500 mt-3">Red gap = the factory gate weighed less than was paid for, beyond the owner's tolerance. The owner is alerted automatically.</p>}
      </Card>

      {showNew && data && <NewPurchase vendors={data.vendors} settings={data.settings} floatBalance={myFloat?.balance} onClose={() => setShowNew(false)} onSaved={() => { setShowNew(false); setTab('on_the_way'); reload(); }} />}
      {showFloat && data && <FloatPanel floats={data.floats} onClose={() => setShowFloat(false)} onSaved={reload} />}
      {payLot && <PayLot lot={payLot} onClose={() => setPayLot(null)} onSaved={() => { setPayLot(null); reload(); }} />}
    </div>
  );
}

function NewPurchase({ vendors, settings, floatBalance, onClose, onSaved }: any) {
  const [f, setF] = useState<any>({ vendorId: '', sortStatus: 'unsorted', fieldWeightKg: '', pricePerKg: '', paymentChannel: 'bank_transfer', amountPaid: '', fieldLocation: '', notes: '', paymentAccountNumber: '', paymentAccountName: '', paymentBankName: '' });
  const [newVendor, setNewVendor] = useState<any>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const floor = Number(settings.price_floor_per_kg || 0), ceil = Number(settings.price_ceiling_per_kg || 0);
  const total = (Number(f.fieldWeightKg) || 0) * (Number(f.pricePerKg) || 0);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const pickVendor = (id: string) => {
    if (id === '__new__') { setNewVendor({ name: '', phone: '', accountNumber: '', accountName: '', bankName: '', location: '' }); set('vendorId', ''); return; }
    const v = vendors.find((x: any) => x.id === id);
    setF((x: any) => ({ ...x, vendorId: id, paymentAccountNumber: v?.accountNumber || '', paymentAccountName: v?.accountName || '', paymentBankName: v?.bankName || '', fieldLocation: v?.location || x.fieldLocation }));
  };
  const save = async () => {
    setError(''); setBusy(true);
    try {
      let vendorId = f.vendorId;
      if (newVendor) {
        if (!newVendor.name) throw new Error('Enter the new supplier\'s name');
        const v = await db.createVendor({ ...newVendor, type: 'vendor', category: 'collector', contactPerson: newVendor.name });
        vendorId = v.id;
      }
      const scalePhotoUrl = photo ? await db.uploadPhoto(photo, 'scale') : '';
      await db.createLot({ ...f, vendorId, scalePhotoUrl, amountPaid: Number(f.amountPaid) || 0,
        paymentAccountNumber: newVendor?.accountNumber || f.paymentAccountNumber, paymentAccountName: newVendor?.accountName || f.paymentAccountName, paymentBankName: newVendor?.bankName || f.paymentBankName });
      onSaved();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const priceBad = f.pricePerKg && ((floor && Number(f.pricePerKg) < floor) || (ceil && Number(f.pricePerKg) > ceil));
  return (
    <Modal open onClose={onClose} title="New purchase">
      <div className="space-y-4">
        <Field label="Supplier" required>
          <Select value={newVendor ? '__new__' : f.vendorId} onChange={e => pickVendor(e.target.value)}>
            <option value="">Choose supplier…</option>
            {vendors.map((v: any) => <option key={v.id} value={v.id}>{v.name}{v.location ? ` — ${v.location}` : ''}</option>)}
            <option value="__new__">+ New supplier</option>
          </Select>
        </Field>
        {newVendor && (
          <div className="grid grid-cols-2 gap-3 bg-gray-50 rounded-lg p-3">
            <Field label="Supplier name" required><TextInput value={newVendor.name} onChange={e => setNewVendor({ ...newVendor, name: e.target.value })} /></Field>
            <Field label="Phone"><TextInput value={newVendor.phone} onChange={e => setNewVendor({ ...newVendor, phone: e.target.value })} inputMode="tel" /></Field>
            <Field label="Bank account no."><TextInput value={newVendor.accountNumber} onChange={e => setNewVendor({ ...newVendor, accountNumber: e.target.value })} inputMode="numeric" /></Field>
            <Field label="Bank"><TextInput value={newVendor.bankName} onChange={e => setNewVendor({ ...newVendor, bankName: e.target.value })} /></Field>
            <Field label="Account name"><TextInput value={newVendor.accountName} onChange={e => setNewVendor({ ...newVendor, accountName: e.target.value })} /></Field>
            <Field label="Location"><TextInput value={newVendor.location} onChange={e => setNewVendor({ ...newVendor, location: e.target.value })} /></Field>
          </div>
        )}
        <Field label="What did you buy?">
          <Choice value={f.sortStatus} onChange={v => set('sortStatus', v)} options={[{ value: 'unsorted', label: 'Unsorted', hint: 'Needs sorting in the yard' }, { value: 'sorted', label: 'Sorted', hint: 'Clean PET only, ready for the line' }]} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Weight on supplier's scale" required><NumberInput value={f.fieldWeightKg} onChange={e => set('fieldWeightKg', e.target.value)} suffix="kg" /></Field>
          <Field label="Price per kg" required hint={floor || ceil ? `Allowed: ₦${floor} – ₦${ceil}` : undefined}><NumberInput value={f.pricePerKg} onChange={e => set('pricePerKg', e.target.value)} suffix="₦" className={priceBad ? 'border-red-500' : ''} /></Field>
        </div>
        {total > 0 && <Notice tone={priceBad ? 'bad' : 'info'}>Purchase value: <b>{naira(total)}</b>{priceBad ? ' — price is outside the owner\'s band and will be refused.' : ''}</Notice>}
        <Field label="How was the supplier paid?">
          <Choice value={f.paymentChannel} onChange={v => set('paymentChannel', v)} options={[
            { value: 'bank_transfer', label: 'Transfer', hint: 'From company account' },
            { value: 'cash_float', label: 'Cash float', hint: floatBalance != null ? `Balance ${naira(floatBalance)}` : 'Your issued cash' },
            { value: 'pay_on_delivery', label: 'Pay later', hint: 'After gate weighing' }]} />
        </Field>
        {f.paymentChannel !== 'pay_on_delivery' && <Field label="Amount paid now"><NumberInput value={f.amountPaid} onChange={e => set('amountPaid', e.target.value)} suffix="₦" /></Field>}
        {f.paymentChannel === 'bank_transfer' && !newVendor && f.vendorId && (
          <p className="text-xs text-gray-500 -mt-2">Paying into: {f.paymentAccountName || '—'} · {f.paymentAccountNumber || 'no account on file'} · {f.paymentBankName}</p>
        )}
        <Field label="Photo of the scale reading" hint="Strongly recommended — it protects you if the gate weight is different.">
          <label className="flex items-center gap-3 h-12 px-3 rounded-lg border border-dashed border-gray-300 cursor-pointer text-sm text-gray-600">
            <Camera className="w-5 h-5" />{photo ? photo.name : 'Take or choose a photo'}
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={e => setPhoto(e.target.files?.[0] || null)} />
          </label>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Where bought"><TextInput value={f.fieldLocation} onChange={e => set('fieldLocation', e.target.value)} /></Field>
          <Field label="Notes"><TextInput value={f.notes} onChange={e => set('notes', e.target.value)} /></Field>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={save}>Save purchase</Button></div>
      </div>
    </Modal>
  );
}

function PayLot({ lot, onClose, onSaved }: any) {
  const [amt, setAmt] = useState(String(lot.totalCost));
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); setError(''); try { await db.updateLot(lot.id, { amountPaid: Number(amt) }); onSaved(); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return (
    <Modal open onClose={onClose} title={`Payment — ${lot.lotNumber}`}>
      <div className="space-y-4">
        <Notice>Value {naira(lot.totalCost)} · paid so far {naira(lot.amountPaid)} · owed {naira(lot.balanceOwed)}</Notice>
        <Field label="Total paid to supplier (so far, in all)"><NumberInput value={amt} onChange={e => setAmt(e.target.value)} suffix="₦" /></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex gap-2 justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button busy={busy} onClick={save}>Save</Button></div>
      </div>
    </Modal>
  );
}

function FloatPanel({ floats, onClose, onSaved }: any) {
  const { data: ledger, reload } = useAsync(() => db.getFloatLedger(), []);
  const [f, setF] = useState<any>({ buyerId: floats.find((x: any) => x.balance >= 0)?.buyerId || '', kind: 'issue', amount: '', note: '' });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError('');
    try { const b = floats.find((x: any) => x.buyerId === f.buyerId); await db.issueFloat(f.buyerId, b?.buyerName, f.kind, f.amount, f.note); setF({ ...f, amount: '', note: '' }); reload(); onSaved(); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Cash floats for field buyers" wide>
      <div className="space-y-4">
        <Notice>A cash float is money given to a buyer to pay suppliers on the spot. Every purchase marked "Cash float" reduces the balance; the app refuses a purchase bigger than the balance. Count the buyer's cash against this balance every week.</Notice>
        <div className="grid sm:grid-cols-3 gap-3">
          {floats.map((x: any) => <Stat key={x.buyerId} label={x.buyerName} value={naira(x.balance)} tone={x.balance < 0 ? 'bad' : 'default'} />)}
        </div>
        <div className="grid sm:grid-cols-4 gap-3 items-end">
          <Field label="Buyer"><Select value={f.buyerId} onChange={e => setF({ ...f, buyerId: e.target.value })}>{floats.map((x: any) => <option key={x.buyerId} value={x.buyerId}>{x.buyerName}</option>)}</Select></Field>
          <Field label="Action"><Select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}><option value="issue">Give cash</option><option value="return">Cash returned</option></Select></Field>
          <Field label="Amount"><NumberInput value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} suffix="₦" /></Field>
          <Button busy={busy} onClick={save}>Record</Button>
        </div>
        <Field label="Note"><TextArea value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        {error && <Notice tone="bad">{error}</Notice>}
        <table className="w-full text-sm"><thead><tr className="text-left text-gray-500 border-b"><th className="py-2">Date</th><th>Buyer</th><th>Action</th><th className="text-right">Amount</th><th>Note</th></tr></thead>
          <tbody>{(ledger || []).map((x: any) => <tr key={x.id} className="border-b last:border-0"><td className="py-2">{dt(x.createdAt)}</td><td>{x.buyerName}</td><td>{x.kind === 'issue' ? 'Given' : x.kind === 'return' ? 'Returned' : 'Adjust'}</td><td className="text-right">{naira(x.amount)}</td><td className="text-gray-500">{x.note}</td></tr>)}</tbody></table>
      </div>
    </Modal>
  );
}
