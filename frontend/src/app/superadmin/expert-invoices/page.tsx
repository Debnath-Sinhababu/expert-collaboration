'use client'

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Ban, Eye, FileText, Plus, Search, Send, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SectionCard } from '@/components/superadmin/common/SectionCard'
import { DataTable } from '@/components/superadmin/common/DataTable'
import { PaginationControls } from '@/components/superadmin/common/PaginationControls'
import { PermissionGate } from '@/components/superadmin/common/PermissionGate'
import { superAdminApi } from '@/lib/superadmin/api'

const PAGE_SIZE = 15
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/

const STATUS: Record<string, { label: string; tone: string }> = {
  no_attendance: { label: 'No attendance', tone: 'border-slate-200 bg-slate-50 text-slate-600' },
  ready: { label: 'Ready', tone: 'border-sky-200 bg-sky-50 text-sky-700' },
  partly_paid: { label: 'Partly paid', tone: 'border-amber-200 bg-amber-50 text-amber-700' },
  paid: { label: 'Paid', tone: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
}

const money = (value: unknown) =>
  `Rs. ${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const round = (value: number) => Math.round(value * 100) / 100
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
const formatDay = (value?: string) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-'
const quantityText = (work: any) =>
  `${work.quantity} ${work.unit_short}${work.quantity === 1 ? '' : 's'}`
const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

function Pill({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${tone}`}>{children}</span>
}

export default function ExpertInvoicesPage() {
  const [rows, setRows] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [expertId, setExpertId] = useState('all')
  const [experts, setExperts] = useState<{ id: string; name: string; code: string }[]>([])
  const [loading, setLoading] = useState(true)
  const [openBooking, setOpenBooking] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(1) }, 350)
    return () => clearTimeout(timer)
  }, [search])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await superAdminApi.expertInvoiceRows({
        page, limit: PAGE_SIZE, search: query, status: status === 'all' ? '' : status,
        expert_id: expertId === 'all' ? '' : expertId,
      })
      setExperts(result.experts || [])
      setRows(result.data || [])
      setTotal(result.total || 0)
    } catch (error) {
      setRows([])
      setTotal(0)
      toast.error(errorText(error, 'Failed to load expert invoices'))
    } finally {
      setLoading(false)
    }
  }, [page, query, status, expertId])

  useEffect(() => { void load() }, [load])

  return (
    <SectionCard title="Expert Invoices" description="Pay experts for approved work and send them the invoice. TDS of 10% is deducted.">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Search expert, ID, requirement or institution" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select value={expertId} onValueChange={(value) => { setExpertId(value); setPage(1) }}>
          <SelectTrigger className="sm:w-60" aria-label="Filter by expert"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All experts</SelectItem>
            {experts.map((expert) => <SelectItem key={expert.id} value={expert.id}>{expert.name} ({expert.code})</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1) }}>
          <SelectTrigger className="sm:w-48"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {Object.entries(STATUS).map(([value, item]) => <SelectItem key={value} value={value}>{item.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <DataTable
        rows={rows}
        emptyText={loading ? 'Loading...' : 'No requirements found.'}
        columns={[
          { key: 'expert', header: 'Expert', render: (row) => (
            <div><p className="font-medium text-slate-950">{row.expert.name}</p><p className="text-xs text-slate-500">{row.expert.code}</p></div>
          ) },
          { key: 'requirement', header: 'Requirement', render: (row) => (
            <div className="max-w-56 whitespace-normal">
              <p className="font-medium text-slate-950">{row.requirement.title}</p>
              <p className="text-xs text-slate-500">{row.institution.name} · <span className="capitalize">{row.requirement.status}</span></p>
            </div>
          ) },
          { key: 'work', header: 'Approved work', render: (row) => (
            <div><p>{quantityText(row.work)}</p><p className="text-xs text-slate-500">at {money(row.work.rate)}</p></div>
          ) },
          { key: 'payable', header: 'Payable', render: (row) => money(row.payable) },
          { key: 'paid', header: 'Paid', render: (row) => money(row.paid) },
          { key: 'balance', header: 'Balance', render: (row) => <span className="font-semibold text-slate-950">{money(row.balance)}</span> },
          { key: 'status', header: 'Status', render: (row) => (
            <div className="space-y-1">
              <Pill tone={STATUS[row.status]?.tone || ''}>{STATUS[row.status]?.label || row.status}</Pill>
              {row.uninvoiced_paid > 0 ? <p className="text-xs text-amber-700">Invoice not sent: {money(row.uninvoiced_paid)}</p> : null}
            </div>
          ) },
          { key: 'actions', header: '', render: (row) => (
            <Button size="sm" variant="outline" onClick={() => setOpenBooking(row.booking_id)}>
              <FileText className="mr-1.5 h-4 w-4" /> Open
            </Button>
          ) },
        ]}
      />
      <PaginationControls page={page} limit={PAGE_SIZE} total={total} loading={loading} onPageChange={setPage} />

      {openBooking ? (
        <BookingDialog bookingId={openBooking} onClose={() => setOpenBooking(null)} onChanged={load} />
      ) : null}
    </SectionCard>
  )
}

function BookingDialog({ bookingId, onClose, onChanged }: { bookingId: string; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<any>(null)
  const [mode, setMode] = useState<'new' | 'existing' | null>(null)
  const [cancelling, setCancelling] = useState<any>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setDetail(await superAdminApi.expertInvoiceBooking(bookingId))
    } catch (error) {
      toast.error(errorText(error, 'Failed to load the requirement'))
      onClose()
    }
  }, [bookingId, onClose])

  useEffect(() => { void load() }, [bookingId]) // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = async () => {
    setMode(null)
    await load()
    onChanged()
  }

  async function resend(invoice: any) {
    setBusy(true)
    try {
      await superAdminApi.resendExpertInvoice(invoice.id)
      toast.success(`${invoice.invoice_number} emailed to the expert`)
      await refresh()
    } catch (error) {
      toast.error(errorText(error, 'Failed to send'))
    } finally {
      setBusy(false)
    }
  }

  async function confirmCancel() {
    setBusy(true)
    try {
      await superAdminApi.cancelExpertInvoice(cancelling.id, reason.trim())
      toast.success(`${cancelling.invoice_number} cancelled`)
      setCancelling(null)
      setReason('')
      await refresh()
    } catch (error) {
      toast.error(errorText(error, 'Failed to cancel'))
    } finally {
      setBusy(false)
    }
  }

  const hasWork = detail && detail.work.quantity > 0

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{detail ? detail.requirement.title : 'Loading...'}</DialogTitle>
          <DialogDescription>
            {detail ? `${detail.expert.name} (${detail.expert.code}) · ${detail.institution.name}` : 'Fetching requirement details'}
          </DialogDescription>
        </DialogHeader>

        {detail ? (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[
                ['Approved work', `${quantityText(detail.work)} × ${money(detail.work.rate)}`],
                [detail.extras_total > 0 ? 'Total amount (with extras)' : 'Total amount', money(detail.work.gross + detail.extras_total)],
                ['Less TDS (10%)', '- ' + money(round(detail.work.gross + detail.extras_total - detail.payable))],
                ['Payable after TDS', money(detail.payable)],
                ['Paid', money(detail.paid)],
                ['Balance', money(detail.balance)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
                  <p className="mt-1 text-sm font-semibold text-slate-950">{value}</p>
                </div>
              ))}
            </div>

            {!hasWork ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                There is no approved attendance yet, so an invoice cannot be created.
              </p>
            ) : null}

            {mode ? (
              <InvoiceForm bookingId={bookingId} detail={detail} mode={mode} onCancel={() => setMode(null)} onSent={refresh} />
            ) : (
              <PermissionGate permission="finance:confirm">
                <div className="flex flex-wrap gap-2">
                  <Button className="bg-[#008260] hover:bg-[#006B4F]" disabled={!hasWork || !(detail.balance > 0)} onClick={() => setMode('new')}>
                    <Plus className="mr-1.5 h-4 w-4" /> Record payment &amp; create invoice
                  </Button>
                  {detail.uninvoiced_paid > 0 ? (
                    <Button variant="outline" disabled={!hasWork} onClick={() => setMode('existing')}>
                      <Send className="mr-1.5 h-4 w-4" /> Send invoice for {money(detail.uninvoiced_paid)} already paid
                    </Button>
                  ) : null}
                </div>
              </PermissionGate>
            )}

            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">Invoices</h3>
              {detail.invoices.length === 0 ? <p className="text-sm text-slate-500">No invoices yet.</p> : null}
              {detail.invoices.map((invoice: any) => (
                <div key={invoice.id} className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium text-slate-950">
                      {invoice.invoice_number} · {money(invoice.net_amount)}
                    </p>
                    <p className="text-xs text-slate-500">
                      Paid {formatDay(invoice.payment_date)} · {invoice.payment_reference}
                      {invoice.status === 'cancelled' ? ` · Cancelled: ${invoice.cancel_reason}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {invoice.status === 'cancelled' ? <Pill tone="border-rose-200 bg-rose-50 text-rose-700">Cancelled</Pill> : (
                      <Pill tone={invoice.email_status === 'sent' ? STATUS.paid.tone : STATUS.partly_paid.tone}>
                        {invoice.email_status === 'sent' ? 'Emailed' : 'Email failed'}
                      </Pill>
                    )}
                    {invoice.pdf_url ? (
                      <Button asChild size="sm" variant="outline">
                        <a href={invoice.pdf_url} target="_blank" rel="noreferrer">PDF</a>
                      </Button>
                    ) : null}
                    {invoice.status === 'issued' ? (
                      <PermissionGate permission="finance:confirm">
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => void resend(invoice)}>
                          <Send className="mr-1 h-3.5 w-3.5" /> Resend
                        </Button>
                        <Button size="sm" variant="ghost" className="text-rose-600" disabled={busy} onClick={() => setCancelling(invoice)}>
                          <Ban className="mr-1 h-3.5 w-3.5" /> Cancel
                        </Button>
                      </PermissionGate>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : null}

        <Dialog open={Boolean(cancelling)} onOpenChange={(open) => { if (!open && !busy) setCancelling(null) }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Cancel {cancelling?.invoice_number}?</DialogTitle>
              <DialogDescription>
                If this invoice recorded a new payment, that amount is removed from the paid total. The invoice stays on record as cancelled.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="cancelReason">Reason</Label>
              <Textarea id="cancelReason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setCancelling(null)}>Keep invoice</Button>
              <Button variant="destructive" disabled={busy || reason.trim().length < 5} onClick={() => void confirmCancel()}>
                Cancel invoice
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  )
}

function InvoiceForm({ bookingId, detail, mode, onCancel, onSent }: {
  bookingId: string
  detail: any
  mode: 'new' | 'existing'
  onCancel: () => void
  onSent: () => void
}) {
  const work = detail.work
  const unitWord: string | undefined = ({ hour: 'hours', day: 'days', session: 'sessions', month: 'months' } as Record<string, string>)[work.unit_short]
  // A fixed package has no hours to count, so it can only be paid by percentage.
  const [basis, setBasis] = useState<'hours' | 'percent'>(unitWord ? 'hours' : 'percent')
  const [value, setValue] = useState(String(unitWord ? detail.remaining_quantity : detail.remaining_percent))
  const [amount, setAmount] = useState(String(detail.uninvoiced_paid))
  const [paymentDate, setPaymentDate] = useState(today())
  const [reference, setReference] = useState('')
  const [pan, setPan] = useState<string>(detail.expert.pan || '')
  const [address, setAddress] = useState<string>(detail.expert.address || '')
  const [extras, setExtras] = useState<{ description: string; amount: string }[]>([])
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl) }, [previewUrl])

  const extrasSum = extras.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
  const totalWork = work.gross + detail.extras_total + extrasSum
  const payable = round(totalWork - round(totalWork * 0.1))
  const maxAmount = mode === 'existing' ? detail.uninvoiced_paid : round(payable - detail.paid)
  const overPaid = mode === 'existing' && detail.paid > payable + 0.009

  // New payment: hours or percentage decide the amount. Money already paid: the amount decides the hours.
  const entered = Number(value) || 0
  let quantity = mode === 'new'
    ? round(basis === 'percent' ? (work.quantity * entered) / 100 : entered)
    : 0
  if (quantity > detail.remaining_quantity && quantity - detail.remaining_quantity < 0.01) quantity = detail.remaining_quantity
  const grossWork = mode === 'new' ? round(quantity * work.rate) : 0
  const grossTotal = round(grossWork + extrasSum)
  const net = mode === 'new'
    ? Math.min(round(grossTotal - round(grossTotal * 0.1)), Math.max(0, maxAmount))
    : Number(amount) || 0
  const gross = mode === 'new' ? grossTotal : round(net / 0.9)
  const percentOfWork = work.quantity > 0 ? round((quantity / work.quantity) * 100) : 0
  const quantityProblem =
    !(entered > 0) ? (basis === 'percent' ? 'Enter the percentage to pay' : `Enter the ${unitWord || 'quantity'} to pay`)
      : basis === 'percent' && entered > 100 ? 'The percentage cannot be more than 100'
        : !(quantity > 0) ? 'That is too small to pay'
          : quantity > detail.remaining_quantity
            ? `You can pay at most ${detail.remaining_quantity} ${unitWord || 'of the package'} (${detail.remaining_percent}% of the approved work)`
            : null

  const problem =
    mode === 'new' && quantityProblem ? quantityProblem
      : mode === 'existing' && !(net > 0) ? 'Enter the paid amount'
        : mode === 'existing' && net > maxAmount + 0.009 ? `The amount cannot be more than ${money(maxAmount)}`
          : !paymentDate || paymentDate > today() ? 'Enter a payment date that is not in the future'
          : !reference.trim() ? 'Enter the UTR or payment reference'
            : !PAN_REGEX.test(pan) ? 'Enter a valid PAN, for example ABCDE1234F'
              : !address.trim() ? 'Enter the billing address'
                : extras.some((item) => !item.description.trim() || !(Number(item.amount) > 0)) ? 'Complete each extra charge or remove it'
                  : null

  const payload = () => ({
    mode,
    ...(mode === 'new' ? { payment: { basis, value: entered } } : { net_amount: net }),
    payment_date: paymentDate,
    payment_reference: reference.trim(),
    pan,
    address: address.trim(),
    extras: extras.map((item) => ({ description: item.description.trim(), amount: Number(item.amount) })),
  })

  // Any edit makes the old preview stale.
  const edit = <T,>(setter: (value: T) => void) => (value: T) => { setPreviewUrl(null); setter(value) }
  const changeExtras = edit(setExtras)

  async function preview() {
    setBusy(true)
    try {
      const blob = await superAdminApi.previewExpertInvoice(bookingId, payload())
      setPreviewUrl(URL.createObjectURL(blob))
    } catch (error) {
      toast.error(errorText(error, 'Preview failed'))
    } finally {
      setBusy(false)
    }
  }

  async function send() {
    setBusy(true)
    try {
      const result = await superAdminApi.issueExpertInvoice(bookingId, payload())
      if (result.email_error) {
        toast.warning(`${result.invoice.invoice_number} saved, but the email failed. Use Resend. (${result.email_error})`)
      } else {
        toast.success(`${result.invoice.invoice_number} sent to the expert`)
      }
      onSent()
    } catch (error) {
      toast.error(errorText(error, 'Failed to create the invoice'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4 rounded-lg border border-emerald-200 bg-emerald-50/30 p-4">
      <h3 className="text-sm font-semibold text-slate-900">
        {mode === 'existing' ? 'Invoice for money already paid' : 'New payment and invoice'}
      </h3>

      {mode === 'new' ? (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
          <Label>How much are you paying now?</Label>
          <div className="flex flex-wrap items-center gap-2">
            {unitWord ? (
              <div className="inline-flex rounded-md border border-slate-200 p-0.5">
                {([['hours', `By ${unitWord}`], ['percent', 'By percentage']] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`rounded px-3 py-1 text-sm ${basis === key ? 'bg-[#008260] text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                    onClick={() => {
                      if (key === basis) return
                      // Carry the figure across so the admin does not retype it.
                      const next = key === 'percent' ? detail.remaining_percent : detail.remaining_quantity
                      edit(setBasis)(key)
                      setValue(String(quantity > 0 ? (key === 'percent' ? percentOfWork : quantity) : next))
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
            <Input
              aria-label={basis === 'percent' ? 'Percentage to pay' : `Quantity to pay in ${unitWord}`}
              className="w-32"
              type="number"
              min="0"
              step="0.01"
              max={basis === 'percent' ? 100 : detail.remaining_quantity}
              value={value}
              onChange={(e) => edit(setValue)(e.target.value)}
            />
            <span className="text-sm text-slate-600">{basis === 'percent' ? '% of the approved work' : unitWord}</span>
          </div>
          <p className="text-xs text-slate-500">
            {quantity > 0 && !quantityProblem
              ? `This pays ${quantity} ${unitWord || 'of the package'} (${percentOfWork}% of the approved work) at ${money(work.rate)} each.`
              : 'Enter the hours or the percentage.'}
            {' '}Still unpaid: {detail.remaining_quantity} {unitWord || 'of the package'} ({detail.remaining_percent}%).
          </p>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        {mode === 'existing' ? (
          <div className="space-y-1.5">
            <Label htmlFor="eiAmount">Amount paid (after TDS)</Label>
            <Input id="eiAmount" type="number" min="0" step="0.01" value={amount} onChange={(e) => edit(setAmount)(e.target.value)} />
          </div>
        ) : null}
        <div className="space-y-1.5">
          <Label htmlFor="eiDate">Payment date</Label>
          <Input id="eiDate" type="date" max={today()} value={paymentDate} onChange={(e) => edit(setPaymentDate)(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="eiRef">UTR / reference</Label>
          <Input id="eiRef" maxLength={60} value={reference} onChange={(e) => edit(setReference)(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="eiPan">Expert PAN</Label>
          <Input id="eiPan" maxLength={10} value={pan} onChange={(e) => edit(setPan)(e.target.value.toUpperCase())} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="eiAddress">Billing address</Label>
          <Input id="eiAddress" maxLength={300} value={address} onChange={(e) => edit(setAddress)(e.target.value)} />
        </div>
      </div>

      {mode === 'new' ? (
        <div className="space-y-2">
          {extras.map((item, index) => (
            <div key={index} className="flex gap-2">
              <Input placeholder="Description, e.g. Conveyance allowance" value={item.description}
                onChange={(e) => changeExtras(extras.map((x, i) => (i === index ? { ...x, description: e.target.value } : x)))} />
              <Input className="w-36" type="number" min="0" step="0.01" placeholder="Amount" value={item.amount}
                onChange={(e) => changeExtras(extras.map((x, i) => (i === index ? { ...x, amount: e.target.value } : x)))} />
              <Button type="button" variant="ghost" size="icon" aria-label="Remove extra charge" onClick={() => changeExtras(extras.filter((_, i) => i !== index))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {extras.length < 10 ? (
            <Button type="button" variant="outline" size="sm" onClick={() => changeExtras([...extras, { description: '', amount: '' }])}>
              <Plus className="mr-1 h-3.5 w-3.5" /> Add extra charge
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-white p-3 text-sm">
        <span className="text-slate-500">This payment before TDS</span><span className="text-right">{money(gross)}</span>
        <span className="text-slate-500">Less TDS (10%)</span><span className="text-right">- {money(round(gross - net))}</span>
        <span className="font-semibold text-slate-800">Paid</span><span className="text-right font-semibold text-[#008260]">{money(net)}</span>
        <span className="text-slate-500">Balance after this invoice</span>
        <span className="text-right">{money(Math.max(0, round(payable - detail.paid - (mode === 'new' ? net : 0))))}</span>
      </div>

      {overPaid ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          Finance shows more paid ({money(detail.paid)}) than the work is worth after TDS ({money(payable)}), probably because it was paid under the old GST calculation.
          The invoice will state that 10% TDS was deducted from this payment. Send it only if that is true.
        </p>
      ) : null}

      {previewUrl ? <iframe title="Invoice preview" src={previewUrl} className="h-[60vh] w-full rounded-lg border border-slate-200 bg-white" /> : null}
      {problem ? <p className="text-xs text-amber-700">{problem}</p> : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Back</Button>
        <Button type="button" variant="outline" disabled={busy || Boolean(problem)} onClick={() => void preview()}>
          <Eye className="mr-1.5 h-4 w-4" /> Preview
        </Button>
        <Button type="button" className="bg-[#008260] hover:bg-[#006B4F]" disabled={busy || Boolean(problem) || !previewUrl} onClick={() => void send()}>
          <Send className="mr-1.5 h-4 w-4" /> {busy ? 'Please wait...' : 'Send to expert'}
        </Button>
      </div>
    </div>
  )
}
