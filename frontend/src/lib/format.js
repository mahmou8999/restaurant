export const formatNumber = (value) =>
  new Intl.NumberFormat('ar-EG').format(Number(value) || 0)

export const formatMoney = (value) =>
  `${new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Number(value) || 0)} ريال`

export const formatDate = (value) => {
  if (!value) return '—'
  return new Date(value).toLocaleString('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export const formatTime = (value) => {
  if (!value) return ''
  return new Date(value).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })
}

/** Friendly labels for template variables, by Meta template name. */
export const TEMPLATE_VARIABLE_LABELS = {
  order_confirmation_ar: ['اسم العميل', 'رقم الطلب'],
  order_ready_ar: ['اسم العميل', 'رقم الطلب'],
  booking_reminder_ar: ['اسم العميل', 'اليوم', 'الساعة'],
  daily_offer_ar: ['اسم الشركة (مثال: التنمية)', 'السعر (ريال)'],
  welcome_new_ar: ['اسم العميل'],
  welcome_back_ar: ['اسم العميل'],
}

/** Cost preview by template category (SAR/delivered + 15% VAT). */
export const TEMPLATE_RATES = { marketing: 0.2159, utility: 0.0401, authentication: 0.0401 }
export const costPreview = (count, category = 'utility') => {
  const rate = TEMPLATE_RATES[String(category).toLowerCase()] ?? TEMPLATE_RATES.utility
  const subtotal = Math.round(count * rate * 100) / 100
  const total = Math.round(subtotal * 1.15 * 100) / 100
  return { count, rate, subtotal, vat: Math.round((total - subtotal) * 100) / 100, total }
}

export const highlightVariables = (body) =>
  body.replace(/\{\{(\d+)\}\}/g, '<span class="inline-block rounded-md bg-amber-100 px-1.5 py-0.5 text-amber-800 font-bold text-xs" dir="ltr">{{$1}}</span>')
