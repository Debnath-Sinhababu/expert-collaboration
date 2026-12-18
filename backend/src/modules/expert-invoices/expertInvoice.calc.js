const { resolveSettlementRates } = require('../../shared/compensation');
const {
  applyInvoiceTaxes,
  billableQuantity,
  roundMoney,
} = require('../../../services/financeCalculationService');

const TOLERANCE = 0.009;

/** Work actually delivered (approved attendance) at the expert's locked net rate. */
function computeWork(booking, metrics, record) {
  const rates = resolveSettlementRates(booking);
  const quantity = billableQuantity(rates.unit, {
    approvedHours: Number(metrics?.approvedHours) || 0,
    approvedDays: Number(metrics?.approvedDays) || 0,
    hoursBooked: Number(booking?.hours_booked) || Number(booking?.projects?.duration_hours) || 0,
    bookingStatus: booking?.status,
  });
  const rate = Number(record?.hourly_rate_snapshot) || Number(rates.netPerUnit) || 0;
  return {
    unit: rates.unit,
    unit_short: rates.unitShort,
    quantity: roundMoney(quantity),
    rate: roundMoney(rate),
    gross: roundMoney(quantity * rate),
  };
}

function payableFor(gross) {
  return applyInvoiceTaxes(gross, 'expert').total_amount;
}

/** Amount typed by the admin is what reached the bank; work back to the pre-TDS figure. */
function splitNet(net) {
  const netAmount = roundMoney(net);
  const gross = roundMoney(netAmount / (1 - applyInvoiceTaxes(100, 'expert').tds_rate));
  return { gross_amount: gross, tds_amount: roundMoney(gross - netAmount), net_amount: netAmount };
}

function extrasTotal(extras) {
  return roundMoney((extras || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0));
}

/**
 * @param {object} work computeWork() result
 * @param {object|null} record expert finance_payment_records row
 * @param {Array} invoices all expert invoices of the booking
 */
function summarize(work, record, invoices = []) {
  const issued = invoices.filter((invoice) => invoice.status === 'issued');
  const extras = roundMoney(issued.reduce((sum, i) => sum + (Number(i.extras_total) || 0), 0));
  const payable = payableFor(roundMoney(work.gross + extras));
  const paid = roundMoney(record?.paid_amount || 0);
  const invoiced = roundMoney(issued.reduce((sum, i) => sum + (Number(i.net_amount) || 0), 0));
  const balance = Math.max(0, roundMoney(payable - paid));
  let status = 'ready';
  if (work.quantity <= 0) status = paid > TOLERANCE ? 'partly_paid' : 'no_attendance';
  else if (paid > TOLERANCE) status = balance <= TOLERANCE ? 'paid' : 'partly_paid';
  return {
    extras_total: extras,
    payable,
    paid,
    balance,
    invoiced,
    // Money marked paid in Finance that no expert invoice covers yet.
    uninvoiced_paid: Math.max(0, roundMoney(paid - invoiced)),
    status,
  };
}

module.exports = {
  TOLERANCE,
  computeWork,
  payableFor,
  splitNet,
  extrasTotal,
  summarize,
};
