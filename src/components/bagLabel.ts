// ============================================================================
// BAG LABEL — 100 × 75 mm thermal label, printed from the dryer line
// ============================================================================
import QRCode from 'qrcode';
import JsBarcode from 'jsbarcode';

// Code 128 barcode as inline SVG (scannable by any USB/Bluetooth barcode scanner)
function barcodeSvg(text: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  JsBarcode(svg, text, { format: 'CODE128', width: 1.6, height: 38, displayValue: true, fontSize: 11, margin: 0, textMargin: 1, font: 'Arial' });
  svg.setAttribute('preserveAspectRatio', 'none');
  return svg.outerHTML;
}

const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);

export async function labelHtml(labels: any[]) {
  const parts = await Promise.all(labels.map(async (l) => {
    const qr = await QRCode.toDataURL(l.qr || l.bag_number, { margin: 0, width: 220, errorCorrectionLevel: 'M' });
    const lots = (l.lots || []).map((x: any) => esc(x.lot)).join(', ');
    return `<section class="label">
      <div class="top"><div><div class="co">BAMBOO TRYBE LTD · OSOGBO</div><div class="bag">${esc(l.bag_number)}</div></div>${l.reprint ? '<div class="re">REPRINT</div>' : ''}</div>
      <div class="mid">
        <img src="${qr}" alt="QR"/>
        <div class="facts">
          <div class="w">${esc(Number(l.weight_kg).toFixed(1))} kg</div>
          <div><b>Batch</b> ${esc(l.batch_number)} · bag ${esc(l.seq)}</div>
          <div><b>Product</b> ${esc(l.material)}</div>
          ${l.moisture_pct != null ? `<div><b>Moisture</b> ${esc(l.moisture_pct)}%</div>` : ''}
          <div><b>Bagged</b> ${esc(l.date)}</div>
          <div><b>By</b> ${esc(l.operator)}</div>
        </div>
      </div>
      <div class="bc">${barcodeSvg(String(l.bag_number))}</div>
      <div class="lots"><b>Source lots:</b> ${lots}</div>
    </section>`;
  }));
  return `<!doctype html><html><head><meta charset="utf-8"><title>Bag labels</title><style>
    @page { size: 100mm 75mm; margin: 0 }
    * { box-sizing: border-box } body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #000 }
    .label { width: 100mm; height: 75mm; padding: 3mm 5mm; page-break-after: always; display: flex; flex-direction: column; gap: 1.2mm; border-top: 3mm solid #0B7A34; overflow: hidden }
    .top { display: flex; justify-content: space-between; align-items: flex-start }
    .co { font-size: 7pt; letter-spacing: .5px; color: #0B4D2A; font-weight: bold }
    .bag { font-size: 15pt; font-weight: 900; letter-spacing: .3px }
    .re { border: 1.5px solid #000; font-size: 8pt; font-weight: bold; padding: 1mm 2mm }
    .mid { display: flex; gap: 4mm; align-items: flex-start }
    .mid img { width: 24mm; height: 24mm }
    .bc svg { width: 90mm; height: 13mm; display: block }
    .facts { font-size: 8pt; line-height: 1.3 }
    .w { font-size: 20pt; font-weight: 900; line-height: 1; margin-bottom: 1.5mm }
    .lots { font-size: 6.5pt; border-top: 0.3mm solid #999; padding-top: 1mm; margin-top: auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  </style></head><body>${parts.join('')}</body></html>`;
}

// Print through a hidden frame (no pop-up blocker problems)
export async function printLabels(labels: any[]) {
  const html = await labelHtml(labels);
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentWindow!.document;
  doc.open(); doc.write(html); doc.close();
  setTimeout(() => {
    try { frame.contentWindow!.focus(); frame.contentWindow!.print(); } catch { /* print blocked (e.g. preview frame) */ }
    setTimeout(() => frame.remove(), 60000);
  }, 400);
  return html;
}
