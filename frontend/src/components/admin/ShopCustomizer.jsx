import { useEffect, useState } from 'react'
import { KeyRound, Plus, Save, Shield, Trash2 } from 'lucide-react'
import { apiFetch } from '../../api.js'

const ACCENT_PRESETS = ['#1D4ED8', '#0F766E', '#7C3AED', '#DC2626', '#EA580C', '#141413']

const ALL_EXTENSIONS = [
  '.pdf', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff',
  '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.txt', '.csv', '.md',
]

export default function ShopCustomizer({ settings, onSaved, onPinChanged }) {
  const [form, setForm] = useState(null)
  const [addons, setAddons] = useState([])
  const [newAddon, setNewAddon] = useState({ name: '', description: '', price: 10, pricing_type: 'per_copy' })
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')
  const [pinForm, setPinForm] = useState({ current_pin: '', new_pin: '' })
  const [pinMsg, setPinMsg] = useState('')

  useEffect(() => {
    if (settings) {
      setForm(JSON.parse(JSON.stringify(settings)))
    }
  }, [settings])

  useEffect(() => {
    apiFetch('/api/admin/addons', {}, true)
      .then((res) => setAddons(res.addons || []))
      .catch(() => {})
  }, [])

  if (!form) return <p className="text-sm text-muted">Loading settings…</p>

  const updatePricing = (key, val) => {
    setForm((prev) => ({
      ...prev,
      pricing: { ...prev.pricing, [key]: val },
    }))
  }

  const updateMultiplier = (size, val) => {
    setForm((prev) => ({
      ...prev,
      pricing: {
        ...prev.pricing,
        size_multipliers: { ...(prev.pricing.size_multipliers || {}), [size]: Number(val) || 1 },
      },
    }))
  }

  const toggleExt = (ext) => {
    setForm((prev) => {
      const list = prev.allowed_extensions || []
      const exists = list.includes(ext)
      const next = exists ? list.filter((x) => x !== ext) : [...list, ext]
      return { ...prev, allowed_extensions: next.length ? next : ['.pdf'] }
    })
  }

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    setMsg('')
    try {
      const updated = await apiFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(form) }, true)
      onSaved(updated)
      setMsg('Shop customization saved and applied live!')
      setTimeout(() => setMsg(''), 3500)
    } catch (err) {
      alert(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleAddAddon = async () => {
    if (!newAddon.name.trim()) return
    try {
      const created = await apiFetch(
        '/api/admin/addons',
        { method: 'POST', body: JSON.stringify({ ...newAddon, price: Number(newAddon.price) || 0 }) },
        true,
      )
      setAddons((prev) => [...prev, created])
      setNewAddon({ name: '', description: '', price: 10, pricing_type: 'per_copy' })
    } catch (err) {
      alert(err.message)
    }
  }

  const handleDeleteAddon = async (id) => {
    await apiFetch(`/api/admin/addons/${id}`, { method: 'DELETE' }, true)
    setAddons((prev) => prev.filter((a) => a.id !== id))
  }

  const handleToggleAddon = async (a) => {
    const updated = await apiFetch(
      `/api/admin/addons/${a.id}`,
      { method: 'PUT', body: JSON.stringify({ ...a, is_enabled: !a.is_enabled }) },
      true,
    )
    setAddons((prev) => prev.map((x) => (x.id === a.id ? updated : x)))
  }

  const handleChangePin = async (e) => {
    e.preventDefault()
    setPinMsg('')
    try {
      await apiFetch('/api/admin/pin', { method: 'POST', body: JSON.stringify(pinForm) }, true)
      setPinForm({ current_pin: '', new_pin: '' })
      setPinMsg('Owner PIN updated successfully!')
      onPinChanged?.()
    } catch (err) {
      setPinMsg(err.message)
    }
  }

  const handleCleanup = async () => {
    if (!window.confirm('Delete uploaded files for all completed/printed/rejected jobs right now?')) return
    const res = await apiFetch('/api/admin/cleanup/run?force_completed=true', { method: 'POST' }, true)
    setMsg(`Privacy cleanup deleted files for ${res.purged_jobs} order(s).`)
    setTimeout(() => setMsg(''), 4000)
  }

  return (
    <div className="space-y-6 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight">Shop Customizer</h1>
          <p className="text-xs text-muted">
            Customize your brand, pricing, finishing services, UPI payment QR, privacy timer, and allowed files.
          </p>
        </div>
        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-extrabold btn-accent"
        >
          <Save className="h-3.5 w-3.5" /> {saving ? 'Saving…' : 'Save All Changes'}
        </button>
      </div>

      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800">
          {msg}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-5">
        {/* Branding */}
        <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-4">
          <h2 className="text-sm font-extrabold">Shop Branding &amp; Theme</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-muted">Shop Name</label>
              <input
                value={form.shop_name || ''}
                onChange={(e) => setForm({ ...form, shop_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Tagline</label>
              <input
                value={form.tagline || ''}
                onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Shop Wi-Fi Name (shown on poster &amp; app)</label>
              <input
                value={form.wifi_ssid || ''}
                onChange={(e) => setForm({ ...form, wifi_ssid: e.target.value })}
                placeholder="e.g. SmartPrint-Free-WiFi"
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Privacy / Footer Message</label>
              <input
                value={form.footer_note || ''}
                onChange={(e) => setForm({ ...form, footer_note: e.target.value })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-muted block mb-1.5">Accent Theme Color</label>
            <div className="flex flex-wrap items-center gap-2">
              {ACCENT_PRESETS.map((hex) => (
                <button
                  type="button"
                  key={hex}
                  onClick={() => setForm({ ...form, accent_color: hex })}
                  className={`h-8 w-8 rounded-full border-2 ${form.accent_color === hex ? 'border-ink scale-110' : 'border-transparent'}`}
                  style={{ backgroundColor: hex }}
                />
              ))}
              <input
                type="color"
                value={form.accent_color || '#1D4ED8'}
                onChange={(e) => setForm({ ...form, accent_color: e.target.value })}
                className="h-8 w-10 rounded border border-line cursor-pointer"
              />
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-4">
          <h2 className="text-sm font-extrabold">Default Pricing Matrix</h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label className="text-xs font-semibold text-muted">Currency</label>
              <input
                value={form.pricing?.currency_symbol || '₹'}
                onChange={(e) => updatePricing('currency_symbol', e.target.value)}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm font-bold"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">B&amp;W Single</label>
              <input
                type="number"
                step="0.5"
                value={form.pricing?.bw_single ?? 2}
                onChange={(e) => updatePricing('bw_single', Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">B&amp;W Double</label>
              <input
                type="number"
                step="0.5"
                value={form.pricing?.bw_duplex ?? 3}
                onChange={(e) => updatePricing('bw_duplex', Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Color Single</label>
              <input
                type="number"
                step="0.5"
                value={form.pricing?.color_single ?? 10}
                onChange={(e) => updatePricing('color_single', Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Color Double</label>
              <input
                type="number"
                step="0.5"
                value={form.pricing?.color_duplex ?? 16}
                onChange={(e) => updatePricing('color_duplex', Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-muted block mb-1.5">Paper Size Multipliers</label>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {['A4', 'Letter', 'Legal', 'A3', 'A5', 'B5'].map((sz) => (
                <div key={sz}>
                  <span className="text-[10px] font-semibold text-muted">{sz}</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0.1"
                    value={form.pricing?.size_multipliers?.[sz] ?? 1}
                    onChange={(e) => updateMultiplier(sz, e.target.value)}
                    className="mt-0.5 w-full rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs"
                  />
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Payments */}
        <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-4">
          <h2 className="text-sm font-extrabold">Payments &amp; UPI QR</h2>
          <div className="flex flex-wrap gap-5 text-xs font-bold">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.payment_cash_enabled)}
                onChange={(e) => setForm({ ...form, payment_cash_enabled: e.target.checked })}
              />
              Accept Cash at Counter
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.payment_upi_enabled)}
                onChange={(e) => setForm({ ...form, payment_upi_enabled: e.target.checked })}
              />
              Show UPI Payment QR
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.require_payment_before_print)}
                onChange={(e) => setForm({ ...form, require_payment_before_print: e.target.checked })}
              />
              Pause auto-approve until paid
            </label>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-muted">Your UPI ID (e.g. myshop@okicici)</label>
              <input
                value={form.upi_id || ''}
                onChange={(e) => setForm({ ...form, upi_id: e.target.value })}
                placeholder="yourshop@upi"
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">UPI Payee Name</label>
              <input
                value={form.upi_payee_name || ''}
                onChange={(e) => setForm({ ...form, upi_payee_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
          </div>
        </section>

        {/* Workflow, Upload Rules & Privacy */}
        <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-4">
          <h2 className="text-sm font-extrabold">Workflow, File Limits &amp; Privacy</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-semibold text-muted">Max File (MB)</label>
              <input
                type="number"
                value={form.max_file_size_mb ?? 40}
                onChange={(e) => setForm({ ...form, max_file_size_mb: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Max Files / Order</label>
              <input
                type="number"
                value={form.max_files_per_job ?? 10}
                onChange={(e) => setForm({ ...form, max_files_per_job: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Max Pages / Order</label>
              <input
                type="number"
                value={form.max_pages_per_job ?? 300}
                onChange={(e) => setForm({ ...form, max_pages_per_job: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Auto-Delete (mins)</label>
              <input
                type="number"
                min={5}
                value={form.auto_delete_minutes ?? 180}
                onChange={(e) => setForm({ ...form, auto_delete_minutes: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-5 text-xs font-bold">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.sound_alert_enabled)}
                onChange={(e) => setForm({ ...form, sound_alert_enabled: e.target.checked })}
              />
              Play chime on new order
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.auto_approve_enabled)}
                onChange={(e) => setForm({ ...form, auto_approve_enabled: e.target.checked })}
              />
              Enable Auto-Approve (for machines flagged Auto-Approve)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.counter_code_enabled)}
                onChange={(e) => setForm({ ...form, counter_code_enabled: e.target.checked })}
              />
              Require 4-digit Counter Code before upload
            </label>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-muted">Default Customer Language</label>
              <select
                value={form.default_language || 'en'}
                onChange={(e) => setForm({ ...form, default_language: e.target.value })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm"
              >
                <option value="en">English</option>
                <option value="te">తెలుగు (Telugu)</option>
                <option value="hi">हिन्दी (Hindi)</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-semibold text-muted">Shop Counter Code (when enabled)</label>
              <input
                type="text"
                maxLength={6}
                value={form.counter_code || '4829'}
                onChange={(e) => setForm({ ...form, counter_code: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                className="mt-1 w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm font-mono tracking-widest"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-semibold text-muted block mb-1.5">Allowed File Formats</label>
            <div className="flex flex-wrap gap-1.5">
              {ALL_EXTENSIONS.map((ext) => {
                const active = (form.allowed_extensions || []).includes(ext)
                return (
                  <button
                    type="button"
                    key={ext}
                    onClick={() => toggleExt(ext)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-mono font-bold ${
                      active ? 'bg-ink text-white border-ink' : 'bg-canvas border-line text-muted'
                    }`}
                  >
                    {ext}
                  </button>
                )
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={handleCleanup}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
          >
            <Shield className="h-3.5 w-3.5" /> Delete Completed Customer Files Now
          </button>
        </section>
      </form>

      {/* Finishing Add-ons CRUD */}
      <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-3">
        <h2 className="text-sm font-extrabold">Finishing Add-ons (Binding, Lamination, Stapling…)</h2>
        <div className="divide-y divide-line">
          {addons.map((a) => (
            <div key={a.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
              <div>
                <span className={`font-bold ${a.is_enabled ? 'text-ink' : 'text-muted line-through'}`}>{a.name}</span>
                <span className="ml-2 text-muted">
                  {form.pricing?.currency_symbol || '₹'}{a.price} ({a.pricing_type === 'per_copy' ? 'per copy' : 'per job'})
                </span>
                {a.description && <p className="text-[11px] text-muted">{a.description}</p>}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleToggleAddon(a)}
                  className="rounded-lg border border-line bg-canvas px-2.5 py-1 font-semibold"
                >
                  {a.is_enabled ? 'Enabled' : 'Hidden'}
                </button>
                <button
                  onClick={() => handleDeleteAddon(a.id)}
                  className="rounded-lg p-1.5 text-muted hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="pt-2 grid sm:grid-cols-4 gap-2">
          <input
            placeholder="Add-on name"
            value={newAddon.name}
            onChange={(e) => setNewAddon({ ...newAddon, name: e.target.value })}
            className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
          />
          <input
            type="number"
            min="0"
            step="1"
            placeholder="Price"
            value={newAddon.price}
            onChange={(e) => setNewAddon({ ...newAddon, price: e.target.value })}
            className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
          />
          <select
            value={newAddon.pricing_type}
            onChange={(e) => setNewAddon({ ...newAddon, pricing_type: e.target.value })}
            className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
          >
            <option value="per_copy">Per Copy</option>
            <option value="per_job">Per Order</option>
          </select>
          <button
            onClick={handleAddAddon}
            className="inline-flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-extrabold btn-accent"
          >
            <Plus className="h-3.5 w-3.5" /> Add Service
          </button>
        </div>
      </section>

      {/* Owner PIN */}
      <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-accent" />
          <h2 className="text-sm font-extrabold">Change Owner PIN</h2>
        </div>
        <form onSubmit={handleChangePin} className="flex flex-wrap gap-2">
          <input
            type="password"
            inputMode="numeric"
            placeholder="Current PIN"
            value={pinForm.current_pin}
            onChange={(e) => setPinForm({ ...pinForm, current_pin: e.target.value })}
            className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
          />
          <input
            type="password"
            inputMode="numeric"
            placeholder="New PIN (4–12 digits)"
            value={pinForm.new_pin}
            onChange={(e) => setPinForm({ ...pinForm, new_pin: e.target.value })}
            className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs"
          />
          <button
            type="submit"
            className="rounded-xl bg-ink px-4 py-2 text-xs font-bold text-white hover:opacity-90"
          >
            Update PIN
          </button>
        </form>
        {pinMsg && <p className="text-xs font-semibold text-accent">{pinMsg}</p>}
      </section>
    </div>
  )
}
