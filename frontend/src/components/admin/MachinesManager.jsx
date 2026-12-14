import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Cpu,
  Edit3,
  Plus,
  Printer,
  Radar,
  TestTube2,
  Trash2,
  X,
} from 'lucide-react'
import { apiFetch, getAdminToken } from '../../api.js'
import { MachineStatusBadge } from '../StatusBadge.jsx'

const ALL_PAPERS = ['A4', 'Letter', 'Legal', 'A3', 'A5', 'B5']
const COLOR_SWATCHES = ['#1D4ED8', '#334155', '#059669', '#DC2626', '#7C3AED', '#D97706', '#0891B2']

const EMPTY_FORM = {
  id: null,
  name: '',
  slug: '',
  description: '',
  location_label: '',
  system_printer_name: '',
  mode: 'simulator',
  status: 'online',
  is_enabled: true,
  supports_bw: true,
  supports_color: true,
  supports_duplex: true,
  paper_sizes: ['A4', 'Letter', 'Legal'],
  max_copies: 50,
  speed_label: 'Fast',
  accent_color: '#1D4ED8',
  price_override: {},
  auto_approve: false,
  sort_order: 10,
}

export default function MachinesManager({ machines, onChanged }) {
  const [windowsPrinters, setWindowsPrinters] = useState([])
  const [scanning, setScanning] = useState(false)
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  const scanPrinters = async () => {
    setScanning(true)
    try {
      const res = await apiFetch('/api/admin/printers/scan', {}, true)
      setWindowsPrinters(res.printers || [])
    } catch (err) {
      alert(err.message)
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => {
    scanPrinters()
  }, [])

  const openFromPrinter = (p) => {
    setEditing({
      ...EMPTY_FORM,
      name: p.name,
      description: `${p.driver}${p.location ? ` • ${p.location}` : ''}`,
      location_label: p.location || '',
      system_printer_name: p.name,
      mode: p.is_virtual ? 'simulator' : 'windows',
      status: 'online',
      supports_bw: true,
      supports_color: Boolean(p.supports_color),
      supports_duplex: Boolean(p.supports_duplex),
      paper_sizes: p.paper_sizes?.length ? p.paper_sizes.filter((x) => ALL_PAPERS.includes(x)).length ? p.paper_sizes.filter((x) => ALL_PAPERS.includes(x)) : ['A4'] : ['A4'],
      max_copies: Math.min(200, Math.max(1, p.max_copies || 50)),
      speed_label: p.is_virtual ? 'Virtual / Sim' : p.supports_duplex ? 'Duplex Ready' : 'Standard',
      accent_color: p.supports_color ? '#1D4ED8' : '#334155',
    })
  }

  const openEdit = (m) => {
    setEditing({
      ...EMPTY_FORM,
      ...m,
      paper_sizes: m.paper_sizes || ['A4'],
      price_override: m.price_override || {},
    })
  }

  const handleSave = async (e) => {
    e.preventDefault()
    if (!editing) return
    setSaving(true)
    try {
      const cleanOverride = {}
      for (const k of ['bw_single', 'bw_duplex', 'color_single', 'color_duplex']) {
        const val = editing.price_override?.[k]
        if (val !== '' && val !== undefined && val !== null && !Number.isNaN(Number(val))) {
          cleanOverride[k] = Number(val)
        }
      }
      const payload = {
        ...editing,
        price_override: cleanOverride,
      }
      if (editing.id) {
        await apiFetch(`/api/admin/machines/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) }, true)
        setNotice(`Updated "${editing.name}"`)
      } else {
        await apiFetch('/api/admin/machines', { method: 'POST', body: JSON.stringify(payload) }, true)
        setNotice(`Added "${editing.name}"`)
      }
      setEditing(null)
      onChanged()
      setTimeout(() => setNotice(''), 3500)
    } catch (err) {
      alert(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleTestPrint = async (m) => {
    try {
      const res = await apiFetch(`/api/admin/machines/${m.id}/test-print`, { method: 'POST' }, true)
      if (res.download_url) {
        const tok = getAdminToken()
        window.open(`${res.download_url}?token=${encodeURIComponent(tok)}`, '_blank')
        setNotice(`Test page rendered via Simulator for ${m.name}!`)
      } else {
        setNotice(`Test page sent to Windows printer "${m.system_printer_name}"!`)
      }
      setTimeout(() => setNotice(''), 4000)
    } catch (err) {
      alert(err.message)
    }
  }

  const handleDelete = async (m) => {
    if (!window.confirm(`Remove machine "${m.name}"?`)) return
    try {
      const res = await apiFetch(`/api/admin/machines/${m.id}`, { method: 'DELETE' }, true)
      setNotice(res.message || `Removed "${m.name}"`)
      onChanged()
      setTimeout(() => setNotice(''), 3500)
    } catch (err) {
      alert(err.message)
    }
  }

  const togglePaper = (sz) => {
    setEditing((prev) => {
      const exists = prev.paper_sizes.includes(sz)
      const next = exists ? prev.paper_sizes.filter((x) => x !== sz) : [...prev.paper_sizes, sz]
      return { ...prev, paper_sizes: next.length ? next : ['A4'] }
    })
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight">Printers &amp; Machines</h1>
          <p className="text-xs text-muted">
            Add as many Xerox/printer machines as you have — customers pick the exact machine or scan its own QR code.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={scanPrinters}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 py-2 text-xs font-bold hover:bg-stone-100"
          >
            <Radar className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Scanning…' : 'Scan Windows Printers'}
          </button>
          <button
            onClick={() => setEditing({ ...EMPTY_FORM })}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold btn-accent"
          >
            <Plus className="h-3.5 w-3.5" /> Add Machine
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800">
          {notice}
        </div>
      )}

      {/* Shop Machines */}
      <section className="space-y-3">
        <h2 className="text-sm font-extrabold">Active Shop Machines ({machines.length})</h2>
        <div className="grid md:grid-cols-2 gap-4">
          {machines.map((m) => (
            <div key={m.id} className="rounded-2xl border border-line bg-surface p-5 shadow-card flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="h-10 w-10 rounded-xl flex items-center justify-center text-white shrink-0"
                    style={{ backgroundColor: m.accent_color || '#1D4ED8' }}
                  >
                    <Printer className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black truncate">{m.name}</h3>
                    <p className="text-[11px] font-mono text-muted truncate">
                      /m/{m.slug} {m.location_label ? `• ${m.location_label}` : ''}
                    </p>
                  </div>
                </div>
                <MachineStatusBadge status={m.is_enabled ? m.status : 'offline'} />
              </div>

              {m.description && <p className="text-xs text-muted">{m.description}</p>}

              <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                <span className={`rounded-md px-2 py-0.5 border ${m.mode === 'windows' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-indigo-50 border-indigo-200 text-indigo-800'}`}>
                  {m.mode === 'windows' ? `Windows: ${m.system_printer_name}` : 'Simulator (Saves PDF)'}
                </span>
                <span className="rounded-md bg-canvas border border-line px-2 py-0.5">
                  {m.supports_color ? 'Color & B&W' : 'B&W Only'}
                </span>
                <span className="rounded-md bg-canvas border border-line px-2 py-0.5">
                  {m.supports_duplex ? 'Duplex' : 'Single-sided'}
                </span>
                <span className="rounded-md bg-canvas border border-line px-2 py-0.5">
                  {(m.paper_sizes || []).join(', ')}
                </span>
                {m.queue_count > 0 && (
                  <span className="rounded-md bg-amber-50 border border-amber-200 text-amber-800 px-2 py-0.5">
                    {m.queue_count} queued
                  </span>
                )}
              </div>

              <div className="pt-2 border-t border-line flex items-center gap-2 mt-auto">
                <button
                  onClick={() => openEdit(m)}
                  className="inline-flex items-center gap-1 rounded-xl border border-line bg-canvas px-3 py-1.5 text-xs font-bold hover:bg-stone-200/70"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Configure
                </button>
                <button
                  onClick={() => handleTestPrint(m)}
                  className="inline-flex items-center gap-1 rounded-xl border border-line bg-canvas px-3 py-1.5 text-xs font-bold hover:bg-stone-200/70"
                >
                  <TestTube2 className="h-3.5 w-3.5" /> Test Page
                </button>
                <button
                  onClick={() => handleDelete(m)}
                  className="ml-auto rounded-lg p-1.5 text-muted hover:bg-rose-50 hover:text-rose-600"
                  title="Delete machine"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Detected Windows Hardware Printers */}
      <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-3">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-accent" />
          <h2 className="text-sm font-extrabold">Detected Windows Printers on This PC ({windowsPrinters.length})</h2>
        </div>
        <p className="text-xs text-muted">
          Plug in any USB, Wi-Fi, or LAN Xerox/Canon/Epson/HP printer, install its Windows driver, and click Scan above.
        </p>

        {windowsPrinters.length === 0 ? (
          <p className="text-xs text-muted py-4">No Windows printers detected.</p>
        ) : (
          <div className="divide-y divide-line">
            {windowsPrinters.map((p) => (
              <div key={p.name} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold">{p.name}</span>
                    {p.is_default && (
                      <span className="rounded-full bg-accent-soft text-accent px-2 py-0.5 text-[10px] font-bold">
                        Windows Default
                      </span>
                    )}
                    {p.is_virtual && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 px-2 py-0.5 text-[10px] font-bold">
                        <AlertTriangle className="h-3 w-3" /> Virtual / Save-As Port
                      </span>
                    )}
                    <span className="rounded-full bg-canvas border border-line px-2 py-0.5 text-[10px] font-semibold">
                      {p.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted mt-0.5">
                    Driver: {p.driver || '—'} • Port: <code className="font-mono">{p.port || '—'}</code> •{' '}
                    {p.supports_color ? 'Color' : 'Mono'} • {p.supports_duplex ? 'Duplex' : 'Simplex'} •{' '}
                    Max copies: {p.max_copies} • {p.paper_size_count} paper sizes • Spooler queue: {p.jobs_in_queue}
                  </p>
                </div>
                <button
                  onClick={() => openFromPrinter(p)}
                  className="rounded-xl border border-line bg-canvas px-3 py-1.5 text-xs font-bold hover:bg-stone-200/70"
                >
                  + Add as Machine
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Edit / Create Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="w-full max-w-xl rounded-3xl border border-line bg-surface p-6 shadow-elevated space-y-4 my-8 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black">{editing.id ? 'Configure Machine' : 'Add New Machine'}</h3>
              <button type="button" onClick={() => setEditing(null)} className="rounded-lg p-1 text-muted hover:bg-canvas">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-muted">Display Name *</label>
                <input
                  required
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  placeholder="e.g. Canon IR 2525 B&W"
                  className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted">Location / Counter</label>
                <input
                  value={editing.location_label}
                  onChange={(e) => setEditing({ ...editing, location_label: e.target.value })}
                  placeholder="e.g. Counter 1"
                  className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-muted">Description shown to customers</label>
              <input
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                placeholder="Best for notes, PDFs, bulk xerox…"
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-muted">Print Mode</label>
                <select
                  value={editing.mode}
                  onChange={(e) => setEditing({ ...editing, mode: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm focus:bg-white"
                >
                  <option value="simulator">Simulator (Saves PDF — safe testing)</option>
                  <option value="windows">Real Windows Printer</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-muted">Availability Status</label>
                <select
                  value={editing.status}
                  onChange={(e) => setEditing({ ...editing, status: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm focus:bg-white"
                >
                  <option value="online">Online / Ready</option>
                  <option value="busy">Busy</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="offline">Offline</option>
                </select>
              </div>
            </div>

            {editing.mode === 'windows' && (
              <div>
                <label className="text-xs font-semibold text-muted">Linked Windows Printer</label>
                <select
                  value={editing.system_printer_name}
                  onChange={(e) => setEditing({ ...editing, system_printer_name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm focus:bg-white"
                >
                  <option value="">-- Select printer --</option>
                  {windowsPrinters.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name} {p.is_virtual ? '(Virtual — use Simulator instead!)' : `(${p.port})`}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex flex-wrap gap-4 text-xs font-semibold">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.is_enabled}
                  onChange={(e) => setEditing({ ...editing, is_enabled: e.target.checked })}
                />
                Visible to customers
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.supports_color}
                  onChange={(e) => setEditing({ ...editing, supports_color: e.target.checked })}
                />
                Supports Color
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.supports_duplex}
                  onChange={(e) => setEditing({ ...editing, supports_duplex: e.target.checked })}
                />
                Supports Double-sided
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.auto_approve}
                  onChange={(e) => setEditing({ ...editing, auto_approve: e.target.checked })}
                />
                Allow Auto-Approve
              </label>
            </div>

            <div>
              <label className="text-xs font-semibold text-muted block mb-1.5">Supported Paper Sizes</label>
              <div className="flex flex-wrap gap-1.5">
                {ALL_PAPERS.map((sz) => (
                  <button
                    type="button"
                    key={sz}
                    onClick={() => togglePaper(sz)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-bold ${
                      editing.paper_sizes.includes(sz) ? 'border-ink bg-ink text-white' : 'border-line bg-canvas'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-muted">Speed Label</label>
                <input
                  value={editing.speed_label}
                  onChange={(e) => setEditing({ ...editing, speed_label: e.target.value })}
                  placeholder="45 ppm • Laser"
                  className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted">Max Copies</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={editing.max_copies}
                  onChange={(e) => setEditing({ ...editing, max_copies: Number(e.target.value) || 50 })}
                  className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-muted block mb-1.5">Badge Color</label>
              <div className="flex gap-2">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    type="button"
                    key={hex}
                    onClick={() => setEditing({ ...editing, accent_color: hex })}
                    className={`h-7 w-7 rounded-full border-2 ${editing.accent_color === hex ? 'border-ink scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            <div className="border-t border-line pt-3">
              <label className="text-xs font-bold text-ink block mb-2">
                Optional Price Override (leave blank to use shop defaults)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { key: 'bw_single', label: 'B&W Single' },
                  { key: 'bw_duplex', label: 'B&W Double' },
                  { key: 'color_single', label: 'Color Single' },
                  { key: 'color_duplex', label: 'Color Double' },
                ].map((f) => (
                  <div key={f.key}>
                    <span className="text-[10px] font-semibold text-muted">{f.label}</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      placeholder="Default"
                      value={editing.price_override?.[f.key] ?? ''}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          price_override: { ...editing.price_override, [f.key]: e.target.value },
                        })
                      }
                      className="mt-0.5 w-full rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="flex-1 rounded-xl border border-line py-2.5 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 rounded-xl py-2.5 text-xs font-extrabold btn-accent"
              >
                {saving ? 'Saving…' : 'Save Machine'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
