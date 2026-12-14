import { useEffect, useState } from 'react'
import { Download, FileSpreadsheet, IndianRupee, Layers, Printer, TrendingUp } from 'lucide-react'
import { apiFetch, formatMoney, getAdminToken } from '../../api.js'

export default function EarningsView() {
  const [data, setData] = useState(null)
  const [days, setDays] = useState(30)

  useEffect(() => {
    apiFetch(`/api/admin/analytics?days=${days}`, {}, true)
      .then(setData)
      .catch(() => {})
  }, [days])

  if (!data) {
    return <p className="text-sm text-muted">Loading earnings ledger…</p>
  }

  const cur = data.currency_symbol || '₹'
  const maxDaily = Math.max(1, ...(data.daily || []).map((d) => Number(d.revenue || 0)))
  const totalSplit = Math.max(1, (data.payment_split?.cash || 0) + (data.payment_split?.upi || 0))
  const totalColor = Math.max(1, (data.color_split?.bw_sheets || 0) + (data.color_split?.color_sheets || 0))
  const token = getAdminToken()

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black tracking-tight">Earnings &amp; Analytics</h1>
          <p className="text-xs text-muted">Real-time Cash &amp; UPI revenue ledger, sheets printed, and machine usage.</p>
        </div>
        <div className="flex gap-2">
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded-xl border border-line bg-surface px-3 py-2 text-xs font-bold"
          >
            <option value={7}>Last 7 Days</option>
            <option value={30}>Last 30 Days</option>
            <option value={90}>Last 90 Days</option>
          </select>
          <a
            href={`/api/admin/analytics/export-csv?token=${encodeURIComponent(token)}`}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold btn-accent"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </a>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Today's Paid", val: formatMoney(data.today.revenue_paid, cur), sub: `${data.today.jobs} orders • ${data.today.sheets} sheets`, icon: IndianRupee },
          { label: 'Last 7 Days', val: formatMoney(data.week.revenue_paid, cur), sub: `${data.week.jobs} orders • ${data.week.sheets} sheets`, icon: TrendingUp },
          { label: `Last ${days} Days`, val: formatMoney(data.period.revenue_paid, cur), sub: `Pending: ${formatMoney(data.period.revenue_pending, cur)}`, icon: Layers },
          { label: 'All-Time Paid', val: formatMoney(data.all_time.revenue_paid, cur), sub: `${data.all_time.sheets} total sheets`, icon: FileSpreadsheet },
        ].map((card) => {
          const Icon = card.icon
          return (
            <div key={card.label} className="rounded-2xl border border-line bg-surface p-4 shadow-card">
              <div className="flex items-center justify-between text-xs font-semibold text-muted">
                <span>{card.label}</span>
                <Icon className="h-4 w-4 text-accent" />
              </div>
              <p className="mt-2 text-2xl font-black tracking-tight">{card.val}</p>
              <p className="mt-0.5 text-[11px] text-muted">{card.sub}</p>
            </div>
          )
        })}
      </div>

      {/* Daily bar chart */}
      <section className="rounded-3xl border border-line bg-surface p-5 shadow-card">
        <h2 className="text-sm font-extrabold mb-4">Daily Collected Revenue (Last {data.daily.length} Days)</h2>
        <div className="flex items-end gap-2 h-44 pt-4">
          {data.daily.map((d) => {
            const pct = Math.max(4, Math.round((Number(d.revenue || 0) / maxDaily) * 100))
            return (
              <div key={d.date} className="flex-1 flex flex-col items-center gap-1.5 group">
                <span className="text-[9px] font-bold text-ink opacity-0 group-hover:opacity-100 transition whitespace-nowrap">
                  {formatMoney(d.revenue, cur)}
                </span>
                <div className="w-full flex items-end justify-center h-32">
                  <div
                    title={`${d.label}: ${formatMoney(d.revenue, cur)} (${d.jobs} jobs)`}
                    className="w-full max-w-[34px] rounded-t-lg transition-all"
                    style={{
                      height: `${Number(d.revenue) > 0 ? pct : 3}%`,
                      backgroundColor: Number(d.revenue) > 0 ? 'var(--accent)' : '#E5E5DF',
                    }}
                  />
                </div>
                <span className="text-[10px] text-muted font-medium whitespace-nowrap">{d.label.split(' ')[0]}</span>
              </div>
            )
          })}
        </div>
      </section>

      {/* Split Cards */}
      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-card space-y-3">
          <h3 className="text-sm font-extrabold">Payment Split ({days}d Paid)</h3>
          <div className="flex h-3 overflow-hidden rounded-full bg-canvas">
            <div
              className="bg-emerald-500"
              style={{ width: `${Math.round(((data.payment_split?.cash || 0) / totalSplit) * 100)}%` }}
            />
            <div
              className="bg-accent"
              style={{ width: `${Math.round(((data.payment_split?.upi || 0) / totalSplit) * 100)}%` }}
            />
          </div>
          <div className="flex justify-between text-xs font-bold">
            <span className="text-emerald-700">Cash: {formatMoney(data.payment_split?.cash || 0, cur)}</span>
            <span className="text-accent">UPI: {formatMoney(data.payment_split?.upi || 0, cur)}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-card space-y-3">
          <h3 className="text-sm font-extrabold">Sheet Breakdown ({days}d)</h3>
          <div className="flex h-3 overflow-hidden rounded-full bg-canvas">
            <div
              className="bg-ink"
              style={{ width: `${Math.round(((data.color_split?.bw_sheets || 0) / totalColor) * 100)}%` }}
            />
            <div
              className="bg-sky-500"
              style={{ width: `${Math.round(((data.color_split?.color_sheets || 0) / totalColor) * 100)}%` }}
            />
          </div>
          <div className="flex justify-between text-xs font-bold">
            <span>B&amp;W: {data.color_split?.bw_sheets || 0} sheets</span>
            <span className="text-sky-700">Color: {data.color_split?.color_sheets || 0} sheets</span>
          </div>
        </div>
      </div>

      {/* By machine table */}
      <section className="rounded-3xl border border-line bg-surface p-5 shadow-card">
        <div className="flex items-center gap-2 mb-3">
          <Printer className="h-4 w-4 text-accent" />
          <h3 className="text-sm font-extrabold">Usage by Machine ({days}d)</h3>
        </div>
        {(data.by_machine || []).length === 0 ? (
          <p className="text-xs text-muted py-4">No orders yet in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-line text-left text-muted">
                  <th className="py-2 font-semibold">Machine</th>
                  <th className="py-2 font-semibold text-right">Orders</th>
                  <th className="py-2 font-semibold text-right">Sheets</th>
                  <th className="py-2 font-semibold text-right">Paid Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.by_machine.map((m) => (
                  <tr key={m.name}>
                    <td className="py-2.5 font-bold">{m.name}</td>
                    <td className="py-2.5 text-right">{m.jobs}</td>
                    <td className="py-2.5 text-right">{m.sheets}</td>
                    <td className="py-2.5 text-right font-extrabold">{formatMoney(m.revenue, cur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
