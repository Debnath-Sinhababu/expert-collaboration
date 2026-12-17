'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Info,
  Loader2,
  Mail,
  MoreHorizontal,
  Plus,
  ReceiptText,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { DataTable } from '@/components/superadmin/common/DataTable'
import { PermissionGate } from '@/components/superadmin/common/PermissionGate'
import { PaginationControls } from '@/components/superadmin/common/PaginationControls'
import { superAdminApi } from '@/lib/superadmin/api'

const PAGE_SIZE = 10
const GST_RATE = 0.18

/* ------------------------------------------------------------------ helpers */

function money(value: unknown) {
  return `Rs. ${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function fmtDay(value?: string | null) {
  if (!value) return '-'
  const d = new Date(String(value).length <= 10 ? `${value}T00:00:00` : value)
  return Number.isNaN(d.getTime())
    ? '-'
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

function fmtQty(value: unknown) {
  const n = Number(value) || 0
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

function todayIso() {
  return new Date().toLocaleDateString('en-CA')
}

function addDaysIso(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + days)
  return d.toLocaleDateString('en-CA')
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

/** Live preview only — mirrors backend priceInvoice(); the server recomputes on issue. */
function priceLocal(items: Array<{ quantity: number; rate: number }>, intraState: boolean) {
  const lines = items.map((item) => {
    const taxable = round2(item.quantity * round2(item.rate))
    const tax = round2(taxable * GST_RATE)
    return { taxable, tax, amount: round2(taxable + tax) }
  })
  const taxable = round2(lines.reduce((s, l) => s + l.taxable, 0))
  const tax = round2(lines.reduce((s, l) => s + l.tax, 0))
  const cgst = intraState ? round2(tax / 2) : 0
  const sgst = intraState ? round2(tax - cgst) : 0
  return { lines, taxable, cgst, sgst, igst: intraState ? 0 : tax, tax, total: round2(taxable + tax) }
}

function isOverdue(inv: any) {
  if (!['issued', 'partial_paid'].includes(inv.status)) return false
  return String(inv.due_date || '').slice(0, 10) < todayIso()
}

const STATUS_STYLE: Record<string, string> = {
  issued: 'bg-blue-50 text-blue-700 ring-blue-200',
  partial_paid: 'bg-amber-50 text-amber-800 ring-amber-200',
  paid: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  cancelled: 'bg-slate-100 text-slate-500 ring-slate-200',
}
const STATUS_LABEL: Record<string, string> = {
  issued: 'Issued',
  partial_paid: 'Partially paid',
  paid: 'Paid',
  cancelled: 'Cancelled',
}

function Pill({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${className}`}>
      {children}
    </span>
  )
}

function StatTile({
  icon: Icon,
  tone,
  label,
  value,
  hint,
}: {
  icon: any
  tone: string
  label: string
  value: ReactNode
  hint?: string
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${tone}`}>
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
        <p className="mt-0.5 truncate text-xl font-semibold text-slate-950">{value}</p>
        {hint ? <p className="mt-0.5 text-xs text-slate-500">{hint}</p> : null}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------ issue modal */

type ExtraRow = { id: number; description: string; quantity: string; rate: string; unit_label: string }

function IssueForm({
  draft,
  onClose,
  onIssued,
}: {
  draft: any
  onClose: () => void
  onIssued: () => void
}) {
  const defaults = draft.defaults || {}
  const [poNumber, setPoNumber] = useState(defaults.po_number || '')
  const [sacCode, setSacCode] = useState(defaults.sac_code || '999294')
  const [invoiceDate, setInvoiceDate] = useState(defaults.invoice_date || todayIso())
  const [dueDate, setDueDate] = useState(defaults.due_date || addDaysIso(todayIso(), 10))
  const [notes, setNotes] = useState('')
  const [sendEmail, setSendEmail] = useState(Boolean(draft.institution?.email))
  const [extras, setExtras] = useState<ExtraRow[]>([])
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [nextId, setNextId] = useState(1)

  const blockers: Array<{ code: string; message: string }> = draft.blockers || []
  const warnings: Array<{ code: string; message: string }> = draft.warnings || []
  const requiresPo = Boolean(draft.institution?.requires_po)
  const intra = draft.tax_type === 'cgst_sgst'

  const extraErrors = extras.map((row) => {
    if (!row.description.trim()) return 'Description is required'
    if (!(Number(row.quantity) > 0)) return 'Quantity must be above 0'
    if (!(Number(row.rate) > 0)) return 'Rate must be above 0'
    return ''
  })
  const poMissing = requiresPo && !poNumber.trim()
  const datesInvalid = !invoiceDate || !dueDate || dueDate < invoiceDate
  const sacInvalid = !/^\d{4,8}$/.test(sacCode.trim())
  const hasExtraError = extraErrors.some(Boolean)
  const canSubmit = blockers.length === 0 && !poMissing && !datesInvalid && !sacInvalid && !hasExtraError && !saving

  const pricing = useMemo(() => {
    const items = [
      { quantity: Number(draft.delivered_quantity) || 0, rate: Number(draft.rate) || 0 },
      ...extras.map((row) => ({ quantity: Number(row.quantity) || 0, rate: Number(row.rate) || 0 })),
    ]
    return priceLocal(items, intra)
  }, [draft, extras, intra])

  function addExtra(description = '') {
    setExtras((rows) => [...rows, { id: nextId, description, quantity: '1', rate: '', unit_label: 'NOS' }])
    setNextId((n) => n + 1)
  }
  function patchExtra(id: number, patch: Partial<ExtraRow>) {
    setExtras((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  async function submit() {
    setSaving(true)
    try {
      const res = await superAdminApi.issueClientInvoice({
        booking_id: draft.booking_id,
        po_number: poNumber.trim(),
        sac_code: sacCode.trim(),
        invoice_date: invoiceDate,
        due_date: dueDate,
        notes: notes.trim(),
        send_email: sendEmail,
        extra_items: extras.map((row) => ({
          description: row.description.trim(),
          quantity: Number(row.quantity),
          rate: Number(row.rate),
          unit_label: row.unit_label.trim() || 'NOS',
        })),
      })
      setConfirmOpen(false)
      if (res?.email_error) {
        toast.warning(`${res.invoice_number} issued, but the email failed: ${res.email_error}. You can resend it from the Issued list.`)
      } else {
        toast.success(
          sendEmail ? `${res.invoice_number} issued and emailed to the client` : `${res.invoice_number} issued`,
          res?.pdf_url
            ? { action: { label: 'Open PDF', onClick: () => window.open(res.pdf_url, '_blank', 'noopener') } }
            : undefined,
        )
      }
      onIssued()
      onClose()
    } catch (err) {
      setConfirmOpen(false)
      toast.error(err instanceof Error ? err.message : 'Failed to issue invoice')
    } finally {
      setSaving(false)
    }
  }

  const customer = draft.customer || {}
  const delivered = Number(draft.delivered_quantity) || 0
  const contracted = Number(draft.contracted_quantity) || 0

  return (
    <>
      <div className="grid max-h-[68vh] gap-6 overflow-y-auto px-1 py-1 lg:grid-cols-[1fr_330px]">
        {/* ---- left: form ---- */}
        <div className="space-y-6">
          {/* readiness */}
          {blockers.length > 0 ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-red-800">
                <AlertTriangle className="h-4 w-4" /> This booking can&apos;t be invoiced yet
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-700">
                {blockers.map((b) => <li key={b.code}>{b.message}</li>)}
              </ul>
              <p className="mt-2 text-xs text-red-600">Fix these on the client profile or attendance, then reopen this window.</p>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Booking completed · client GSTIN verified · <strong>{fmtQty(delivered)} {draft.unit_label}</strong> of approved delivery to bill.
              </span>
            </div>
          )}
          {warnings.filter((w) => w.code !== 'PO_REQUIRED').map((w) => (
            <div key={w.code} className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <Info className="mt-0.5 h-4 w-4 shrink-0" /> {w.message}
            </div>
          ))}

          {/* client + service (read-only) */}
          <section className="rounded-lg border border-slate-200">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Bill to
            </div>
            <div className="grid gap-4 p-4 text-sm sm:grid-cols-2">
              <div>
                <p className="font-semibold text-slate-950">{customer.name || draft.institution?.name}</p>
                {customer.contact_person ? <p className="text-slate-600">Attn: {customer.contact_person}</p> : null}
                <p className="mt-1 font-mono text-xs text-slate-600">GSTIN {customer.gstin || '—'}</p>
                {customer.pan ? <p className="font-mono text-xs text-slate-600">PAN {customer.pan}</p> : null}
                {customer.email ? <p className="mt-1 text-xs text-slate-500">{customer.email}</p> : null}
              </div>
              <div className="text-slate-600">
                {(customer.address_lines || []).map((line: string, i: number) => <p key={i}>{line}</p>)}
                {draft.place_of_supply ? (
                  <p className="mt-2 text-xs">
                    Place of supply: <strong className="text-slate-900">{draft.place_of_supply.code}-{draft.place_of_supply.name}</strong>
                  </p>
                ) : null}
              </div>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Service delivered
            </div>
            <div className="p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-950">{draft.project?.title}</p>
                  <p className="text-xs text-slate-500">
                    {fmtQty(delivered)} {draft.unit_label} × {money(draft.rate)} per {draft.unit}
                    {Number(draft.approved_hours) > 0 ? ` · ${fmtQty(draft.approved_hours)} approved hours` : ''}
                  </p>
                </div>
                <p className="font-semibold text-slate-950">{money(pricing.lines[0]?.taxable)}</p>
              </div>
              {contracted > 0 && Math.abs(contracted - delivered) > 0.001 ? (
                <p className="mt-3 flex items-start gap-2 rounded-md bg-slate-50 p-2.5 text-xs text-slate-600">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Billed on delivered quantity ({fmtQty(delivered)}), not the contracted {fmtQty(contracted)} {draft.unit_label}.
                </p>
              ) : null}
            </div>
          </section>

          {/* extra charges */}
          <section>
            <div className="mb-2 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-semibold text-slate-950">Extra charges</h4>
                <p className="text-xs text-slate-500">Conveyance, travel or other agreed costs. GST 18% is added to each line.</p>
              </div>
              <div className="flex flex-wrap justify-end gap-1.5">
                {['Conveyance allowance', 'Travel', 'Accommodation'].map((label) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => addExtra(label)}
                    className="rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-600 transition hover:border-[#008260] hover:text-[#008260]"
                  >
                    + {label.split(' ')[0]}
                  </button>
                ))}
              </div>
            </div>
            {extras.length === 0 ? (
              <button
                type="button"
                onClick={() => addExtra()}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 py-4 text-sm text-slate-500 transition hover:border-[#008260] hover:bg-emerald-50/40 hover:text-[#008260]"
              >
                <Plus className="h-4 w-4" /> Add an extra charge
              </button>
            ) : (
              <div className="space-y-2">
                {extras.map((row, index) => (
                  <div key={row.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="grid gap-2 sm:grid-cols-[1fr_72px_96px_84px_32px]">
                      <Input placeholder="Description" value={row.description} onChange={(e) => patchExtra(row.id, { description: e.target.value })} />
                      <Input type="number" min="0" step="0.01" placeholder="Qty" value={row.quantity} onChange={(e) => patchExtra(row.id, { quantity: e.target.value })} />
                      <Input type="number" min="0" step="0.01" placeholder="Rate" value={row.rate} onChange={(e) => patchExtra(row.id, { rate: e.target.value })} />
                      <Input placeholder="Unit" value={row.unit_label} onChange={(e) => patchExtra(row.id, { unit_label: e.target.value })} />
                      <Button type="button" variant="ghost" size="icon" className="h-9 w-8 text-slate-400 hover:text-red-600" onClick={() => setExtras((rows) => rows.filter((r) => r.id !== row.id))} aria-label="Remove charge">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                    {extraErrors[index] ? <p className="mt-1.5 text-xs text-red-600">{extraErrors[index]}</p> : null}
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" onClick={() => addExtra()}>
                  <Plus className="mr-1 h-4 w-4" /> Add another
                </Button>
              </div>
            )}
          </section>

          {/* invoice details */}
          <section className="space-y-4">
            <h4 className="text-sm font-semibold text-slate-950">Invoice details</h4>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="ci-po">PO number {requiresPo ? <span className="text-red-600">*</span> : <span className="text-slate-400">(optional)</span>}</Label>
                <Input id="ci-po" className={`mt-1.5 ${poMissing ? 'border-red-400 focus-visible:ring-red-300' : ''}`} placeholder="e.g. 4700007866" value={poNumber} onChange={(e) => setPoNumber(e.target.value)} />
                {poMissing ? <p className="mt-1 text-xs text-red-600">This client requires a PO number on the invoice.</p> : null}
              </div>
              <div>
                <Label htmlFor="ci-sac">SAC code</Label>
                <Input id="ci-sac" className={`mt-1.5 font-mono ${sacInvalid ? 'border-red-400' : ''}`} value={sacCode} onChange={(e) => setSacCode(e.target.value)} />
                <p className="mt-1 text-xs text-slate-500">999294 = commercial training &amp; coaching</p>
              </div>
              <div>
                <Label htmlFor="ci-date">Invoice date</Label>
                <Input id="ci-date" type="date" className="mt-1.5" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              </div>
              <div>
                <Label htmlFor="ci-due">Due date</Label>
                <Input id="ci-due" type="date" className={`mt-1.5 ${datesInvalid ? 'border-red-400' : ''}`} value={dueDate} min={invoiceDate} onChange={(e) => setDueDate(e.target.value)} />
                <div className="mt-1.5 flex gap-1.5">
                  {[10, 15, 30, 45].map((days) => (
                    <button key={days} type="button" onClick={() => setDueDate(addDaysIso(invoiceDate || todayIso(), days))} className="rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-600 hover:border-[#008260] hover:text-[#008260]">
                      Net {days}
                    </button>
                  ))}
                </div>
                {datesInvalid ? <p className="mt-1 text-xs text-red-600">Due date can&apos;t be before the invoice date.</p> : null}
              </div>
            </div>
            <div>
              <Label htmlFor="ci-notes">Notes <span className="text-slate-400">(printed on the invoice)</span></Label>
              <Textarea id="ci-notes" className="mt-1.5" rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3">
              <Checkbox checked={sendEmail} disabled={!draft.institution?.email} onCheckedChange={(v) => setSendEmail(v === true)} className="mt-0.5" />
              <span className="text-sm">
                <span className="flex items-center gap-1.5 font-medium text-slate-900"><Mail className="h-4 w-4 text-slate-500" /> Email the invoice to the client</span>
                <span className="text-xs text-slate-500">
                  {draft.institution?.email ? `Sends the PDF to ${draft.institution.email}.` : 'No client email on file.'}
                </span>
              </span>
            </label>
          </section>
        </div>

        {/* ---- right: live summary ---- */}
        <aside className="lg:sticky lg:top-0 lg:self-start">
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="bg-gradient-to-br from-[#064e3b] to-[#0B6E4F] px-4 py-4 text-white">
              <p className="text-xs uppercase tracking-wide text-emerald-100">Amount payable</p>
              <p className="mt-1 text-2xl font-semibold">{money(pricing.total)}</p>
              <p className="mt-1 text-xs text-emerald-100">{intra ? 'CGST + SGST (same state)' : 'IGST (inter-state)'} · due {fmtDay(dueDate)}</p>
            </div>
            <div className="space-y-2 p-4 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Service</span><span>{money(pricing.lines[0]?.taxable)}</span></div>
              {extras.map((row, i) => (
                <div key={row.id} className="flex justify-between gap-3">
                  <span className="truncate text-slate-500">{row.description || 'Extra charge'}</span>
                  <span>{money(pricing.lines[i + 1]?.taxable)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-slate-100 pt-2"><span className="text-slate-500">Taxable amount</span><span className="font-medium">{money(pricing.taxable)}</span></div>
              {intra ? (
                <>
                  <div className="flex justify-between"><span className="text-slate-500">CGST 9%</span><span>{money(pricing.cgst)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-500">SGST 9%</span><span>{money(pricing.sgst)}</span></div>
                </>
              ) : (
                <div className="flex justify-between"><span className="text-slate-500">IGST 18%</span><span>{money(pricing.igst)}</span></div>
              )}
              <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-semibold text-slate-950"><span>Total</span><span>{money(pricing.total)}</span></div>
            </div>
            <p className="border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-xs text-slate-500">
              TDS is deducted by the client when they pay — it isn&apos;t added to the invoice.
            </p>
          </div>
        </aside>
      </div>

      <DialogFooter className="mt-2 gap-2 border-t border-slate-200 pt-4 sm:justify-between">
        <p className="self-center text-xs text-slate-500">
          {draft.expert?.name ? 'The expert is not named on the client invoice.' : ''}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Close</Button>
          <PermissionGate permission="finance:confirm">
            <Button type="button" className="bg-[#008260] hover:bg-[#006d51]" disabled={!canSubmit} onClick={() => setConfirmOpen(true)}>
              <FileText className="mr-1.5 h-4 w-4" /> Issue invoice
            </Button>
          </PermissionGate>
        </div>
      </DialogFooter>

      <AlertDialog open={confirmOpen} onOpenChange={(open) => !saving && setConfirmOpen(open)}>
        <AlertDialogContent className="bg-white">
          <AlertDialogHeader>
            <AlertDialogTitle>Issue this tax invoice?</AlertDialogTitle>
            <AlertDialogDescription>
              A {money(pricing.total)} GST invoice for <strong>{customer.name || draft.institution?.name}</strong> will be generated with the next invoice number
              {sendEmail ? ' and emailed to the client' : ''}. Once issued it can&apos;t be edited — only cancelled and re-issued.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Review again</AlertDialogCancel>
            <AlertDialogAction
              className="bg-[#008260] hover:bg-[#006d51]"
              disabled={saving}
              onClick={(e) => { e.preventDefault(); void submit() }}
            >
              {saving ? <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> Issuing…</> : 'Yes, issue invoice'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function IssueInvoiceDialog({
  row,
  onClose,
  onIssued,
}: {
  row: any | null
  onClose: () => void
  onIssued: () => void
}) {
  const [draft, setDraft] = useState<any | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!row) {
      setDraft(null)
      setError('')
      return
    }
    let cancelled = false
    setLoading(true)
    setError('')
    setDraft(null)
    superAdminApi
      .clientInvoiceDraft(row.booking_id)
      .then((res) => { if (!cancelled) setDraft(res) })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load invoice draft') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [row?.booking_id])

  return (
    <Dialog open={Boolean(row)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-hidden bg-white sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ReceiptText className="h-5 w-5 text-[#008260]" /> Create tax invoice
          </DialogTitle>
          <DialogDescription>
            {row ? `${row.project?.title || 'Booking'} · ${row.institution?.name || 'Client'}` : ''}
          </DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Preparing invoice…
          </div>
        ) : error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
        ) : draft ? (
          <IssueForm key={draft.booking_id} draft={draft} onClose={onClose} onIssued={onIssued} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/* --------------------------------------------------- mark paid / cancel modals */

function MarkPaidDialog({ invoice, onClose, onDone }: { invoice: any | null; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState('')
  const [paidOn, setPaidOn] = useState(todayIso())
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (invoice) {
      setAmount(String(round2(Number(invoice.total_amount) || 0)))
      setPaidOn(todayIso())
      setNotes('')
    }
  }, [invoice?.id])

  const total = Number(invoice?.total_amount) || 0
  const alreadyPaid = Number(invoice?.paid_amount) || 0
  const value = Number(amount)
  const invalid = !(value > 0) || value > total + 0.001

  async function save() {
    if (!invoice) return
    setSaving(true)
    try {
      const res = await superAdminApi.markClientInvoicePaid(invoice.id, {
        paid_amount: value,
        paid_at: paidOn ? new Date(`${paidOn}T12:00:00`).toISOString() : undefined,
        notes: notes.trim() || undefined,
      })
      toast.success(res.status === 'paid' ? `${invoice.invoice_number} marked as paid` : `Partial payment recorded for ${invoice.invoice_number}`)
      onDone()
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to record payment')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={Boolean(invoice)} onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="bg-white sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Wallet className="h-5 w-5 text-[#008260]" /> Record payment</DialogTitle>
          <DialogDescription>{invoice?.invoice_number} · {invoice?.customer_snapshot?.name}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 text-center text-xs">
            <div><p className="text-slate-500">Invoice total</p><p className="mt-0.5 text-sm font-semibold text-slate-950">{money(total)}</p></div>
            <div><p className="text-slate-500">Received so far</p><p className="mt-0.5 text-sm font-semibold text-slate-950">{money(alreadyPaid)}</p></div>
            <div><p className="text-slate-500">Balance</p><p className="mt-0.5 text-sm font-semibold text-[#008260]">{money(Math.max(0, total - alreadyPaid))}</p></div>
          </div>
          <div>
            <Label htmlFor="pay-amount">Total received so far</Label>
            <Input id="pay-amount" type="number" min="0" step="0.01" className="mt-1.5" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <div className="mt-1.5 flex gap-1.5">
              <button type="button" onClick={() => setAmount(String(round2(total)))} className="rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-600 hover:border-[#008260] hover:text-[#008260]">Full amount</button>
            </div>
            {amount !== '' && invalid ? <p className="mt-1 text-xs text-red-600">Enter an amount above 0 and not more than the invoice total.</p> : null}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="pay-date">Received on</Label>
              <Input id="pay-date" type="date" className="mt-1.5" max={todayIso()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="pay-notes">Reference / note</Label>
              <Input id="pay-notes" className="mt-1.5" placeholder="UTR / cheque no." value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="button" className="bg-[#008260] hover:bg-[#006d51]" disabled={invalid || saving} onClick={save}>
            {saving ? 'Saving…' : 'Save payment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function CancelInvoiceDialog({ invoice, onClose, onDone }: { invoice: any | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (invoice) setReason('') }, [invoice?.id])

  async function save() {
    if (!invoice) return
    setSaving(true)
    try {
      await superAdminApi.cancelClientInvoice(invoice.id, { reason: reason.trim() })
      toast.success(`${invoice.invoice_number} cancelled — the booking can be invoiced again`)
      onDone()
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel invoice')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={Boolean(invoice)} onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="bg-white sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-red-700"><Ban className="h-5 w-5" /> Cancel invoice</DialogTitle>
          <DialogDescription>
            {invoice?.invoice_number} · {money(invoice?.total_amount)}. The number stays on record as cancelled, and the booking returns to <em>Ready to invoice</em>.
          </DialogDescription>
        </DialogHeader>
        <div>
          <Label htmlFor="cancel-reason">Reason <span className="text-red-600">*</span></Label>
          <Textarea id="cancel-reason" className="mt-1.5" rows={3} maxLength={500} placeholder="e.g. Wrong PO number, client details corrected" value={reason} onChange={(e) => setReason(e.target.value)} />
          <p className="mt-1 text-xs text-slate-500">If the client already has this invoice, tell them it is void.</p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Keep invoice</Button>
          <Button type="button" variant="destructive" disabled={reason.trim().length < 5 || saving} onClick={save}>
            {saving ? 'Cancelling…' : 'Cancel invoice'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------- panel */

export function ClientInvoicesPanel() {
  const [view, setView] = useState<'ready' | 'issued'>('ready')
  const [stats, setStats] = useState<any>(null)
  const [ready, setReady] = useState<any[]>([])
  const [issued, setIssued] = useState<any[]>([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [issueFor, setIssueFor] = useState<any | null>(null)
  const [payFor, setPayFor] = useState<any | null>(null)
  const [cancelFor, setCancelFor] = useState<any | null>(null)
  const [resendingId, setResendingId] = useState<string | null>(null)

  async function loadStats() {
    try {
      setStats(await superAdminApi.clientInvoiceStats())
    } catch {
      setStats(null)
    }
  }

  async function load(nextPage = page) {
    setLoading(true)
    setError('')
    try {
      if (view === 'ready') {
        const res = await superAdminApi.clientInvoicesReady({ page: nextPage, limit: PAGE_SIZE, search })
        setReady(res.data || [])
        setTotal(res.total || 0)
      } else {
        const res = await superAdminApi.clientInvoices({
          page: nextPage,
          limit: PAGE_SIZE,
          status: status === 'all' ? '' : status,
          search,
        })
        setIssued(res.data || [])
        setTotal(res.total || 0)
      }
    } catch (err) {
      setReady([])
      setIssued([])
      setTotal(0)
      setError(err instanceof Error ? err.message : 'Failed to load client invoices')
    } finally {
      setLoading(false)
    }
  }

  function refreshAll() {
    void loadStats()
    void load()
  }

  useEffect(() => { void loadStats() }, [])
  useEffect(() => { void load() }, [view, page, status])
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1)
      void load(1)
    }, 350)
    return () => clearTimeout(t)
  }, [search])

  async function resend(inv: any) {
    setResendingId(inv.id)
    try {
      await superAdminApi.resendClientInvoice(inv.id)
      toast.success(`${inv.invoice_number} emailed to ${inv.customer_snapshot?.email || 'the client'}`)
      void load()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send email')
    } finally {
      setResendingId(null)
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile icon={ReceiptText} tone="bg-emerald-50 text-[#008260]" label="Ready to invoice" value={stats ? stats.ready_count : '—'} hint="Completed bookings, not yet billed" />
        <StatTile icon={Clock} tone="bg-blue-50 text-blue-600" label="Outstanding" value={stats ? money(stats.outstanding_amount) : '—'} hint={stats ? `${stats.outstanding_count} open invoice${stats.outstanding_count === 1 ? '' : 's'}` : undefined} />
        <StatTile icon={AlertTriangle} tone="bg-red-50 text-red-600" label="Overdue" value={stats ? money(stats.overdue_amount) : '—'} hint={stats ? `${stats.overdue_count} past due date` : undefined} />
        <StatTile icon={CheckCircle2} tone="bg-emerald-50 text-emerald-600" label="Collected" value={stats ? money(stats.collected_amount) : '—'} hint={stats ? `${stats.issued_count} invoice${stats.issued_count === 1 ? '' : 's'} issued` : undefined} />
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="inline-flex w-full rounded-lg bg-slate-100 p-1 sm:w-auto">
          {([
            ['ready', 'Ready to invoice', stats?.ready_count],
            ['issued', 'Issued invoices', stats?.issued_count],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => { setView(key); setPage(1); setStatus('all'); setSearch('') }}
              className={`flex flex-1 items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition sm:flex-none ${view === key ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {label}
              {typeof count === 'number' ? (
                <span className={`rounded-full px-2 py-0.5 text-xs ${view === key ? 'bg-emerald-50 text-[#008260]' : 'bg-slate-200 text-slate-600'}`}>{count}</span>
              ) : null}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input className="pl-9 sm:w-64" placeholder={view === 'ready' ? 'Search project title' : 'Search invoice, client, PO'} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          {view === 'issued' ? (
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1) }}>
              <SelectTrigger className="sm:w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="issued">Issued</SelectItem>
                <SelectItem value="partial_paid">Partially paid</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
        </div>
      </div>

      {view === 'ready' ? (
        <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Only <strong>completed</strong> bookings appear here. The invoice is billed on <strong>approved (delivered) quantity</strong> at the locked client rate — not the contracted quantity.
        </p>
      ) : null}

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      {view === 'ready' ? (
        <DataTable
          rows={ready}
          columns={[
            {
              key: 'project',
              header: 'Project',
              render: (row) => (
                <div className="max-w-[240px]">
                  <p className="truncate font-semibold text-slate-950" title={row.project?.title}>{row.project?.title || '-'}</p>
                  <p className="text-xs text-slate-500">Completed {fmtDay(row.completed_at)}</p>
                </div>
              ),
            },
            {
              key: 'client',
              header: 'Client',
              render: (row) => (
                <div className="max-w-[220px]">
                  <p className="truncate" title={row.institution?.name}>{row.institution?.name || '-'}</p>
                  {row.institution?.gstin
                    ? <p className="font-mono text-xs text-slate-500">{row.institution.gstin}</p>
                    : <p className="text-xs font-medium text-red-600">No GSTIN</p>}
                </div>
              ),
            },
            {
              key: 'delivered',
              header: 'Delivered',
              render: (row) => (
                <div>
                  <p className="font-medium text-slate-900">{fmtQty(row.delivered_quantity)} <span className="text-xs text-slate-500">{row.unit_label}</span></p>
                  <p className="text-xs text-slate-500">{money(row.rate)} / {row.unit}</p>
                </div>
              ),
            },
            {
              key: 'amount',
              header: 'Est. total',
              render: (row) => (
                <div>
                  <p className="font-semibold text-slate-950">{money(row.estimated_total)}</p>
                  <p className="text-xs text-slate-500">{row.tax_type === 'cgst_sgst' ? 'CGST + SGST' : 'IGST'} incl.</p>
                </div>
              ),
            },
            {
              key: 'state',
              header: 'Status',
              render: (row) => row.can_issue ? (
                <div className="flex flex-col items-start gap-1">
                  <Pill className="bg-emerald-50 text-emerald-700 ring-emerald-200"><CheckCircle2 className="h-3 w-3" /> Ready</Pill>
                  {row.institution?.requires_po ? <span className="text-xs text-amber-700">PO required</span> : null}
                </div>
              ) : (
                <div className="max-w-[230px]">
                  <Pill className="bg-amber-50 text-amber-800 ring-amber-200"><AlertTriangle className="h-3 w-3" /> {row.blockers.length} issue{row.blockers.length === 1 ? '' : 's'}</Pill>
                  <p className="mt-1 truncate text-xs text-slate-500" title={row.blockers.map((b: any) => b.message).join('\n')}>{row.blockers[0]?.message}</p>
                </div>
              ),
            },
            {
              key: 'action',
              header: '',
              render: (row) => (
                <PermissionGate permission="finance:confirm" fallback={null}>
                  <Button
                    type="button"
                    size="sm"
                    variant={row.can_issue ? 'default' : 'outline'}
                    className={row.can_issue ? 'bg-[#008260] hover:bg-[#006d51]' : ''}
                    onClick={() => setIssueFor(row)}
                  >
                    {row.can_issue ? 'Create invoice' : 'View issues'}
                  </Button>
                </PermissionGate>
              ),
            },
          ]}
          emptyText={loading ? 'Loading…' : 'No completed bookings are waiting to be invoiced.'}
        />
      ) : (
        <DataTable
          rows={issued}
          columns={[
            {
              key: 'number',
              header: 'Invoice',
              render: (row) => (
                <div>
                  <p className="font-semibold text-slate-950">{row.invoice_number}</p>
                  <p className="text-xs text-slate-500">{fmtDay(row.invoice_date)}</p>
                </div>
              ),
            },
            {
              key: 'client',
              header: 'Client',
              render: (row) => (
                <div className="max-w-[230px]">
                  <p className="truncate" title={row.customer_snapshot?.name}>{row.customer_snapshot?.name || '-'}</p>
                  <p className="truncate text-xs text-slate-500">{row.po_number ? `PO ${row.po_number}` : 'No PO'}</p>
                </div>
              ),
            },
            {
              key: 'amount',
              header: 'Amount',
              render: (row) => (
                <div>
                  <p className="font-semibold text-slate-950">{money(row.total_amount)}</p>
                  {Number(row.paid_amount) > 0 ? <p className="text-xs text-emerald-700">Received {money(row.paid_amount)}</p> : <p className="text-xs text-slate-500">{row.tax_type === 'cgst_sgst' ? 'CGST + SGST' : 'IGST'}</p>}
                </div>
              ),
            },
            {
              key: 'due',
              header: 'Due',
              render: (row) => (
                <div>
                  <p className={isOverdue(row) ? 'font-medium text-red-600' : ''}>{fmtDay(row.due_date)}</p>
                  {isOverdue(row) ? <p className="text-xs text-red-600">Overdue</p> : null}
                </div>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (row) => <Pill className={STATUS_STYLE[row.status] || STATUS_STYLE.issued}>{STATUS_LABEL[row.status] || row.status}</Pill>,
            },
            {
              key: 'email',
              header: 'Email',
              render: (row) => row.email_status === 'sent'
                ? <span className="flex items-center gap-1 text-xs text-emerald-700"><Mail className="h-3.5 w-3.5" /> Sent</span>
                : row.email_status === 'failed'
                  ? <span className="flex items-center gap-1 text-xs text-red-600"><AlertTriangle className="h-3.5 w-3.5" /> Failed</span>
                  : <span className="text-xs text-slate-400">Not sent</span>,
            },
            {
              key: 'actions',
              header: '',
              render: (row) => (
                <div className="flex items-center justify-end gap-1">
                  {row.pdf_url ? (
                    <Button asChild type="button" size="sm" variant="outline">
                      <a href={row.pdf_url} target="_blank" rel="noreferrer"><Download className="mr-1.5 h-3.5 w-3.5" /> PDF</a>
                    </Button>
                  ) : null}
                  {row.status !== 'cancelled' ? (
                    <PermissionGate permission="finance:confirm" fallback={null}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="More actions" disabled={resendingId === row.id}>
                            {resendingId === row.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48 bg-white">
                          {row.status !== 'paid' ? (
                            <DropdownMenuItem onSelect={() => setPayFor(row)}><Wallet className="mr-2 h-4 w-4" /> Record payment</DropdownMenuItem>
                          ) : null}
                          <DropdownMenuItem onSelect={() => void resend(row)}><Mail className="mr-2 h-4 w-4" /> {row.email_status === 'sent' ? 'Resend email' : 'Send email'}</DropdownMenuItem>
                          {Number(row.paid_amount) <= 0 ? (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-red-600 focus:text-red-700" onSelect={() => setCancelFor(row)}><Ban className="mr-2 h-4 w-4" /> Cancel invoice</DropdownMenuItem>
                            </>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </PermissionGate>
                  ) : null}
                </div>
              ),
            },
          ]}
          emptyText={loading ? 'Loading…' : 'No client invoices issued yet.'}
        />
      )}

      <PaginationControls page={page} limit={PAGE_SIZE} total={total} loading={loading} onPageChange={setPage} />

      <IssueInvoiceDialog row={issueFor} onClose={() => setIssueFor(null)} onIssued={refreshAll} />
      <MarkPaidDialog invoice={payFor} onClose={() => setPayFor(null)} onDone={refreshAll} />
      <CancelInvoiceDialog invoice={cancelFor} onClose={() => setCancelFor(null)} onDone={refreshAll} />
    </div>
  )
}
