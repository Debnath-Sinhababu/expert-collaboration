const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { numberToIndianWords } = require('./offerLetterContent');
const billing = require('../config/companyBilling');

const PAGE = { width: 595.28, height: 841.89, margin: 40 };
const WIDTH = PAGE.width - PAGE.margin * 2;
const COLOR = {
  accent: '#2563eb', text: '#0f172a', muted: '#64748b', line: '#bfdbfe', soft: '#f8fafc',
};
const ASSETS = path.join(__dirname, '..', 'assets');
const LOGO = path.join(ASSETS, 'calxmap-invoice-logo.png');
// Same seal, signature and signatory as the offer letter.
const SIGNATURE = path.join(ASSETS, 'offer-letter-signature.png');
const SEAL = path.join(ASSETS, 'offer-letter-seal.png');
const SIGNATORY = { name: 'Navdeep Sharma', designation: 'Founder and CEO' };

// Helvetica has no rupee glyph, hence "Rs.".
const inr = (value) => Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (value) => `Rs. ${inr(value)}`;

function formatDate(value) {
  if (!value) return '-';
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? String(value)
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

const trimNumber = (value) => String(Number(Number(value).toFixed(2)));

function quantityLabel(work, quantity) {
  const unit = { hour: 'HRS', day: 'DAYS', session: 'SESSIONS', month: 'MONTHS' }[work.unit_short];
  return unit ? `${trimNumber(quantity)} ${unit}` : `${trimNumber(quantity)} PACKAGE`;
}

/**
 * What this invoice pays for. Invoices issued before hours/percentage entry have no
 * `payment` in the snapshot, so the quantity is worked back from the amount.
 */
function paymentOf(invoice) {
  const { work, payment } = invoice.snapshot;
  const amount = Math.round((Number(invoice.gross_amount) - Number(invoice.extras_total || 0)) * 100) / 100;
  if (payment) return { ...payment, amount };
  const rate = Number(work.rate) || 0;
  return { basis: 'amount', quantity: rate > 0 ? Math.round((amount / rate) * 100) / 100 : 0, percent: null, amount };
}


function amountInWords(total) {
  const value = Math.round(Number(total || 0) * 100) / 100;
  const rupees = Math.floor(value);
  const paise = Math.round((value - rupees) * 100);
  const tail = paise > 0 ? ` And ${numberToIndianWords(paise)} Paise` : '';
  return `INR ${numberToIndianWords(rupees)} Rupees${tail} Only.`;
}

function rule(doc, y, color = COLOR.line) {
  doc.moveTo(PAGE.margin, y).lineTo(PAGE.width - PAGE.margin, y).lineWidth(0.8).strokeColor(color).stroke();
}

/** Writes wrapped text at (x, y) and returns the y below it. */
function write(doc, value, x, y, width, { size = 9, bold = false, color = COLOR.text, align = 'left' } = {}) {
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color)
    .text(String(value), x, y, { width, align });
  return doc.y + 2;
}

function drawHeader(doc, invoice) {
  const expert = invoice.snapshot.expert;
  write(doc, 'E X P E R T   I N V O I C E', PAGE.margin, 30, 300, { size: 12, bold: true, color: COLOR.accent });
  if (fs.existsSync(LOGO)) doc.image(LOGO, PAGE.width - PAGE.margin - 82, 30, { width: 82 });

  const textWidth = WIDTH - 100;
  let y = write(doc, billing.legalName, PAGE.margin, 52, textWidth, { size: 15, bold: true });
  y = write(doc, `GSTIN ${billing.gstin}    PAN ${billing.pan}`, PAGE.margin, y, textWidth, { bold: true });
  y = write(doc, billing.addressLines.join(', '), PAGE.margin, y, textWidth);
  y = write(doc, `Mobile ${billing.phone}    Email ${billing.email}`, PAGE.margin, y, textWidth);
  y = write(doc, `Website ${billing.website}`, PAGE.margin, y, textWidth);

  y = Math.max(y, 120) + 8;
  const third = WIDTH / 3;
  write(doc, `Invoice #: ${invoice.invoice_number}`, PAGE.margin, y, third, { bold: true });
  write(doc, `Invoice Date: ${formatDate(invoice.invoice_date)}`, PAGE.margin + third, y, third, { bold: true });
  y = write(doc, `Expert ID: ${expert.code || '-'}`, PAGE.margin + third * 2, y, third, { bold: true, align: 'right' });
  rule(doc, y + 4);

  const half = WIDTH / 2 - 10;
  const top = y + 14;
  let left = write(doc, 'Expert Details:', PAGE.margin, top, half, { color: COLOR.muted });
  left = write(doc, expert.name || '-', PAGE.margin, left, half, { size: 10, bold: true });
  left = write(doc, `PAN: ${expert.pan}`, PAGE.margin, left, half);
  left = write(doc, expert.email || '', PAGE.margin, left, half);

  const x = PAGE.margin + half + 20;
  let right = write(doc, 'Billing Address:', x, top, half, { color: COLOR.muted });
  right = write(doc, expert.address, x, right, half);

  return Math.max(left, right) + 12;
}

const COLUMNS = [
  { label: '#', width: 24 },
  { label: 'Requirement', width: 251 },
  { label: 'Rate', width: 80, align: 'right' },
  { label: 'Qty', width: 70, align: 'right' },
  { label: 'Amount', width: 90.28, align: 'right' },
];

function drawRow(doc, y, cells, options = {}) {
  let x = PAGE.margin;
  let bottom = y;
  cells.forEach((cell, index) => {
    const col = COLUMNS[index];
    bottom = Math.max(bottom, write(doc, cell, x + 4, y, col.width - 8, { align: col.align || 'left', ...options }));
    x += col.width;
  });
  return bottom;
}

function drawItems(doc, invoice, startY) {
  const { work, extras = [], requirement } = invoice.snapshot;
  const payment = paymentOf(invoice);
  rule(doc, startY, COLOR.accent);
  let y = drawRow(doc, startY + 6, COLUMNS.map((c) => c.label), { bold: true });
  rule(doc, y + 3, COLOR.accent);
  y = drawRow(doc, y + 10, [
    '1',
    requirement.title,
    inr(work.rate),
    quantityLabel(work, payment.quantity),
    inr(payment.amount),
  ]);
  rule(doc, y + 3);
  extras.forEach((extra, index) => {
    if (y > 700) { doc.addPage(); y = PAGE.margin; }
    y = drawRow(doc, y + 10, [String(index + 2), extra.description, inr(extra.amount), '1', inr(extra.amount)]);
    rule(doc, y + 3);
  });
  return y + 12;
}

function drawTotals(doc, invoice, startY) {
  const extrasNow = Number(invoice.extras_total || 0);
  // Only this payment is shown: no full amount, earlier payments or balance.
  const lines = [
    ...(extrasNow > 0 ? [['Amount for work', money(paymentOf(invoice).amount)], ['Extra charges', money(extrasNow)]] : []),
    ['Total amount', money(invoice.gross_amount), true],
    ['Less TDS 10%', `- ${money(invoice.tds_amount)}`],
  ];
  const labelX = PAGE.width - PAGE.margin - 280;
  let y = startY;
  const line = (label, value, bold, size = 9) => {
    write(doc, label, labelX, y, 160, { bold, size, align: 'right' });
    y = write(doc, value, labelX + 165, y, 115, { bold, size, align: 'right' }) + 2;
  };
  lines.forEach(([label, value, bold]) => line(label, value, bold));
  rule(doc, y + 1);
  y += 7;
  line('Paid (after TDS)', money(invoice.net_amount), true, 14);
  return y + 8;
}

function drawClosing(doc, invoice, startY) {
  let y = startY;
  if (y > 620) { doc.addPage(); y = PAGE.margin; }
  rule(doc, y, COLOR.accent);
  y = write(doc, `Amount paid (in words): ${amountInWords(invoice.net_amount)}`, PAGE.margin, y + 7, WIDTH, { align: 'right' });
  rule(doc, y + 3, COLOR.accent);
  y += 18;

  let left = write(doc, 'Payment Details:', PAGE.margin, y, 250, { bold: true });
  left = write(doc, `Payment date: ${formatDate(invoice.payment_date)}`, PAGE.margin, left + 3, 250);
  write(doc, `UTR / Reference: ${invoice.payment_reference}`, PAGE.margin, left, 250);

  const x = PAGE.width - PAGE.margin - 200;
  write(doc, `For ${billing.legalName}`, x, y, 200, { color: COLOR.muted, align: 'right' });
  // The stamp carries the company name on top and 'Director' below; the signature goes across the middle.
  if (fs.existsSync(SEAL)) doc.image(SEAL, x + 50, y + 22, { width: 150 });
  if (fs.existsSync(SIGNATURE)) doc.image(SIGNATURE, x + 92, y + 36, { fit: [56, 56] });
  write(doc, SIGNATORY.name, x, y + 96, 200, { bold: true, align: 'right' });
  write(doc, SIGNATORY.designation, x, y + 109, 200, { color: COLOR.muted, align: 'right' });
  write(doc, 'Authorized Signatory', x, y + 122, 200, { color: COLOR.muted, align: 'right' });

  write(doc, 'This is a computer generated document.', PAGE.margin, y + 148, WIDTH, { size: 8, color: COLOR.muted });
}

/** @param {object} invoice expert_invoices row (or an unsaved draft of one) */
function generateExpertInvoicePdf(invoice) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: PAGE.margin, bottom: 0, left: PAGE.margin, right: PAGE.margin } });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      let y = drawHeader(doc, invoice);
      y = drawItems(doc, invoice, y);
      if (y > 620) { doc.addPage(); y = PAGE.margin; }
      y = drawTotals(doc, invoice, y);
      drawClosing(doc, invoice, y);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

module.exports = { generateExpertInvoicePdf };
