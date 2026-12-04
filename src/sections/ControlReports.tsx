// ============================================================================
// CONTROL REPORTS — one-click spreadsheets (CSV, opens in Excel/Sheets)
// ============================================================================
import { useState } from 'react';
import { db } from '@/services/database';
import { Card, Button, Notice } from '@/components/simple';
import { Download } from 'lucide-react';

function toCsv(rows: any[], cols: [string, string][]) {
  const esc = (v: any) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.map(c => c[1]).join(','), ...rows.map(r => cols.map(c => esc(r[c[0]])).join(','))].join('\r\n');
}
function download(name: string, csv: string) {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const stamp = () => new Date().toISOString().slice(0, 10);

const REPORTS: { key: string; title: string; hint: string; make: () => Promise<[string, string]> }[] = [
  { key: 'batches', title: 'Batch reconciliation', hint: 'Every batch: kg in, sorted, into production, bagged, yield, rating', make: async () => {
    const b = await db.getBatches();
    return [`batch-reconciliation-${stamp()}.csv`, toCsv(b, [['batchNumber', 'Batch'], ['status', 'Status'], ['rating', 'Rating'], ['lotCount', 'Lots'], ['inputKg', 'Received kg'], ['sortedLotsKg', 'Bought sorted kg'], ['unsortedLotsKg', 'Bought unsorted kg'],
      ['sortingOutputKg', 'Sorted output kg'], ['sortingWasteKg', 'Sorting waste kg'], ['unaccountedKg', 'Unaccounted kg'], ['productionInputKg', 'Into production kg'], ['dryerOutputKg', 'Dryer reading kg'], ['bagCount', 'Bags'], ['baggedKg', 'Bagged kg'],
      ['yieldPct', 'Yield %'], ['costPerKg', 'Material cost per bagged kg'], ['openedAt', 'Opened'], ['filledAt', 'Complete'], ['closedAt', 'Closed'], ['closedByName', 'Closed by']])];
  } },
  { key: 'lots', title: 'Purchases & gate weights', hint: 'Every lot: buyer, supplier, kg paid for vs received, moisture, QC flag, batch', make: async () => {
    const l = await db.getLots();
    return [`purchases-${stamp()}.csv`, toCsv(l, [['lotNumber', 'Lot'], ['purchaseDate', 'Date'], ['vendorName', 'Supplier'], ['buyerName', 'Bought by'], ['sortStatus', 'Sorted/unsorted'], ['fieldWeightKg', 'Kg paid for'], ['receivedKg', 'Kg at gate'],
      ['varianceKg', 'Short kg'], ['variancePct', 'Short %'], ['moisturePct', 'Moisture %'], ['contaminationPct', 'Dirt %'], ['payableKg', 'Payable kg'], ['pricePerKg', '₦/kg'], ['totalCost', 'Value ₦'], ['amountPaid', 'Paid ₦'],
      ['paymentChannel', 'Paid by'], ['qcStatus', 'QC'], ['qcNotes', 'QC notes'], ['receivedByName', 'Weighed by'], ['batchNumber', 'Batch'], ['status', 'Status']])];
  } },
  { key: 'buyers', title: 'Buyer scorecard', hint: 'Per buyer: kg paid for vs received, short %, flagged lots, ₦ per received kg', make: async () => {
    const r = await db.getBuyerScorecard();
    return [`buyer-scorecard-${stamp()}.csv`, toCsv(r, [['buyer_name', 'Buyer'], ['lots', 'Lots'], ['kg_paid_for', 'Kg paid for'], ['kg_received', 'Kg received'], ['kg_short', 'Kg short'], ['short_pct', 'Short %'], ['flagged_lots', 'Flagged lots'], ['avg_price', 'Avg ₦/kg'], ['cost_per_received_kg', '₦ per received kg'], ['avg_moisture', 'Avg moisture %'], ['spend', 'Spend ₦']])];
  } },
  { key: 'vendors', title: 'Supplier scorecard', hint: 'Per supplier: quality, short weight, average batch yield', make: async () => {
    const r = await db.getVendorScorecard();
    return [`supplier-scorecard-${stamp()}.csv`, toCsv(r, [['vendor_name', 'Supplier'], ['lots', 'Lots'], ['kg_received', 'Kg received'], ['short_pct', 'Short %'], ['avg_moisture', 'Avg moisture %'], ['avg_contamination', 'Avg dirt %'], ['avg_price', 'Avg ₦/kg'], ['flagged_lots', 'Flagged lots'], ['avg_batch_yield', 'Avg batch yield %']])];
  } },
  { key: 'bags', title: 'Bag register', hint: 'Every labelled bag: number, batch, weight, operator, dispatched or not', make: async () => {
    const r = await db.getBags();
    return [`bag-register-${stamp()}.csv`, toCsv(r, [['bagNumber', 'Bag'], ['batchNumber', 'Batch'], ['weightKg', 'Kg'], ['moisturePct', 'Moisture %'], ['operatorName', 'Operator'], ['createdAt', 'Bagged at'], ['reprintCount', 'Reprints'], ['voided', 'Voided'], ['voidReason', 'Void reason'], ['dispatched', 'Dispatched']])];
  } },
  { key: 'bills', title: 'Bills & payments', hint: 'Every bill with who requested, approved and paid it', make: async () => {
    const r = await db.getExpenses();
    return [`bills-${stamp()}.csv`, toCsv(r, [['createdAt', 'Requested'], ['description', 'For'], ['category', 'Type'], ['amount', 'Amount ₦'], ['payee', 'Payee'], ['accountNumber', 'Account'], ['approvalStatus', 'Status'], ['requestedByName', 'Requested by'], ['approvedByName', 'Approved/rejected by'], ['paidByName', 'Paid by'], ['paymentMethod', 'Method'], ['paymentReference', 'Reference'], ['rejectReason', 'Reject reason']])];
  } },
];

export function ControlReports() {
  const [busy, setBusy] = useState(''); const [error, setError] = useState('');
  const go = async (r: typeof REPORTS[number]) => { setBusy(r.key); setError(''); try { const [name, csv] = await r.make(); download(name, csv); } catch (e: any) { setError(e.message); } finally { setBusy(''); } };
  return (
    <Card>
      <h2 className="font-bold text-lg">Control reports — download</h2>
      <p className="text-sm text-gray-500 mb-4">Spreadsheets for weekly checks and for your accountant. They open in Excel or Google Sheets.</p>
      {error && <div className="mb-3"><Notice tone="bad">{error}</Notice></div>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {REPORTS.map(r => (
          <div key={r.key} className="border rounded-xl p-4 flex flex-col gap-2">
            <p className="font-semibold">{r.title}</p><p className="text-xs text-gray-500 flex-1">{r.hint}</p>
            <Button variant="secondary" busy={busy === r.key} onClick={() => go(r)}><Download className="w-4 h-4" />Download</Button>
          </div>))}
      </div>
    </Card>
  );
}
