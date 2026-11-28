import { useEffect, useState } from 'react'
import { FiRefreshCw, FiSend } from 'react-icons/fi'
import api, { errorMessage, listOf, payloadOf } from '../lib/api'
import { highlightVariables } from '../lib/format'
import { Alert, Badge, Button, Card, EmptyState, Input, Label, LoadingState, PageHeader } from '../components/ui'

const STATUS_META = {
  draft: { label: 'مسودة', color: 'stone' },
  pending: { label: 'في انتظار الموافقة', color: 'amber' },
  approved: { label: 'معتمد', color: 'green' },
  rejected: { label: 'مرفوض', color: 'red' },
}

const META_NAME_PATTERN = /^[a-z0-9_]+$/

export default function Templates() {
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState(null)

  // Create form
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [metaName, setMetaName] = useState('')
  const [body, setBody] = useState('')
  const [formError, setFormError] = useState('')
  const [creating, setCreating] = useState(false)

  const load = () => {
    api
      .get('/templates')
      .then((res) => setTemplates(listOf(payloadOf(res))))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  const refresh = (updated) => {
    setTemplates((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)))
  }

  const createTemplate = async (e) => {
    e.preventDefault()
    setFormError('')
    if (!name.trim() || !metaName.trim() || !body.trim()) {
      setFormError('املأ كل الحقول.')
      return
    }
    if (!META_NAME_PATTERN.test(metaName.trim())) {
      setFormError('اسم قالب Meta يجب أن يحتوي أحرفاً إنجليزية صغيرة وأرقاماً وشرطة سفلية فقط (بدون مسافات).')
      return
    }
    setCreating(true)
    try {
      const res = await api.post('/templates', {
        name: name.trim(),
        meta_template_name: metaName.trim(),
        body: body.trim(),
        language: 'ar',
        category: 'utility',
      })
      const created = payloadOf(res)
      setTemplates((prev) => [created, ...prev])
      setName('')
      setMetaName('')
      setBody('')
      setShowForm(false)
      setNotice(`تم إرسال القالب «${created.name}» إلى Meta وهو الآن في انتظار الموافقة.`)
    } catch (err) {
      setFormError(errorMessage(err))
    } finally {
      setCreating(false)
    }
  }

  const submitTemplate = async (template) => {
    setError('')
    setNotice('')
    setBusyId(`submit-${template.id}`)
    try {
      const res = await api.post(`/templates/${template.id}/submit`)
      refresh(payloadOf(res))
      setNotice(`تم إرسال القالب «${template.name}» إلى Meta وهو الآن في انتظار الموافقة.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  const syncTemplate = async (template) => {
    setError('')
    setNotice('')
    setBusyId(`sync-${template.id}`)
    try {
      const res = await api.post(`/templates/${template.id}/sync`)
      const updated = payloadOf(res)
      refresh(updated)
      const label = STATUS_META[updated.status]?.label || updated.status
      setNotice(`حالة القالب «${template.name}» الآن: ${label}.`)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  if (loading) return <LoadingState />

  return (
    <div>
      <PageHeader
        title="القوالب الخدمية"
        subtitle="أنشئ قالباً خدمياً من هنا — يُرسل إلى Meta للاعتماد، ويظهر «في انتظار الموافقة» ولا يمكن استخدامه للإرسال إلا بعد اعتماده."
        action={
          <Button onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'إغلاق النموذج' : 'إضافة قالب جديد'}
          </Button>
        }
      />
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Alert type="success">{notice}</Alert>
        </div>
      )}

      {showForm && (
        <Card className="mb-6 p-5">
          <h3 className="text-base font-bold text-stone-900">قالب خدمي جديد</h3>
          <p className="mt-1 text-sm text-stone-600">
            بعد الحفظ يُرسل القالب تلقائياً إلى Meta للاعتماد. استخدم المتغيرات {'{{1}}'} {'{{2}}'} ... داخل النص.
          </p>
          <form onSubmit={createTemplate} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label>اسم القالب (للعرض)</Label>
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="مثال: عرض اليوم والسعر" />
              </div>
              <div>
                <Label>اسم قالب Meta (إنجليزي صغير، بدون مسافات)</Label>
                <Input
                  dir="ltr"
                  value={metaName}
                  onChange={(e) => setMetaName(e.target.value.trim().toLowerCase())}
                  placeholder="daily_offer_ar"
                />
              </div>
            </div>
            <div>
              <Label>نص القالب (بالعربية)</Label>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={3}
                dir="rtl"
                placeholder="عرض اليوم: {{1}} — السعر {{2}} ريال. للطلب تواصل معنا."
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
              />
              <p className="mt-1 text-sm text-stone-500">
                الفئة: خدمية (Utility) — اللغة: العربية. لا يمكن إنشاء قوالب تسويقية من هذا النظام.
              </p>
            </div>
            {formError && <Alert>{formError}</Alert>}
            <Button type="submit" disabled={creating} className="w-full sm:w-auto">
              {creating ? 'جاري الإرسال إلى Meta...' : 'حفظ وإرسال إلى Meta للاعتماد'}
            </Button>
          </form>
        </Card>
      )}

      {templates.length === 0 ? (
        <Card>
          <EmptyState title="لا توجد قوالب" subtitle="أضف أول قالب خدمي من النموذج أعلاه." />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {templates.map((template) => {
            const status = STATUS_META[template.status] || { label: template.status, color: 'stone' }
            const usable = template.status === 'approved'
            return (
              <Card key={template.id} className="flex flex-col p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="break-words text-lg font-bold text-stone-900">{template.name}</h3>
                    <p className="mt-0.5 break-all text-sm text-stone-500" dir="ltr">
                      {template.meta_template_name}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Badge color="blue">{template.category === 'utility' ? 'خدمية' : template.category}</Badge>
                    <Badge color={status.color}>{status.label}</Badge>
                  </div>
                </div>

                <div className="mt-4 flex-1 rounded-2xl bg-sand/70 px-4 py-3 text-sm leading-relaxed text-stone-700">
                  <span dangerouslySetInnerHTML={{ __html: highlightVariables(template.body) }} />
                </div>

                {template.status === 'rejected' && template.rejection_reason && (
                  <div className="mt-3">
                    <Alert type="error">سبب الرفض: {template.rejection_reason}</Alert>
                  </div>
                )}
                {template.status === 'pending' && (
                  <p className="mt-3 text-sm leading-relaxed text-amber-700">
                    القالب في انتظار موافقة Meta ولا يمكن استخدامه للإرسال حالياً.
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-stone-600">
                  <span>
                    المتغيرات: {template.variables?.length ? template.variables.map((v) => `{{${v}}}`).join(' ، ') : 'لا يوجد'}
                  </span>
                  <span>أُرسل {template.send_batches_count ?? 0} مرة</span>
                </div>

                <div className="mt-4 flex flex-wrap gap-2 border-t border-stone-100 pt-4">
                  {(template.status === 'draft' || template.status === 'rejected') && (
                    <Button
                      size="sm"
                      disabled={busyId === `submit-${template.id}`}
                      onClick={() => submitTemplate(template)}
                    >
                      <FiSend size={14} /> إرسال إلى Meta للاعتماد
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyId === `sync-${template.id}`}
                    onClick={() => syncTemplate(template)}
                  >
                    <FiRefreshCw size={14} /> تحديث الحالة
                  </Button>
                  {!usable && (
                    <span className="ms-auto self-center text-sm font-bold text-stone-500">غير قابل للإرسال</span>
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      )}
      <div className="mt-6">
        <Alert type="info">
          القالب المعتمد فقط هو القابل للاستخدام في الإرسال. عند رفض قالب من Meta، راجع سبب الرفض،
          عدّل نصه، ثم أرسله للاعتماد مرة أخرى.
        </Alert>
      </div>
    </div>
  )
}
