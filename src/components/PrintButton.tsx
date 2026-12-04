import { Button } from '@/components/ui/button';
import { Printer } from 'lucide-react';

interface PrintTableData {
  headers: string[];
  rows: (string | number | undefined | null)[][];
}

interface PrintButtonProps {
  title: string;
  subtitle?: string;
  data: PrintTableData;
  variant?: 'default' | 'outline' | 'ghost';
  size?: 'default' | 'sm' | 'lg' | 'icon';
  className?: string;
}

export function PrintButton({ title, subtitle, data, variant = 'outline', size = 'sm', className = '' }: PrintButtonProps) {
  const handlePrint = () => {
    const now = new Date().toLocaleString('en-NG', {
      dateStyle: 'medium', timeStyle: 'short'
    });

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; padding: 16px; color: #1f2937; font-size: 11pt; }
    .header { text-align: center; border-bottom: 2px solid #16a34a; padding-bottom: 10px; margin-bottom: 14px; }
    .header h1 { margin: 0 0 4px; font-size: 16pt; color: #15803d; }
    .header p { margin: 0; font-size: 9pt; color: #6b7280; }
    .meta { display: flex; justify-content: space-between; font-size: 9pt; color: #6b7280; margin-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 10pt; }
    th { background: #f0fdf4 !important; color: #15803d; font-weight: 600; text-align: left; padding: 7px 8px; border-bottom: 2px solid #16a34a; }
    td { padding: 6px 8px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
    tr:nth-child(even) td { background: #f9fafb !important; }
    .footer { margin-top: 14px; font-size: 8pt; color: #9ca3af; text-align: center; border-top: 1px solid #e5e7eb; padding-top: 8px; }
    .print-btn { display: inline-block; padding: 10px 24px; background: #16a34a; color: #fff; border: none; border-radius: 6px; cursor: pointer; font-size: 11pt; font-family: inherit; margin-top: 12px; }
    .print-btn:hover { background: #15803d; }
    .no-print { text-align: center; margin-top: 10px; }
    @media print {
      .no-print { display: none !important; }
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(title)}</h1>
    ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
  </div>
  <div class="meta">
    <span>EcoRecycle Factory Management System</span>
    <span>Printed: ${now}</span>
  </div>
  <table>
    <thead>
      <tr>${data.headers.map(h => `<th>${escapeHtml(String(h))}</th>`).join('')}</tr>
    </thead>
    <tbody>
      ${data.rows.length === 0
        ? `<tr><td colspan="${data.headers.length}" style="text-align:center;color:#9ca3af;padding:20px;">No records</td></tr>`
        : data.rows.map(row => `<tr>${row.map(cell => `<td>${escapeHtml(String(cell ?? '—'))}</td>`).join('')}</tr>`).join('')}
    </tbody>
  </table>
  <div class="footer">
    Bamboo Trybe Limited, Osogbo, Osun State, Nigeria — EcoRecycle Factory Management System
  </div>
  <div class="no-print">
    <button class="print-btn" onclick="window.print();return false;">Print / Save as PDF</button>
  </div>
  <script>
    (function(){
      var printed = false;
      function doPrint(){
        if (printed) return;
        printed = true;
        window.focus();
        window.print();
      }
      if (document.readyState === 'complete') { doPrint(); }
      else { window.addEventListener('load', doPrint); setTimeout(doPrint, 500); }
    })();
  </script>
</body>
</html>`;

    // Open in a new window — more reliable than iframe for cross-browser print
    const printWin = window.open('', '_blank');
    if (!printWin) {
      // Popup blocked — fall back to current window print
      window.print();
      return;
    }

    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
  };

  return (
    <Button variant={variant} size={size} className={className} onClick={handlePrint}>
      <Printer className="w-4 h-4 mr-1" /> Print
    </Button>
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
