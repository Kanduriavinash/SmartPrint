import { useState } from 'react'
import {
  ArrowRightLeft,
  Check,
  CheckCheck,
  Download,
  ExternalLink,
  Eye,
  FileText,
  KeyRound,
  PauseCircle,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react'
import {
  apiFetch,
  formatMoney,
  formatRelativeTime,
  formatSides,
  getAdminToken,
} from '../../api.js'
import { JobStatusBadge, PaymentBadge } from '../StatusBadge.jsx'

const REJECT_REASONS = [
  'Blurry / unreadable file',
  'Payment not received',
  'Out of paper / toner',
  'Unsupported size or format',
  'Customer cancelled at counter',
]

export default function LiveQueue({
  jobs,
  counts,
  machines,
  settings,
  onSettingsUpdated,
  statusFilter,
  setStatusFilter,
  onRefresh,
  currency,
}) {
  const [search, setSearch] = useState('')
  const [busyJobId, setBusyJobId] = useState(null)
  const [rejectTarget, setRejectTarget] = useState(null)
  const [rejectReason, setRejectReason] = useState(REJECT_REASONS[0])
  const [toast, setToast] = useState('')
  const [rotatingCode, setRotatingCode] = useState(false)

  const toggleCounterCode = async () => {
    try {
      const updated = await apiFetch(
        '/api/admin/settings',
        { method: 'PUT', body: JSON.stringify({ counter_code_enabled: !settings?.counter_code_enabled }) },
        true,
      )
      onSettingsUpdated?.(updated)
    } catch (err) {
      alert(err.message)
    }
  }

  const rotateCounterCode = async () => {
    setRotatingCode(true)
    try {
      const res = await apiFetch('/api/admin/counter-code/rotate', { method: 'POST' }, true)
      onSettingsUpdated?.({ ...(settings || {}), counter_code: res.counter_code })
    } catch (err) {
      alert(err.message)
    } finally {
      setRotatingCode(false)
    }
  }

  const showToast = (msg) => {
    setToast(msg)
    setTimeout(() => setToast(''), 3500)
  }

  const runAction = async (jobId, fn, successMsg) => {
    setBusyJobId(jobId)
    try {
      await fn()
      if (successMsg) showToast(successMsg)
      onRefresh()
    } catch (err) {
      alert(err.message || 'Action failed.')
    } finally {
      setBusyJobId(null)
    }
  }

  const filtered = jobs.filter((j) => {
    if (!search.trim()) return true
    const q = search.trim().toLowerCase()
    return (
      j.token_code.toLowerCase().includes(q) ||
      (j.customer_name || '').toLowerCase().includes(q) ||
      (j.customer_note || '').toLowerCase().includes(q) ||
      (j.files || []).some((f) => f.original_name.toLowerCase().includes(q))
    )
  })

  const token = getAdminToken()
  const activeCount =
    (counts.pending || 0) +
    (counts.approved || 0) +
    (counts.printing || 0) +
    (counts.held || 0) +
    (counts.printed || 0) +
    (counts.failed || 0)

  const tabs = [
    { id: 'active', label: `Active (${activeCount})` },
    { id: 'pending', label: `Waiting (${counts.pending || 0})` },
    { id: 'printed', label: `Ready (${counts.printed || 0})` },
    { id: 'held', label: `On Hold (${counts.held || 0})` },
    { id: 'done', label: `History` },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black tracking-tight">Print Queue</h1>
          <p className="text-xs text-stone-500">Approve &amp; print incoming customer jobs.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Shop Counter Code widget */}
          <div className="inline-flex items-center gap-2 rounded-lg border border-[#DCDAD2] bg-white px-2.5 py-1.5 text-xs">
            <KeyRound className={`h-3.5 w-3.5 ${settings?.counter_code_enabled ? 'text-amber-600' : 'text-stone-400'}`} />
            <span className="font-semibold text-stone-600">Counter Code:</span>
            {settings?.counter_code_enabled ? (
              <>
                <span className="font-mono text-sm font-black tracking-widest text-ink tabular-nums">
                  {settings?.counter_code || '4829'}
                </span>
                <button
                  onClick={rotateCounterCode}
                  disabled={rotatingCode}
                  title="Generate new 4-digit code"
                  className="rounded border border-[#DCDAD2] bg-[#FAF9F6] px-1.5 py-0.5 text-[10px] font-bold hover:bg-stone-100"
                >
                  New
                </button>
                <button
                  onClick={toggleCounterCode}
                  className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-800"
                >
                  On
                </button>
              </>
            ) : (
              <button
                onClick={toggleCounterCode}
                className="rounded bg-[#FAF9F6] border border-[#DCDAD2] px-2 py-0.5 text-[10px] font-bold text-stone-600 hover:text-ink"
              >
                Off (Enable)
              </button>
            )}
          </div>

          <button
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCDAD2] bg-white px-3 py-1.5 text-xs font-bold hover:bg-stone-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800">
          {toast}
        </div>
      )}

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setStatusFilter(t.id)}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                statusFilter === t.id
                  ? 'bg-ink text-white'
                  : 'border border-line bg-surface text-muted hover:text-ink'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative min-w-[210px]">
          <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search token, name, file…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-line bg-surface pl-8 pr-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>
      </div>

      {/* Queue list */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#D3D0C5] bg-white/70 p-10 text-center">
          <Printer className="h-8 w-8 text-stone-300 mx-auto mb-2" />
          <p className="text-sm font-bold text-ink">No orders in this tab</p>
          <p className="text-xs text-stone-500 mt-0.5">Waiting for customer uploads.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((job) => {
            const busy = busyJobId === job.id
            const canPrint = ['pending', 'held', 'failed'].includes(job.status)
            return (
              <div
                key={job.id}
                className="rounded-xl border border-[#DCDAD2] bg-white p-4 flex flex-col lg:flex-row gap-4"
              >
                {/* Thumbnail */}
                <div className="flex lg:flex-col items-center lg:items-start gap-3 shrink-0">
                  {job.has_preview && job.preview_count > 0 ? (
                    <a
                      href={`/api/admin/jobs/${job.id}/preview-pdf?token=${encodeURIComponent(token)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="block rounded-xl border border-line bg-canvas overflow-hidden hover:border-accent transition"
                      title="Open PDF preview"
                    >
                      <img
                        src={`/api/public/jobs/${encodeURIComponent(job.token_code)}/thumbnails/0`}
                        alt={job.token_code}
                        className="h-24 w-20 object-cover bg-white"
                      />
                    </a>
                  ) : (
                    <div className="h-24 w-20 rounded-xl border border-line bg-canvas flex flex-col items-center justify-center text-muted text-[10px] font-semibold">
                      <FileText className="h-5 w-5 mb-1" />
                      {job.files_purged ? 'Purged' : 'No file'}
                    </div>
                  )}
                  <div>
                    <div className="font-mono text-xl font-black tracking-tight">{job.token_code}</div>
                    <div className="text-[11px] text-muted">{formatRelativeTime(job.created_at)}</div>
                  </div>
                </div>

                {/* Details */}
                <div className="flex-1 min-w-0 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <JobStatusBadge status={job.status} />
                    <PaymentBadge status={job.payment_status} method={job.payment_method} />
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-canvas border border-line px-2.5 py-0.5 text-xs font-semibold">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: job.machine?.accent_color || '#1D4ED8' }}
                      />
                      {job.machine?.name || job.original_machine_name}
                      {job.machine?.mode === 'simulator' && (
                        <span className="text-[10px] text-muted font-normal">(Sim)</span>
                      )}
                    </span>
                    <span className="ml-auto text-xl font-black text-ink">
                      {formatMoney(job.total_price, job.currency_symbol || currency)}
                    </span>
                  </div>

                  {/* Customer & files */}
                  <div className="text-xs space-y-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-bold text-ink">
                        {job.customer_name || 'Walk-in Customer'}
                      </span>
                      {job.customer_phone && <span className="text-muted">{job.customer_phone}</span>}
                      {job.payment_ref && (
                        <span className="rounded bg-sky-50 border border-sky-200 px-1.5 py-0.5 font-mono text-[10px] text-sky-800">
                          Ref: {job.payment_ref}
                        </span>
                      )}
                    </div>
                    <p className="text-muted truncate">
                      {(job.files || []).map((f) => `${f.original_name} (${f.page_count}p)`).join(' • ') || 'Uploaded documents'}
                    </p>
                    {job.customer_note && (
                      <p className="rounded-lg bg-amber-50/70 border border-amber-200/80 px-2.5 py-1 text-amber-900 font-medium">
                        Note: {job.customer_note}
                      </p>
                    )}
                    {job.error_message && (
                      <p className="rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1 text-rose-800 font-medium">
                        Error: {job.error_message}
                      </p>
                    )}
                    {job.rejection_reason && (
                      <p className="rounded-lg bg-stone-100 px-2.5 py-1 text-stone-700">
                        Reason: {job.rejection_reason}
                      </p>
                    )}
                  </div>

                  {/* Spec pills */}
                  <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                    {job.id_card_mode && (
                      <span className="rounded-md bg-indigo-50 border border-indigo-200 text-indigo-800 px-2 py-0.5 font-bold">
                        ID Card 2-on-1
                      </span>
                    )}
                    <span className={`rounded-md px-2 py-0.5 border ${job.color_mode === 'color' ? 'bg-blue-50 border-blue-200 text-blue-800' : 'bg-stone-100 border-stone-200 text-stone-800'}`}>
                      {job.color_mode === 'color' ? 'Color' : 'B&W'}
                    </span>
                    <span className="rounded-md bg-canvas border border-line px-2 py-0.5">
                      {formatSides(job.sides)}
                    </span>
                    <span className="rounded-md bg-canvas border border-line px-2 py-0.5">
                      {job.paper_size}
                    </span>
                    <span className="rounded-md bg-canvas border border-line px-2 py-0.5">
                      {job.selected_pages} pg ({job.page_range}) × {job.copies} copy
                    </span>
                    {job.pages_per_sheet > 1 && (
                      <span className="rounded-md bg-canvas border border-line px-2 py-0.5">
                        {job.pages_per_sheet}-up
                      </span>
                    )}
                    <span className="rounded-md bg-canvas border border-line px-2 py-0.5">
                      {job.total_physical_sheets} sheets
                    </span>
                    {(job.addons_snapshot || []).map((a) => (
                      <span key={a.id} className="rounded-md bg-accent-soft text-accent px-2 py-0.5">
                        + {a.name}
                      </span>
                    ))}
                  </div>

                  {/* Action Bar */}
                  <div className="pt-2 border-t border-line flex flex-wrap items-center gap-2">
                    {canPrint && (
                      <>
                        <button
                          disabled={busy}
                          onClick={() =>
                            runAction(
                              job.id,
                              () =>
                                apiFetch(
                                  `/api/admin/jobs/${job.id}/approve-print`,
                                  { method: 'POST', body: JSON.stringify({ mark_paid: false }) },
                                  true,
                                ),
                              `${job.token_code} sent to ${job.machine?.name || 'printer'}!`,
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold btn-accent"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          {busy ? 'Printing…' : 'Approve & Print'}
                        </button>

                        {job.payment_status !== 'paid' && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              runAction(
                                job.id,
                                () =>
                                  apiFetch(
                                    `/api/admin/jobs/${job.id}/approve-print`,
                                    {
                                      method: 'POST',
                                      body: JSON.stringify({
                                        mark_paid: true,
                                        payment_method: job.payment_method || 'cash',
                                      }),
                                    },
                                    true,
                                  ),
                                `${job.token_code} paid & printed!`,
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700"
                          >
                            <CheckCheck className="h-3.5 w-3.5" />
                            Paid ({(job.payment_method || 'cash').toUpperCase()}) &amp; Print
                          </button>
                        )}
                      </>
                    )}

                    {job.status === 'printed' && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            job.id,
                            () =>
                              apiFetch(
                                `/api/admin/jobs/${job.id}/status`,
                                { method: 'POST', body: JSON.stringify({ status: 'collected' }) },
                                true,
                              ),
                            `${job.token_code} marked collected!`,
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700"
                      >
                        <Check className="h-3.5 w-3.5" /> Mark Collected
                      </button>
                    )}

                    {job.payment_status !== 'paid' && !['rejected', 'cancelled'].includes(job.status) && (
                      <div className="inline-flex rounded-xl border border-line bg-canvas p-0.5">
                        <button
                          disabled={busy}
                          onClick={() =>
                            runAction(
                              job.id,
                              () =>
                                apiFetch(
                                  `/api/admin/jobs/${job.id}/payment`,
                                  {
                                    method: 'POST',
                                    body: JSON.stringify({ payment_status: 'paid', payment_method: 'cash' }),
                                  },
                                  true,
                                ),
                              `${job.token_code} marked Cash Paid`,
                            )
                          }
                          className="rounded-lg px-2.5 py-1.5 text-[11px] font-bold hover:bg-white transition"
                        >
                          Cash Paid
                        </button>
                        <button
                          disabled={busy}
                          onClick={() =>
                            runAction(
                              job.id,
                              () =>
                                apiFetch(
                                  `/api/admin/jobs/${job.id}/payment`,
                                  {
                                    method: 'POST',
                                    body: JSON.stringify({ payment_status: 'paid', payment_method: 'upi' }),
                                  },
                                  true,
                                ),
                              `${job.token_code} marked UPI Paid`,
                            )
                          }
                          className="rounded-lg px-2.5 py-1.5 text-[11px] font-bold text-accent hover:bg-white transition"
                        >
                          UPI Paid
                        </button>
                      </div>
                    )}

                    {job.status === 'printed' && job.has_preview && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            job.id,
                            () => apiFetch(`/api/admin/jobs/${job.id}/reprint`, { method: 'POST' }, true),
                            `${job.token_code} reprinted!`,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-line bg-canvas px-3 py-2 text-xs font-semibold hover:bg-stone-200/70"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Reprint
                      </button>
                    )}

                    {/* Reassign machine */}
                    {canPrint && machines.length > 1 && (
                      <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-canvas px-2 py-1">
                        <ArrowRightLeft className="h-3 w-3 text-muted" />
                        <select
                          value={job.machine_id}
                          onChange={(e) =>
                            runAction(
                              job.id,
                              () =>
                                apiFetch(
                                  `/api/admin/jobs/${job.id}/reassign`,
                                  { method: 'POST', body: JSON.stringify({ machine_id: Number(e.target.value) }) },
                                  true,
                                ),
                              `Moved ${job.token_code} to another machine`,
                            )
                          }
                          className="bg-transparent text-[11px] font-semibold focus:outline-none"
                        >
                          {machines
                            .filter((m) => m.is_enabled)
                            .map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}

                    {/* Quick Preview & Simulated Output */}
                    {job.has_preview && (
                      <a
                        href={`/api/admin/jobs/${job.id}/preview-pdf?token=${encodeURIComponent(token)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-xl border border-line bg-canvas px-2.5 py-2 text-xs font-semibold hover:bg-stone-200/60"
                      >
                        <Eye className="h-3.5 w-3.5" /> PDF
                      </a>
                    )}
                    {job.has_simulated_output && (
                      <a
                        href={`/api/admin/jobs/${job.id}/simulated-output?token=${encodeURIComponent(token)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 py-2 text-xs font-bold text-indigo-800 hover:bg-indigo-100"
                        title="Download exact PDF rendered by Virtual Copier Simulator"
                      >
                        <Download className="h-3.5 w-3.5" /> Printed PDF
                      </a>
                    )}

                    {/* Secondary Hold / Reject / Delete */}
                    <div className="ml-auto flex items-center gap-1">
                      {job.status === 'pending' && (
                        <button
                          onClick={() =>
                            runAction(
                              job.id,
                              () =>
                                apiFetch(
                                  `/api/admin/jobs/${job.id}/status`,
                                  { method: 'POST', body: JSON.stringify({ status: 'held' }) },
                                  true,
                                ),
                              `${job.token_code} put on hold`,
                            )
                          }
                          title="Hold"
                          className="rounded-lg p-2 text-muted hover:bg-purple-50 hover:text-purple-700"
                        >
                          <PauseCircle className="h-4 w-4" />
                        </button>
                      )}
                      {['pending', 'held', 'failed'].includes(job.status) && (
                        <button
                          onClick={() => {
                            setRejectTarget(job)
                            setRejectReason(REJECT_REASONS[0])
                          }}
                          title="Reject"
                          className="rounded-lg p-2 text-muted hover:bg-rose-50 hover:text-rose-600"
                        >
                          <XCircle className="h-4 w-4" />
                        </button>
                      )}
                      {!job.files_purged && ['collected', 'rejected', 'cancelled', 'printed'].includes(job.status) && (
                        <button
                          onClick={() => {
                            if (window.confirm(`Delete uploaded files for ${job.token_code} now? (Ledger stays intact)`)) {
                              runAction(
                                job.id,
                                () => apiFetch(`/api/admin/jobs/${job.id}/files`, { method: 'DELETE' }, true),
                                `Files purged for ${job.token_code}`,
                              )
                            }
                          }}
                          title="Delete customer files now for privacy"
                          className="rounded-lg p-2 text-muted hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                      <a
                        href={`/?token=${encodeURIComponent(job.token_code)}`}
                        target="_blank"
                        rel="noreferrer"
                        title="Open customer tracker"
                        className="rounded-lg p-2 text-muted hover:bg-canvas hover:text-ink"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Reject Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-elevated space-y-4">
            <h3 className="text-base font-black">Reject {rejectTarget.token_code}?</h3>
            <div className="flex flex-wrap gap-1.5">
              {REJECT_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRejectReason(r)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold border ${
                    rejectReason === r ? 'bg-rose-600 text-white border-rose-600' : 'bg-canvas border-line text-ink'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
            />
            <div className="flex gap-2">
              <button
                onClick={() => setRejectTarget(null)}
                className="flex-1 rounded-xl border border-line py-2.5 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const target = rejectTarget
                  setRejectTarget(null)
                  runAction(
                    target.id,
                    () =>
                      apiFetch(
                        `/api/admin/jobs/${target.id}/status`,
                        { method: 'POST', body: JSON.stringify({ status: 'rejected', reason: rejectReason }) },
                        true,
                      ),
                    `Rejected ${target.token_code}`,
                  )
                }}
                className="flex-1 rounded-xl bg-rose-600 py-2.5 text-xs font-bold text-white hover:bg-rose-700"
              >
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
