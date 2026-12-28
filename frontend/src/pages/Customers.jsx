import { useEffect, useMemo, useRef, useState } from 'react'
import { FiCopy, FiDownload, FiMapPin, FiPhone, FiRefreshCw, FiStar, FiUpload } from 'react-icons/fi'
import api, { errorMessage, listOf, payloadOf } from '../lib/api'
import { contactsSyncAvailable, syncContactsNow } from '../lib/contactsSync'
import { formatNumber } from '../lib/format'
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Input,
  Label,
  LoadingState,
  Modal,
  PageHeader,
  Spinner,
} from '../components/ui'

const emptyForm = { name: '', phone: '', username: '', city: '', notes: '', is_vip: false }

// List shows the name on ONE line: first 3 words, then … when longer.
// The full name is in the profile modal (tap the customer).
const shortName = (name) => {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean)
  return words.length > 3 ? `${words.slice(0, 3).join(' ')}…` : words.join(' ')
}

export default function Customers() {
  const [customers, setCustomers] = useState([])
  const [meta, setMeta] = useState(null)
  const [search, setSearch] = useState('')
  const [vipOnly, setVipOnly] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [syncingContacts, setSyncingContacts] = useState(false)
  const [profile, setProfile] = useState(null)
  const fileRef = useRef(null)

  const load = async (page = 1, q = search, vip = vipOnly) => {
    setLoading(true)
    setError('')
    try {
      const res = await api.get('/customers', {
        params: { page, per_page: 25, search: q || undefined, vip: vip ? 1 : undefined },
      })
      const body = res?.data
      setCustomers(listOf(body))
      // Laravel's paginator puts total / current_page / last_page at the top
      // level of the response (there is no `meta` key), so read them from
      // the body itself. Without this the count falls back to the page size
      // (25) and the pager never shows.
      setMeta(body && typeof body.total === 'number' ? {
        total: body.total,
        current_page: body.current_page,
        last_page: body.last_page,
        per_page: body.per_page,
      } : null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load(1, '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onSearch = (e) => {
    e.preventDefault()
    load(1, search)
  }

  const openAdd = () => {
    setEditing(null)
    setForm(emptyForm)
    setModalOpen(true)
  }

  const openEdit = (customer) => {
    setEditing(customer)
    setForm({
      name: customer.name || '',
      phone: customer.phone || '',
      username: customer.username || '',
      city: customer.city || '',
      notes: customer.notes || '',
      is_vip: !!customer.is_vip,
    })
    setModalOpen(true)
  }

  const save = async (e) => {
    e.preventDefault()
    // A customer needs at least one identifier: a phone number, a username,
    // or both. Neither alone is enough.
    if (!form.phone.trim() && !form.username.trim()) {
      setError('لازم تدخل رقم الجوال أو اليوزر — واحد منهم على الأقل.')
      return
    }
    setSaving(true)
    setError('')
    try {
      if (editing) {
        await api.put(`/customers/${editing.id}`, form)
        setNotice('تم تحديث العميل.')
      } else {
        await api.post('/customers', form)
        setNotice('تمت إضافة العميل.')
      }
      setModalOpen(false)
      load(meta?.current_page || 1)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (customer) => {
    if (!window.confirm(`حذف العميل "${customer.name}"؟`)) return
    try {
      await api.delete(`/customers/${customer.id}`)
      setNotice('تم حذف العميل.')
      load(meta?.current_page || 1)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  // Add/remove a customer from the VIP list (العملاء المميزين).
  // Optimistic local update only: the star flips instantly and the list
  // is NOT refetched, so scroll position, search, and page stay put.
  // On API failure the previous list/meta snapshot is restored.
  const toggleVip = async (customer) => {
    const nextVip = !customer.is_vip
    const prevCustomers = customers
    const prevMeta = meta
    setError('')
    if (vipOnly && !nextVip) {
      // In the VIP-only view a removed customer leaves the list.
      setCustomers((rows) => rows.filter((row) => row.id !== customer.id))
      setMeta((m) => (m ? { ...m, total: Math.max(0, m.total - 1) } : m))
    } else {
      setCustomers((rows) => rows.map((row) => (
        row.id === customer.id ? { ...row, is_vip: nextVip } : row
      )))
    }
    try {
      await api.post(`/customers/${customer.id}/vip`, { is_vip: nextVip })
      setNotice(nextVip ? `تمت إضافة ${customer.name} إلى العملاء المميزين.` : `تمت إزالة ${customer.name} من العملاء المميزين.`)
    } catch (err) {
      setCustomers(prevCustomers)
      setMeta(prevMeta)
      setError(errorMessage(err))
    }
  }

  const importFile = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setImporting(true)
    setError('')
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await api.post('/customers/import', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setNotice(payloadOf(res)?.message || 'تم الاستيراد.')
      load(1)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setImporting(false)
      e.target.value = ''
    }
  }

  // Phone-contacts sync (Android app): saved contact names replace the
  // names in the system, and new numbers are added as customers.
  const syncContacts = async () => {
    setSyncingContacts(true)
    setError('')
    try {
      const counts = await syncContactsNow()
      if (counts) {
        setNotice(
          `تمت مزامنة جهات الاتصال: أُضيف ${counts.created} عميل، وحُدّث اسم ${counts.updated}، وتُخطّي ${counts.skipped}.`,
        )
        load(1)
      }
    } catch (err) {
      setError(err?.message || errorMessage(err))
    } finally {
      setSyncingContacts(false)
    }
  }

  const downloadXlsx = async (url, filename) => {
    const res = await api.get(url, { responseType: 'blob' })
    const link = window.URL.createObjectURL(new Blob([res.data]))
    const a = document.createElement('a')
    a.href = link
    a.download = filename
    a.click()
    window.URL.revokeObjectURL(link)
  }

  const exportCustomers = () => downloadXlsx('/customers/export', 'customers.xlsx')

  const exportTemplate = () => downloadXlsx('/customers/export-template', 'customers-template.xlsx')

  const total = useMemo(() => meta?.total ?? customers.length, [meta, customers.length])

  return (
    <div>
      <PageHeader
        title="العملاء"
        subtitle={`${formatNumber(total)} عميل — ملفات إكسل xlsx (الاسم، الجوال، اليوزر، المدينة)`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={exportCustomers}>
              <FiDownload size={16} /> تصدير العملاء
            </Button>
            <Button variant="secondary" onClick={exportTemplate}>
              <FiDownload size={16} /> تصدير قالب فارغ
            </Button>
            <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={importing}>
              {importing ? <Spinner className="h-4 w-4" /> : <><FiUpload size={16} /> استيراد</>}
            </Button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,.ods,.txt" className="hidden" onChange={importFile} />
            {contactsSyncAvailable() ? (
              <Button variant="secondary" onClick={syncContacts} disabled={syncingContacts}>
                {syncingContacts ? <Spinner className="h-4 w-4" /> : <><FiRefreshCw size={16} /> مزامنة جهات الاتصال</>}
              </Button>
            ) : (
              <Button variant="secondary" disabled title="مزامنة جهات الاتصال تعمل من تطبيق الأندرويد فقط">
                <FiRefreshCw size={16} /> مزامنة جهات الاتصال
              </Button>
            )}
            <Button
              variant={vipOnly ? 'primary' : 'secondary'}
              onClick={() => {
                const next = !vipOnly
                setVipOnly(next)
                load(1, search, next)
              }}
            >
              <FiStar size={16} /> {vipOnly ? 'كل العملاء' : 'العملاء المميزين'}
            </Button>
            <Button onClick={openAdd}>+ إضافة عميل</Button>
          </div>
        }
      />
      {!contactsSyncAvailable() && (
        <p className="-mt-3 mb-4 text-sm text-stone-500">
          مزامنة جهات الاتصال من التليفون تعمل من تطبيق الأندرويد فقط — افتح التطبيق ودوس «مزامنة جهات الاتصال» في صفحة العملاء.
        </p>
      )}

      {notice && (
        <div className="mb-4">
          <Alert type="success">{notice}</Alert>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}

      <form onSubmit={onSearch} className="mb-4 flex gap-2">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث بالاسم أو الجوال أو المدينة..."
        />
        <Button type="submit" variant="secondary" className="shrink-0">
          بحث
        </Button>
      </form>

      <Card>
        {loading ? (
          <LoadingState />
        ) : customers.length === 0 ? (
          <EmptyState
            title="لا يوجد عملاء بعد"
            subtitle="أضف أول عميل أو استورد ملف CSV بأسماء وأرقام عملائك."
            action={<Button onClick={openAdd}>+ إضافة عميل</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-stone-100 text-right text-xs text-stone-500">
                  <th className="px-2 py-3 font-bold sm:px-5">مميز</th>
                  <th className="px-2 py-3 font-bold sm:px-5">الاسم</th>
                  <th className="px-2 py-3 font-bold sm:px-5">الجوال</th>
                  <th className="hidden px-5 py-3 font-bold sm:table-cell">اليوزر</th>
                  <th className="hidden px-5 py-3 font-bold md:table-cell">المدينة</th>
                  <th className="px-2 py-3 font-bold sm:px-5">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((customer) => (
                  <tr key={customer.id} onClick={() => setProfile(customer)} className="cursor-pointer border-b border-stone-50 last:border-0 hover:bg-stone-50/60">
                    <td className="px-2 py-3 sm:px-5">
                      <button
                        onClick={(e) => { e.stopPropagation(); toggleVip(customer) }}
                        title={customer.is_vip ? 'إزالة من العملاء المميزين' : 'إضافة إلى العملاء المميزين'}
                        className={customer.is_vip ? 'text-amber-500' : 'text-stone-300 hover:text-amber-500'}
                      >
                        <FiStar size={20} fill={customer.is_vip ? 'currentColor' : 'none'} />
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-2 py-3 font-bold text-stone-900 sm:px-5" title={customer.name}>{shortName(customer.name)}</td>
                    <td className="whitespace-nowrap px-2 py-3 text-xs text-stone-600 sm:px-5 sm:text-sm" dir="ltr">
                      {customer.phone || '—'}
                    </td>
                    <td className="hidden px-5 py-3 text-stone-600 sm:table-cell" dir="ltr">
                      {customer.username ? `@${customer.username}` : '—'}
                    </td>
                    <td className="hidden px-5 py-3 text-stone-600 md:table-cell">{customer.city || '—'}</td>
                    <td className="px-2 py-3 sm:px-5">
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:gap-2">
                        <Button variant="secondary" size="sm" onClick={(e) => { e.stopPropagation(); openEdit(customer) }}>
                          تعديل
                        </Button>
                        <Button variant="danger" size="sm" onClick={(e) => { e.stopPropagation(); remove(customer) }}>
                          حذف
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {meta && meta.last_page > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 px-5 py-3 text-sm text-stone-600">
            <span>
              الصفحة {meta.current_page} من {meta.last_page}
            </span>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" disabled={meta.current_page <= 1} onClick={() => load(meta.current_page - 1)}>
                السابق
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={meta.current_page >= meta.last_page}
                onClick={() => load(meta.current_page + 1)}
              >
                التالي
              </Button>
            </div>
          </div>
        )}
      </Card>


      {/* Customer profile — full name and details. Tap a row to open. */}
      <Modal open={!!profile} onClose={() => setProfile(null)} title="بروفايل العميل">
        {profile && (
          <div className="flex flex-col items-center text-center">
            <p className="max-w-full break-words text-xl font-extrabold leading-relaxed text-stone-900">
              {profile.name}
            </p>
            {profile.username && (
              <p className="mt-0.5 text-sm text-stone-600" dir="ltr">@{profile.username}</p>
            )}
            {profile.is_vip && (
              <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-700">
                <FiStar size={13} fill="currentColor" /> عميل مميز
              </span>
            )}
            <div className="mt-5 w-full space-y-2 text-right">
              {profile.phone ? (
                <div className="flex items-center gap-2 rounded-2xl bg-sand/70 px-4 py-3">
                  <FiPhone size={17} className="shrink-0 text-brand-700" />
                  <span className="min-w-0 flex-1 truncate font-bold text-stone-900" dir="ltr">{profile.phone}</span>
                  <button
                    type="button"
                    onClick={() => { navigator.clipboard?.writeText(profile.phone); setNotice('تم نسخ الرقم.') }}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-sm font-bold text-brand-700 ring-1 ring-stone-200 hover:bg-brand-50"
                  >
                    <FiCopy size={15} /> نسخ الرقم
                  </button>
                  <a href={`tel:${profile.phone}`} className="shrink-0 rounded-lg bg-white p-2 text-brand-700 ring-1 ring-stone-200 hover:bg-brand-50" aria-label="اتصال بالعميل" title="اتصال">
                    <FiPhone size={15} />
                  </a>
                </div>
              ) : (
                <p className="rounded-2xl bg-sand/70 px-4 py-3 text-sm text-stone-600">العميل ده بيكلمنا باليوزر ومخفي رقمه.</p>
              )}
              {profile.city && (
                <div className="flex items-center gap-2 rounded-2xl bg-sand/70 px-4 py-3">
                  <FiMapPin size={17} className="shrink-0 text-brand-700" />
                  <span className="font-bold text-stone-900">{profile.city}</span>
                </div>
              )}
              {profile.notes && (
                <div className="rounded-2xl bg-sand/70 px-4 py-3 text-sm text-stone-700">{profile.notes}</div>
              )}
            </div>
            <Button variant="secondary" className="mt-5 w-full" onClick={() => { setProfile(null); openEdit(profile) }}>
              تعديل بيانات العميل
            </Button>
          </div>
        )}
      </Modal>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? 'تعديل العميل' : 'إضافة عميل'}>
        <form onSubmit={save} className="space-y-4">
          <div>
            <Label>الاسم</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div>
            <Label>الجوال</Label>
            <Input
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              dir="ltr"
              placeholder="+9665xxxxxxxx"
            />
          </div>
          <div>
            <Label>اليوزر</Label>
            <Input
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              dir="ltr"
              placeholder="@username"
            />
            <p className="mt-1 text-xs text-stone-500">يوزر واتساب بتاع العميل (بيبدأ بـ @) — السيستم بيجيبه من واتساب نفسه لما العميل يبعت. لازم تدخل الجوال أو اليوزر — أو الاتنين.</p>
          </div>
          <div>
            <Label>المدينة</Label>
            <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
          </div>
          <div>
            <Label>ملاحظات</Label>
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-stone-700">
            <input
              type="checkbox"
              checked={form.is_vip}
              onChange={(e) => setForm({ ...form, is_vip: e.target.checked })}
              className="h-4 w-4 accent-amber-500"
            />
            <FiStar size={16} className="text-amber-500" /> عميل مميز
          </label>
          <Button type="submit" disabled={saving} className="w-full">
            {saving ? 'جاري الحفظ...' : 'حفظ'}
          </Button>
        </form>
      </Modal>
    </div>
  )
}
