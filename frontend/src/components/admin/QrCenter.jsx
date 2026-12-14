import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Download, ExternalLink, Globe, Printer, Save } from 'lucide-react'
import { apiFetch, getAdminToken } from '../../api.js'
import QrCode from '../QrCode.jsx'

export default function QrCenter({ settings, onBaseUrlSaved }) {
  const [info, setInfo] = useState(null)
  const [customUrl, setCustomUrl] = useState('')
  const [copiedKey, setCopiedKey] = useState('')
  const [saving, setSaving] = useState(false)

  const loadInfo = useCallback(async () => {
    const res = await apiFetch('/api/admin/qr/info', {}, true)
    setInfo(res)
    setCustomUrl(res.custom_base_url || '')
  }, [])

  useEffect(() => {
    loadInfo().catch(() => {})
  }, [loadInfo])

  const copyText = (key, text) => {
    navigator.clipboard?.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(''), 1800)
  }

  const saveBaseUrl = async () => {
    setSaving(true)
    try {
      const updated = await apiFetch(
        '/api/admin/settings',
        { method: 'PUT', body: JSON.stringify({ base_url: customUrl.trim() }) },
        true,
      )
      onBaseUrlSaved?.(updated)
      await loadInfo()
    } catch (err) {
      alert(err.message)
    } finally {
      setSaving(false)
    }
  }

  const token = getAdminToken()

  if (!info) {
    return <p className="text-sm text-muted">Loading QR codes…</p>
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black tracking-tight">QR Codes &amp; Printable Posters</h1>
        <p className="text-xs text-muted">
          Print and stick the Main Shop QR at your counter, or put individual Machine QRs right on each Xerox machine.
        </p>
      </div>

      {/* Base URL config */}
      <section className="rounded-3xl border border-line bg-surface p-5 shadow-card space-y-3">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-accent" />
          <h2 className="text-sm font-extrabold">QR Target Address (Wi-Fi LAN or Public HTTPS)</h2>
        </div>
        <p className="text-xs text-muted">
          Auto-detected LAN IP on this PC: <code className="font-mono font-bold text-ink">{info.default_base_url}</code>.
          Phones on your shop Wi-Fi can scan it directly. Want customers on 4G/5G to upload without joining Wi-Fi?
          Paste a Cloudflare Tunnel / ngrok / domain URL below.
        </p>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            placeholder={`Leave empty to use ${info.default_base_url}`}
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            className="flex-1 min-w-[240px] rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-sm font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
          />
          <button
            onClick={saveBaseUrl}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-extrabold btn-accent"
          >
            <Save className="h-3.5 w-3.5" /> {saving ? 'Saving…' : 'Update QR Links'}
          </button>
        </div>
      </section>

      {/* Main Shop QR Poster */}
      <section className="rounded-3xl border border-line bg-surface p-6 shadow-card flex flex-col sm:flex-row items-center gap-6">
        <div className="p-3 rounded-2xl border border-line bg-white shadow-sm shrink-0">
          <QrCode value={info.shop_url} size={184} dark={settings?.accent_color || '#141413'} />
        </div>
        <div className="flex-1 space-y-2.5 text-center sm:text-left">
          <span className="inline-block rounded-full bg-accent-soft text-accent px-3 py-0.5 text-[11px] font-bold">
            Counter Main QR
          </span>
          <h3 className="text-xl font-black">{settings?.shop_name || 'SmartPrint'} — All Machines</h3>
          <p className="text-xs text-muted">
            Customers scan this QR, pick any available machine, upload files, and hit Send. Zero login required.
          </p>
          <p className="font-mono text-xs bg-canvas border border-line rounded-xl px-3 py-2 break-all">
            {info.shop_url}
          </p>
          <div className="flex flex-wrap justify-center sm:justify-start gap-2 pt-1">
            <a
              href={`/api/admin/qr/poster?token=${encodeURIComponent(token)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold btn-accent"
            >
              <Download className="h-3.5 w-3.5" /> Download A4 Poster PDF
            </a>
            <button
              onClick={() => copyText('shop', info.shop_url)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-canvas px-3.5 py-2 text-xs font-bold hover:bg-stone-200/70"
            >
              {copiedKey === 'shop' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey === 'shop' ? 'Copied!' : 'Copy Link'}
            </button>
            <a
              href={info.shop_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-canvas px-3.5 py-2 text-xs font-bold hover:bg-stone-200/70"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open
            </a>
          </div>
        </div>
      </section>

      {/* Individual Machine QRs */}
      <section className="space-y-3">
        <h2 className="text-sm font-extrabold">Machine-Specific QR Codes (Stick on Each Machine)</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {(info.machines || []).map((m) => (
            <div key={m.id} className="rounded-2xl border border-line bg-surface p-5 shadow-card flex flex-col items-center text-center gap-3">
              <div className="flex items-center gap-1.5 text-sm font-black">
                <Printer className="h-4 w-4" style={{ color: m.accent_color || '#1D4ED8' }} />
                {m.name}
              </div>
              <div className="p-2 rounded-xl border border-line bg-white">
                <QrCode value={m.url} size={140} />
              </div>
              <p className="font-mono text-[10px] text-muted break-all">{m.url}</p>
              <div className="flex w-full gap-2 mt-auto">
                <a
                  href={`/api/admin/qr/poster?machine_id=${m.id}&token=${encodeURIComponent(token)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-bold btn-accent"
                >
                  <Download className="h-3.5 w-3.5" /> Poster PDF
                </a>
                <button
                  onClick={() => copyText(`m-${m.id}`, m.url)}
                  className="rounded-xl border border-line bg-canvas px-3 py-2 text-xs font-bold hover:bg-stone-200/70"
                >
                  {copiedKey === `m-${m.id}` ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
