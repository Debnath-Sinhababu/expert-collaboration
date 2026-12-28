const ExpertInvoiceRepository = require('./expertInvoice.repository');
const SuperAdminRepository = require('../super-admin/superAdmin.repository');
const ImageUploadService = require('../../../services/imageUploadService');
const { generateExpertInvoicePdf } = require('../../../services/expertInvoicePdfService');
const { sendExpertInvoiceEmail } = require('../../../services/financeEmailService');
const { roundMoney } = require('../../../services/financeCalculationService');
const {
  TOLERANCE, computeWork, payableFor, resolvePayment, splitNet, extrasTotal, summarize,
} = require('./expertInvoice.calc');

const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_EXTRAS = 10;

function fail(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

const text = (value, max = 500) => String(value == null ? '' : value).trim().slice(0, max);

function todayIST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

function profileAddress(expert) {
  return [expert?.address, expert?.city, expert?.state].map((part) => text(part)).filter(Boolean).join(', ');
}

function publicInvoice(invoice) {
  const snapshot = invoice.snapshot || {};
  return {
    id: invoice.id,
    invoice_number: invoice.invoice_number,
    status: invoice.status,
    invoice_date: invoice.invoice_date,
    payment_date: invoice.payment_date,
    payment_reference: invoice.payment_reference,
    gross_amount: invoice.gross_amount,
    tds_amount: invoice.tds_amount,
    net_amount: invoice.net_amount,
    requirement_title: snapshot.requirement?.title || null,
    pdf_url: invoice.pdf_url,
    email_status: invoice.email_status,
    cancel_reason: invoice.cancel_reason,
    created_at: invoice.created_at,
  };
}

function recordStatus(payable, paid, record) {
  if (payable > 0 && paid + TOLERANCE >= payable) return 'paid';
  if (paid > TOLERANCE) return 'partial_paid';
  return record.invoice_id ? 'invoiced' : 'pending';
}

class ExpertInvoiceService {
  constructor(repository = new ExpertInvoiceRepository(), adminRepository = new SuperAdminRepository()) {
    this.repository = repository;
    this.adminRepository = adminRepository;
  }

  buildRow(booking, metrics, record, invoices) {
    const work = computeWork(booking, metrics, record);
    return {
      booking_id: booking.id,
      expert: {
        id: booking.experts.id,
        code: booking.experts.expert_code,
        name: booking.experts.name,
        email: booking.experts.email,
        pan: booking.experts.pan_number || '',
        address: profileAddress(booking.experts),
      },
      requirement: { id: booking.projects.id, title: booking.projects.title, status: booking.projects.status },
      institution: { name: booking.institutions?.name || '-' },
      work,
      ...summarize(work, record, invoices),
    };
  }

  async loadContext(bookingId) {
    const booking = await this.repository.getBooking(bookingId);
    if (!booking) throw fail('Booking not found', 404);
    const [metrics, records, invoices] = await Promise.all([
      this.repository.attendanceMetrics([bookingId]),
      this.repository.expertRecords([bookingId]),
      this.repository.invoicesByBooking([bookingId]),
    ]);
    const record = records[bookingId] || null;
    const history = invoices[bookingId] || [];
    return { booking, record, history, metrics: metrics[bookingId], row: this.buildRow(booking, metrics[bookingId], record, history) };
  }

  async list({ page = 1, limit = 15, search = '', status = '', expert_id = '' } = {}) {
    const bookings = await this.repository.listBookings();
    const ids = bookings.map((booking) => booking.id);
    const [metrics, records, invoices] = await Promise.all([
      this.repository.attendanceMetrics(ids),
      this.repository.expertRecords(ids),
      this.repository.invoicesByBooking(ids),
    ]);
    const needle = text(search).toLowerCase();
    const allRows = bookings
      .map((booking) => this.buildRow(booking, metrics[booking.id], records[booking.id], invoices[booking.id] || []));
    // Dropdown options come from the unfiltered list, so choosing one expert keeps the others selectable.
    const experts = [...new Map(allRows.map(({ expert }) => [expert.id, { id: expert.id, name: expert.name, code: expert.code }])).values()]
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const rows = allRows
      .filter((row) => !expert_id || row.expert.id === expert_id)
      .filter((row) => !status || row.status === status)
      .filter((row) => !needle || [row.expert.name, row.expert.code, row.requirement.title, row.institution.name]
        .some((value) => String(value || '').toLowerCase().includes(needle)));
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 15));
    const safePage = Math.max(1, Number(page) || 1);
    return {
      data: rows.slice((safePage - 1) * safeLimit, safePage * safeLimit),
      experts,
      total: rows.length,
      page: safePage,
      limit: safeLimit,
    };
  }

  async detail(bookingId) {
    const { row, history } = await this.loadContext(bookingId);
    return { ...row, invoices: history.map(publicInvoice) };
  }

  /** Validates the form and works out every figure. Used by both preview and issue. */
  prepare(context, body = {}) {
    const { row, booking } = context;
    // mode 'existing': invoice money that Finance already shows as paid; the paid total does not change.
    const addsToPaid = body.mode !== 'existing';

    if (row.work.quantity <= 0) throw fail('There is no approved attendance for this requirement yet');
    if (row.work.rate <= 0) throw fail('No agreed expert rate is set for this booking');

    const extras = (Array.isArray(body.extras) ? body.extras : [])
      .map((item) => ({ description: text(item?.description, 120), amount: roundMoney(item?.amount) }))
      .filter((item) => item.description || item.amount);
    if (extras.length && !addsToPaid) throw fail('Extra charges cannot be added to an amount that is already paid');
    if (extras.length > MAX_EXTRAS) throw fail(`At most ${MAX_EXTRAS} extra charges are allowed`);
    if (extras.some((item) => !item.description || !(item.amount > 0))) {
      throw fail('Each extra charge needs a description and an amount greater than zero');
    }

    const payable = payableFor(roundMoney(row.work.gross + row.extras_total + extrasTotal(extras)));
    const maxNet = addsToPaid ? roundMoney(payable - row.paid) : row.uninvoiced_paid;
    if (!(maxNet > TOLERANCE)) {
      throw fail(addsToPaid ? 'Nothing is left to pay for the approved work' : 'There is no paid amount waiting for an invoice');
    }

    // New payment: the admin picks hours (or a percentage) and the amount follows from the rate.
    // Money already paid: the amount is fixed, so the hours are worked back from it.
    let payment;
    let amounts;
    if (addsToPaid) {
      try {
        payment = resolvePayment(row.work, row.remaining_quantity, body.payment);
      } catch (error) {
        throw fail(error.message);
      }
      const grossAmount = roundMoney(roundMoney(payment.quantity * row.work.rate) + extrasTotal(extras));
      const netAmount = payableFor(grossAmount);
      // The last payment may be a few paise over because of rounding; keep it within what is owed.
      if (netAmount > maxNet + 0.05) throw fail(`The amount cannot be more than Rs. ${maxNet.toFixed(2)}`);
      const net = Math.min(netAmount, maxNet);
      amounts = { gross_amount: grossAmount, tds_amount: roundMoney(grossAmount - net), net_amount: net };
    } else {
      const net = roundMoney(body.net_amount);
      if (!(net > 0)) throw fail('Enter the paid amount');
      if (net > maxNet + TOLERANCE) throw fail(`The amount cannot be more than Rs. ${maxNet.toFixed(2)}`);
      amounts = splitNet(net);
      payment = {
        basis: 'amount',
        quantity: roundMoney((amounts.gross_amount - extrasTotal(extras)) / row.work.rate),
        percent: null,
      };
    }
    const net = amounts.net_amount;

    const paymentDate = text(body.payment_date, 10);
    if (!DATE_PATTERN.test(paymentDate) || Number.isNaN(Date.parse(paymentDate))) throw fail('Enter the payment date');
    if (paymentDate > todayIST()) throw fail('The payment date cannot be in the future');
    const reference = text(body.payment_reference, 60);
    if (!reference) throw fail('Enter the UTR or payment reference');

    const pan = text(body.pan || row.expert.pan, 10).toUpperCase();
    if (!PAN_PATTERN.test(pan)) throw fail('Enter a valid PAN, for example ABCDE1234F');
    const address = text(body.address || row.expert.address, 300);
    if (!address) throw fail('Enter the expert billing address');

    const paidAfter = addsToPaid ? roundMoney(row.paid + net) : row.paid;
    // The invoice states only this payment: no institution, total hours or balance.
    const snapshot = {
      expert: { code: row.expert.code, name: row.expert.name, email: row.expert.email, pan, address },
      requirement: { title: row.requirement.title },
      work: { unit: row.work.unit, unit_short: row.work.unit_short, rate: row.work.rate },
      payment,
      extras,
    };
    return {
      snapshot,
      payable,
      paidAfter,
      invoice: {
        booking_id: booking.id,
        expert_id: booking.experts.id,
        project_id: booking.projects.id,
        invoice_date: todayIST(),
        payment_date: paymentDate,
        payment_reference: reference,
        adds_to_paid: addsToPaid,
        ...amounts,
        extras_total: extrasTotal(extras),
        snapshot,
      },
    };
  }

  async preview(bookingId, body) {
    const context = await this.loadContext(bookingId);
    const { invoice } = this.prepare(context, body);
    return generateExpertInvoicePdf({ ...invoice, invoice_number: 'PREVIEW' });
  }

  async ensureRecord(context) {
    if (context.record) return context.record;
    await this.adminRepository.ensureFinancePaymentRecordsForBookings([context.booking]);
    const records = await this.repository.expertRecords([context.booking.id]);
    if (!records[context.booking.id]) throw fail('Could not create the finance record for this booking', 500);
    return records[context.booking.id];
  }

  async issue(bookingId, body, auth) {
    const context = await this.loadContext(bookingId);
    const prepared = this.prepare(context, body);
    const record = await this.ensureRecord(context);

    const number = await this.repository.nextInvoiceNumber();
    const invoice = { ...prepared.invoice, invoice_number: number };
    const pdf = await generateExpertInvoicePdf(invoice);
    const upload = await ImageUploadService.uploadPDF(pdf, 'expert-invoices', number);
    if (!upload?.success || !upload.url) throw fail(upload?.error || 'Invoice PDF upload failed', 502);

    const previousPaid = roundMoney(record.paid_amount || 0);
    if (previousPaid !== context.row.paid) throw fail('The paid amount changed meanwhile. Refresh and try again.', 409);
    const updated = await this.repository.updateRecordIfPaidUnchanged(record.id, previousPaid, {
      paid_amount: prepared.paidAfter,
      paid_at: invoice.adds_to_paid ? `${invoice.payment_date}T00:00:00+05:30` : record.paid_at,
      status: recordStatus(prepared.payable, prepared.paidAfter, record),
      approved_hours: context.row.work.quantity,
      hourly_rate_snapshot: context.row.work.rate,
      calculated_amount: prepared.payable,
      invoice_amount: prepared.payable,
      tax_rule: 'deduct_tds',
      apply_tds: true,
      updated_by: auth?.user?.id || null,
    });
    if (!updated) throw fail('The paid amount changed meanwhile. Refresh and try again.', 409);

    let saved;
    try {
      saved = await this.repository.insertInvoice({
        ...invoice,
        payment_record_id: record.id,
        pdf_url: upload.url,
        pdf_public_id: upload.publicId || null,
        created_by: auth?.user?.id || null,
      });
    } catch (error) {
      await this.repository.updateRecordIfPaidUnchanged(record.id, prepared.paidAfter, {
        paid_amount: previousPaid, paid_at: record.paid_at, status: record.status,
      });
      throw error;
    }

    const emailed = await this.email(saved, pdf);
    await this.logActivity(auth, 'finance.expert_invoice_issued', emailed.invoice, {
      net_amount: invoice.net_amount, adds_to_paid: invoice.adds_to_paid,
    });
    return { invoice: publicInvoice(emailed.invoice), email_error: emailed.error };
  }

  /** The invoice is already on record; a failed email is reported, never thrown. */
  async email(invoice, pdfBuffer) {
    let error = null;
    try {
      await sendExpertInvoiceEmail({
        to: invoice.snapshot?.expert?.email,
        recipientName: invoice.snapshot?.expert?.name,
        invoiceNumber: invoice.invoice_number,
        amount: invoice.net_amount,
        projectTitle: invoice.snapshot?.requirement?.title,
        pdfUrl: invoice.pdf_url,
        pdfBuffer,
      });
    } catch (err) {
      error = err.message || 'Email failed';
      console.warn(`[expertInvoice] email failed for ${invoice.invoice_number}:`, error);
    }
    const next = await this.repository.updateInvoice(invoice.id, error
      ? { email_status: 'failed' }
      : { email_status: 'sent', emailed_at: new Date().toISOString() });
    return { invoice: next || invoice, error };
  }

  async resend(id, auth) {
    const invoice = await this.repository.getInvoice(id);
    if (!invoice) throw fail('Invoice not found', 404);
    if (invoice.status !== 'issued') throw fail('A cancelled invoice cannot be sent');
    const pdf = await generateExpertInvoicePdf(invoice);
    const result = await this.email(invoice, pdf);
    if (result.error) throw fail(`Email failed: ${result.error}`, 502);
    await this.logActivity(auth, 'finance.expert_invoice_resent', invoice);
    return { invoice: publicInvoice(result.invoice) };
  }

  async cancel(id, body, auth) {
    const reason = text(body?.reason, 300);
    if (reason.length < 5) throw fail('Give a reason of at least 5 characters');
    const existing = await this.repository.getInvoice(id);
    if (!existing) throw fail('Invoice not found', 404);

    // Guarded on status so two clicks cannot reverse the payment twice.
    const invoice = await this.repository.updateInvoice(id, {
      status: 'cancelled', cancelled_at: new Date().toISOString(), cancel_reason: reason,
    }, 'issued');
    if (!invoice) throw fail('This invoice is already cancelled', 409);

    if (invoice.adds_to_paid) {
      try {
        await this.reversePayment(invoice, auth);
      } catch (error) {
        await this.repository.updateInvoice(id, { status: 'issued', cancelled_at: null, cancel_reason: null });
        throw error;
      }
    }
    await this.logActivity(auth, 'finance.expert_invoice_cancelled', invoice, { reason });
    return { invoice: publicInvoice(invoice) };
  }

  async reversePayment(invoice, auth) {
    const context = await this.loadContext(invoice.booking_id);
    const { record, row } = context;
    if (!record) return;
    const paid = Math.max(0, roundMoney(Number(record.paid_amount || 0) - Number(invoice.net_amount)));
    // loadContext already excludes the cancelled invoice's extras from payable.
    const updated = await this.repository.updateRecordIfPaidUnchanged(record.id, roundMoney(record.paid_amount || 0), {
      paid_amount: paid,
      paid_at: paid > 0 ? record.paid_at : null,
      status: recordStatus(row.payable, paid, record),
      calculated_amount: row.payable,
      invoice_amount: row.payable,
      updated_by: auth?.user?.id || null,
    });
    if (!updated) throw fail('The paid amount changed meanwhile. Refresh and try again.', 409);
  }

  async listForExpert(expertId) {
    const invoices = await this.repository.invoicesForExpert(expertId);
    return { data: invoices.map(publicInvoice) };
  }

  async logActivity(auth, action, invoice, metadata = {}) {
    try {
      await this.adminRepository.logActivity({
        actor_user_id: auth?.user?.id || null,
        actor_admin_id: auth?.access?.adminRecord?.id || null,
        actor_email: auth?.user?.email || null,
        action,
        entity_type: 'expert_invoice',
        entity_id: String(invoice.id),
        metadata: { invoice_number: invoice.invoice_number, ...metadata },
      });
    } catch (error) {
      console.warn('[expertInvoice] activity log failed:', error?.message || error);
    }
  }
}

module.exports = ExpertInvoiceService;
