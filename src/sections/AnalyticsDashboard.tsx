// ============================================================================
// ANALYTICS DASHBOARD — Live KPIs, yield, costs and trends from operations data
// ============================================================================

import { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { db } from '@/services/database';
import { TrendingUp, TrendingDown, Package, Scale, Wallet, Droplets } from 'lucide-react';

const fmt = (n: number) => `₦${(n || 0).toLocaleString()}`;

export function AnalyticsDashboard() {
  const [kpis, setKpis] = useState<any>(null);
  const [batches, setBatches] = useState<any[]>([]);
  const [monthlyRev, setMonthlyRev] = useState<any[]>([]);
  const [monthlyExp, setMonthlyExp] = useState<any[]>([]);
  const [stages, setStages] = useState<any[]>([]);
  const [bags, setBags] = useState<any[]>([]);

  useEffect(() => {
    (async () => {
      const [k, b, mr, me, s, g] = await Promise.all([
        db.getDashboardKPIs(), db.getBatches(),
        db.getMonthlyDispatchData(), db.getMonthlyExpenseData(), db.getProductionStages(), db.getBags(),
      ]);
      setKpis(k); setBatches(b); setMonthlyRev(mr); setMonthlyExp(me); setStages(s); setBags(g);
    })();
  }, []);

  if (!kpis) return <p className="text-gray-400 py-10 text-center">Loading analytics…</p>;

  const months = Array.from(new Set([...monthlyRev.map(m => m.month), ...monthlyExp.map(m => m.month)])).sort();
  const maxVal = Math.max(1, ...months.map(m => Math.max(monthlyRev.find(r => r.month === m)?.revenue || 0, monthlyExp.find(e => e.month === m)?.amount || 0)));

  const stageStats = ['grinding', 'washing', 'drying', 'bagging'].map(st => {
    const rows = stages.filter((s: any) => s.stage === st);
    const totalIn = rows.reduce((a: number, s: any) => a + (s.weightIn || 0), 0);
    const totalOut = rows.reduce((a: number, s: any) => a + (s.weightOut || 0), 0);
    return { stage: st, count: rows.length, totalIn, totalOut, loss: totalIn - totalOut, yield: totalIn > 0 ? (totalOut / totalIn) * 100 : 0 };
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold">Analytics</h2>
        <p className="text-sm text-gray-500">Live performance metrics from your operations data</p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-sm text-gray-500"><Package className="w-4 h-4" /> Batches</div><p className="text-2xl font-bold">{kpis.totalBatches}</p><p className="text-xs text-gray-400">{kpis.activeBatches} active</p></CardContent></Card>
        <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-sm text-gray-500"><Scale className="w-4 h-4" /> Overall Yield</div><p className="text-2xl font-bold text-green-600">{kpis.overallYield.toFixed(1)}%</p><p className="text-xs text-gray-400">{kpis.totalOutputKg.toLocaleString()} / {kpis.totalInputKg.toLocaleString()} kg</p></CardContent></Card>
        <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-sm text-gray-500"><Wallet className="w-4 h-4" /> Net Profit</div><p className={`text-2xl font-bold ${kpis.netProfit >= 0 ? 'text-green-600' : 'text-red-600'}`}>{fmt(kpis.netProfit)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><div className="flex items-center gap-2 text-sm text-gray-500"><TrendingUp className="w-4 h-4" /> Avg Cost / kg</div><p className="text-2xl font-bold">{fmt(Math.round(kpis.avgCostPerKg))}</p></CardContent></Card>
      </div>

      {/* Revenue vs expenses by month */}
      <Card>
        <CardHeader><CardTitle className="text-lg">Revenue vs Expenses (monthly)</CardTitle></CardHeader>
        <CardContent>
          {months.length === 0 ? <p className="text-sm text-gray-400 py-6 text-center">No financial data yet</p> : (
            <div className="space-y-3">
              {months.map(m => {
                const rev = monthlyRev.find(r => r.month === m)?.revenue || 0;
                const exp = monthlyExp.find(e => e.month === m)?.amount || 0;
                return (
                  <div key={m}>
                    <div className="flex justify-between text-xs text-gray-500 mb-1"><span>{m}</span><span>{fmt(rev)} / {fmt(exp)}</span></div>
                    <div className="flex gap-1 h-4">
                      <div className="bg-green-500 rounded" style={{ width: `${(rev / maxVal) * 100}%` }} title={`Revenue ${fmt(rev)}`} />
                      <div className="bg-red-400 rounded" style={{ width: `${(exp / maxVal) * 100}%` }} title={`Expenses ${fmt(exp)}`} />
                    </div>
                  </div>
                );
              })}
              <div className="flex gap-4 text-xs text-gray-500 pt-1"><span className="flex items-center gap-1"><span className="w-3 h-3 bg-green-500 rounded inline-block" /> Revenue</span><span className="flex items-center gap-1"><span className="w-3 h-3 bg-red-400 rounded inline-block" /> Expenses</span></div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Stage efficiency */}
        <Card>
          <CardHeader><CardTitle className="text-lg">Stage Efficiency</CardTitle></CardHeader>
          <CardContent><div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b"><th className="text-left py-2">Stage</th><th className="text-right py-2">Runs</th><th className="text-right py-2">In (kg)</th><th className="text-right py-2">Out (kg)</th><th className="text-right py-2">Loss</th><th className="text-right py-2">Yield</th></tr></thead>
              <tbody>
                {stageStats.map(s => (
                  <tr key={s.stage} className="border-b hover:bg-gray-50">
                    <td className="py-2 font-medium capitalize">{s.stage}</td>
                    <td className="text-right py-2">{s.count}</td>
                    <td className="text-right py-2">{s.totalIn.toLocaleString()}</td>
                    <td className="text-right py-2">{s.totalOut.toLocaleString()}</td>
                    <td className="text-right py-2 text-red-600">{s.loss.toLocaleString()}</td>
                    <td className="text-right py-2">{s.count ? <Badge className={s.yield >= 90 ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}>{s.yield.toFixed(1)}%</Badge> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div></CardContent>
        </Card>

        {/* Batch yield ranking */}
        <Card>
          <CardHeader><CardTitle className="text-lg">Batch Yield Ranking</CardTitle></CardHeader>
          <CardContent><div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b"><th className="text-left py-2">Batch</th><th className="text-right py-2">Input</th><th className="text-right py-2">Output</th><th className="text-right py-2">Bags (kg)</th><th className="text-right py-2">Yield</th><th className="text-left py-2">Audit</th></tr></thead>
              <tbody>
                {batches.map(b => {
                  const out = b.weights?.finalDryFlakes || 0;
                  const bBags = bags.filter(g => g.batchId === b.id);
                  const baggedKg = bBags.reduce((s, g) => s + (g.weightKg || 0), 0);
                  const closed = b.status === 'completed' || b.status === 'dispatched';
                  const finalOut = closed && baggedKg > 0 ? baggedKg : out;
                  const y = b.initialWeight > 0 ? (finalOut / b.initialWeight) * 100 : 0;
                  return (
                    <tr key={b.id} className="border-b hover:bg-gray-50">
                      <td className="py-2 font-medium">{b.batchNumber}</td>
                      <td className="text-right py-2">{b.initialWeight?.toLocaleString()} kg</td>
                      <td className="text-right py-2">{out > 0 ? `${out.toLocaleString()} kg` : '—'}</td>
                      <td className="text-right py-2">{bBags.length > 0 ? `${bBags.length} (${baggedKg.toLocaleString()})` : '—'}</td>
                      <td className="text-right py-2">{finalOut > 0 ? <Badge className={y >= 75 ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}>{y.toFixed(1)}%</Badge> : <Badge variant="outline">in progress</Badge>}</td>
                      <td className="py-2">{closed ? <Badge className="bg-purple-100 text-purple-800">closed</Badge> : <Badge variant="outline">open</Badge>}</td>
                    </tr>
                  );
                })}
                {batches.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-gray-400">No batches yet</td></tr>}
              </tbody>
            </table>
          </div></CardContent>
        </Card>
      </div>
    </div>
  );
}
