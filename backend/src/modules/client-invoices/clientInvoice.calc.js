const { GST_RATE, roundMoney } = require('../../../services/financeCalculationService');

const UNIT_LABELS = {
  hour: 'HRS',
  day: 'DAYS',
  session: 'SESSIONS',
  month: 'MONTHS',
  package: 'PKG',
};

function unitLabel(unitShort) {
  return UNIT_LABELS[unitShort] || String(unitShort || 'UNIT').toUpperCase();
}

/**
 * Prices every line and totals them.
 * GST 18% is charged per line (as on the printed invoice). Intra-state supply splits the tax
 * evenly into CGST + SGST; inter-state supply is charged as IGST. No TDS is added here:
 * TDS is deducted by the client at payment time and does not change the invoice value.
 */
function priceInvoice(items, { intraState }) {
  const lines = (items || []).map((item) => {
    const quantity = Number(item.quantity) || 0;
    const rate = roundMoney(item.rate);
    const taxable = roundMoney(quantity * rate);
    const tax = roundMoney(taxable * GST_RATE);
    return {
      ...item,
      quantity,
      rate,
      taxable_value: taxable,
      tax_rate: GST_RATE,
      tax_amount: tax,
      amount: roundMoney(taxable + tax),
    };
  });

  const taxable = roundMoney(lines.reduce((sum, line) => sum + line.taxable_value, 0));
  const tax = roundMoney(lines.reduce((sum, line) => sum + line.tax_amount, 0));
  const cgst = intraState ? roundMoney(tax / 2) : 0;
  const sgst = intraState ? roundMoney(tax - cgst) : 0;
  const igst = intraState ? 0 : tax;

  return {
    items: lines,
    tax_type: intraState ? 'cgst_sgst' : 'igst',
    taxable_amount: taxable,
    cgst_amount: cgst,
    sgst_amount: sgst,
    igst_amount: igst,
    total_amount: roundMoney(taxable + tax),
  };
}

module.exports = { UNIT_LABELS, unitLabel, priceInvoice };
