const ClientInvoiceRepository = require('./clientInvoice.repository');
const SuperAdminRepository = require('../super-admin/superAdmin.repository');
const ImageUploadService = require('../../../services/imageUploadService');
const { generateClientTaxInvoicePdf } = require('../../../services/clientTaxInvoicePdfService');
const { sendClientTaxInvoiceEmail } = require('../../../services/financeEmailService');
const {
  billableQuantity,
  resolveInstitutionContractBudget,
  roundMoney,
} = require('../../../services/financeCalculationService');
const { placeOfSupplyFromGstin, normalizeGstin, isValidGstin } = require('../../../services/gstStateCodes');
const billing = require('../../../config/companyBilling');
const { priceInvoice, unitLabel } = require('./clientInvoice.calc');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAC_RE = /^\d{4,8}$/;
const MAX_EXTRA_ITEMS = 10;

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function todayIst() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function validDate(value) {
  if (!DATE_RE.test(String(value || ''))) return false;
  return !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}

function customerSnapshot(institution, place) {
  const addressLines = [
    institution?.address,
    [institution?.city, place?.name].filter(Boolean).join(', '),
    institution?.pincode,
  ].filter((line) => line && String(line).trim());
  return {
    name: institution?.name || '',
    contact_person: institution?.contact_person || '',
    email: institution?.email || '',
    phone: institution?.phone || '',
    gstin: normalizeGstin(institution?.gstin),
    pan: String(institution?.pan || '').trim().toUpperCase(),
    address_lines: addressLines,
  };
}

/**
 * Everything needed to decide whether (and for how much) a completed booking can be invoiced.
 * Billing basis = DELIVERED quantity: approved attendance only, never the contracted quantity.
 */
function evaluateBooking(booking, metrics = {}, unresolvedDays = 0) {
  const institution = booking.institutions || {};
  const project = booking.projects || {};
  const contract = resolveInstitutionContractBudget(booking);
  const unit = contract.unit;
  const unitShort = contract.unitShort;
  const approvedHours = Number(metrics.approvedHours) || 0;
  const approvedDays = Number(metrics.approvedDays) || 0;
  const hoursBooked =
    Number(booking.hours_booked) || Number(project.duration_hours) || 0;

  const quantity = billableQuantity(unit, {
    approvedHours,
    approvedDays,
    hoursBooked,
    bookingStatus: booking.status,
  });
  const rate = roundMoney(contract.ratePerUnit || 0);
  const place = placeOfSupplyFromGstin(institution.gstin);

  const blockers = [];
  if (!normalizeGstin(institution.gstin)) {
    blockers.push({ code: 'NO_GSTIN', message: 'Client GSTIN is missing on the institution profile.' });
  } else if (!isValidGstin(institution.gstin)) {
    blockers.push({ code: 'BAD_GSTIN', message: 'Client GSTIN is not a valid GSTIN.' });
  }
  if (!String(institution.address || '').trim()) {
    blockers.push({ code: 'NO_ADDRESS', message: 'Client billing address is missing on the institution profile.' });
  }
  if (unresolvedDays > 0) {
    blockers.push({
      code: 'UNRESOLVED_ATTENDANCE',
      message: `${unresolvedDays} attendance day${unresolvedDays === 1 ? ' is' : 's are'} still pending review or disputed.`,
    });
  }
  if (!(quantity > 0)) {
    blockers.push({ code: 'NO_DELIVERY', message: 'No approved delivery found to bill.' });
  }
  if (!(rate > 0)) {
    blockers.push({ code: 'NO_RATE', message: 'No locked client rate found for this booking.' });
  }

  const warnings = [];
  if (institution.requires_po) warnings.push({ code: 'PO_REQUIRED', message: 'This client requires a PO number on the invoice.' });
  if (!String(institution.email || '').trim()) warnings.push({ code: 'NO_EMAIL', message: 'Client email is missing — the invoice cannot be emailed.' });

  const serviceItem = {
    kind: 'service',
    description: project.title || 'Training services',
    sac_code: billing.defaultSacCode,
    quantity,
    unit_label: unitLabel(unitShort),
    rate,
  };
  const intraState = place ? place.code === billing.stateCode : false;
  const pricing = priceInvoice([serviceItem], { intraState });

  return {
    booking_id: booking.id,
    project: { id: project.id, title: project.title, type: project.type },
    institution: {
      id: institution.id,
      name: institution.name,
      email: institution.email,
      type: institution.type,
      gstin: normalizeGstin(institution.gstin),
      requires_po: Boolean(institution.requires_po),
    },
    expert: booking.experts ? { id: booking.experts.id, name: booking.experts.name } : null,
    completed_at: booking.completion_decided_at || booking.updated_at || null,
    unit: unitShort,
    unit_label: unitLabel(unitShort),
    delivered_quantity: quantity,
    approved_hours: approvedHours,
    approved_days: approvedDays,
    contracted_quantity: Number(contract.quantity) || 0,
    rate,
    place_of_supply: place,
    tax_type: pricing.tax_type,
    estimated_taxable: pricing.taxable_amount,
    estimated_total: pricing.total_amount,
    blockers,
    warnings,
    can_issue: blockers.length === 0,
    _service_item: serviceItem,
    _place: place,
    _institution: institution,
    _project: project,
  };
}

function publicEvaluation(evaluation) {
  const { _service_item, _place, _institution, _project, ...rest } = evaluation;
  return rest;
}

function parseIssueBody(body, evaluation) {
  const bookingId = String(body.booking_id || '').trim();
  if (!bookingId) throw httpError(400, 'booking_id is required');

  const invoiceDate = body.invoice_date ? String(body.invoice_date).slice(0, 10) : todayIst();
  if (!validDate(invoiceDate)) throw httpError(400, 'Invoice date is not valid');
  const dueDate = body.due_date
    ? String(body.due_date).slice(0, 10)
    : addDays(invoiceDate, billing.defaultPaymentDays);
  if (!validDate(dueDate)) throw httpError(400, 'Due date is not valid');
  if (dueDate < invoiceDate) throw httpError(400, 'Due date cannot be before the invoice date');

  const sacCode = String(body.sac_code || billing.defaultSacCode).trim();
  if (!SAC_RE.test(sacCode)) throw httpError(400, 'SAC code must be 4 to 8 digits');

  const poNumber = String(body.po_number || '').trim().slice(0, 60);
  if (evaluation.institution.requires_po && !poNumber) {
    throw httpError(400, 'This client requires a PO number on the invoice');
  }

  const notes = String(body.notes || '').trim().slice(0, 500);

  const rawExtras = Array.isArray(body.extra_items) ? body.extra_items : [];
  if (rawExtras.length > MAX_EXTRA_ITEMS) throw httpError(400, `At most ${MAX_EXTRA_ITEMS} extra charges are allowed`);
  const extras = rawExtras.map((item, index) => {
    const description = String(item?.description || '').trim().slice(0, 120);
    const quantity = Number(item?.quantity);
    const rate = Number(item?.rate);
    if (!description) throw httpError(400, `Extra charge ${index + 1}: description is required`);
    if (!Number.isFinite(quantity) || quantity <= 0) throw httpError(400, `Extra charge ${index + 1}: quantity must be greater than zero`);
    if (!Number.isFinite(rate) || rate <= 0) throw httpError(400, `Extra charge ${index + 1}: rate must be greater than zero`);
    return {
      kind: 'extra',
      description,
      sac_code: item?.sac_code && SAC_RE.test(String(item.sac_code).trim()) ? String(item.sac_code).trim() : sacCode,
      quantity,
      unit_label: String(item?.unit_label || 'NOS').trim().toUpperCase().slice(0, 12) || 'NOS',
      rate,
    };
  });

  return {
    bookingId,
    invoiceDate,
    dueDate,
    sacCode,
    poNumber,
    notes,
    extras,
    sendEmail: body.send_email !== false,
  };
}

class ClientInvoiceService {
  constructor(repository = new ClientInvoiceRepository(), adminRepository = new SuperAdminRepository()) {
    this.repo = repository;
    this.adminRepo = adminRepository;
  }

  async #logActivity(auth, action, options = {}) {
    try {
      await this.adminRepo.logActivity({
        actor_user_id: auth?.user?.id || null,
        actor_admin_id: auth?.access?.adminRecord?.id || null,
        actor_email: auth?.user?.email || null,
        action,
        entity_type: 'client_tax_invoice',
        entity_id: options.entity_id ? String(options.entity_id) : null,
        metadata: options.metadata || {},
      });
    } catch (error) {
      console.warn('Client invoice activity log failed:', error.message || error);
    }
  }

  async #evaluateMany(bookings) {
    const ids = bookings.map((booking) => booking.id);
    const [metrics, unresolved] = await Promise.all([
      this.adminRepo.attendanceMetricsForBookingIds(ids),
      this.repo.unresolvedAttendanceCounts(ids),
    ]);
    return bookings.map((booking) => evaluateBooking(booking, metrics[booking.id], unresolved[booking.id] || 0));
  }

  async stats() {
    const [invoices, activeIds] = await Promise.all([this.repo.allForStats(), this.repo.activeInvoiceBookingIds()]);
    const today = todayIst();
    let outstanding = 0;
    let outstandingCount = 0;
    let overdue = 0;
    let overdueCount = 0;
    let collected = 0;
    let issued = 0;
    for (const invoice of invoices) {
      if (invoice.status === 'cancelled') continue;
      issued += 1;
      const total = Number(invoice.total_amount) || 0;
      const paid = Number(invoice.paid_amount) || 0;
      const remaining = Math.max(0, total - paid);
      collected += paid;
      if (remaining > 0.001) {
        outstanding += remaining;
        outstandingCount += 1;
        if (invoice.due_date && String(invoice.due_date).slice(0, 10) < today) {
          overdue += remaining;
          overdueCount += 1;
        }
      }
    }
    const readyCount = await this.repo.countCompletedBookings(activeIds);
    return {
      ready_count: readyCount,
      issued_count: issued,
      outstanding_amount: roundMoney(outstanding),
      outstanding_count: outstandingCount,
      overdue_amount: roundMoney(overdue),
      overdue_count: overdueCount,
      collected_amount: roundMoney(collected),
    };
  }

  /** Completed bookings that have no live invoice yet, with a per-booking readiness verdict. */
  async listReady({ page, limit, offset, search = '' }) {
    const excludeIds = await this.repo.activeInvoiceBookingIds();
    const result = await this.repo.listCompletedBookings({ offset, limit, excludeIds, search });
    const evaluations = await this.#evaluateMany(result.data);
    return { data: evaluations.map(publicEvaluation), total: result.total, page, limit };
  }

  async #loadEvaluation(bookingId) {
    const booking = await this.repo.getBooking(bookingId);
    if (!booking) throw httpError(404, 'Booking not found');
    if (booking.status !== 'completed') {
      throw httpError(400, 'Only completed bookings can be invoiced');
    }
    const existing = await this.repo.findActiveByBooking(bookingId);
    if (existing) throw httpError(409, `This booking is already invoiced (${existing.invoice_number})`);
    const [evaluation] = await this.#evaluateMany([booking]);
    return evaluation;
  }

  /** Prefilled values for the "Create invoice" modal. */
  async getDraft(bookingId) {
    const evaluation = await this.#loadEvaluation(bookingId);
    const invoiceDate = todayIst();
    return {
      ...publicEvaluation(evaluation),
      defaults: {
        invoice_date: invoiceDate,
        due_date: addDays(invoiceDate, billing.defaultPaymentDays),
        payment_days: billing.defaultPaymentDays,
        sac_code: billing.defaultSacCode,
        po_number: '',
      },
      seller: { name: billing.legalName, gstin: billing.gstin, state_code: billing.stateCode, state_name: billing.stateName },
      customer: customerSnapshot(evaluation._institution, evaluation._place),
    };
  }

  async issue(body, auth) {
    const bookingId = String(body?.booking_id || '').trim();
    if (!bookingId) throw httpError(400, 'booking_id is required');
    const evaluation = await this.#loadEvaluation(bookingId);

    if (!evaluation.can_issue) {
      throw httpError(400, `Cannot issue invoice: ${evaluation.blockers.map((b) => b.message).join(' ')}`);
    }
    const input = parseIssueBody(body, evaluation);
    if (input.sendEmail && !String(evaluation._institution.email || '').trim()) {
      throw httpError(400, 'Client email is missing — untick "Email to client" or add the email first');
    }

    // Server is the source of truth for the service line: delivered qty x locked rate.
    const serviceItem = { ...evaluation._service_item, sac_code: input.sacCode };
    const intraState = evaluation._place.code === billing.stateCode;
    const pricing = priceInvoice([serviceItem, ...input.extras], { intraState });
    if (!(pricing.total_amount > 0)) throw httpError(400, 'Invoice total must be greater than zero');

    const invoiceNumber = await this.repo.nextInvoiceNumber();
    const snapshot = customerSnapshot(evaluation._institution, evaluation._place);

    const draftRecord = {
      invoice_number: invoiceNumber,
      booking_id: bookingId,
      invoice_date: input.invoiceDate,
      due_date: input.dueDate,
      po_number: input.poNumber || null,
      sac_code: input.sacCode,
      notes: input.notes || null,
      customer_snapshot: snapshot,
      place_of_supply_code: evaluation._place.code,
      place_of_supply_name: evaluation._place.name,
      items: pricing.items,
      tax_type: pricing.tax_type,
      taxable_amount: pricing.taxable_amount,
      cgst_amount: pricing.cgst_amount,
      sgst_amount: pricing.sgst_amount,
      igst_amount: pricing.igst_amount,
      total_amount: pricing.total_amount,
    };

    const pdfBuffer = await generateClientTaxInvoicePdf(draftRecord);
    const upload = await ImageUploadService.uploadPDF(pdfBuffer, 'client-tax-invoices', invoiceNumber);
    if (!upload?.success || !upload.url) {
      throw httpError(502, upload?.error || 'Invoice PDF upload failed');
    }

    // Persist first, email second: a failed email must never leave an invoice that is not on record.
    let invoice = await this.repo.insert({
      ...draftRecord,
      project_id: evaluation.project.id || null,
      institution_id: evaluation.institution.id || null,
      delivered_quantity: evaluation.delivered_quantity,
      delivered_unit: evaluation.unit,
      approved_hours: evaluation.approved_hours,
      pdf_url: upload.url,
      pdf_public_id: upload.publicId || null,
      issued_by: auth?.user?.id || null,
    });

    let emailError = null;
    if (input.sendEmail) {
      try {
        await sendClientTaxInvoiceEmail({
          to: snapshot.email,
          recipientName: snapshot.contact_person || snapshot.name,
          invoiceNumber,
          amount: pricing.total_amount,
          dueDate: input.dueDate,
          pdfUrl: upload.url,
          pdfBuffer,
          projectTitle: evaluation.project.title,
          poNumber: input.poNumber,
        });
        invoice = await this.repo.update(invoice.id, { email_status: 'sent', emailed_at: new Date().toISOString() });
      } catch (error) {
        emailError = error.message || 'Email failed';
        invoice = await this.repo.update(invoice.id, { email_status: 'failed' });
      }
    }

    await this.#logActivity(auth, 'finance.client_invoice_issued', {
      entity_id: invoice.id,
      metadata: {
        invoice_number: invoiceNumber,
        booking_id: bookingId,
        total_amount: pricing.total_amount,
        delivered_quantity: evaluation.delivered_quantity,
        email_status: invoice.email_status,
      },
    });
    return { ...invoice, email_error: emailError };
  }

  async list(params) {
    const result = await this.repo.list(params);
    return { data: result.data, total: result.total, page: params.page, limit: params.limit };
  }

  async #requireInvoice(id) {
    const invoice = await this.repo.getById(id);
    if (!invoice) throw httpError(404, 'Invoice not found');
    return invoice;
  }

  async markPaid(id, body, auth) {
    const invoice = await this.#requireInvoice(id);
    if (invoice.status === 'cancelled') throw httpError(400, 'Cancelled invoices cannot be paid');
    const total = Number(invoice.total_amount) || 0;
    // paid_amount is the total received so far (same meaning as the payment-record flow).
    const paid = body?.paid_amount != null && body.paid_amount !== '' ? Number(body.paid_amount) : total;
    if (!Number.isFinite(paid) || paid <= 0) throw httpError(400, 'Paid amount must be greater than zero');
    if (paid > total + 0.001) throw httpError(400, 'Paid amount cannot exceed the invoice total');

    const fullyPaid = paid + 0.001 >= total;
    let paidAt = new Date().toISOString();
    if (body?.paid_at) {
      const parsed = new Date(body.paid_at);
      if (Number.isNaN(parsed.getTime())) throw httpError(400, 'Paid date is not valid');
      paidAt = parsed.toISOString();
    }
    const notes = body?.notes != null ? String(body.notes).trim().slice(0, 500) : null;

    const updated = await this.repo.update(id, {
      status: fullyPaid ? 'paid' : 'partial_paid',
      paid_amount: roundMoney(paid),
      paid_at: paidAt,
      ...(notes ? { notes: [invoice.notes, notes].filter(Boolean).join('\n') } : {}),
    });
    await this.#logActivity(auth, 'finance.client_invoice_payment', {
      entity_id: id,
      metadata: { invoice_number: invoice.invoice_number, paid_amount: roundMoney(paid), total_amount: total, status: updated.status },
    });
    return updated;
  }

  async cancel(id, body, auth) {
    const invoice = await this.#requireInvoice(id);
    if (invoice.status === 'cancelled') throw httpError(400, 'Invoice is already cancelled');
    if (Number(invoice.paid_amount) > 0) {
      throw httpError(400, 'An invoice with recorded payments cannot be cancelled');
    }
    const reason = String(body?.reason || '').trim();
    if (reason.length < 5) throw httpError(400, 'Please give a reason (at least 5 characters)');

    const updated = await this.repo.update(id, {
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      cancel_reason: reason.slice(0, 500),
    });
    await this.#logActivity(auth, 'finance.client_invoice_cancelled', {
      entity_id: id,
      metadata: { invoice_number: invoice.invoice_number, reason: reason.slice(0, 500) },
    });
    return updated;
  }

  async resend(id, auth) {
    const invoice = await this.#requireInvoice(id);
    if (invoice.status === 'cancelled') throw httpError(400, 'Cancelled invoices cannot be sent');
    const to = invoice.customer_snapshot?.email;
    if (!to) throw httpError(400, 'Client email is missing');

    const pdfBuffer = await generateClientTaxInvoicePdf(invoice);
    try {
      await sendClientTaxInvoiceEmail({
        to,
        recipientName: invoice.customer_snapshot?.contact_person || invoice.customer_snapshot?.name,
        invoiceNumber: invoice.invoice_number,
        amount: invoice.total_amount,
        dueDate: invoice.due_date,
        pdfUrl: invoice.pdf_url,
        pdfBuffer,
        projectTitle: invoice.items?.[0]?.description,
        poNumber: invoice.po_number,
      });
    } catch (error) {
      await this.repo.update(id, { email_status: 'failed' });
      throw httpError(502, error.message || 'Email failed');
    }
    const updated = await this.repo.update(id, { email_status: 'sent', emailed_at: new Date().toISOString() });
    await this.#logActivity(auth, 'finance.client_invoice_resent', {
      entity_id: id,
      metadata: { invoice_number: invoice.invoice_number },
    });
    return updated;
  }
}

module.exports = ClientInvoiceService;
