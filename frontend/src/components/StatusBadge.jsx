const JOB_META = {
  pending: { label: 'Waiting Approval', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  approved: { label: 'Approved', cls: 'bg-blue-50 text-blue-800 border-blue-200' },
  printing: { label: 'Printing…', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
  printed: { label: 'Ready to Collect', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  collected: { label: 'Collected', cls: 'bg-stone-100 text-stone-700 border-stone-200' },
  held: { label: 'On Hold', cls: 'bg-purple-50 text-purple-800 border-purple-200' },
  rejected: { label: 'Rejected', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  failed: { label: 'Print Error', cls: 'bg-red-50 text-red-800 border-red-200' },
  cancelled: { label: 'Cancelled', cls: 'bg-stone-100 text-stone-600 border-stone-200' },
}

const PAY_META = {
  unpaid: { label: 'Unpaid', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  reported_paid: { label: 'UPI Claimed — Verify', cls: 'bg-sky-50 text-sky-800 border-sky-300' },
  paid: { label: 'Paid', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  refunded: { label: 'Refunded', cls: 'bg-stone-100 text-stone-600 border-stone-200' },
}

const MACHINE_META = {
  online: { label: 'Ready', dot: 'bg-emerald-500', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  busy: { label: 'Busy', dot: 'bg-amber-500', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  maintenance: { label: 'Maintenance', dot: 'bg-purple-500', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  offline: { label: 'Offline', dot: 'bg-rose-500', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
}

export function JobStatusBadge({ status }) {
  const m = JOB_META[status] || { label: status, cls: 'bg-stone-100 text-stone-700 border-stone-200' }
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${m.cls}`}>
      {status === 'printing' && <span className="h-1.5 w-1.5 rounded-full bg-indigo-600 animate-pulse" />}
      {status === 'pending' && <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />}
      {m.label}
    </span>
  )
}

export function PaymentBadge({ status, method }) {
  const m = PAY_META[status] || PAY_META.unpaid
  const suffix = status === 'paid' && method ? ` • ${method.toUpperCase()}` : ''
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${m.cls}`}>
      {m.label}
      {suffix}
    </span>
  )
}

export function MachineStatusBadge({ status }) {
  const m = MACHINE_META[status] || MACHINE_META.offline
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${m.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
      {m.label}
    </span>
  )
}
