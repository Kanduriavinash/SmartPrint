import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileText,
  KeyRound,
  Loader2,
  Minus,
  Plus,
  Printer,
  QrCode as QrIcon,
  RefreshCw,
  RotateCw,
  Search,
  Send,
  Smartphone,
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
import { LANGUAGES, tr } from '../i18n.js'
import QrCode from './QrCode.jsx'
import { JobStatusBadge, MachineStatusBadge, PaymentBadge } from './StatusBadge.jsx'

const LAST_TOKEN_KEY = 'smartprint_last_token'
const LANG_KEY = 'smartprint_lang'

function isImageFile(name) {
  const ext = (name || '').split('.').pop().toLowerCase()
  return ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff'].includes(ext)
}

function LayoutIcon({ kind }) {
  if (kind === 'id') {
    return (
      <svg viewBox="0 0 28 20" className="h-4 w-6 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="1" y="1" width="26" height="18" rx="2" className="opacity-35" />
        <rect x="3.5" y="4.5" width="9.5" height="6" rx="1" fill="currentColor" fillOpacity="0.18" />
        <rect x="15" y="4.5" width="9.5" height="6" rx="1" fill="currentColor" fillOpacity="0.18" />
      </svg>
    )
  }
  if (kind === 2) {
    return (
      <svg viewBox="0 0 28 20" className="h-4 w-6 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="1" y="1" width="26" height="18" rx="2" className="opacity-35" />
        <rect x="3.5" y="3.5" width="9.5" height="13" rx="1" fill="currentColor" fillOpacity="0.15" />
        <rect x="15" y="3.5" width="9.5" height="13" rx="1" fill="currentColor" fillOpacity="0.15" />
      </svg>
    )
  }
  if (kind === 4) {
    return (
      <svg viewBox="0 0 28 20" className="h-4 w-6 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="1" y="1" width="26" height="18" rx="2" className="opacity-35" />
        <rect x="3.5" y="3" width="9.5" height="6" rx="0.8" fill="currentColor" fillOpacity="0.15" />
        <rect x="15" y="3" width="9.5" height="6" rx="0.8" fill="currentColor" fillOpacity="0.15" />
        <rect x="3.5" y="11" width="9.5" height="6" rx="0.8" fill="currentColor" fillOpacity="0.15" />
        <rect x="15" y="11" width="9.5" height="6" rx="0.8" fill="currentColor" fillOpacity="0.15" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 20 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="2" y="1.5" width="16" height="21" rx="2" fill="currentColor" fillOpacity="0.1" />
      <line x1="5" y1="7" x2="15" y2="7" />
      <line x1="5" y1="11" x2="15" y2="11" />
      <line x1="5" y1="15" x2="12" y2="15" />
    </svg>
  )
}

export default function CustomerApp({ machineSlug, navigate }) {
  const [config, setConfig] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [lang, setLang] = useState(() => localStorage.getItem(LANG_KEY) || 'en')

  // Order form state: items = [{ id, file, previewUrl, rotation }]
  const [selectedMachineId, setSelectedMachineId] = useState(null)
  const [items, setItems] = useState([])
  const [isDragging, setIsDragging] = useState(false)
  const [idCardMode, setIdCardMode] = useState(false)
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
  const [counterCode, setCounterCode] = useState('')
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

  const changeLang = (next) => {
    setLang(next)
    localStorage.setItem(LANG_KEY, next)
  }

  const t = (key) => tr(lang, key)

  const loadConfig = useCallback(async () => {
    try {
      setLoading(true)
      const data = await apiFetch('/api/public/config')
      setConfig(data)
      applyAccentTheme(data.settings?.accent_color)
      if (!localStorage.getItem(LANG_KEY) && data.settings?.default_language) {
        setLang(data.settings.default_language)
      }
      if (data.settings?.shop_name) {
        document.title = data.settings.shop_name
      }
      const list = data.machines || []
      const available = list.filter((m) => m.status !== 'offline' && m.status !== 'maintenance')
      if (machineSlug) {
        const matched = list.find((m) => m.slug === machineSlug)
        if (matched) setSelectedMachineId(matched.id)
        else if (available[0]) setSelectedMachineId(available[0].id)
      } else if (available[0]) {
        setSelectedMachineId((prev) => prev || available[0].id)
      }
      if (!data.settings?.payment_cash_enabled && data.settings?.payment_upi_enabled) {
        setPaymentMethod('upi')
      }
      setError('')
    } catch (err) {
      setError(err.message || 'Unable to connect to print shop.')
    } finally {
      setLoading(false)
    }
  }, [machineSlug])

  useEffect(() => {
    loadConfig()
  }, [loadConfig])

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      items.forEach((it) => {
        if (it.previewUrl) URL.revokeObjectURL(it.previewUrl)
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const tok = params.get('token')
    if (tok) openTokenTracker(tok)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const selectedMachine = useMemo(() => {
    if (!config?.machines) return null
    return config.machines.find((m) => m.id === selectedMachineId) || null
  }, [config, selectedMachineId])

  useEffect(() => {
    if (!selectedMachine) return
    if (colorMode === 'color' && !selectedMachine.supports_color) setColorMode('bw')
    if (sides !== 'single' && !selectedMachine.supports_duplex) setSides('single')
    if (selectedMachine.paper_sizes?.length && !selectedMachine.paper_sizes.includes(paperSize)) {
      setPaperSize(selectedMachine.paper_sizes[0])
    }
    if (copies > (selectedMachine.max_copies || 50)) setCopies(selectedMachine.max_copies || 50)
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
            if (msg?.data?.token_code === tok) setActiveJob(msg.data)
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
      size_mult: Number(ov.size_multipliers?.[paperSize] ?? base.size_multipliers?.[paperSize] ?? 1),
    }
  }, [settings, selectedMachine, paperSize])

  const addonsTotalPerOrder = useMemo(() => {
    if (!config?.addons) return 0
    return config.addons
      .filter((a) => addonIds.includes(a.id))
      .reduce((sum, a) => sum + Number(a.price) * (a.pricing_type === 'per_copy' ? copies : 1), 0)
  }, [config, addonIds, copies])

  const activeRateLabel = useMemo(() => {
    const isDuplex = !idCardMode && sides !== 'single'
    const baseRate = colorMode === 'color'
      ? isDuplex ? effectiveRates.color_duplex : effectiveRates.color_single
      : isDuplex ? effectiveRates.bw_duplex : effectiveRates.bw_single
    return {
      unit: baseRate * effectiveRates.size_mult,
      perLabel: idCardMode ? 'ID sheet' : isDuplex ? '2-sided sheet' : 'page',
    }
  }, [colorMode, sides, effectiveRates, idCardMode])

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
        skipped.push(`${f.name} (unsupported)`)
        continue
      }
      if (f.size > maxSizeBytes) {
        skipped.push(`${f.name} (>${settings?.max_file_size_mb || 40} MB)`)
        continue
      }
      accepted.push({
        id: `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 7)}`,
        file: f,
        previewUrl: isImageFile(f.name) ? URL.createObjectURL(f) : null,
        rotation: 0,
      })
    }

    setItems((prev) => {
      const combined = [...prev, ...accepted].slice(0, maxFiles)
      if (prev.length + accepted.length > maxFiles) {
        skipped.push(`Max ${maxFiles} files`)
      }
      return combined
    })

    if (skipped.length) setSubmitError(`Skipped: ${skipped.join(', ')}`)
  }

  const removeItem = (idx) => {
    setItems((prev) => {
      const target = prev[idx]
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl)
      return prev.filter((_, i) => i !== idx)
    })
  }

  const rotateItem = (idx) => {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, rotation: (it.rotation + 90) % 360 } : it)),
    )
  }

  const toggleAddon = (id) => {
    setAddonIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!selectedMachine) {
      setSubmitError('Select a printer machine first.')
      return
    }
    if (!items.length) {
      setSubmitError('Add at least one file first.')
      return
    }
    if (pageRangeMode === 'custom' && !customPageRange.trim()) {
      setSubmitError('Enter page numbers (e.g. 1-3, 5) or pick All.')
      return
    }
    if (settings?.counter_code_enabled && counterCode.trim().length < 4) {
      setSubmitError('Enter the 4-digit Shop Counter Code shown at the desk.')
      return
    }

    setSubmitting(true)
    setSubmitError('')
    try {
      const formData = new FormData()
      const rotations = {}
      items.forEach((it, idx) => {
        formData.append('files', it.file)
        if (it.rotation) rotations[idx] = it.rotation
      })
      formData.append(
        'options_json',
        JSON.stringify({
          machine_id: selectedMachine.id,
          id_card_mode: idCardMode,
          rotations,
          color_mode: colorMode,
          sides: idCardMode ? 'single' : sides,
          paper_size: idCardMode ? 'A4' : paperSize,
          orientation: idCardMode ? 'portrait' : orientation,
          pages_per_sheet: idCardMode ? 2 : pagesPerSheet,
          page_range: pageRangeMode === 'custom' ? customPageRange.trim() : 'all',
          copies,
          addon_ids: addonIds,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          customer_note: customerNote.trim(),
          payment_method: paymentMethod,
          counter_code: counterCode.trim(),
        }),
      )

      const job = await apiFetch('/api/public/jobs', { method: 'POST', body: formData })
      setActiveJob(job)
      localStorage.setItem(LAST_TOKEN_KEY, job.token_code)
      items.forEach((it) => {
        if (it.previewUrl) URL.revokeObjectURL(it.previewUrl)
      })
      setItems([])
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setSubmitError(err.message || 'Could not send print order.')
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
      <div className="min-h-screen flex items-center justify-center bg-[#F4F3EE] px-4">
        <div className="flex flex-col items-center gap-2 text-stone-500">
          <Loader2 className="h-6 w-6 animate-spin text-accent" />
          <p className="text-xs font-medium">Opening print counter…</p>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F3EE] px-4">
        <div className="max-w-sm w-full rounded-xl border border-[#DCDAD2] bg-white p-6 text-center">
          <AlertCircle className="h-9 w-9 text-rose-500 mx-auto mb-2.5" />
          <h2 className="text-base font-bold">Connection error</h2>
          <p className="text-xs text-stone-500 mt-1">{error}</p>
          <button
            onClick={loadConfig}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold btn-accent"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </button>
        </div>
      </div>
    )
  }

  const isLockedMachineView = Boolean(machineSlug && selectedMachine && selectedMachine.slug === machineSlug)

  // -------------------------------------------------------------------------
  // RECEIPT / LIVE TOKEN TRACKER VIEW
  // -------------------------------------------------------------------------
  if (activeJob) {
    const steps = [
      { key: 'pending', label: 'Sent', done: true },
      {
        key: 'printing',
        label: 'Printing',
        done: ['approved', 'printing', 'printed', 'collected'].includes(activeJob.status),
      },
      {
        key: 'printed',
        label: 'Ready',
        done: ['printed', 'collected'].includes(activeJob.status),
      },
      { key: 'collected', label: 'Done', done: activeJob.status === 'collected' },
    ]
    const isRejectedOrCancelled = ['rejected', 'cancelled', 'failed'].includes(activeJob.status)

    return (
      <div className="min-h-screen bg-[#F4F3EE] pb-12">
        <header className="sticky top-0 z-20 border-b border-[#DCDAD2] bg-white/95 backdrop-blur">
          <div className="mx-auto max-w-lg flex items-center justify-between px-4 py-3">
            <button
              onClick={() => setActiveJob(null)}
              className="inline-flex items-center gap-1 text-xs font-bold text-stone-600 hover:text-ink"
            >
              <ArrowLeft className="h-4 w-4" /> {t('newPrint')}
            </button>
            <span className="text-xs font-extrabold truncate max-w-[170px]">{settings?.shop_name}</span>
            <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${wsConnected ? 'text-emerald-700' : 'text-stone-400'}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${wsConnected ? 'bg-emerald-500' : 'bg-stone-400'}`} />
              {wsConnected ? 'Live' : 'Sync'}
            </span>
          </div>
        </header>

        <main className="mx-auto max-w-lg px-4 pt-5 space-y-4">
          {/* Thermal Ticket Receipt Card */}
          <div className="rounded-xl border border-[#DCDAD2] bg-white overflow-hidden">
            <div className="p-5 text-center">
              <p className="text-[11px] font-bold uppercase tracking-widest text-stone-500">{t('tokenTitle')}</p>
              <div className="mt-1 text-5xl font-black tracking-tight text-ink font-mono tabular-nums">
                {activeJob.token_code}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                <JobStatusBadge status={activeJob.status} />
                <PaymentBadge status={activeJob.payment_status} method={activeJob.payment_method} />
                {activeJob.id_card_mode && (
                  <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-800">
                    ID Card 2-on-1
                  </span>
                )}
              </div>

              {activeJob.status === 'printed' && (
                <div className="mt-4 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-emerald-900 text-xs font-bold flex items-center justify-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                  {t('readyCollect')}
                </div>
              )}
              {activeJob.status === 'pending' && (
                <p className="mt-3 text-xs text-stone-500">{t('waitingApproval')}</p>
              )}
              {isRejectedOrCancelled && (
                <div className="mt-4 rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-rose-800 text-xs">
                  {activeJob.status === 'rejected' && (
                    <>
                      <strong>Rejected:</strong> {activeJob.rejection_reason || 'Check with counter.'}
                    </>
                  )}
                  {activeJob.status === 'cancelled' && 'Order cancelled.'}
                  {activeJob.status === 'failed' && 'Printer error — operator can retry.'}
                </div>
              )}

              {!isRejectedOrCancelled && (
                <div className="mt-5 grid grid-cols-4 gap-1.5">
                  {steps.map((s) => (
                    <div key={s.key} className="flex flex-col items-center gap-1">
                      <div className={`h-1.5 w-full rounded-full ${s.done ? 'bg-emerald-500' : 'bg-stone-200'}`} />
                      <span className={`text-[10px] font-semibold ${s.done ? 'text-ink' : 'text-stone-400'}`}>
                        {s.label}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Perforated Receipt Breakdown */}
            <div className="ticket-divider bg-[#FAF9F6] px-5 py-4 space-y-2 text-xs tabular-nums">
              <div className="flex justify-between">
                <span className="text-stone-500">Machine</span>
                <span className="font-bold">{activeJob.machine?.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-500">Settings</span>
                <span className="font-semibold">
                  {activeJob.color_mode === 'color' ? 'Color' : 'B&W'} • {activeJob.id_card_mode ? 'ID Card 2-on-1' : formatSides(activeJob.sides)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-500">Sheets</span>
                <span className="font-semibold">
                  {activeJob.selected_pages} pg × {activeJob.copies} copy ({activeJob.total_physical_sheets} sheets)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-500">Print charge</span>
                <span className="font-semibold">{formatMoney(activeJob.subtotal_print, activeJob.currency_symbol)}</span>
              </div>
              {activeJob.discount_amount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Bulk discount ({activeJob.discount_percent}%)</span>
                  <span className="font-semibold">-{formatMoney(activeJob.discount_amount, activeJob.currency_symbol)}</span>
                </div>
              )}
              {(activeJob.addons_snapshot || []).map((a) => (
                <div key={a.id} className="flex justify-between">
                  <span className="text-stone-500">{a.name} (×{a.quantity})</span>
                  <span className="font-semibold">{formatMoney(a.line_total, activeJob.currency_symbol)}</span>
                </div>
              ))}
              <div className="ticket-divider pt-2.5 flex justify-between text-base font-black">
                <span>Total</span>
                <span>{formatMoney(activeJob.total_price, activeJob.currency_symbol)}</span>
              </div>
            </div>
          </div>

          {/* Payment Box */}
          {activeJob.payment_status !== 'paid' && !isRejectedOrCancelled && (
            <div className="rounded-xl border border-[#DCDAD2] bg-white p-4 space-y-3">
              {activeJob.payment_upi_enabled && activeJob.upi_uri ? (
                <div className="flex flex-col items-center text-center gap-2.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-bold">
                    <Smartphone className="h-4 w-4 text-accent" /> {t('payNowUpi')}
                  </div>
                  <QrCode value={activeJob.upi_uri} size={160} />
                  <p className="text-[11px] font-mono text-stone-500">{activeJob.upi_id}</p>
                  <a href={activeJob.upi_uri} className="w-full rounded-lg py-2.5 text-xs font-bold btn-accent text-center">
                    {t('openUpiApp')} ({formatMoney(activeJob.total_price, activeJob.currency_symbol)})
                  </a>
                  {activeJob.payment_status === 'reported_paid' ? (
                    <div className="w-full rounded-lg bg-sky-50 border border-sky-200 px-3 py-2 text-xs font-semibold text-sky-800">
                      Marked as paid — operator will verify at counter.
                    </div>
                  ) : (
                    <div className="w-full pt-2 border-t border-[#ECEAE3] space-y-2">
                      <input
                        type="text"
                        placeholder="Last 4 digits of UPI Ref (optional)"
                        value={upiRef}
                        onChange={(e) => setUpiRef(e.target.value)}
                        className="w-full rounded-lg border border-[#DCDAD2] bg-[#F4F3EE] px-3 py-2 text-xs focus:bg-white focus:outline-none"
                      />
                      <button
                        onClick={handleReportPaid}
                        disabled={reportingPaid}
                        className="w-full rounded-lg border border-emerald-300 bg-emerald-50 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        {reportingPaid ? 'Sending…' : t('ivePaid')}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-xs text-stone-600 flex items-center gap-2">
                  <Clock className="h-4 w-4 shrink-0 text-amber-600" />
                  Pay <strong className="tabular-nums">{formatMoney(activeJob.total_price, activeJob.currency_symbol)}</strong> at the counter when picking up.
                </div>
              )}
            </div>
          )}

          {/* Thumbnails Preview */}
          {activeJob.has_preview && activeJob.preview_count > 0 && (
            <div className="rounded-xl border border-[#DCDAD2] bg-white p-4">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="text-xs font-bold">Pages ({activeJob.source_pages})</h3>
                <a
                  href={`/api/public/jobs/${encodeURIComponent(activeJob.token_code)}/preview-pdf`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-bold text-accent hover:underline"
                >
                  Open PDF
                </a>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {Array.from({ length: activeJob.preview_count }).map((_, i) => (
                  <div key={i} className="shrink-0 text-center">
                    <img
                      src={`/api/public/jobs/${encodeURIComponent(activeJob.token_code)}/thumbnails/${i}`}
                      alt={`Page ${i + 1}`}
                      className="h-28 w-auto rounded border border-[#DCDAD2] bg-white object-contain"
                    />
                    <span className="mt-1 block text-[10px] text-stone-500">p.{i + 1}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-2.5">
            {activeJob.status === 'pending' && (
              <button
                onClick={handleCancelOrder}
                className="flex-1 rounded-lg border border-rose-200 bg-rose-50 py-2.5 text-xs font-bold text-rose-700"
              >
                {t('cancelOrder')}
              </button>
            )}
            <button onClick={() => setActiveJob(null)} className="flex-1 rounded-lg py-2.5 text-xs font-bold btn-accent">
              {t('newPrint')}
            </button>
          </div>
        </main>
      </div>
    )
  }

  // -------------------------------------------------------------------------
  // MAIN CUSTOMER UPLOAD FLOW
  // -------------------------------------------------------------------------
  const machines = config?.machines || []
  const addons = config?.addons || []
  const paperOptions = selectedMachine?.paper_sizes?.length ? selectedMachine.paper_sizes : ['A4']
  const maxCopies = Math.min(settings?.max_copies || 50, selectedMachine?.max_copies || 50)

  return (
    <div className="min-h-screen bg-[#F4F3EE] pb-28">
      {/* Compact Header */}
      <header className="sticky top-0 z-20 border-b border-[#DCDAD2] bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-2xl px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg btn-accent flex items-center justify-center shrink-0">
              <Printer className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-extrabold leading-tight truncate">{settings?.shop_name}</h1>
              <p className="text-[11px] text-stone-500 truncate">{settings?.tagline || t('noLoginTag')}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="inline-flex rounded-lg border border-[#DCDAD2] bg-[#F4F3EE] p-0.5 text-[10px] font-bold">
              {LANGUAGES.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  onClick={() => changeLang(l.code)}
                  className={`rounded-md px-1.5 py-1 transition ${
                    lang === l.code ? 'bg-white text-ink shadow-sm' : 'text-stone-500 hover:text-ink'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowTrackerModal(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DCDAD2] bg-white px-2.5 py-1.5 text-xs font-bold hover:bg-stone-50"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t('track')}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/admin')}
              className="rounded-lg px-2 py-1.5 text-[11px] font-semibold text-stone-500 hover:text-ink"
            >
              {t('owner')}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pt-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-stone-600 font-medium">{t('noLoginTag')}</span>
          {lastSavedToken && (
            <button
              type="button"
              onClick={() => openTokenTracker(lastSavedToken)}
              className="font-bold text-accent hover:underline font-mono"
            >
              {t('lastOrder')}: {lastSavedToken} →
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* 1. MACHINE PICKER */}
          <section className="rounded-xl border border-[#DCDAD2] bg-white p-4">
            <div className="flex items-center justify-between mb-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-700">{t('step1')}</h2>
              {isLockedMachineView && (
                <span className="inline-flex items-center gap-1 rounded bg-accent-soft px-2 py-0.5 text-[10px] font-bold text-accent">
                  <QrIcon className="h-3 w-3" /> QR Selected
                </span>
              )}
            </div>

            {machines.length === 0 ? (
              <p className="py-4 text-center text-xs text-stone-500">No printers online right now.</p>
            ) : (
              <div className="grid sm:grid-cols-2 gap-2.5">
                {machines.map((m) => {
                  const active = selectedMachineId === m.id
                  const disabled = m.status === 'offline' || m.status === 'maintenance'
                  return (
                    <button
                      type="button"
                      key={m.id}
                      disabled={disabled}
                      onClick={() => setSelectedMachineId(m.id)}
                      className={`text-left rounded-lg border p-3 transition ${
                        active ? 'border-accent bg-accent-soft/50 ring-accent' : 'border-[#DCDAD2] bg-[#FAF9F6] hover:border-stone-400'
                      } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: m.accent_color || '#1D4ED8' }} />
                          <span className="text-sm font-bold truncate">{m.name}</span>
                        </div>
                        <MachineStatusBadge status={m.status} />
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1 text-[10px] font-semibold text-stone-600">
                        <span className="rounded bg-white border border-[#E5E3DB] px-1.5 py-0.5">
                          {m.supports_color ? 'Color & B&W' : 'B&W Only'}
                        </span>
                        {m.supports_duplex && (
                          <span className="rounded bg-white border border-[#E5E3DB] px-1.5 py-0.5">Duplex</span>
                        )}
                        {m.queue_count > 0 && (
                          <span className="rounded bg-amber-50 border border-amber-200 text-amber-800 px-1.5 py-0.5">
                            {m.queue_count} queued
                          </span>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          {/* 2. FILE UPLOAD + ROTATE */}
          <section className="rounded-xl border border-[#DCDAD2] bg-white p-4">
            <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-700 mb-2.5">{t('step2')}</h2>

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
              className={`cursor-pointer rounded-lg border-2 border-dashed px-4 py-6 text-center transition ${
                isDragging ? 'border-accent bg-accent-soft/40' : 'border-[#D3D0C5] bg-[#FAF9F6] hover:border-stone-500'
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
              <Upload className="h-6 w-6 text-accent mx-auto mb-2" />
              <p className="text-sm font-bold">{t('dropHere')}</p>
              <p className="mt-0.5 text-[11px] text-stone-500">{t('formatsHint')}</p>
            </div>

            {items.length > 0 && (
              <ul className="mt-3 space-y-2">
                {items.map((it, idx) => (
                  <li
                    key={it.id}
                    className="flex items-center justify-between gap-2.5 rounded-lg border border-[#DCDAD2] bg-[#FAF9F6] p-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {it.previewUrl ? (
                        <div className="h-11 w-11 rounded border border-[#DCDAD2] bg-white overflow-hidden flex items-center justify-center shrink-0">
                          <img
                            src={it.previewUrl}
                            alt={it.file.name}
                            className="max-h-full max-w-full object-contain transition-transform"
                            style={{ transform: `rotate(${it.rotation}deg)` }}
                          />
                        </div>
                      ) : (
                        <div className="h-11 w-11 rounded border border-[#DCDAD2] bg-white flex items-center justify-center shrink-0 text-stone-500">
                          <FileText className="h-5 w-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{it.file.name}</p>
                        <p className="text-[11px] text-stone-500 tabular-nums">
                          {formatBytes(it.file.size)}
                          {it.rotation ? ` • ${it.rotation}°` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {it.previewUrl && (
                        <button
                          type="button"
                          onClick={() => rotateItem(idx)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#DCDAD2] bg-white px-2 py-1 text-[11px] font-bold hover:bg-stone-100"
                          title="Rotate 90 degrees"
                        >
                          <RotateCw className="h-3 w-3" /> {t('rotate')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => removeItem(idx)}
                        className="rounded-md p-1.5 text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 3. PRINT SETTINGS (with ID Card 2-on-1 Preset) */}
          <section className="rounded-xl border border-[#DCDAD2] bg-white p-4 space-y-4">
            <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-700">{t('step3')}</h2>

            {/* Preset: Normal vs ID Card */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setIdCardMode(false)}
                className={`flex items-center gap-2.5 rounded-lg border p-2.5 text-left transition ${
                  !idCardMode ? 'border-ink bg-ink text-white' : 'border-[#DCDAD2] bg-[#FAF9F6] text-ink'
                }`}
              >
                <LayoutIcon kind={1} />
                <div className="min-w-0">
                  <span className="block text-xs font-bold truncate">{t('presetDoc')}</span>
                  <span className={`block text-[10px] truncate ${!idCardMode ? 'text-stone-300' : 'text-stone-500'}`}>
                    {t('presetDocSub')}
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setIdCardMode(true)}
                className={`flex items-center gap-2.5 rounded-lg border p-2.5 text-left transition ${
                  idCardMode ? 'border-accent bg-accent-soft text-ink ring-accent' : 'border-[#DCDAD2] bg-[#FAF9F6] text-ink'
                }`}
              >
                <LayoutIcon kind="id" />
                <div className="min-w-0">
                  <span className="block text-xs font-bold truncate">{t('presetId')}</span>
                  <span className="block text-[10px] text-stone-500 truncate">{t('presetIdSub')}</span>
                </div>
              </button>
            </div>

            {idCardMode && (
              <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-[11px] font-medium text-indigo-900">
                {t('idCardHint')}
              </div>
            )}

            {/* Color Mode */}
            <div>
              <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('colorMode')}</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setColorMode('bw')}
                  className={`rounded-lg border px-3 py-2 text-xs font-bold tabular-nums ${
                    colorMode === 'bw' ? 'border-ink bg-ink text-white' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                  }`}
                >
                  {t('bw')} ({formatMoney(effectiveRates.bw_single * effectiveRates.size_mult, currency)})
                </button>
                <button
                  type="button"
                  disabled={!selectedMachine?.supports_color}
                  onClick={() => setColorMode('color')}
                  className={`rounded-lg border px-3 py-2 text-xs font-bold tabular-nums ${
                    colorMode === 'color' ? 'border-accent btn-accent' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                  } ${!selectedMachine?.supports_color ? 'opacity-40 cursor-not-allowed' : ''}`}
                >
                  {t('fullColor')} (
                  {selectedMachine?.supports_color
                    ? formatMoney(effectiveRates.color_single * effectiveRates.size_mult, currency)
                    : 'N/A'}
                  )
                </button>
              </div>
            </div>

            {!idCardMode && (
              <>
                {/* Sides */}
                <div>
                  <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('sides')}</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'single', label: t('singleSide') },
                      { id: 'duplex_long', label: t('doubleLong') },
                      { id: 'duplex_short', label: t('doubleShort') },
                    ].map((opt) => {
                      const disabled = opt.id !== 'single' && !selectedMachine?.supports_duplex
                      return (
                        <button
                          type="button"
                          key={opt.id}
                          disabled={disabled}
                          onClick={() => setSides(opt.id)}
                          className={`rounded-lg border py-2 px-2 text-xs font-bold ${
                            sides === opt.id ? 'border-accent bg-accent-soft text-accent' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                          } ${disabled ? 'opacity-35 cursor-not-allowed' : ''}`}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Paper + Copies */}
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('paperSize')}</label>
                    <div className="flex flex-wrap gap-1.5">
                      {paperOptions.map((sz) => (
                        <button
                          type="button"
                          key={sz}
                          onClick={() => setPaperSize(sz)}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                            paperSize === sz ? 'border-ink bg-ink text-white' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                          }`}
                        >
                          {sz}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('copies')}</label>
                    <div className="inline-flex items-center gap-2 rounded-lg border border-[#DCDAD2] bg-[#FAF9F6] p-1">
                      <button
                        type="button"
                        onClick={() => setCopies((c) => Math.max(1, c - 1))}
                        className="h-8 w-8 rounded bg-white border border-[#DCDAD2] flex items-center justify-center"
                      >
                        <Minus className="h-3.5 w-3.5" />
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
                        className="w-12 bg-transparent text-center text-sm font-black tabular-nums focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setCopies((c) => Math.min(maxCopies, c + 1))}
                        className="h-8 w-8 rounded bg-white border border-[#DCDAD2] flex items-center justify-center"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Orientation + N-up with icons */}
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('orientation')}</label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {['auto', 'portrait', 'landscape'].map((o) => (
                        <button
                          type="button"
                          key={o}
                          onClick={() => setOrientation(o)}
                          className={`rounded-lg border py-1.5 text-xs font-bold capitalize ${
                            orientation === o ? 'border-ink bg-ink text-white' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                          }`}
                        >
                          {o}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('pagesPerSheet')}</label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[1, 2, 4].map((n) => (
                        <button
                          type="button"
                          key={n}
                          onClick={() => setPagesPerSheet(n)}
                          className={`inline-flex items-center justify-center gap-1 rounded-lg border py-1.5 text-xs font-bold ${
                            pagesPerSheet === n ? 'border-accent bg-accent-soft text-accent' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                          }`}
                        >
                          <LayoutIcon kind={n} /> {n}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Page range */}
                <div>
                  <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('pageRange')}</label>
                  <div className="flex flex-wrap gap-1.5 items-center">
                    <button
                      type="button"
                      onClick={() => setPageRangeMode('all')}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                        pageRangeMode === 'all' ? 'border-ink bg-ink text-white' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                      }`}
                    >
                      {t('allPages')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPageRangeMode('custom')}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                        pageRangeMode === 'custom' ? 'border-ink bg-ink text-white' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                      }`}
                    >
                      {t('customPages')}
                    </button>
                    {pageRangeMode === 'custom' && (
                      <input
                        type="text"
                        placeholder="1-3, 5, 8-10"
                        value={customPageRange}
                        onChange={(e) => setCustomPageRange(e.target.value)}
                        className="flex-1 min-w-[140px] rounded-lg border border-[#DCDAD2] bg-white px-3 py-1.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-accent"
                      />
                    )}
                  </div>
                </div>
              </>
            )}

            {idCardMode && (
              <div>
                <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('copies')}</label>
                <div className="inline-flex items-center gap-2 rounded-lg border border-[#DCDAD2] bg-[#FAF9F6] p-1">
                  <button
                    type="button"
                    onClick={() => setCopies((c) => Math.max(1, c - 1))}
                    className="h-8 w-8 rounded bg-white border border-[#DCDAD2] flex items-center justify-center"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-10 text-center text-sm font-black tabular-nums">{copies}</span>
                  <button
                    type="button"
                    onClick={() => setCopies((c) => Math.min(maxCopies, c + 1))}
                    className="h-8 w-8 rounded bg-white border border-[#DCDAD2] flex items-center justify-center"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Finishing Add-ons */}
            {addons.length > 0 && (
              <div>
                <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('finishing')}</label>
                <div className="grid sm:grid-cols-2 gap-2">
                  {addons.map((a) => {
                    const checked = addonIds.includes(a.id)
                    return (
                      <button
                        type="button"
                        key={a.id}
                        onClick={() => toggleAddon(a.id)}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
                          checked ? 'border-accent bg-accent-soft/50' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                        }`}
                      >
                        <span className="text-xs font-bold truncate pr-2">{a.name}</span>
                        <span className="text-xs font-extrabold tabular-nums shrink-0">
                          +{formatMoney(a.price, currency)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </section>

          {/* 4. OPTIONAL INFO & COUNTER CODE */}
          <section className="rounded-xl border border-[#DCDAD2] bg-white p-4 space-y-3">
            <h2 className="text-xs font-extrabold uppercase tracking-wide text-stone-700">{t('step4')}</h2>
            <div className="grid sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder={t('yourName')}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                maxLength={60}
                className="w-full rounded-lg border border-[#DCDAD2] bg-[#FAF9F6] px-3 py-2 text-xs focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent"
              />
              <input
                type="tel"
                placeholder={t('phone')}
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                maxLength={20}
                className="w-full rounded-lg border border-[#DCDAD2] bg-[#FAF9F6] px-3 py-2 text-xs focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent"
              />
            </div>
            <input
              type="text"
              placeholder={t('note')}
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              maxLength={240}
              className="w-full rounded-lg border border-[#DCDAD2] bg-[#FAF9F6] px-3 py-2 text-xs focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent"
            />

            {settings?.payment_cash_enabled && settings?.payment_upi_enabled && (
              <div>
                <label className="text-[11px] font-bold text-stone-500 block mb-1.5">{t('paymentPref')}</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('upi')}
                    className={`rounded-lg border py-2 text-xs font-bold ${
                      paymentMethod === 'upi' ? 'border-accent bg-accent-soft text-accent' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                    }`}
                  >
                    {t('payUpi')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('cash')}
                    className={`rounded-lg border py-2 text-xs font-bold ${
                      paymentMethod === 'cash' ? 'border-ink bg-ink text-white' : 'border-[#DCDAD2] bg-[#FAF9F6]'
                    }`}
                  >
                    {t('payCash')}
                  </button>
                </div>
              </div>
            )}

            {settings?.counter_code_enabled && (
              <div className="rounded-lg border border-amber-300 bg-amber-50/70 p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                  <KeyRound className="h-4 w-4 shrink-0" />
                  {t('counterCodeLabel')}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="4-digit code"
                  value={counterCode}
                  onChange={(e) => setCounterCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="w-32 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-center font-mono text-base font-black tracking-widest focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
            )}
          </section>

          {submitError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
          )}

          <div className="flex flex-col items-center gap-1 text-center text-[11px] text-stone-500">
            {settings?.wifi_ssid && (
              <span className="inline-flex items-center gap-1 font-semibold text-ink">
                <Wifi className="h-3.5 w-3.5 text-accent" /> Wi-Fi: {settings.wifi_ssid}
              </span>
            )}
            <span>{settings?.footer_note}</span>
          </div>

          {/* Sticky Bottom Send Bar */}
          <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#DCDAD2] bg-white px-4 py-2.5">
            <div className="mx-auto max-w-2xl flex items-center justify-between gap-3">
              <div className="min-w-0 tabular-nums">
                <p className="text-[11px] font-semibold text-stone-500 truncate">
                  {items.length ? `${items.length} file${items.length > 1 ? 's' : ''} • ` : ''}
                  {formatMoney(activeRateLabel.unit, currency)} / {activeRateLabel.perLabel}
                  {copies > 1 ? ` × ${copies}` : ''}
                </p>
                <p className="text-xs font-extrabold text-ink truncate">
                  {addonsTotalPerOrder > 0
                    ? `+ ${formatMoney(addonsTotalPerOrder, currency)} extras`
                    : 'Exact total shown after upload'}
                </p>
              </div>
              <button
                type="submit"
                disabled={submitting || !items.length || !selectedMachine}
                className="shrink-0 inline-flex items-center gap-1.5 rounded-lg px-5 py-3 text-xs font-extrabold btn-accent"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> {t('sending')}
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" /> {t('sendPrint')}
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </main>

      {/* Token Lookup Modal */}
      {showTrackerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-xl border border-[#DCDAD2] bg-white p-5">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-extrabold">{t('track')}</h3>
              <button
                onClick={() => {
                  setShowTrackerModal(false)
                  setLookupError('')
                }}
                className="rounded p-1 text-stone-400 hover:bg-stone-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              placeholder="SP-001"
              value={lookupToken}
              onChange={(e) => setLookupToken(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') openTokenTracker(lookupToken)
              }}
              className="w-full rounded-lg border border-[#DCDAD2] bg-[#FAF9F6] px-4 py-2.5 text-center font-mono text-base font-bold tracking-wider focus:bg-white focus:outline-none focus:ring-1 focus:ring-accent"
            />
            {lookupError && <p className="mt-2 text-xs text-rose-600 font-semibold">{lookupError}</p>}
            <button onClick={() => openTokenTracker(lookupToken)} className="mt-3 w-full rounded-lg py-2.5 text-xs font-bold btn-accent">
              Check
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
