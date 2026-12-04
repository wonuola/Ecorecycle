// ============================================================================
// HOME — the owner's control view: what came in, what came out, what to check
// ============================================================================
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '@/services/database';
import { useAuth } from '@/hooks/useAuth';
import { Card, Stat, Badge, Progress, Empty, Button, useAsync, kg, naira, pct, dt } from '@/components/simple';
import { STATUS, ratingTone } from '@/sections/BatchesModule';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { HandCoins, Scale, Percent, Bell } from 'lucide-react';

export function Dashboard() {
  const { user, hasPermission } = useAuth();
  const navigate = useNavigate();
  const seeMoney = hasPermission('view_finance') || hasPermission('view_purchases');
  const { data } = useAsync(async () => {
    const [lots, batches, alerts, bills, buyers, vendors] = await Promise.all([
      db.getLots(), db.getBatches(), db.getAlerts(), hasPermission('request_bill') ? db.getExpenses() : Promise.resolve([]),
      hasPermission('view_reports') ? db.getBuyerScorecard() : Promise.resolve([]), hasPermission('view_reports') ? db.getVendorScorecard() : Promise.resolve([]),
    ]);
    return { lots, batches, alerts, bills, buyers, vendors };
  }, []);

  const m = useMemo(() => {
    if (!data) return null;
    const since = new Date(); since.setDate(1); since.setHours(0, 0, 0, 0);
    const month = (d?: string) => d && new Date(d) >= since;
    const bought = data.lots.filter((l: any) => month(l.createdAt) && l.status !== 'cancelled');
    const received = data.lots.filter((l: any) => month(l.receivedAt));
    const finished = data.batches.filter((b: any) => b.status === 'completed' && b.yieldPct != null);
    const owed = data.lots.filter((l: any) => l.status !== 'cancelled').reduce((s: number, l: any) => s + l.balanceOwed, 0);
    // last 8 weeks: kg received vs kg bagged
    const weeks: any[] = [];
    for (let i = 7; i >= 0; i--) {
      const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - start.getDay() - 7 * i);
      const end = new Date(start); end.setDate(end.getDate() + 7);
      const inW = (d?: string) => d && new Date(d) >= start && new Date(d) < end;
      weeks.push({ week: start.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }),
        Received: Math.round(data.lots.filter((l: any) => inW(l.receivedAt)).reduce((s: number, l: any) => s + (l.receivedKg || 0), 0)),
        Bagged: Math.round(data.batches.filter((b: any) => inW(b.closedAt)).reduce((s: number, b: any) => s + b.baggedKg, 0)) });
    }
    return {
      boughtKg: bought.reduce((s: number, l: any) => s + l.fieldWeightKg, 0), boughtNaira: bought.reduce((s: number, l: any) => s + l.totalCost, 0),
      receivedKg: received.reduce((s: number, l: any) => s + (l.receivedKg || 0), 0), shortKg: received.reduce((s: number, l: any) => s + Math.max(0, l.varianceKg || 0), 0),
      avgYield: finished.length ? finished.reduce((s: number, b: any) => s + b.yieldPct, 0) / finished.length : null,
      onLine: data.batches.find((b: any) => b.status === 'in_production'), filling: data.batches.find((b: any) => b.status === 'filling'),
      ready: data.batches.filter((b: any) => b.status === 'ready').length, owed,
      billsWaiting: data.bills.filter((b: any) => b.approvalStatus === 'requested'), billsToPay: data.bills.filter((b: any) => b.approvalStatus === 'approved'),
      openAlerts: data.alerts.filter((a: any) => !a.resolved), weeks, inTransit: data.lots.filter((l: any) => l.status === 'in_transit').length,
    };
  }, [data]);

  if (!m || !data) return <Empty>Loading…</Empty>;
  const hour = new Date().getHours();
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, {user?.name?.split(' ')[0]}</h1>
        <p className="text-gray-500">This month so far, and what needs attention.</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Bought this month" icon={HandCoins} value={kg(m.boughtKg)} hint={seeMoney ? naira(m.boughtNaira) : undefined} />
        <Stat label="Received at gate" icon={Scale} value={kg(m.receivedKg)} hint={<span className={m.shortKg > 0 ? 'text-red-600' : ''}>{kg(m.shortKg)} short vs paid</span>} />
        <Stat label="Average batch yield" icon={Percent} value={pct(m.avgYield)} tone={m.avgYield == null ? 'default' : m.avgYield >= 80 ? 'good' : m.avgYield >= 70 ? 'warn' : 'bad'} hint="Finished batches · bagged ÷ into production" />
        <Stat label="Open alerts" icon={Bell} value={m.openAlerts.length} tone={m.openAlerts.some((a: any) => a.severity === 'critical') ? 'bad' : m.openAlerts.length ? 'warn' : 'good'} hint={`${m.openAlerts.filter((a: any) => a.severity === 'critical').length} critical`} />
      </div>

      <div className="grid lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between mb-3"><h2 className="font-bold">Batch pipeline</h2><Button variant="ghost" className="h-8" onClick={() => navigate('/batches')}>All batches ›</Button></div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="rounded-lg bg-amber-50 p-3"><p className="text-xs font-semibold text-amber-700 uppercase">Filling</p>
              {m.filling ? <><p className="font-bold">{m.filling.batchNumber}</p><div className="my-1.5"><Progress value={m.filling.fillPct} tone="amber" /></div><p className="text-xs text-gray-600">{kg(m.filling.inputKg)} / {kg(m.filling.targetKg)} · {m.inTransit} truck(s) on the way</p></> : <p className="text-sm text-gray-500">—</p>}</div>
            <div className="rounded-lg bg-blue-50 p-3"><p className="text-xs font-semibold text-blue-700 uppercase">Complete, waiting</p><p className="text-2xl font-bold">{m.ready}</p><p className="text-xs text-gray-600">batch(es) ready for the line</p></div>
            <div className="rounded-lg bg-purple-50 p-3"><p className="text-xs font-semibold text-purple-700 uppercase">On the line</p>
              {m.onLine ? <><p className="font-bold">{m.onLine.batchNumber}</p><p className="text-xs text-gray-600">{m.onLine.bagCount} bags · {kg(m.onLine.baggedKg)} · yield so far {pct(m.onLine.productionInputKg ? 100 * m.onLine.baggedKg / m.onLine.productionInputKg : null)}</p></> : <p className="text-sm text-gray-500">Line idle</p>}</div>
          </div>
          <div className="h-56 mt-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={m.weeks}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="week" fontSize={11} /><YAxis fontSize={11} tickFormatter={(v) => `${v / 1000}t`} />
                <Tooltip formatter={(v: any) => kg(v)} /><Legend /><Bar dataKey="Received" fill="#94A3B8" radius={[3, 3, 0, 0]} /><Bar dataKey="Bagged" fill="#0B7A34" radius={[3, 3, 0, 0]} /></BarChart>
            </ResponsiveContainer>
          </div>
          <p className="text-xs text-gray-500">Weekly kg received at the gate vs kg of dry flake bagged from batches closed that week.</p>
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-3"><h2 className="font-bold">Needs attention</h2><Button variant="ghost" className="h-8" onClick={() => navigate('/alerts')}>Alerts ›</Button></div>
          {m.openAlerts.length === 0 && !m.billsWaiting.length ? <Empty>All clear.</Empty> : (
            <div className="space-y-2">
              {m.openAlerts.slice(0, 5).map((a: any) => <div key={a.id} className="text-sm border-l-4 pl-3 py-1" style={{ borderColor: a.severity === 'critical' ? '#dc2626' : a.severity === 'high' ? '#f59e0b' : '#60a5fa' }}><p className="font-semibold">{a.title}</p><p className="text-xs text-gray-500 line-clamp-2">{a.message}</p></div>)}
              {hasPermission('approve_bills') && m.billsWaiting.length > 0 && <button onClick={() => navigate('/bills')} className="w-full text-left text-sm border-l-4 border-gray-300 pl-3 py-1"><p className="font-semibold">{m.billsWaiting.length} bill(s) waiting for approval</p><p className="text-xs text-gray-500">{naira(m.billsWaiting.reduce((s: number, b: any) => s + b.amount, 0))}</p></button>}
              {hasPermission('pay_bills') && m.billsToPay.length > 0 && <button onClick={() => navigate('/bills')} className="w-full text-left text-sm border-l-4 border-gray-300 pl-3 py-1"><p className="font-semibold">{m.billsToPay.length} approved bill(s) to pay</p><p className="text-xs text-gray-500">{naira(m.billsToPay.reduce((s: number, b: any) => s + b.amount, 0))}</p></button>}
              {seeMoney && m.owed > 0 && <div className="text-sm border-l-4 border-gray-300 pl-3 py-1"><p className="font-semibold">{naira(m.owed)} still owed to suppliers</p></div>}
            </div>
          )}
        </Card>
      </div>

      {hasPermission('view_reports') && (
        <div className="grid lg:grid-cols-2 gap-5">
          <Card>
            <h2 className="font-bold mb-1">Buyers — weight paid for vs received</h2>
            <p className="text-xs text-gray-500 mb-3">A buyer whose deliveries keep arriving short is the first place to look for theft or a faulty field scale.</p>
            {data.buyers.length === 0 ? <Empty>No received purchases yet.</Empty> : (
              <table className="w-full text-sm"><thead><tr className="text-left text-gray-500 border-b"><th className="py-1.5">Buyer</th><th className="text-right">Lots</th><th className="text-right">Paid for</th><th className="text-right">Short</th><th className="text-right">Flagged</th><th className="text-right">₦/kg received</th></tr></thead>
                <tbody>{data.buyers.map((b: any) => <tr key={b.buyer_id} className="border-b last:border-0"><td className="py-1.5 font-semibold">{b.buyer_name}</td><td className="text-right">{b.lots}</td><td className="text-right">{kg(Number(b.kg_paid_for))}</td>
                  <td className="text-right"><Badge tone={Number(b.short_pct) > 2 ? 'red' : Number(b.short_pct) > 1 ? 'amber' : 'green'}>{pct(Number(b.short_pct))}</Badge></td><td className="text-right">{b.flagged_lots}</td><td className="text-right">{naira(Number(b.cost_per_received_kg))}</td></tr>)}</tbody></table>)}
          </Card>
          <Card>
            <h2 className="font-bold mb-1">Suppliers — quality</h2>
            <p className="text-xs text-gray-500 mb-3">Wet or dirty suppliers lower your yield. Pay them for payable kg, not gross kg.</p>
            {data.vendors.length === 0 ? <Empty>No received purchases yet.</Empty> : (
              <table className="w-full text-sm"><thead><tr className="text-left text-gray-500 border-b"><th className="py-1.5">Supplier</th><th className="text-right">Received</th><th className="text-right">Moisture</th><th className="text-right">Dirt</th><th className="text-right">Batch yield</th></tr></thead>
                <tbody>{data.vendors.map((v: any) => <tr key={v.vendor_id} className="border-b last:border-0"><td className="py-1.5 font-semibold">{v.vendor_name}{Number(v.flagged_lots) > 0 && <span className="ml-1 text-red-600 text-xs">⚑{v.flagged_lots}</span>}</td>
                  <td className="text-right">{kg(Number(v.kg_received))}</td><td className="text-right">{pct(Number(v.avg_moisture))}</td><td className="text-right">{pct(Number(v.avg_contamination))}</td><td className="text-right">{pct(v.avg_batch_yield != null ? Number(v.avg_batch_yield) : null)}</td></tr>)}</tbody></table>)}
          </Card>
        </div>
      )}

      <Card>
        <h2 className="font-bold mb-3">Recent batches</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {data.batches.slice(0, 4).map((b: any) => (
            <button key={b.id} onClick={() => navigate('/batches')} className="text-left border rounded-xl p-3 hover:border-green-600">
              <div className="flex justify-between items-center"><span className="font-bold">{b.batchNumber}</span>{b.rating ? <Badge tone={ratingTone(b.rating)}>{b.rating}</Badge> : <Badge tone={STATUS[b.status]?.tone}>{STATUS[b.status]?.label}</Badge>}</div>
              <p className="text-xs text-gray-500 mt-1">{kg(b.inputKg)} in · {b.bagCount ? `${kg(b.baggedKg)} bagged` : 'not bagged'} · {dt(b.openedAt)}</p>
            </button>))}
        </div>
      </Card>
    </div>
  );
}
