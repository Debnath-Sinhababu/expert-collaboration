'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Download, ReceiptText } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { api } from '@/lib/api'
import { useExpertWorkspace } from '@/contexts/ExpertWorkspaceContext'
import Logo from '@/components/Logo'
import NotificationBell from '@/components/NotificationBell'
import ProfileDropdown from '@/components/ProfileDropdown'
import { Button } from '@/components/ui/button'

const money = (value: unknown) =>
  `Rs. ${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const formatDay = (value?: string) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-'

export default function ExpertInvoicesPage() {
  const router = useRouter()
  const { viewer, actingExpertId, basePath } = useExpertWorkspace()
  const isSuperAdmin = viewer === 'super_admin'
  const [user, setUser] = useState<any>(null)
  const [expert, setExpert] = useState<any>(null)
  const [invoices, setInvoices] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) {
          router.push('/auth/login')
          return
        }
        setUser(session.user)
        const profile = isSuperAdmin && actingExpertId
          ? await api.experts.getById(actingExpertId)
          : await api.experts.getByUserId(session.user.id)
        if (!profile?.id) throw new Error('Expert profile not found')
        const result = await api.experts.getInvoices(profile.id)
        if (!active) return
        setExpert(profile)
        setInvoices(result.data || [])
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load invoices')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [router, isSuperAdmin, actingExpertId])

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-[#008260] shadow-sm">
        <div className="container mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <Link href={`${basePath}/home`}><Logo size="header" /></Link>
          <div className="flex items-center space-x-4">
            <div className="rounded-lg bg-white/10 p-2"><NotificationBell /></div>
            {user ? <ProfileDropdown user={user} expert={expert} userType={isSuperAdmin ? 'super_admin' : 'expert'} /> : null}
          </div>
        </div>
      </header>

      <main className="container mx-auto max-w-4xl px-4 py-8">
        <h1 className="text-2xl font-semibold text-slate-900">Invoices</h1>
        <p className="mt-1 text-sm text-slate-600">{isSuperAdmin ? `Payments CalxMap has made to ${expert?.name || 'this expert'}, after 10% TDS.` : 'Payments CalxMap has made to you, after 10% TDS.'}</p>

        {loading ? <p className="mt-6 text-sm text-slate-500">Loading...</p> : null}
        {error ? <p className="mt-6 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
        {!loading && !error && invoices.length === 0 ? (
          <div className="mt-6 rounded-xl border border-slate-200 bg-white p-10 text-center">
            <ReceiptText className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-2 text-sm text-slate-600">{isSuperAdmin ? 'This expert has no invoices yet.' : 'You have no invoices yet.'}</p>
          </div>
        ) : null}

        <div className="mt-6 space-y-3">
          {invoices.map((invoice) => (
            <div key={invoice.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold text-slate-900">
                  {invoice.requirement_title}
                  {invoice.status === 'cancelled' ? (
                    <span className="ml-2 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">Cancelled</span>
                  ) : null}
                </p>
                <p className="text-sm text-slate-600">{invoice.institution_name}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {invoice.invoice_number} · Paid {formatDay(invoice.payment_date)} · {invoice.payment_reference}
                </p>
              </div>
              <div className="flex items-center gap-4">
                <div className="text-right">
                  <p className={`text-lg font-semibold ${invoice.status === 'cancelled' ? 'text-slate-400 line-through' : 'text-[#008260]'}`}>
                    {money(invoice.net_amount)}
                  </p>
                  <p className="text-xs text-slate-500">TDS {money(invoice.tds_amount)}</p>
                </div>
                {invoice.pdf_url ? (
                  <Button asChild variant="outline" size="sm">
                    <a href={invoice.pdf_url} target="_blank" rel="noreferrer"><Download className="mr-1.5 h-4 w-4" /> PDF</a>
                  </Button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}
