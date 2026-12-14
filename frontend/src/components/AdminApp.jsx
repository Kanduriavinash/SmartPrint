import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BarChart3,
  ExternalLink,
  Inbox,
  KeyRound,
  Lock,
  LogOut,
  Printer,
  QrCode,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  apiFetch,
  applyAccentTheme,
  buildWsUrl,
  getAdminToken,
  playChime,
  setAdminToken,
} from '../api.js'
import LiveQueue from './admin/LiveQueue.jsx'
import MachinesManager from './admin/MachinesManager.jsx'
import QrCenter from './admin/QrCenter.jsx'
import EarningsView from './admin/EarningsView.jsx'
import ShopCustomizer from './admin/ShopCustomizer.jsx'

const NAV_ITEMS = [
  { id: 'queue', label: 'Live Queue', icon: Inbox },
  { id: 'machines', label: 'Printers & Machines', icon: Printer },
  { id: 'qr', label: 'QR & Posters', icon: QrCode },
  { id: 'earnings', label: 'Earnings', icon: BarChart3 },
  { id: 'settings', label: 'Shop Customizer', icon: SlidersHorizontal },
]

export default function AdminApp({ navigate }) {
  const [authState, setAuthState] = useState('checking') // checking | locked | ok
  const [pin, setPin] = useState('')
  const [loginError, setLoginError] = useState('')
  const [defaultPinActive, setDefaultPinActive] = useState(false)

  const [tab, setTab] = useState('queue')
  const [settings, setSettings] = useState(null)
  const [jobs, setJobs] = useState([])
  const [jobCounts, setJobCounts] = useState({})
  const [machines, setMachines] = useState([])
  const [statusFilter, setStatusFilter] = useState('active')
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [wsLive, setWsLive] = useState(false)
  const soundRef = useRef(true)

  useEffect(() => {
    soundRef.current = soundEnabled
  }, [soundEnabled])

  const loadAll = useCallback(async (filter = statusFilter) => {
    try {
      const [s, m, j] = await Promise.all([
        apiFetch('/api/admin/settings', {}, true),
        apiFetch('/api/admin/machines', {}, true),
        apiFetch(`/api/admin/jobs?status=${encodeURIComponent(filter)}`, {}, true),
      ])
      setSettings(s)
      applyAccentTheme(s.accent_color)
      setSoundEnabled(Boolean(s.sound_alert_enabled))
      setMachines(m.machines || [])
      setJobs(j.jobs || [])
      setJobCounts(j.counts || {})
      if (s.shop_name) document.title = `${s.shop_name} — Owner Dashboard`
    } catch (err) {
      if (err.status === 401) {
        setAdminToken('')
        setAuthState('locked')
      }
    }
  }, [statusFilter])

  const refreshJobs = useCallback(async (filter = statusFilter) => {
    try {
      const j = await apiFetch(`/api/admin/jobs?status=${encodeURIComponent(filter)}`, {}, true)
      setJobs(j.jobs || [])
      setJobCounts(j.counts || {})
    } catch {
      // ignore transient error
    }
  }, [statusFilter])

  const refreshMachines = useCallback(async () => {
    try {
      const m = await apiFetch('/api/admin/machines', {}, true)
      setMachines(m.machines || [])
    } catch {
      // ignore
    }
  }, [])

  // Check session on mount
  useEffect(() => {
    const tok = getAdminToken()
    if (!tok) {
      setAuthState('locked')
      return
    }
    apiFetch('/api/admin/me', {}, true)
      .then((res) => {
        setDefaultPinActive(Boolean(res.default_pin_active))
        setAuthState('ok')
      })
      .catch(() => {
        setAdminToken('')
        setAuthState('locked')
      })
  }, [])

  useEffect(() => {
    if (authState === 'ok') {
      loadAll(statusFilter)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authState])

  useEffect(() => {
    if (authState === 'ok') {
      refreshJobs(statusFilter)
    }
  }, [authState, statusFilter, refreshJobs])

  // Real-time WebSocket for Owner Dashboard
  useEffect(() => {
    if (authState !== 'ok') return
    const tok = getAdminToken()
    if (!tok) return
    let ws = null
    let closed = false

    const connect = () => {
      try {
        ws = new WebSocket(buildWsUrl(`/ws/admin?token=${encodeURIComponent(tok)}`))
        ws.onopen = () => setWsLive(true)
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data)
            if (msg.event === 'job_created') {
              if (soundRef.current) playChime('new')
              refreshJobs()
              refreshMachines()
            } else if (msg.event === 'payment_reported') {
              if (soundRef.current) playChime('payment')
              refreshJobs()
            } else if (msg.event === 'job_updated') {
              refreshJobs()
              refreshMachines()
            } else if (msg.event === 'machines_updated') {
              refreshMachines()
            } else if (msg.event === 'settings_updated') {
              apiFetch('/api/admin/settings', {}, true)
                .then((s) => {
                  setSettings(s)
                  applyAccentTheme(s.accent_color)
                })
                .catch(() => {})
            }
          } catch {
            // ignore
          }
        }
        ws.onclose = () => {
          setWsLive(false)
          if (!closed) {
            setTimeout(() => {
              if (!closed) connect()
            }, 3000)
          }
        }
      } catch {
        setWsLive(false)
      }
    }

    connect()
    return () => {
      closed = true
      if (ws) ws.close()
    }
  }, [authState, refreshJobs, refreshMachines])

  const handleLogin = async (e) => {
    e.preventDefault()
    setLoginError('')
    try {
      const res = await apiFetch('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ pin }),
      })
      setAdminToken(res.token)
      setDefaultPinActive(Boolean(res.default_pin_active))
      setPin('')
      setAuthState('ok')
    } catch (err) {
      setLoginError(err.message || 'Invalid PIN')
    }
  }

  const handleLogout = async () => {
    try {
      await apiFetch('/api/admin/logout', { method: 'POST' }, true)
    } catch {
      // ignore
    }
    setAdminToken('')
    setAuthState('locked')
  }

  if (authState === 'checking') {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center text-sm text-muted">
        Opening dashboard…
      </div>
    )
  }

  if (authState === 'locked') {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center px-4">
        <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-7 shadow-elevated">
          <div className="mx-auto mb-4 h-12 w-12 rounded-2xl btn-accent flex items-center justify-center">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-center text-xl font-black">Owner Dashboard</h1>
          <p className="text-center text-xs text-muted mt-1">
            Enter your shop PIN to manage printers, queue, QR codes &amp; earnings.
          </p>

          <form onSubmit={handleLogin} className="mt-5 space-y-3">
            <div className="relative">
              <KeyRound className="h-4 w-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                inputMode="numeric"
                autoFocus
                placeholder="PIN (default: 1234)"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="w-full rounded-xl border border-line bg-canvas pl-10 pr-4 py-3 text-center font-mono text-base tracking-wider placeholder:tracking-normal placeholder:font-sans focus:bg-white focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>
            {loginError && <p className="text-xs text-rose-600 font-semibold text-center">{loginError}</p>}
            <button type="submit" className="w-full rounded-xl py-3 text-sm font-extrabold btn-accent">
              Unlock Dashboard
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-line text-center">
            <button
              onClick={() => navigate('/')}
              className="text-xs font-semibold text-muted hover:text-ink"
            >
              ← Back to Customer Upload Page
            </button>
          </div>
        </div>
      </div>
    )
  }

  const pendingBadge = (jobCounts.pending || 0) + (jobCounts.failed || 0)

  return (
    <div className="min-h-screen bg-canvas flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="lg:w-64 lg:min-h-screen shrink-0 border-b lg:border-b-0 lg:border-r border-line bg-surface flex flex-col">
        <div className="px-5 py-4 flex items-center justify-between lg:block border-b border-line">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl btn-accent flex items-center justify-center shrink-0">
              <Printer className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-black truncate">{settings?.shop_name || 'SmartPrint'}</p>
              <p className="text-[11px] flex items-center gap-1.5 text-muted">
                <span className={`h-1.5 w-1.5 rounded-full ${wsLive ? 'bg-emerald-500' : 'bg-stone-400'}`} />
                {wsLive ? 'Live Connected' : 'Reconnecting…'}
              </p>
            </div>
          </div>
        </div>

        <nav className="flex lg:flex-col gap-1 overflow-x-auto px-3 py-2.5 lg:py-4 flex-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-bold whitespace-nowrap transition ${
                  active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-canvas hover:text-ink'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'queue' && pendingBadge > 0 && (
                  <span className="rounded-full bg-amber-500 text-white px-2 py-0.5 text-[10px] font-black">
                    {pendingBadge}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        <div className="hidden lg:flex flex-col gap-1.5 p-3 border-t border-line">
          <button
            onClick={() => {
              const next = !soundEnabled
              setSoundEnabled(next)
              if (next) playChime('new')
            }}
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-muted hover:bg-canvas hover:text-ink"
          >
            {soundEnabled ? <Volume2 className="h-4 w-4 text-emerald-600" /> : <VolumeX className="h-4 w-4" />}
            Alert Chime: {soundEnabled ? 'On' : 'Muted'}
          </button>
          <button
            onClick={() => window.open('/', '_blank')}
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-muted hover:bg-canvas hover:text-ink"
          >
            <ExternalLink className="h-4 w-4" /> Open Customer Page
          </button>
          <button
            onClick={handleLogout}
            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50"
          >
            <LogOut className="h-4 w-4" /> Lock Dashboard
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 max-w-6xl w-full mx-auto">
        {defaultPinActive && (
          <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span>
              <strong>Security reminder:</strong> You are still using the default owner PIN (<code>1234</code>).
            </span>
            <button
              onClick={() => setTab('settings')}
              className="font-bold underline hover:text-amber-700"
            >
              Change PIN in Customizer →
            </button>
          </div>
        )}

        {tab === 'queue' && (
          <LiveQueue
            jobs={jobs}
            counts={jobCounts}
            machines={machines}
            settings={settings}
            onSettingsUpdated={(updated) => setSettings(updated)}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            onRefresh={() => refreshJobs(statusFilter)}
            currency={settings?.pricing?.currency_symbol || '₹'}
          />
        )}

        {tab === 'machines' && (
          <MachinesManager
            machines={machines}
            onChanged={() => {
              refreshMachines()
              refreshJobs()
            }}
          />
        )}

        {tab === 'qr' && (
          <QrCenter
            settings={settings}
            onBaseUrlSaved={(updated) => setSettings(updated)}
          />
        )}

        {tab === 'earnings' && <EarningsView />}

        {tab === 'settings' && (
          <ShopCustomizer
            settings={settings}
            onSaved={(updated) => {
              setSettings(updated)
              applyAccentTheme(updated.accent_color)
              setSoundEnabled(Boolean(updated.sound_alert_enabled))
            }}
            onPinChanged={() => setDefaultPinActive(false)}
          />
        )}
      </main>
    </div>
  )
}
