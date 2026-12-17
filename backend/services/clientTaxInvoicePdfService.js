const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { numberToIndianWords } = require('./offerLetterContent');
const billing = require('../config/companyBilling');

const PAGE = { width: 595.28, height: 841.89, margin: 40, bottom: 794 };
const CONTENT_W = PAGE.width - PAGE.margin * 2;
const C = {
  brand: '#0B6E4F',
  dark: '#064e3b',
  text: '#0f172a',
  muted: '#64748b',
  line: '#cbd5e1',
  soft: '#f1f5f9',
  white: '#ffffff',
};
const LOGO_PATH = path.join(__dirname, '..', 'assets', 'calxmap-logo.png');

// Column layout of the items table (sums to CONTENT_W = 515.28).
const COLS = [
  { key: 'no', label: '#', w: 24, align: 'left' },
  { key: 'item', label: 'Item', w: 151, align: 'left' },
  { key: 'rate', label: 'Rate / Item', w: 62, align: 'right' },
  { key: 'qty', label: 'Qty', w: 52, align: 'right' },
  { key: 'taxable', label: 'Taxable Value', w: 70, align: 'right' },
  { key: 'tax', label: 'Tax Amount', w: 90, align: 'right' },
  { key: 'amount', label: 'Amount', w: 66.28, align: 'right' },
];

const inr = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v) => `Rs. ${inr(v)}`;

function fmtDate(value) {
  if (!value) return '-';
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtQty(value) {
  const n = Number(value) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function amountInWords(total) {
  const value = Math.round(Number(total || 0) * 100) / 100;
  const rupees = Math.floor(value);
  const paise = Math.round((value - rupees) * 100);
  const words = `${numberToIndianWords(rupees)} Rupees`;
  return paise > 0
    ? `INR ${words} And ${numberToIndianWords(paise)} Paise Only.`
    : `INR ${words} Only.`;
}

function drawTableHeader(doc, y) {
  doc.rect(PAGE.margin, y, CONTENT_W, 24).fill(C.dark);
  let x = PAGE.margin;
  doc.font('Helvetica-Bold').fontSize(8).fillColor(C.white);
  COLS.forEach((col) => {
    doc.text(col.label, x + 5, y + 8, { width: col.w - 10, align: col.align });
    x += col.w;
  });
  return y + 24;
}

function labelValue(doc, label, value, x, y, width) {
  doc.font('Helvetica').fontSize(8).fillColor(C.muted).text(label, x, y, { width });
  doc.font('Helvetica-Bold').fontSize(10).fillColor(C.text).text(value || '-', x, y + 11, { width });
}

/**
 * Renders a client GST tax invoice from a stored invoice record (or an in-memory draft with the
 * same fields). The record is a snapshot, so re-rendering always reproduces the original.
 */
function generateClientTaxInvoicePdf(invoice) {
  return new Promise((resolve, reject) => {
    // bottom margin 0: pagination is handled manually so the footer can sit below the content area.
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 36, left: PAGE.margin, right: PAGE.margin, bottom: 0 },
      bufferPages: true,
    });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    try {
      const customer = invoice.customer_snapshot || {};
      const items = Array.isArray(invoice.items) ? invoice.items : [];
      const intra = invoice.tax_type === 'cgst_sgst';
      const total = Number(invoice.total_amount) || 0;
      const paid = Number(invoice.paid_amount) || 0;
      const payable = Math.max(0, total - paid);

      // ---- Header ----
      doc.font('Helvetica-Bold').fontSize(13).fillColor(C.brand).text('TAX INVOICE', PAGE.margin, 40, { characterSpacing: 1.5 });
      doc.font('Helvetica').fontSize(8).fillColor(C.muted)
        .text('ORIGINAL FOR RECIPIENT', PAGE.margin, 43, { width: CONTENT_W, align: 'right', characterSpacing: 1 });

      doc.font('Helvetica-Bold').fontSize(17).fillColor(C.text).text(billing.legalName, PAGE.margin, 62, { width: 380 });
      doc.font('Helvetica-Bold').fontSize(9).fillColor(C.text)
        .text(`GSTIN ${billing.gstin}     PAN ${billing.pan}`, PAGE.margin, 84, { width: 380 });
      doc.font('Helvetica').fontSize(9).fillColor(C.muted);
      let hy = 97;
      billing.addressLines.forEach((line) => {
        doc.text(line, PAGE.margin, hy, { width: 380 });
        hy += 11;
      });
      doc.text(`Mobile ${billing.phone}   Email ${billing.email}`, PAGE.margin, hy, { width: 380 });
      doc.text(`Website ${billing.website}`, PAGE.margin, hy + 11, { width: 380 });

      if (fs.existsSync(LOGO_PATH)) {
        try { doc.image(LOGO_PATH, PAGE.width - PAGE.margin - 76, 58, { fit: [76, 76] }); } catch (_) { /* logo is optional */ }
      }

      // ---- Invoice meta ----
      let y = 158;
      doc.moveTo(PAGE.margin, y - 6).lineTo(PAGE.width - PAGE.margin, y - 6).strokeColor(C.line).lineWidth(0.8).stroke();
      labelValue(doc, 'Invoice #', invoice.invoice_number, PAGE.margin, y, 160);
      labelValue(doc, 'Invoice Date', fmtDate(invoice.invoice_date), PAGE.margin + 190, y, 150);
      labelValue(doc, 'Due Date', fmtDate(invoice.due_date), PAGE.margin + 360, y, 150);
      y += 36;

      // ---- Customer / billing / supply ----
      const colW = 250;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(C.muted).text('CUSTOMER DETAILS', PAGE.margin, y);
      doc.text('BILLING ADDRESS', PAGE.margin + 275, y);
      y += 13;
      const custTop = y;
      doc.font('Helvetica-Bold').fontSize(10).fillColor(C.text);
      if (customer.contact_person) {
        doc.text(customer.contact_person, PAGE.margin, y, { width: colW });
        y = doc.y;
      }
      doc.text(customer.name || '-', PAGE.margin, y, { width: colW });
      y = doc.y;
      doc.font('Helvetica').fontSize(9).fillColor(C.text);
      if (customer.gstin) { doc.text(`GSTIN: ${customer.gstin}`, PAGE.margin, y, { width: colW }); y = doc.y; }
      if (customer.pan) { doc.text(`PAN: ${customer.pan}`, PAGE.margin, y, { width: colW }); y = doc.y; }
      if (customer.phone) { doc.text(`Ph: ${customer.phone}`, PAGE.margin, y, { width: colW }); y = doc.y; }
      if (customer.email) { doc.text(customer.email, PAGE.margin, y, { width: colW }); y = doc.y; }
      const leftBottom = y;

      let ay = custTop;
      doc.font('Helvetica').fontSize(9).fillColor(C.text);
      (customer.address_lines || []).forEach((line) => {
        doc.text(line, PAGE.margin + 275, ay, { width: colW });
        ay = doc.y;
      });
      y = Math.max(leftBottom, ay) + 8;

      labelValue(doc, 'Place of Supply', `${invoice.place_of_supply_code}-${String(invoice.place_of_supply_name || '').toUpperCase()}`, PAGE.margin, y, 250);
      if (invoice.po_number) labelValue(doc, 'Reference', `PO Number - ${invoice.po_number}`, PAGE.margin + 275, y, 240);
      y += 32;

      // ---- Items table ----
      y = drawTableHeader(doc, y);
      items.forEach((item, index) => {
        const descW = COLS[1].w - 10;
        doc.font('Helvetica-Bold').fontSize(9);
        const descH = doc.heightOfString(item.description || '-', { width: descW });
        const rowH = Math.max(28, descH + (item.sac_code ? 12 : 0) + 12);
        if (y + rowH > PAGE.bottom) {
          doc.addPage();
          y = drawTableHeader(doc, 40);
        }
        let x = PAGE.margin;
        const cells = {
          no: String(index + 1),
          rate: inr(item.rate),
          qty: `${fmtQty(item.quantity)} ${item.unit_label || ''}`.trim(),
          taxable: inr(item.taxable_value),
          tax: `${inr(item.tax_amount)} (${Math.round((Number(item.tax_rate) || 0) * 100)}%)`,
          amount: inr(item.amount),
        };
        COLS.forEach((col) => {
          if (col.key === 'item') {
            doc.font('Helvetica-Bold').fontSize(9).fillColor(C.text).text(item.description || '-', x + 5, y + 8, { width: descW });
            if (item.sac_code) {
              doc.font('Helvetica').fontSize(8).fillColor(C.muted).text(`SAC: ${item.sac_code}`, x + 5, y + 9 + descH, { width: descW });
            }
          } else {
            const isMoney = col.key === 'amount' || col.key === 'rate';
            doc.font(isMoney ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(C.text)
              .text(cells[col.key], x + 5, y + 8, { width: col.w - 10, align: col.align });
          }
          x += col.w;
        });
        doc.moveTo(PAGE.margin, y + rowH).lineTo(PAGE.width - PAGE.margin, y + rowH).strokeColor(C.line).lineWidth(0.5).stroke();
        y += rowH;
      });

      // ---- Totals ----
      if (y + 170 > PAGE.bottom) { doc.addPage(); y = 40; }
      y += 6;
      const totalsX = PAGE.margin + 300;
      const totalsW = CONTENT_W - 300;
      const totalRow = (label, value, strong = false) => {
        doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(strong ? 11 : 9).fillColor(strong ? C.brand : C.text)
          .text(label, totalsX, y, { width: totalsW - 90 });
        doc.text(value, totalsX, y, { width: totalsW, align: 'right' });
        y += strong ? 19 : 14;
      };
      totalRow('Taxable Amount', money(invoice.taxable_amount));
      if (intra) {
        totalRow('CGST 9.0%', money(invoice.cgst_amount));
        totalRow('SGST 9.0%', money(invoice.sgst_amount));
      } else {
        totalRow('IGST 18.0%', money(invoice.igst_amount));
      }
      doc.moveTo(totalsX, y).lineTo(PAGE.width - PAGE.margin, y).strokeColor(C.line).lineWidth(0.8).stroke();
      y += 6;
      totalRow('Total', money(total), true);
      if (paid > 0) totalRow('Already paid', money(paid));

      const units = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
      doc.font('Helvetica').fontSize(8).fillColor(C.muted)
        .text(`Total Items / Qty : ${items.length} / ${fmtQty(units)}`, PAGE.margin, y - 56, { width: 250 });
      doc.font('Helvetica').fontSize(8.5).fillColor(C.text)
        .text(`Total amount (in words): ${amountInWords(total)}`, PAGE.margin, y + 4, { width: CONTENT_W });
      y += 22;
      doc.rect(PAGE.margin, y, CONTENT_W, 26).fill(C.soft);
      doc.font('Helvetica-Bold').fontSize(11).fillColor(C.dark)
        .text('Amount Payable:', PAGE.margin + 12, y + 8, { width: 200 });
      doc.fillColor(C.brand).text(money(payable), PAGE.margin, y + 8, { width: CONTENT_W - 12, align: 'right' });
      y += 36;

      // ---- Bank + signatory ----
      if (y + 100 > PAGE.bottom) { doc.addPage(); y = 40; }
      const bank = billing.bank;
      doc.font('Helvetica-Bold').fontSize(9).fillColor(C.text).text('Bank Details:', PAGE.margin, y);
      const bankRows = [
        ['Bank:', bank.name],
        ['Account Holder:', bank.accountHolder],
        ['Account #:', bank.accountNumber],
        ['IFSC Code:', bank.ifsc],
        ['Branch:', bank.branch],
      ];
      let by = y + 14;
      bankRows.forEach(([label, value]) => {
        doc.font('Helvetica').fontSize(8.5).fillColor(C.muted).text(label, PAGE.margin, by, { width: 90 });
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.text).text(value, PAGE.margin + 95, by, { width: 200 });
        by += 12;
      });
      doc.font('Helvetica').fontSize(9).fillColor(C.muted)
        .text(`For ${billing.legalName}`, PAGE.margin + 280, y + 4, { width: CONTENT_W - 280, align: 'right' });
      doc.moveTo(PAGE.width - PAGE.margin - 150, y + 58).lineTo(PAGE.width - PAGE.margin, y + 58).strokeColor(C.line).lineWidth(0.8).stroke();
      doc.font('Helvetica').fontSize(8.5).fillColor(C.muted)
        .text('Authorized Signatory', PAGE.margin + 280, y + 63, { width: CONTENT_W - 280, align: 'right' });
      y = Math.max(by, y + 82) + 6;

      // ---- Notes + terms ----
      const block = (title, body) => {
        doc.font('Helvetica').fontSize(8);
        const h = doc.heightOfString(body, { width: CONTENT_W, lineGap: 1.5 }) + 19;
        if (y + h > PAGE.bottom) { doc.addPage(); y = 40; }
        doc.font('Helvetica-Bold').fontSize(9).fillColor(C.text).text(title, PAGE.margin, y);
        doc.font('Helvetica').fontSize(8).fillColor(C.muted).text(body, PAGE.margin, y + 12, { width: CONTENT_W, lineGap: 1.5 });
        y += h;
      };
      if (invoice.notes) block('Notes:', invoice.notes);
      block('Terms and Conditions:', billing.terms.map((line, i) => `${i + 1}. ${line}`).join('\n'));
      block('Declaration:', billing.declaration);

      // ---- Footer on every page ----
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i += 1) {
        doc.switchToPage(i);
        doc.font('Helvetica').fontSize(8).fillColor(C.muted)
          .text(`Page ${i + 1} / ${range.count}  •  This is a computer generated invoice.`, PAGE.margin, 815, {
            width: CONTENT_W,
            align: 'left',
          });
      }
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

module.exports = { generateClientTaxInvoicePdf };
