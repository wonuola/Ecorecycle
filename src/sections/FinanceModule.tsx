// ============================================================================
// FINANCE MODULE — Batch-linked P&L, expenses, sales, payment recording.
// Payments require account number + account name + bank; recording a payment
// clears/resolves the pending balance automatically.
// ============================================================================

import { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { db } from '@/services/database';
import {
  Receipt, TrendingUp, TrendingDown, Truck, Plus, Package,
  Banknote, Wallet, ArrowRightLeft, CheckCircle
} from 'lucide-react';
import { PrintButton } from '@/components/PrintButton';

const EXPENSE_CATEGORIES = ['materials', 'labour', 'logistics', 'utilities', 'fuel', 'maintenance', 'rent', 'other'];
const PAY_METHODS = ['bank_transfer', 'cash', 'pos', 'cheque'];

const fmt = (n: number) => `₦${(n || 0).toLocaleString()}`;

const payBadge = (s: string) =>
  s === 'paid' ? <Badge className="bg-green-100 text-green-800">paid</Badge>
  : s === 'partial' ? <Badge className="bg-amber-100 text-amber-800">partial</Badge>
  : <Badge className="bg-red-100 text-red-800">unpaid</Badge>;

export function FinanceModule() {
  const { user } = useAuth();
  const [batches, setBatches] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [dispatches, setDispatches] = useState<any[]>([]);
  const [buyers, setBuyers] = useState<any[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [showDispatchForm, setShowDispatchForm] = useState(false);
  const [payTarget, setPayTarget] = useState<{ type: string; id: string; label: string; amount: number; paid: number } | null>(null);

  const [expForm, setExpForm] = useState({ category: 'materials', amount: '', description: '', date: new Date().toISOString().split('T')[0], batchId: '', vendorName: '' });
  const [dispForm, setDispForm] = useState({ batchId: '', buyerId: '', quantityKg: '', pricePerKg: '', date: new Date().toISOString().split('T')[0] });
  const [payForm, setPayForm] = useState({ amountPaid: '', accountNumber: '', accountName: '', bankName: '', paymentMethod: 'bank_transfer', date: new Date().toISOString().split('T')[0] });
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      const [b, e, d, by] = await Promise.all([db.getBatches(), db.getExpenses(), db.getDispatches(), db.getBuyers()]);
      setBatches(b); setExpenses(e); setDispatches(d); setBuyers(by);
    })();
  }, [refreshKey]);

  // ---- P&L ----
  const totalCost = batches.reduce((s: number, b: any) => s + (b.costs?.materials || 0) + (b.costs?.labour || 0), 0) + expenses.filter((e: any) => e.approvalStatus !== 'rejected').reduce((s, e) => s + (e.amount || 0), 0);
  const totalRevenue = dispatches.reduce((s, d) => s + (d.totalAmount || 0), 0);
  const profit = totalRevenue - totalCost;
  const outstanding = dispatches.reduce((s, d) => s + (d.amountOutstanding || 0), 0);

  const batchPnL = useMemo(() => batches.map(b => {
    const cost = (b.costs?.materials || 0) + (b.costs?.labour || 0) + expenses.filter(e => e.batchId === b.id && e.approvalStatus !== 'rejected').reduce((s, e) => s + (e.amount || 0), 0);
    const rev = dispatches.filter(d => d.batchId === b.id).reduce((s, d) => s + (d.totalAmount || 0), 0);
    return { ...b, cost, rev, pnl: rev - cost };
  }), [batches, expenses, dispatches]);

  async function handleAddExpense() {
    if (!expForm.amount || !expForm.description) return;
    await db.createExpense({ ...expForm, amount: parseFloat(expForm.amount), batchId: expForm.batchId || null, allocatedTo: expForm.vendorName });
    setShowExpenseForm(false);
    setExpForm({ category: 'materials', amount: '', description: '', date: new Date().toISOString().split('T')[0], batchId: '', vendorName: '' });
    setRefreshKey(k => k + 1);
  }

  async function handleAddDispatch() {
    if (!dispForm.batchId || !dispForm.buyerId || !dispForm.quantityKg || !dispForm.pricePerKg) return;
    const batch = batches.find(b => b.id === dispForm.batchId);
    await db.createDispatch({
      batchId: dispForm.batchId,
      batchNumber: batch?.batchNumber,
      buyerId: dispForm.buyerId,
      quantityKg: parseFloat(dispForm.quantityKg),
      pricePerKg: parseFloat(dispForm.pricePerKg),
      dispatchDate: dispForm.date,
    });
    setShowDispatchForm(false);
    setDispForm({ batchId: '', buyerId: '', quantityKg: '', pricePerKg: '', date: new Date().toISOString().split('T')[0] });
    setRefreshKey(k => k + 1);
  }

  async function handleRecordPayment() {
    setError('');
    if (!payTarget) return;
    if (!payForm.amountPaid || !payForm.accountNumber || !payForm.accountName || !payForm.bankName) {
      setError('Amount, account number, account name and bank are all required');
      return;
    }
    try {
      await db.recordPayment(payTarget.type as any, payTarget.id, {
        amountPaid: parseFloat(payForm.amountPaid),
        accountNumber: payForm.accountNumber,
        accountName: payForm.accountName,
        bankName: payForm.bankName,
        paymentMethod: payForm.paymentMethod,
        paidIntoAccount: `${payForm.bankName} — ${payForm.accountName} (${payForm.accountNumber})`,
        date: payForm.date,
      });
      setPayTarget(null);
      setPayForm({ amountPaid: '', accountNumber: '', accountName: '', bankName: '', paymentMethod: 'bank_transfer', date: new Date().toISOString().split('T')[0] });
      setRefreshKey(k => k + 1);
    } catch (e: any) { setError(e?.message || 'Payment failed'); }
  }

  const openPay = (type: string, row: any, label: string, amount: number, paid: number) => {
    setPayTarget({ type, id: row.id, label, amount, paid });
    setPayForm(f => ({ ...f, amountPaid: String(Math.max(0, amount - paid)) }));
    setError('');
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold">Finance</h2>
        <p className="text-sm text-gray-500">Batch-linked costs, sales and payment recording</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-sm text-gray-500"><TrendingDown className="w-4 h-4 text-red-500" /> Total Costs</div><p className="text-2xl font-bold text-red-600">{fmt(totalCost)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-sm text-gray-500"><TrendingUp className="w-4 h-4 text-green-500" /> Revenue</div><p className="text-2xl font-bold text-green-600">{fmt(totalRevenue)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-sm text-gray-500"><Wallet className="w-4 h-4" /> Profit</div><p className={`text-2xl font-bold ${profit >= 0 ? 'text-green-600' : 'text-red-600'}`}>{fmt(profit)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-sm text-gray-500"><ArrowRightLeft className="w-4 h-4 text-amber-500" /> Outstanding</div><p className="text-2xl font-bold text-amber-600">{fmt(outstanding)}</p></CardContent></Card>
      </div>

      <Tabs defaultValue="batches">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="batches"><Package className="w-4 h-4 mr-1" /> Per-Batch P&L</TabsTrigger>
          <TabsTrigger value="sales"><Truck className="w-4 h-4 mr-1" /> Sales & Dispatch</TabsTrigger>
        </TabsList>

        <TabsContent value="batches">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-lg">Per-Batch Profit & Loss</CardTitle>
              <PrintButton
                title="Per-Batch Profit & Loss"
                data={{
                  headers: ['Batch', 'Input (kg)', 'Cost (₦)', 'Revenue (₦)', 'P&L (₦)', 'Status'],
                  rows: batchPnL.map((b: any) => [
                    b.batchNumber,
                    (b.initialWeight?.toLocaleString() ?? '0') + ' kg',
                    fmt(b.cost),
                    fmt(b.rev),
                    fmt(b.pnl),
                    b.currentState?.replace(/_/g, ' ') || '—',
                  ]),
                }}
              />
            </CardHeader>
            <CardContent className="pt-4"><div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b"><th className="text-left py-2">Batch</th><th className="text-right py-2">Input</th><th className="text-right py-2">Cost</th><th className="text-right py-2">Revenue</th><th className="text-right py-2">P&L</th><th className="text-left py-2">Status</th></tr></thead>
              <tbody>
                {batchPnL.map(b => (
                  <tr key={b.id} className="border-b hover:bg-gray-50">
                    <td className="py-2 font-medium">{b.batchNumber}</td>
                    <td className="text-right py-2">{b.initialWeight?.toLocaleString()} kg</td>
                    <td className="text-right py-2 text-red-600">{fmt(b.cost)}</td>
                    <td className="text-right py-2 text-green-600">{fmt(b.rev)}</td>
                    <td className={`text-right py-2 font-bold ${b.pnl >= 0 ? 'text-green-600' : 'text-red-600'}`}>{fmt(b.pnl)}</td>
                    <td className="py-2"><Badge variant="outline" className="text-xs">{b.currentState?.replace(/_/g, ' ')}</Badge></td>
                  </tr>
                ))}
                {batchPnL.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-gray-400">No batches yet</td></tr>}
              </tbody>
            </table>
          </div></CardContent></Card>
        </TabsContent>

        <TabsContent value="expenses" className="space-y-4">
          <div className="flex justify-end"><Button className="bg-green-600 hover:bg-green-700" onClick={() => setShowExpenseForm(!showExpenseForm)}><Plus className="w-4 h-4 mr-1" /> Add Expense</Button></div>
          {showExpenseForm && (
            <Card className="border-green-200"><CardHeader><CardTitle className="text-lg">New Expense</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                  <div><Label className="text-xs">Category</Label><select value={expForm.category} onChange={e => setExpForm({ ...expForm, category: e.target.value })} className="w-full mt-1 rounded-md border px-2 py-2 text-sm">{EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
                  <div><Label className="text-xs">Amount (₦)</Label><Input type="number" value={expForm.amount} onChange={e => setExpForm({ ...expForm, amount: e.target.value })} className="mt-1" /></div>
                  <div><Label className="text-xs">Date</Label><Input type="date" value={expForm.date} onChange={e => setExpForm({ ...expForm, date: e.target.value })} className="mt-1" /></div>
                  <div><Label className="text-xs">Batch (optional)</Label><select value={expForm.batchId} onChange={e => setExpForm({ ...expForm, batchId: e.target.value })} className="w-full mt-1 rounded-md border px-2 py-2 text-sm"><option value="">— Unlinked —</option>{batches.map(b => <option key={b.id} value={b.id}>{b.batchNumber}</option>)}</select></div>
                  <div><Label className="text-xs">Paid To (vendor)</Label><Input value={expForm.vendorName} onChange={e => setExpForm({ ...expForm, vendorName: e.target.value })} className="mt-1" /></div>
                  <div><Label className="text-xs">Description</Label><Input value={expForm.description} onChange={e => setExpForm({ ...expForm, description: e.target.value })} className="mt-1" /></div>
                </div>
                <Button className="bg-green-600 hover:bg-green-700" onClick={handleAddExpense}>Save Expense</Button>
              </CardContent></Card>
          )}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-lg">Expenses</CardTitle>
              <PrintButton
                title="Expenses Register"
                data={{
                  headers: ['Date', 'Description', 'Category', 'Batch', 'Amount (₦)', 'Status'],
                  rows: expenses.map((e: any) => [
                    e.date,
                    e.description,
                    e.category,
                    batches.find((b: any) => b.id === e.batchId)?.batchNumber || '—',
                    fmt(e.amount),
                    e.paymentStatus || 'unpaid',
                  ]),
                }}
              />
            </CardHeader>
            <CardContent className="pt-4"><div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b"><th className="text-left py-2">Date</th><th className="text-left py-2">Description</th><th className="text-left py-2">Batch</th><th className="text-right py-2">Amount</th><th className="text-left py-2">Payment</th><th className="text-right py-2"></th></tr></thead>
              <tbody>
                {expenses.map(e => (
                  <tr key={e.id} className="border-b hover:bg-gray-50">
                    <td className="py-2">{e.date}</td>
                    <td className="py-2">{e.description}<span className="text-xs text-gray-400 ml-1">({e.category})</span></td>
                    <td className="py-2 text-xs">{batches.find(b => b.id === e.batchId)?.batchNumber || '—'}</td>
                    <td className="text-right py-2 font-medium">{fmt(e.amount)}</td>
                    <td className="py-2">{payBadge(e.paymentStatus || 'unpaid')}</td>
                    <td className="text-right py-2">{(e.paymentStatus !== 'paid') && <Button size="sm" variant="outline" onClick={() => openPay('expense', e, e.description, e.amount, e.amountPaid || 0)}><Banknote className="w-4 h-4 mr-1" /> Pay</Button>}</td>
                  </tr>
                ))}
                {expenses.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-gray-400">No expenses recorded</td></tr>}
              </tbody>
            </table>
          </div></CardContent></Card>
        </TabsContent>

        <TabsContent value="sales" className="space-y-4">
          <div className="flex justify-end"><Button className="bg-green-600 hover:bg-green-700" onClick={() => setShowDispatchForm(!showDispatchForm)}><Plus className="w-4 h-4 mr-1" /> New Dispatch</Button></div>
          {showDispatchForm && (
            <Card className="border-green-200"><CardHeader><CardTitle className="text-lg">New Sale / Dispatch</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                  <div><Label className="text-xs">Batch</Label><select value={dispForm.batchId} onChange={e => setDispForm({ ...dispForm, batchId: e.target.value })} className="w-full mt-1 rounded-md border px-2 py-2 text-sm"><option value="">Select…</option>{batches.map(b => <option key={b.id} value={b.id}>{b.batchNumber}</option>)}</select></div>
                  <div><Label className="text-xs">Buyer</Label><select value={dispForm.buyerId} onChange={e => setDispForm({ ...dispForm, buyerId: e.target.value })} className="w-full mt-1 rounded-md border px-2 py-2 text-sm"><option value="">Select…</option>{buyers.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
                  <div><Label className="text-xs">Quantity (kg)</Label><Input type="number" value={dispForm.quantityKg} onChange={e => setDispForm({ ...dispForm, quantityKg: e.target.value })} className="mt-1" /></div>
                  <div><Label className="text-xs">Price / kg (₦)</Label><Input type="number" value={dispForm.pricePerKg} onChange={e => setDispForm({ ...dispForm, pricePerKg: e.target.value })} className="mt-1" /></div>
                  <div><Label className="text-xs">Date</Label><Input type="date" value={dispForm.date} onChange={e => setDispForm({ ...dispForm, date: e.target.value })} className="mt-1" /></div>
                </div>
                {dispForm.quantityKg && dispForm.pricePerKg && <p className="text-sm text-green-700 font-medium">Total: {fmt(parseFloat(dispForm.quantityKg) * parseFloat(dispForm.pricePerKg))}</p>}
                <Button className="bg-green-600 hover:bg-green-700" onClick={handleAddDispatch}>Save Dispatch</Button>
              </CardContent></Card>
          )}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <CardTitle className="text-lg">Sales & Dispatch</CardTitle>
              <PrintButton
                title="Sales & Dispatch Register"
                data={{
                  headers: ['Date', 'Batch', 'Buyer', 'Qty (kg)', 'Total (₦)', 'Owed (₦)', 'Status'],
                  rows: dispatches.map((d: any) => [
                    d.dispatchDate || d.date,
                    d.batchNumber || batches.find((b: any) => b.id === d.batchId)?.batchNumber || '—',
                    d.buyerName || buyers.find((b: any) => b.id === d.buyerId)?.name || '—',
                    (d.quantityKg?.toLocaleString() ?? '0') + ' kg',
                    fmt(d.totalAmount),
                    fmt(d.amountOutstanding || 0),
                    d.paymentStatus || 'unpaid',
                  ]),
                }}
              />
            </CardHeader>
            <CardContent className="pt-4"><div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b"><th className="text-left py-2">Date</th><th className="text-left py-2">Batch</th><th className="text-left py-2">Buyer</th><th className="text-right py-2">Qty</th><th className="text-right py-2">Total</th><th className="text-right py-2">Owed</th><th className="text-left py-2">Payment</th><th className="text-right py-2"></th></tr></thead>
              <tbody>
                {dispatches.map(d => (
                  <tr key={d.id} className="border-b hover:bg-gray-50">
                    <td className="py-2">{d.dispatchDate || d.date}</td>
                    <td className="py-2">{d.batchNumber || batches.find(b => b.id === d.batchId)?.batchNumber || '—'}</td>
                    <td className="py-2">{d.buyerName || buyers.find(b => b.id === d.buyerId)?.name || '—'}</td>
                    <td className="text-right py-2">{d.quantityKg?.toLocaleString()} kg</td>
                    <td className="text-right py-2 font-medium">{fmt(d.totalAmount)}</td>
                    <td className="text-right py-2 text-amber-600">{fmt(d.amountOutstanding || 0)}</td>
                    <td className="py-2">{payBadge(d.paymentStatus || 'unpaid')}</td>
                    <td className="text-right py-2">{(d.paymentStatus !== 'paid') && <Button size="sm" variant="outline" onClick={() => openPay('dispatch', d, `Dispatch ${d.dispatchNumber || d.id}`, d.totalAmount, d.amountPaid || 0)}><Banknote className="w-4 h-4 mr-1" /> Receive</Button>}</td>
                  </tr>
                ))}
                {dispatches.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-gray-400">No dispatches recorded</td></tr>}
              </tbody>
            </table>
          </div></CardContent></Card>
        </TabsContent>
      </Tabs>

      {/* Payment modal */}
      {payTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <Card className="w-full max-w-md">
            <CardHeader><CardTitle className="text-lg">Record Payment</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-gray-600">{payTarget.label} — balance <strong>{fmt(payTarget.amount - payTarget.paid)}</strong></p>
              {error && <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</div>}
              <div><Label className="text-xs">Amount (₦)</Label><Input type="number" value={payForm.amountPaid} onChange={e => setPayForm({ ...payForm, amountPaid: e.target.value })} className="mt-1" /></div>
              <div><Label className="text-xs">Account Number *</Label><Input value={payForm.accountNumber} onChange={e => setPayForm({ ...payForm, accountNumber: e.target.value })} className="mt-1" /></div>
              <div><Label className="text-xs">Account Name *</Label><Input value={payForm.accountName} onChange={e => setPayForm({ ...payForm, accountName: e.target.value })} className="mt-1" /></div>
              <div><Label className="text-xs">Bank *</Label><Input value={payForm.bankName} onChange={e => setPayForm({ ...payForm, bankName: e.target.value })} className="mt-1" /></div>
              <div className="grid grid-cols-2 gap-3">
                <div><Label className="text-xs">Method</Label><select value={payForm.paymentMethod} onChange={e => setPayForm({ ...payForm, paymentMethod: e.target.value })} className="w-full mt-1 rounded-md border px-2 py-2 text-sm">{PAY_METHODS.map(m => <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>)}</select></div>
                <div><Label className="text-xs">Date</Label><Input type="date" value={payForm.date} onChange={e => setPayForm({ ...payForm, date: e.target.value })} className="mt-1" /></div>
              </div>
              <div className="flex gap-2 pt-2">
                <Button className="flex-1 bg-green-600 hover:bg-green-700" onClick={handleRecordPayment}><CheckCircle className="w-4 h-4 mr-1" /> Record & Clear</Button>
                <Button variant="outline" onClick={() => setPayTarget(null)}>Cancel</Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
