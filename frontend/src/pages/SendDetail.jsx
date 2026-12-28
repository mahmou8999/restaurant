import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import api, { errorMessage, payloadOf } from '../lib/api'
import { formatDate, formatMoney, formatNumber } from '../lib/format'
import { Alert, Badge, Button, Card, CardHeader, LoadingState, PageHeader } from '../components/ui'

const statusBadge = (status) => {
  switch (status) {
    case 'sent':
      return <Badge color="blue">مرسلة</Badge>
    case 'delivered':
      return <Badge color="green">تم التسليم</Badge>
    case 'read':
      return <Badge color="green">مقروءة</Badge>
    case 'failed':
      return <Badge color="red">فاشلة</Badge>
    default:
      return <Badge>{status}</Badge>
  }
}

export default function SendDetail() {
  const { id } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const res = await api.get(`/sends/${id}`)
        if (!alive) return
        const payload = payloadOf(res)
        setData(payload)
        setLoading(false)
        return payload
      } catch (err) {
        if (!alive) return null
        setError(errorMessage(err))
        setLoading(false)
        return null
      }
    }
    load()
    const timer = setInterval(async () => {
      const payload = await load()
      if (payload?.batch?.status === 'completed' || payload?.batch?.status === 'failed') {
        clearInterval(timer)
      }
    }, 3000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [id])

  if (loading) return <LoadingState />
  if (error) return <Alert>{error}</Alert>
  if (!data) return null

  const { batch, progress, messages } = data
  const total = batch.total || 0

  return (
    <div>
      <PageHeader
        title={batch.template?.name || 'عملية إرسال'}
        subtitle={`دفعة #${batch.id} — ${formatDate(batch.created_at)}`}
        action={
          <Link to="/send">
            <Button variant="secondary">إرسال جديد</Button>
          </Link>
        }
      />

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <Card className="p-5 text-center">
          <p className="text-sm font-medium text-stone-600">الحالة</p>
          <p className="mt-2">
            <Badge color={batch.status === 'completed' ? 'green' : batch.status === 'failed' ? 'red' : 'amber'}>
              {batch.status === 'completed' ? 'مكتمل' : batch.status === 'failed' ? 'فشل' : 'قيد الإرسال'}
            </Badge>
          </p>
        </Card>
        <Card className="p-5 text-center">
          <p className="text-sm font-medium text-stone-600">التقدم</p>
          <p className="mt-1 text-2xl font-extrabold text-stone-900">{progress}%</p>
        </Card>
        <Card className="p-5 text-center">
          <p className="text-sm font-medium text-stone-600">وصلت / اتقرت / فاشلة / معلقة</p>
          <p className="mt-1 text-2xl font-extrabold text-stone-900">
            {formatNumber(batch.delivered_count)} / {formatNumber(batch.read_count)} / {formatNumber(batch.failed_count)} / {formatNumber(batch.pending_count)}
          </p>
        </Card>
        <Card className="p-5 text-center">
          <p className="text-sm font-medium text-stone-600">التكلفة</p>
          <p className="mt-1 text-2xl font-extrabold text-stone-900">{formatMoney(batch.cost_actual_sar)}</p>
          <p className="text-xs text-stone-400">للي وصل فعلاً بسعر {batch.rate_sar} ريال + ضريبة</p>
        </Card>
      </div>

      <Card className="mt-5">
        <div className="px-5 pt-5">
          <div className="h-3 overflow-hidden rounded-full bg-stone-100">
            <div
              className="h-full rounded-full bg-brand-600 transition-all"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="mt-2 text-sm text-stone-600">
            {formatNumber((batch.delivered_count || 0) + (batch.read_count || 0) + (batch.failed_count || 0) + (batch.pending_count || 0))} من {formatNumber(total)} رسالة
          </p>
        </div>
        <CardHeader title="الرسائل" subtitle="حالة كل مستلم" />
        {messages?.data?.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-stone-600">لا توجد رسائل بعد — تُنشأ الرسائل أثناء الإرسال.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-stone-100 text-right text-xs text-stone-500">
                  <th className="px-5 py-3 font-bold">العميل</th>
                  <th className="px-5 py-3 font-bold">الجوال</th>
                  <th className="px-5 py-3 font-bold">الحالة</th>
                  <th className="px-5 py-3 font-bold">النص</th>
                </tr>
              </thead>
              <tbody>
                {messages.data.map((message) => (
                  <tr key={message.id} className="border-b border-stone-50 last:border-0 hover:bg-stone-50/60">
                    <td className="px-5 py-3 font-bold text-stone-900">{message.customer?.name || '—'}</td>
                    <td className="px-5 py-3 text-stone-600" dir="ltr">
                      {message.customer?.phone || '—'}
                    </td>
                    <td className="px-5 py-3">{statusBadge(message.status)}</td>
                    <td className="max-w-xs truncate px-5 py-3 text-stone-600">{message.body}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
