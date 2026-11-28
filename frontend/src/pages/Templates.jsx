import { useEffect, useState } from 'react'
import api, { errorMessage, listOf, payloadOf } from '../lib/api'
import { highlightVariables } from '../lib/format'
import { Alert, Badge, Button, Card, EmptyState, LoadingState, PageHeader } from '../components/ui'

export default function Templates() {
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    api
      .get('/templates')
      .then((res) => setTemplates(listOf(payloadOf(res))))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <LoadingState />

  return (
    <div>
      <PageHeader
        title="القوالب الخدمية"
        subtitle="قوالب واتساب المعتمدة من Meta — رسائل خدمية فقط، لا تسويق. نفس هذه القوالب يجب اعتمادها في WhatsApp Manager."
      />
      {error && (
        <div className="mb-4">
          <Alert>{error}</Alert>
        </div>
      )}
      {templates.length === 0 ? (
        <Card>
          <EmptyState title="لا توجد قوالب" subtitle="القوالب تُزرع تلقائياً عند إعداد قاعدة البيانات." />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {templates.map((template) => (
            <Card key={template.id} className="flex flex-col p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-stone-900">{template.name}</h3>
                  <p className="mt-0.5 text-xs text-stone-400" dir="ltr">
                    {template.meta_template_name}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <Badge color="blue">{template.category === 'utility' ? 'خدمية' : template.category}</Badge>
                  <Badge color={template.status === 'active' ? 'green' : 'stone'}>
                    {template.status === 'active' ? 'مفعّل' : template.status}
                  </Badge>
                </div>
              </div>

              <div className="mt-4 flex-1 rounded-xl bg-stone-50 px-4 py-3 text-sm leading-relaxed text-stone-700">
                <span dangerouslySetInnerHTML={{ __html: highlightVariables(template.body) }} />
              </div>

              <div className="mt-3 flex items-center justify-between text-xs text-stone-500">
                <span>
                  المتغيرات: {template.variables?.length ? template.variables.map((v) => `{{${v}}}`).join(' ، ') : 'لا يوجد'}
                </span>
                <span>أُرسل {template.send_batches_count ?? 0} مرة</span>
              </div>
            </Card>
          ))}
        </div>
      )}
      <div className="mt-6">
        <Alert type="info">
          لإرسال أي قالب، يجب اعتماده أولاً في Meta WhatsApp Manager بنفس الاسم والنص (اللغة العربية).
          الرسائل التي يرسلها النظام هي القوالب المعتمدة فقط.
        </Alert>
      </div>
    </div>
  )
}
