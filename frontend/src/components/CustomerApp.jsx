import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Minus,
  Plus,
  Printer,
  QrCode as QrIcon,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react'
import {
  apiFetch,
  applyAccentTheme,
  buildWsUrl,
  formatBytes,
  formatMoney,
  formatSides,
} from '../api.js'
import QrCode from './QrCode.jsx'
import { JobStatusBadge, MachineStatusBadge, PaymentBadge } from './StatusBadge.jsx'

const LAST_TOKEN_KEY = 'smartprint_last_token'

function guessFileIcon(name) {
  const ext = (name || '').split('.').pop().toLowerCase()
  if (['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff'].includes(ext)) {
    return <ImageIcon className="h-4 w-4 text-sky-600 shrink-0" />
  }
  return <FileText className="h-4 w-4 text-slate-600 shrink-0" />
}

export default function CustomerApp({ machineSlug, navigate }) {
  const [config, setConfig] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Order form state
  const [selectedMachineId, setSelectedMachineId] = useState(null)
  const [files, setFiles] = useState([])
  const [isDragging, setIsDragging] = useState(false)
  const [colorMode, setColorMode] = useState('bw')
  const [sides, setSides] = useState('single')
  const [paperSize, setPaperSize] = useState('A4')
  const [orientation, setOrientation] = useState('auto')
  const [pagesPerSheet, setPagesPerSheet] = useState(1)
  const [pageRangeMode, setPageRangeMode] = useState('all')
  const [customPageRange, setCustomPageRange] = useState('')
  const [copies, setCopies] = useState(1)
  const [addonIds, setAddonIds] = useState([])
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerNote, setCustomerNote] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')

  // Tracking view state
  const [activeJob, setActiveJob] = useState(null)
  const [showTrackerModal, setShowTrackerModal] = useState(false)
  const [lookupToken, setLookupToken] = useState('')
  const [lookupError, setLookupError] = useState('')
  const [upiRef, setUpiRef] = useState('')
  const [reportingPaid, setReportingPaid] = useState(false)
  const [wsConnected, setWsConnected] = useState(false)
  const fileInputRef = useRef(null)

  const loadConfig = useCallback(async () => {
    try {
      setLoading(true)
      const data = await apiFetch('/api/public/config')
      setConfig(data)
      applyAccentTheme(data.settings?.accent_color)
      if (data.settings?.shop_name) {
        document.title = `${data.settings.shop_name} — Scan & Print`
      }
      const list = data.machines || []
      const available = list.filter((m) => m.status !== 'offline' && m.status !== 'maintenance')
      if (machineSlug) {
        const matched = list.find((m) => m.slug === machineSlug)
        if (matched) {
          setSelectedMachineId(matched.id)
        } else if (available[0]) {
          setSelectedMachineId(available[0].id)
        }
      } else if (available[0]) {
        setSelectedMachineId((prev) => prev || available[0].id)
      }
      if (!data.settings?.payment_cash_enabled && data.settings?.payment_upi_enabled) {
        setPaymentMethod('upi')
      }
      setError('')
    } catch (err) {
      setError(err.message || 'Unable to connect to print shop server.')
    } finally {
      setLoading(false)
    }
  }, [machineSlug])

  useEffect(() => {
    loadConfig()
  }, [loadConfig])

  // Check ?token=... in URL on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const tok = params.get('token')
    if (tok) {
      openTokenTracker(tok)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const selectedMachine = useMemo(() => {
    if (!config?.machines) return null
    return config.machines.find((m) => m.id === selectedMachineId) || null
  }, [config, selectedMachineId])

  // Clamp options cleanly whenever machine changes
  useEffect(() => {
    if (!selectedMachine) return
    if (colorMode === 'color' && !selectedMachine.supports_color) {
      setColorMode('bw')
    }
    if (sides !== 'single' && !selectedMachine.supports_duplex) {
      setSides('single')
    }
    if (selectedMachine.paper_sizes?.length && !selectedMachine.paper_sizes.includes(paperSize)) {
      setPaperSize(selectedMachine.paper_sizes[0])
    }
    if (copies > (selectedMachine.max_copies || 50)) {
      setCopies(selectedMachine.max_copies || 50)
    }
  }, [selectedMachine, colorMode, sides, paperSize, copies])

  const openTokenTracker = async (tokenCode) => {
    const clean = (tokenCode || '').trim().toUpperCase()
    if (!clean) return
    setLookupError('')
    try {
      const job = await apiFetch(`/api/public/jobs/${encodeURIComponent(clean)}`)
      setActiveJob(job)
      localStorage.setItem(LAST_TOKEN_KEY, job.token_code)
      setShowTrackerModal(false)
      setLookupToken('')
    } catch (err) {
      setLookupError(err.message || 'Token not found')
    }
  }

  // Live WebSocket for active job status
  useEffect(() => {
    if (!activeJob?.token_code) return
    const tok = activeJob.token_code
    let ws = null
    let closed = false

    const connect = () => {
      try {
        ws = new WebSocket(buildWsUrl(`/ws/job/${encodeURIComponent(tok)}`))
        ws.onopen = () => setWsConnected(true)
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data)
            if (msg?.data?.token_code === tok) {
              setActiveJob(msg.data)
            }
          } catch {
            // ignore
          }
        }
        ws.onclose = () => {
          setWsConnected(false)
          if (!closed) {
            setTimeout(() => {
              if (!closed) connect()
            }, 3500)
          }
        }
      } catch {
        setWsConnected(false)
      }
    }
    connect()

    const poll = setInterval(() => {
      apiFetch(`/api/public/jobs/${encodeURIComponent(tok)}`)
        .then((j) => {
          if (!closed) setActiveJob(j)
        })
        .catch(() => {})
    }, 6000)

    return () => {
      closed = true
      clearInterval(poll)
      if (ws) ws.close()
    }
  }, [activeJob?.token_code])

  const settings = config?.settings
  const currency = settings?.pricing?.currency_symbol || '₹'
  const allowedExts = settings?.allowed_extensions || ['.pdf', '.jpg', '.jpeg', '.png', '.docx']

  const effectiveRates = useMemo(() => {
    const base = settings?.pricing || { bw_single: 2, bw_duplex: 3, color_single: 10, color_duplex: 16, size_multipliers: {} }
    const ov = selectedMachine?.price_override || {}
    return {
      bw_single: Number(ov.bw_single ?? base.bw_single ?? 2),
      bw_duplex: Number(ov.bw_duplex ?? base.bw_duplex ?? 3),
      color_single: Number(ov.color_single ?? base.color_single ?? 10),
      color_duplex: Number(ov.color_duplex ?? base.color_duplex ?? 16),
      size_mult: Number((ov.size_multipliers?.[paperSize] ?? base.size_multipliers?.[paperSize] ?? 1)),
    }
  }, [settings, selectedMachine, paperSize])

  const addonsTotalPerOrder = useMemo(() => {
    if (!config?.addons) return 0
    return config.addons
      .filter((a) => addonIds.includes(a.id))
      .reduce((sum, a) => sum + Number(a.price) * (a.pricing_type === 'per_copy' ? copies : 1), 0)
  }, [config, addonIds, copies])

  const activeRateLabel = useMemo(() => {
    const isDuplex = sides !== 'single'
    const baseRate = colorMode === 'color'
      ? isDuplex ? effectiveRates.color_duplex : effectiveRates.color_single
      : isDuplex ? effectiveRates.bw_duplex : effectiveRates.bw_single
    return {
      unit: baseRate * effectiveRates.size_mult,
      perLabel: isDuplex ? 'double-sided sheet' : 'page',
    }
  }, [colorMode, sides, effectiveRates])

  const addFiles = (incomingList) => {
    setSubmitError('')
    const arr = Array.from(incomingList || [])
    if (!arr.length) return
    const maxFiles = settings?.max_files_per_job || 10
    const maxSizeBytes = (settings?.max_file_size_mb || 40) * 1024 * 1024

    const accepted = []
    const skipped = []
    for (const f of arr) {
      const ext = `.${(f.name.split('.').pop() || '').toLowerCase()}`
      if (!allowedExts.includes(ext)) {
        skipped.push(`${f.name} (unsupported type)`)
        continue
      }
      if (f.size > maxSizeBytes) {
        skipped.push(`${f.name} (exceeds ${settings?.max_file_size_mb || 40} MB)`)
        continue
      }
      accepted.push(f)
    }

    setFiles((prev) => {
      const combined = [...prev, ...accepted].slice(0, maxFiles)
      if (prev.length + accepted.length > maxFiles) {
        skipped.push(`Limit reached (max ${maxFiles} files)`)
      }
      return combined
    })

    if (skipped.length) {
      setSubmitError(`Skipped: ${skipped.join(', ')}`)
    }
  }

  const removeFile = (idx) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx))
  }

  const toggleAddon = (id) => {
    setAddonIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!selectedMachine) {
      setSubmitError('Please select a printer machine.')
      return
    }
    if (!files.length) {
      setSubmitError('Please attach at least one PDF, image, or document.')
      return
    }
    if (pageRangeMode === 'custom' && !customPageRange.trim()) {
      setSubmitError('Enter a custom page range like 1-3, 5 or switch to All pages.')
      return
    }

    setSubmitting(true)
    setSubmitError('')
    try {
      const formData = new FormData()
      files.forEach((f) => formData.append('files', f))
      formData.append(
        'options_json',
        JSON.stringify({
          machine_id: selectedMachine.id,
          color_mode: colorMode,
          sides,
          paper_size: paperSize,
          orientation,
          pages_per_sheet: pagesPerSheet,
          page_range: pageRangeMode === 'custom' ? customPageRange.trim() : 'all',
          copies,
          addon_ids: addonIds,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          customer_note: customerNote.trim(),
          payment_method: paymentMethod,
        }),
      )

      const job = await apiFetch('/api/public/jobs', { method: 'POST', body: formData })
      setActiveJob(job)
      localStorage.setItem(LAST_TOKEN_KEY, job.token_code)
      setFiles([])
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setSubmitError(err.message || 'Could not submit print job.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleReportPaid = async () => {
    if (!activeJob) return
    setReportingPaid(true)
    try {
      const updated = await apiFetch(`/api/public/jobs/${encodeURIComponent(activeJob.token_code)}/report-paid`, {
        method: 'POST',
        body: JSON.stringify({ payment_method: 'upi', payment_ref: upiRef.trim() }),
      })
      setActiveJob(updated)
      setUpiRef('')
    } catch (err) {
      alert(err.message)
    } finally {
      setReportingPaid(false)
    }
  }

  const handleCancelOrder = async () => {
    if (!activeJob) return
    if (!window.confirm('Cancel this pending print order?')) return
    try {
      const updated = await apiFetch(`/api/public/jobs/${encodeURIComponent(activeJob.token_code)}/cancel`, {
        method: 'POST',
      })
      setActiveJob(updated)
    } catch (err) {
      alert(err.message)
    }
  }

  const lastSavedToken = typeof window !== 'undefined' ? localStorage.getItem(LAST_TOKEN_KEY) : ''

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-canvas px-4">
        <div className="flex flex-col items-center gap-3 text-muted">
          <Loader2 className="h-7 w-7 animate-spin text-accent" />
          <p className="text-sm font-medium">Loading print shop…</p>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-canvas px-4">
        <div className="max-w-sm w-full rounded-2xl border border-line bg-surface p-6 text-center shadow-card">
          <AlertCircle className="h-10 w-10 text-rose-500 mx-auto mb-3" />
          <h2 className="text-lg font-bold">Could not load shop</h2>
          <p className="text-sm text-muted mt-1">{error}</p>
          <button
            onClick={loadConfig}
            className="mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold btn-accent"
          >
            <RefreshCw className="h-4 w-4" /> Retry
          </button>
        </div>
      </div>
    )
  }

  const isLockedMachineView = Boolean(machineSlug && selectedMachine && selectedMachine.slug === machineSlug)

  // -------------------------------------------------------------------------
  // LIVE ORDER TRACKER VIEW (after clicking Send!)
  // -------------------------------------------------------------------------
  if (activeJob) {
    const steps = [
      { key: 'pending', label: 'Sent to Shop', done: true },
      {
        key: 'printing',
        label: 'Owner Approved & Printing',
        done: ['approved', 'printing', 'printed', 'collected'].includes(activeJob.status),
      },
      {
        key: 'printed',
        label: 'Ready to Collect',
        done: ['printed', 'collected'].includes(activeJob.status),
      },
      { key: 'collected', label: 'Collected', done: activeJob.status === 'collected' },
    ]
    const isRejectedOrCancelled = ['rejected', 'cancelled', 'failed'].includes(activeJob.status)

    return (
      <div className="min-h-screen bg-canvas pb-14">
        <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
          <div className="mx-auto max-w-xl flex items-center justify-between px-4 py-3">
            <button
              onClick={() => setActiveJob(null)}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"
            >
              <ArrowLeft className="h-4 w-4" /> New Print
            </button>
            <div className="text-sm font-bold truncate max-w-[180px]">{settings?.shop_name}</div>
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                wsConnected ? 'text-emerald-600' : 'text-muted'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${wsConnected ? 'bg-emerald-500' : 'bg-stone-400'}`} />
              {wsConnected ? 'Live' : 'Sync'}
            </span>
          </div>
        </header>

        <main className="mx-auto max-w-xl px-4 pt-6 space-y-4">
          {/* Token Hero */}
          <div className="rounded-3xl border border-line bg-surface p-6 text-center shadow-card">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted">Your Token Number</p>
            <div className="mt-1 text-5xl font-black tracking-tight text-ink font-mono">
              {activeJob.token_code}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <JobStatusBadge status={activeJob.status} />
              <PaymentBadge status={activeJob.payment_status} method={activeJob.payment_method} />
            </div>

            {activeJob.status === 'printed' && (
              <div className="mt-4 rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-emerald-900 text-sm font-semibold flex items-center justify-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                Printed! Please show token {activeJob.token_code} at the counter.
              </div>
            )}

            {activeJob.status === 'pending' && (
              <p className="mt-3 text-sm text-muted">
                Waiting for the shop owner to tap <strong>Approve &amp; Print</strong>. Stay on this screen for live updates!
              </p>
            )}

            {isRejectedOrCancelled && (
              <div className="mt-4 rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-rose-800 text-sm">
                {activeJob.status === 'rejected' && (
                  <>
                    <strong>Order Rejected:</strong> {activeJob.rejection_reason || 'Please check with the shop counter.'}
                  </>
                )}
                {activeJob.status === 'cancelled' && 'You cancelled this order.'}
                {activeJob.status === 'failed' && 'The printer had an issue. Please let the owner know — they can retry immediately.'}
              </div>
            )}

            {/* Progress bar */}
            {!isRejectedOrCancelled && (
              <div className="mt-6 grid grid-cols-4 gap-1.5">
                {steps.map((s) => (
                  <div key={s.key} className="flex flex-col items-center gap-1.5">
                    <div
                      className={`h-1.5 w-full rounded-full transition-colors ${
                        s.done ? 'bg-emerald-500' : 'bg-stone-200'
                      }`}
                    />
                    <span className={`text-[10px] leading-tight font-medium ${s.done ? 'text-ink' : 'text-muted'}`}>
                      {s.label}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Payment Card (UPI QR or Cash at Counter) */}
          {activeJob.payment_status !== 'paid' && !isRejectedOrCancelled && (
            <div className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted">Amount to Pay</p>
                  <p className="text-3xl font-black text-ink">
                    {formatMoney(activeJob.total_price, activeJob.currency_symbol)}
                  </p>
                </div>
                <span className="rounded-xl bg-accent-soft px-3 py-1.5 text-xs font-bold text-accent">
                  {activeJob.total_physical_sheets} sheets
                </span>
              </div>

              {activeJob.payment_upi_enabled && activeJob.upi_uri ? (
                <div className="rounded-2xl border border-line bg-canvas p-4 flex flex-col items-center text-center gap-3">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold text-ink">
                    <Smartphone className="h-4 w-4 text-accent" /> Scan or tap to pay via UPI
                  </div>
                  <QrCode value={activeJob.upi_uri} size={172} />
                  <p className="text-xs font-mono text-muted">{activeJob.upi_id}</p>
                  <a
                    href={activeJob.upi_uri}
                    className="w-full rounded-xl py-2.5 text-sm font-bold btn-accent text-center"
                  >
                    Open UPI App (GPay / PhonePe / Paytm)
                  </a>

                  {activeJob.payment_status === 'reported_paid' ? (
                    <div className="w-full rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-xs font-semibold text-sky-800">
                      Payment marked as sent! Waiting for owner to verify at counter.
                    </div>
                  ) : (
                    <div className="w-full pt-2 border-t border-line space-y-2">
                      <input
                        type="text"
                        placeholder="Optional: last 4 digits of UPI Ref / UTR"
                        value={upiRef}
                        onChange={(e) => setUpiRef(e.target.value)}
                        className="w-full rounded-xl border border-line bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-accent"
                      />
                      <button
                        onClick={handleReportPaid}
                        disabled={reportingPaid}
                        className="w-full rounded-xl border border-emerald-300 bg-emerald-50 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100 transition"
                      >
                        {reportingPaid ? 'Notifying owner…' : "I've Paid via UPI — Notify Owner"}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl border border-line bg-canvas p-3.5 text-sm text-muted flex items-center gap-2.5">
                  <Clock className="h-4 w-4 shrink-0 text-amber-600" />
                  Pay <strong>{formatMoney(activeJob.total_price, activeJob.currency_symbol)}</strong> in Cash / UPI at the shop counter when collecting.
                </div>
              )}
            </div>
          )}

          {/* Thumbnails Preview */}
          {activeJob.has_preview && activeJob.preview_count > 0 && (
            <div className="rounded-3xl border border-line bg-surface p-5 shadow-card">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold">Document Preview ({activeJob.source_pages} pages)</h3>
                <a
                  href={`/api/public/jobs/${encodeURIComponent(activeJob.token_code)}/preview-pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  Open PDF
                </a>
              </div>
              <div className="flex gap-2.5 overflow-x-auto pb-2">
                {Array.from({ length: activeJob.preview_count }).map((_, i) => (
                  <div key={i} className="shrink-0 text-center">
                    <img
                      src={`/api/public/jobs/${encodeURIComponent(activeJob.token_code)}/thumbnails/${i}`}
                      alt={`Page ${i + 1}`}
                      className="h-32 w-auto rounded-lg border border-line bg-white object-contain"
                    />
                    <span className="mt-1 block text-[10px] font-medium text-muted">Pg {i + 1}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Itemized Summary */}
          <div className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-3 text-sm">
            <h3 className="font-bold">Print Details</h3>
            <div className="grid grid-cols-2 gap-y-2 text-xs">
              <span className="text-muted">Machine</span>
              <span className="font-semibold text-right">{activeJob.machine?.name}</span>
              <span className="text-muted">Print Mode</span>
              <span className="font-semibold text-right">
                {activeJob.color_mode === 'color' ? 'Color' : 'Black & White'} • {formatSides(activeJob.sides)}
              </span>
              <span className="text-muted">Paper &amp; Layout</span>
              <span className="font-semibold text-right">
                {activeJob.paper_size} • {activeJob.pages_per_sheet}/sheet
              </span>
              <span className="text-muted">Pages / Copies</span>
              <span className="font-semibold text-right">
                {activeJob.selected_pages} pg ({activeJob.page_range}) × {activeJob.copies}
              </span>
              <span className="text-muted">Print Subtotal</span>
              <span className="font-semibold text-right">
                {formatMoney(activeJob.subtotal_print, activeJob.currency_symbol)}
              </span>
              {activeJob.discount_amount > 0 && (
                <>
                  <span className="text-emerald-700">Bulk Discount ({activeJob.discount_percent}%)</span>
                  <span className="font-semibold text-emerald-700 text-right">
                    -{formatMoney(activeJob.discount_amount, activeJob.currency_symbol)}
                  </span>
                </>
              )}
              {(activeJob.addons_snapshot || []).map((a) => (
                <div key={a.id} className="contents">
                  <span className="text-muted">
                    {a.name} (×{a.quantity})
                  </span>
                  <span className="font-semibold text-right">
                    {formatMoney(a.line_total, activeJob.currency_symbol)}
                  </span>
                </div>
              ))}
              <div className="col-span-2 border-t border-line pt-2 mt-1 flex justify-between text-base font-black">
                <span>Total</span>
                <span>{formatMoney(activeJob.total_price, activeJob.currency_symbol)}</span>
              </div>
            </div>
          </div>

          <div className="flex gap-3">
            {activeJob.status === 'pending' && (
              <button
                onClick={handleCancelOrder}
                className="flex-1 rounded-2xl border border-rose-200 bg-rose-50 py-3 text-sm font-bold text-rose-700 hover:bg-rose-100"
              >
                Cancel Order
              </button>
            )}
            <button
              onClick={() => setActiveJob(null)}
              className="flex-1 rounded-2xl py-3 text-sm font-bold btn-accent"
            >
              Send Another File
            </button>
          </div>
          <p className="text-center text-xs text-muted flex items-center justify-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            {settings?.footer_note}
          </p>
        </main>
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // MAIN CUSTOMER UPLOAD FLOW (No Login!)
  // -------------------------------------------------------------------------
  const machines = config?.machines || []
  const addons = config?.addons || []
  const paperOptions = selectedMachine?.paper_sizes?.length ? selectedMachine.paper_sizes : ['A4']
  const maxCopies = Math.min(settings?.max_copies || 50, selectedMachine?.max_copies || 50)

  return (
    <div className="min-h-screen bg-canvas pb-32">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto max-w-2xl px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl btn-accent flex items-center justify-center shrink-0 shadow-sm">
              <Printer className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-extrabold leading-tight truncate">{settings?.shop_name}</h1>
              <p className="text-[11px] text-muted truncate">{settings?.tagline || 'No login • Instant print'}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowTrackerModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-canvas px-3 py-1.5 text-xs font-semibold hover:bg-stone-200/60 transition"
            >
              <Search className="h-3.5 w-3.5" /> Track
            </button>
            <button
              type="button"
              onClick={() => navigate('/admin')}
              className="rounded-xl px-2.5 py-1.5 text-xs font-semibold text-muted hover:text-ink hover:bg-canvas transition"
              title="Owner Admin Dashboard"
            >
              Owner
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pt-5 space-y-5">
        {/* Welcome pill + Wi-Fi tip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 font-semibold text-emerald-800">
            <Sparkles className="h-3.5 w-3.5" /> No login needed — just upload &amp; send
          </span>
          {lastSavedToken && (
            <button
              type="button"
              onClick={() => openTokenTracker(lastSavedToken)}
              className="font-semibold text-accent hover:underline"
            >
              View last order ({lastSavedToken}) →
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* 1. MACHINE PICKER */}
          <section className="rounded-3xl border border-line bg-surface p-5 shadow-card">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-extrabold">1. Choose Machine</h2>
                <p className="text-xs text-muted">
                  {isLockedMachineView
                    ? 'Auto-selected from the QR code you scanned (tap another to switch).'
                    : 'Pick the printer that matches your document.'}
                </p>
              </div>
              {isLockedMachineView && (
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-bold text-accent">
                  <QrIcon className="h-3 w-3" /> QR Matched
                </span>
              )}
            </div>

            {machines.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">
                No printers are online right now. Please ask the shop owner.
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                {machines.map((m) => {
                  const active = selectedMachineId === m.id
                  const disabled = m.status === 'offline' || m.status === 'maintenance'
                  return (
                    <button
                      type="button"
                      key={m.id}
                      disabled={disabled}
                      onClick={() => setSelectedMachineId(m.id)}
                      className={`text-left rounded-2xl border p-3.5 transition relative ${
                        active
                          ? 'border-accent bg-accent-soft/40 ring-accent'
                          : 'border-line bg-canvas/40 hover:border-stone-300'
                      } ${disabled ? 'opacity-55 cursor-not-allowed' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-3 w-3 rounded-full shrink-0"
                            style={{ backgroundColor: m.accent_color || '#1D4ED8' }}
                          />
                          <span className="text-sm font-bold truncate">{m.name}</span>
                        </div>
                        <MachineStatusBadge status={m.status} />
                      </div>
                      {m.description && (
                        <p className="mt-1.5 text-[11px] text-muted line-clamp-2">{m.description}</p>
                      )}
                      <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                        <span className="rounded-md bg-white border border-line px-2 py-0.5">
                          {m.supports_color ? 'Color & B&W' : 'B&W Only'}
                        </span>
                        {m.supports_duplex && (
                          <span className="rounded-md bg-white border border-line px-2 py-0.5">Double-sided</span>
                        )}
                        {m.speed_label && (
                          <span className="rounded-md bg-white border border-line px-2 py-0.5">{m.speed_label}</span>
                        )}
                        {m.queue_count > 0 && (
                          <span className="rounded-md bg-amber-50 border border-amber-200 text-amber-800 px-2 py-0.5">
                            {m.queue_count} in queue
                          </span>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          {/* 2. FILE UPLOAD */}
          <section className="rounded-3xl border border-line bg-surface p-5 shadow-card">
            <h2 className="text-sm font-extrabold mb-1">2. Upload Files</h2>
            <p className="text-xs text-muted mb-3">
              PDF, Photos (JPG/PNG), Word, PowerPoint, Excel, or Text — up to {settings?.max_files_per_job || 10} files.
            </p>

            <div
              onDragOver={(e) => {
                e.preventDefault()
                setIsDragging(true)
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setIsDragging(false)
                addFiles(e.dataTransfer.files)
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click()
              }}
              className={`cursor-pointer rounded-2xl border-2 border-dashed p-7 text-center transition ${
                isDragging
                  ? 'border-accent bg-accent-soft/50 scale-[1.01]'
                  : 'border-line bg-canvas/50 hover:border-stone-400 hover:bg-canvas'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={allowedExts.join(',')}
                onChange={(e) => {
                  addFiles(e.target.files)
                  e.target.value = ''
                }}
                className="hidden"
              />
              <div className="mx-auto mb-3 h-12 w-12 rounded-2xl bg-white border border-line shadow-sm flex items-center justify-center">
                <Upload className="h-5 w-5 text-accent" />
              </div>
              <p className="text-sm font-bold">Tap to select files or drag &amp; drop</p>
              <p className="mt-1 text-xs text-muted">
                Max {settings?.max_file_size_mb || 40} MB per file • Exact page count shown right after send
              </p>
            </div>

            {files.length > 0 && (
              <ul className="mt-3 space-y-2">
                {files.map((f, idx) => (
                  <li
                    key={`${f.name}-${idx}`}
                    className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas/60 px-3 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {guessFileIcon(f.name)}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{f.name}</p>
                        <p className="text-[11px] text-muted">{formatBytes(f.size)}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFile(idx)}
                      className="rounded-lg p-1.5 text-muted hover:bg-rose-50 hover:text-rose-600 transition"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 3. PRINT CUSTOMIZATION */}
          <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-4">
            <h2 className="text-sm font-extrabold">3. Customize Print</h2>

            {/* Color Mode */}
            <div>
              <label className="text-xs font-semibold text-muted block mb-1.5">Color Mode</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setColorMode('bw')}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-bold transition ${
                    colorMode === 'bw'
                      ? 'border-ink bg-ink text-white'
                      : 'border-line bg-canvas/60 text-ink hover:bg-stone-200/60'
                  }`}
                >
                  Black &amp; White
                  <span className="block text-[11px] font-normal opacity-80">
                    {formatMoney(effectiveRates.bw_single * effectiveRates.size_mult, currency)}/pg
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!selectedMachine?.supports_color}
                  onClick={() => setColorMode('color')}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-bold transition ${
                    colorMode === 'color'
                      ? 'border-accent btn-accent'
                      : 'border-line bg-canvas/60 text-ink hover:bg-stone-200/60'
                  } ${!selectedMachine?.supports_color ? 'opacity-45 cursor-not-allowed' : ''}`}
                >
                  Full Color
                  <span className="block text-[11px] font-normal opacity-80">
                    {selectedMachine?.supports_color
                      ? `${formatMoney(effectiveRates.color_single * effectiveRates.size_mult, currency)}/pg`
                      : 'Not on this machine'}
                  </span>
                </button>
              </div>
            </div>

            {/* Sides */}
            <div>
              <label className="text-xs font-semibold text-muted block mb-1.5">Print Sides</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'single', label: 'Single-sided', sub: '1 side / sheet' },
                  { id: 'duplex_long', label: 'Double-sided', sub: 'Flip long edge' },
                  { id: 'duplex_short', label: 'Double (Short)', sub: 'Flip short edge' },
                ].map((opt) => {
                  const disabled = opt.id !== 'single' && !selectedMachine?.supports_duplex
                  const active = sides === opt.id
                  return (
                    <button
                      type="button"
                      key={opt.id}
                      disabled={disabled}
                      onClick={() => setSides(opt.id)}
                      className={`rounded-xl border px-2 py-2 text-center transition ${
                        active ? 'border-accent bg-accent-soft text-accent font-bold' : 'border-line bg-canvas/60 text-ink'
                      } ${disabled ? 'opacity-40 cursor-not-allowed' : ''}`}
                    >
                      <span className="block text-xs font-bold">{opt.label}</span>
                      <span className="block text-[10px] text-muted">{disabled ? 'Single only' : opt.sub}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Paper Size & Copies */}
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-muted block mb-1.5">Paper Size</label>
                <div className="flex flex-wrap gap-1.5">
                  {paperOptions.map((sz) => (
                    <button
                      type="button"
                      key={sz}
                      onClick={() => setPaperSize(sz)}
                      className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                        paperSize === sz ? 'border-ink bg-ink text-white' : 'border-line bg-canvas/60 hover:bg-stone-200/60'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-muted block mb-1.5">Copies</label>
                <div className="inline-flex items-center gap-3 rounded-xl border border-line bg-canvas p-1">
                  <button
                    type="button"
                    onClick={() => setCopies((c) => Math.max(1, c - 1))}
                    className="h-9 w-9 rounded-lg bg-white border border-line flex items-center justify-center hover:bg-stone-100"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={maxCopies}
                    value={copies}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10)
                      if (!Number.isNaN(val)) setCopies(Math.max(1, Math.min(maxCopies, val)))
                    }}
                    className="w-14 bg-transparent text-center text-base font-black focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setCopies((c) => Math.min(maxCopies, c + 1))}
                    className="h-9 w-9 rounded-lg bg-white border border-line flex items-center justify-center hover:bg-stone-100"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Orientation & N-up */}
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-semibold text-muted block mb-1.5">Orientation</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {['auto', 'portrait', 'landscape'].map((o) => (
                    <button
                      type="button"
                      key={o}
                      onClick={() => setOrientation(o)}
                      className={`rounded-xl border py-2 text-xs font-bold capitalize transition ${
                        orientation === o ? 'border-ink bg-ink text-white' : 'border-line bg-canvas/60'
                      }`}
                    >
                      {o}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-muted flex items-center gap-1 mb-1.5">
                  <Layers className="h-3.5 w-3.5" /> Pages per Sheet (N-up)
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[1, 2, 4].map((n) => (
                    <button
                      type="button"
                      key={n}
                      onClick={() => setPagesPerSheet(n)}
                      className={`rounded-xl border py-2 text-xs font-bold transition ${
                        pagesPerSheet === n ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-canvas/60'
                      }`}
                    >
                      {n === 1 ? '1 (Normal)' : `${n} slides`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Page Range */}
            <div>
              <label className="text-xs font-semibold text-muted block mb-1.5">Page Range</label>
              <div className="flex flex-wrap gap-2 items-center">
                <button
                  type="button"
                  onClick={() => setPageRangeMode('all')}
                  className={`rounded-xl border px-3.5 py-2 text-xs font-bold ${
                    pageRangeMode === 'all' ? 'border-ink bg-ink text-white' : 'border-line bg-canvas/60'
                  }`}
                >
                  All Pages
                </button>
                <button
                  type="button"
                  onClick={() => setPageRangeMode('custom')}
                  className={`rounded-xl border px-3.5 py-2 text-xs font-bold ${
                    pageRangeMode === 'custom' ? 'border-ink bg-ink text-white' : 'border-line bg-canvas/60'
                  }`}
                >
                  Custom Pages
                </button>
                {pageRangeMode === 'custom' && (
                  <input
                    type="text"
                    placeholder="e.g. 1-3, 5, 8-10"
                    value={customPageRange}
                    onChange={(e) => setCustomPageRange(e.target.value)}
                    className="flex-1 min-w-[160px] rounded-xl border border-line bg-white px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-accent"
                  />
                )}
              </div>
            </div>

            {/* Finishing Add-ons */}
            {addons.length > 0 && (
              <div>
                <label className="text-xs font-semibold text-muted block mb-1.5">Optional Finishing</label>
                <div className="grid sm:grid-cols-2 gap-2">
                  {addons.map((a) => {
                    const checked = addonIds.includes(a.id)
                    return (
                      <button
                        type="button"
                        key={a.id}
                        onClick={() => toggleAddon(a.id)}
                        className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-left transition ${
                          checked ? 'border-accent bg-accent-soft/50' : 'border-line bg-canvas/50 hover:bg-canvas'
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <span className="block text-xs font-bold">{a.name}</span>
                          <span className="block text-[10px] text-muted truncate">
                            {a.description || (a.pricing_type === 'per_copy' ? 'Per copy' : 'Per order')}
                          </span>
                        </div>
                        <span className="text-xs font-extrabold text-ink shrink-0">
                          +{formatMoney(a.price, currency)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </section>

          {/* 4. OPTIONAL DETAILS & PAYMENT */}
          <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-3">
            <h2 className="text-sm font-extrabold">4. Quick Pickup Info (Optional)</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                placeholder="Your name (so owner can call you)"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                maxLength={60}
                className="w-full rounded-xl border border-line bg-canvas/50 px-3.5 py-2.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
              />
              <input
                type="tel"
                placeholder="Phone (optional)"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                maxLength={20}
                className="w-full rounded-xl border border-line bg-canvas/50 px-3.5 py-2.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            <input
              type="text"
              placeholder="Note for owner (e.g. Print on bond paper / glossy sheet)"
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              maxLength={240}
              className="w-full rounded-xl border border-line bg-canvas/50 px-3.5 py-2.5 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
            />

            {settings?.payment_cash_enabled && settings?.payment_upi_enabled && (
              <div className="pt-1">
                <label className="text-xs font-semibold text-muted block mb-1.5">Preferred Payment</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('upi')}
                    className={`rounded-xl border py-2 text-xs font-bold ${
                      paymentMethod === 'upi' ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-canvas/50'
                    }`}
                  >
                    UPI (GPay / PhonePe)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('cash')}
                    className={`rounded-xl border py-2 text-xs font-bold ${
                      paymentMethod === 'cash' ? 'border-ink bg-ink text-white' : 'border-line bg-canvas/50'
                    }`}
                  >
                    Cash at Counter
                  </button>
                </div>
              </div>
            )}
          </section>

          {submitError && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Wifi / privacy note */}
          <div className="flex flex-col items-center gap-1 text-center text-xs text-muted px-2">
            {settings?.wifi_ssid && (
              <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                <Wifi className="h-3.5 w-3.5 text-accent" /> Shop Wi-Fi: {settings.wifi_ssid}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              {settings?.footer_note}
            </span>
          </div>

          {/* Sticky Bottom Send Bar */}
          <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-line bg-surface/95 backdrop-blur px-4 py-3 shadow-elevated">
            <div className="mx-auto max-w-2xl flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-muted truncate">
                  {files.length ? `${files.length} file${files.length > 1 ? 's' : ''} • ` : ''}
                  {formatMoney(activeRateLabel.unit, currency)} / {activeRateLabel.perLabel}
                  {copies > 1 ? ` × ${copies}` : ''}
                </p>
                <p className="text-xs font-bold text-ink truncate">
                  {addonsTotalPerOrder > 0
                    ? `+ ${formatMoney(addonsTotalPerOrder, currency)} finishing • Exact total after upload`
                    : 'Exact page count & total shown immediately'}
                </p>
              </div>
              <button
                type="submit"
                disabled={submitting || !files.length || !selectedMachine}
                className="shrink-0 inline-flex items-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-extrabold btn-accent shadow-sm"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Sending…
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" /> Send to Print
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </main>

      {/* Token Lookup Modal */}
      {showTrackerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-6 shadow-elevated">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-extrabold">Track Your Order</h3>
              <button
                onClick={() => {
                  setShowTrackerModal(false)
                  setLookupError('')
                }}
                className="rounded-lg p-1 text-muted hover:bg-canvas"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-muted mb-3">Enter the token code shown after uploading (e.g., SP-001).</p>
            <input
              type="text"
              placeholder="SP-001"
              value={lookupToken}
              onChange={(e) => setLookupToken(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') openTokenTracker(lookupToken)
              }}
              className="w-full rounded-xl border border-line bg-canvas px-4 py-3 text-center font-mono text-lg font-bold tracking-wider focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
            />
            {lookupError && <p className="mt-2 text-xs text-rose-600 font-semibold">{lookupError}</p>}
            <button
              onClick={() => openTokenTracker(lookupToken)}
              className="mt-4 w-full rounded-xl py-3 text-sm font-bold btn-accent"
            >
              Check Status
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
