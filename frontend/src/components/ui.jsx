import { forwardRef, useEffect, useState } from 'react'
import { FiCheckCircle, FiInbox } from 'react-icons/fi'

export function Card({ className = '', children }) {
  return (
    <div className={`rounded-3xl border border-sand-line bg-white shadow-card ${className}`}>
      {children}
    </div>
  )
}

export function CardHeader({ title, subtitle, action }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-sand-line/60 px-5 py-4">
      <div className="min-w-0">
        <h3 className="text-base font-bold text-stone-900">{title}</h3>
        {subtitle && <p className="mt-0.5 text-sm text-stone-600">{subtitle}</p>}
      </div>
      {action && <div className="flex min-w-0 max-w-full flex-wrap gap-2">{action}</div>}
    </div>
  )
}

const buttonStyles = {
  primary:
    'bg-brand-700 text-white hover:bg-brand-800 focus:ring-brand-500 shadow-sm',
  secondary:
    'bg-white text-stone-700 border border-stone-300 hover:bg-stone-50 focus:ring-stone-400',
  danger: 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500 shadow-sm',
  ghost: 'bg-transparent text-stone-600 hover:bg-sand focus:ring-stone-400',
  amber: 'bg-amber-500 text-white hover:bg-amber-600 focus:ring-amber-500 shadow-sm',
}

export function Button({ variant = 'primary', size = 'md', className = '', disabled, ...props }) {
  const sizes = {
    sm: 'px-3 py-1.5 text-sm',
    md: 'px-4 py-2.5 text-sm',
    lg: 'px-5 py-3 text-base',
  }
  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-xl font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${buttonStyles[variant]} ${sizes[size]} ${className}`}
      disabled={disabled}
      {...props}
    />
  )
}

const badgeStyles = {
  green: 'bg-success-50 text-success-700 ring-success-600/20',
  amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  stone: 'bg-sand text-stone-600 ring-stone-500/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/20',
}

export function Badge({ color = 'stone', children }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold ring-1 ring-inset ${badgeStyles[color]}`}
    >
      {children}
    </span>
  )
}

export function Label({ children }) {
  return <label className="mb-1.5 block text-sm font-bold text-stone-700">{children}</label>
}

export function Input({ className = '', ...props }) {
  return (
    <input
      className={`w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-500 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20 ${className}`}
      {...props}
    />
  )
}

// Textarea forwards its ref so the chat input can be focused
// programmatically (keeps the mobile keyboard open after sending).
export const Textarea = forwardRef(function Textarea({ className = '', ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={`w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-500 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20 ${className}`}
      {...props}
    />
  )
})

export function Select({ className = '', children, ...props }) {
  return (
    <select
      className={`w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20 ${className}`}
      {...props}
    >
      {children}
    </select>
  )
}

export function Spinner({ className = '' }) {
  return (
    <span
      className={`inline-block h-5 w-5 animate-spin rounded-full border-2 border-stone-300 border-t-brand-700 ${className}`}
    />
  )
}

export function LoadingState({ text = 'جاري التحميل...' }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-stone-600">
      <Spinner />
      <p className="text-sm font-medium">{text}</p>
    </div>
  )
}

export function EmptyState({ title, subtitle, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sand text-stone-500">
        <FiInbox size={26} />
      </div>
      <p className="mt-1 text-base font-bold text-stone-800">{title}</p>
      {subtitle && <p className="max-w-sm text-sm text-stone-600">{subtitle}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}

export function Alert({ type = 'error', children }) {
  const styles = {
    error: 'border-red-200 bg-red-50 text-red-800',
    success: 'border-success-200 bg-success-50 text-success-800',
    info: 'border-sky-200 bg-sky-50 text-sky-800',
    warning: 'border-amber-200 bg-amber-50 text-amber-800',
  }
  return (
    <div className={`rounded-xl border px-4 py-3 text-sm font-medium ${styles[type]}`}>{children}</div>
  )
}

export function PageHeader({ title, subtitle, action }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-stone-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-stone-600">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

export function StatCard({ label, value, sub, icon, accent = 'bg-brand-50 text-brand-700' }) {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-stone-600">{label}</p>
          <p className="mt-1.5 break-words text-2xl font-extrabold tracking-tight text-stone-900 md:text-3xl">{value}</p>
          {sub && <p className="mt-1 text-sm font-medium text-stone-500">{sub}</p>}
        </div>
        <div className={`flex h-11 w-11 items-center justify-center rounded-xl ${accent}`}>
          {icon}
        </div>
      </div>
    </Card>
  )
}

export function Modal({ open, onClose, title, children, wide }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4" onClick={onClose}>
      <div
        className={`w-full ${wide ? 'max-w-2xl' : 'max-w-md'} rounded-3xl bg-white shadow-pop`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-sand-line/60 px-5 py-4">
          <h3 className="text-base font-bold text-stone-900">{title}</h3>
          <button
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-xl leading-none text-stone-500 hover:bg-sand hover:text-stone-700"
            aria-label="إغلاق"
          >
            ×
          </button>
        </div>
        <div className="max-h-[75vh] overflow-y-auto p-5 thin-scroll">{children}</div>
      </div>
    </div>
  )
}

// App-wide toast host (mounted once in App). Listens for 'wassal-toast'
// events from lib/toast.js showToast() and shows a short pill at the
// bottom of the screen — above the mobile bottom nav.
export function ToastHost() {
  const [toast, setToast] = useState(null)

  useEffect(() => {
    let timer = null
    const onToast = (e) => {
      const text = e.detail?.text
      if (!text) return
      setToast({ text, key: Date.now() })
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => setToast(null), 4000)
    }
    window.addEventListener('wassal-toast', onToast)
    return () => {
      window.removeEventListener('wassal-toast', onToast)
      if (timer) clearTimeout(timer)
    }
  }, [])

  if (!toast) return null
  return (
    <div
      key={toast.key}
      className="fixed inset-x-0 bottom-20 z-[60] flex justify-center px-4 md:bottom-6"
      role="status"
    >
      <div className="flex max-w-md items-center gap-2 rounded-full bg-[#0c2a46] px-4 py-2.5 text-sm font-bold text-white shadow-pop">
        <FiCheckCircle size={16} className="shrink-0 text-emerald-300" />
        <span className="min-w-0">{toast.text}</span>
      </div>
    </div>
  )
}
