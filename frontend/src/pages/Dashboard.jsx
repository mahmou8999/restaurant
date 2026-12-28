import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { FiArrowLeft, FiCheck, FiDollarSign, FiSend, FiUsers } from 'react-icons/fi'
import api, { errorMessage, listOf, payloadOf } from '../lib/api'
import { formatDate, formatMoney, formatNumber } from '../lib/format'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  LoadingState,
  PageHeader,
  StatCard,
} from '../components/ui'

export default function Dashboard() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api
      .get('/dashboard')
      .then((res) => setData(payloadOf(res)))
      .catch((err) => setError(errorMessage(err)))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <LoadingState />
  if (error) return <Alert>{error}</Alert>
  if (!data) return null

  const capUsed = data.monthly_cap_sar > 0 ? Math.min(100, (data.cost_this_month_sar / data.monthly_cap_sar) * 100) : 0

  return (
    <div>
      <PageHeader
        title="لوحة التحكم"
        subtitle="نظرة سريعة على عملاء المطعم ورسائل واتساب هذا الشهر"
        action={
          <Link to="/send">
            <Button>
              <FiSend size={16} /> إرسال رسالة جديدة
            </Button>
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="إجمالي العملاء" value={formatNumber(data.customers_total)} sub={`${formatNumber(data.customers_receivable)} يستقبلون الرسائل`} icon={<FiUsers size={20} />} />
        <StatCard label="قوالب مرسلة هذا الشهر" value={formatNumber(data.sent_this_month)} sub={`وصلت ${formatNumber(data.reached_this_month)} · فشلت ${formatNumber(data.failed_this_month)} · معلقة ${formatNumber(data.pending_this_month)}`}  icon={<FiSend size={20} />} accent="bg-sky-50 text-sky-700" />
        <StatCard label="قوالب وصلت / اتقرت" value={`${formatNumber(data.delivered_this_month)} / ${formatNumber(data.read_this_month)}`} sub={`إجمالي اللي وصل ${formatNumber(data.reached_this_month)} قالب`}  icon={<span className="flex items-center"><FiCheck size={14} /><FiCheck size={14} className="-ms-1.5" /></span>} accent="bg-success-50 text-success-700" />
        <StatCard label="التكلفة هذا الشهر" value={formatMoney(data.cost_this_month_sar)} sub={`${formatNumber(data.charged_this_month ?? 0)} قالب وصل واتحاسب — من حد ${formatMoney(data.monthly_cap_sar)} شهرياً`}  icon={<FiDollarSign size={20} />} accent="bg-amber-50 text-amber-700" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <h3 className="text-base font-bold text-stone-900">حد الإنفاق الشهري</h3>
          <p className="mt-1 text-sm text-stone-600">
            {formatMoney(data.cost_this_month_sar)} من {formatMoney(data.monthly_cap_sar)}
          </p>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-stone-100">
            <div
              className={`h-full rounded-full ${capUsed > 90 ? 'bg-red-500' : 'bg-brand-600'}`}
              style={{ width: `${capUsed}%` }}
            />
          </div>
          <p className="mt-2 text-sm text-stone-500">
            سعر الرسالة التسويقية 0.2159 ريال والخدمية 0.0401 ريال + 15% ضريبة. تُحسب فقط قوالب الرسائل التي وصلت فعلاً — الفاشلة والمعلقة والردود العادية داخل نافذة الـ 24 ساعة لا تُحسب هنا. الإرسال يتوقف تلقائياً عند تجاوز الحد.
          </p>
        </Card>

        <Card className="p-5">
          <h3 className="text-base font-bold text-stone-900">رسائل واردة هذا الشهر</h3>
          <p className="mt-1.5 break-words text-2xl font-extrabold text-stone-900 md:text-3xl">{formatNumber(data.inbound_this_month)}</p>
          <p className="mt-1 text-sm text-stone-600">رسالة من العملاء (نصوص وملاحظات صوتية)</p>
          <Link to="/conversations" className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold text-brand-700 hover:text-brand-800">
            فتح المحادثات <FiArrowLeft size={15} />
          </Link>
        </Card>

        <Card className="p-5">
          <h3 className="text-base font-bold text-stone-900">واتساب رسمي</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-stone-600">
            الرسائل تُرسل عبر Meta Cloud API الرسمي بقوالب خدمية معتمدة — لا يوجد حد يومي.
            يمكن إرسال رسائل لجميع العملاء في يوم واحد.
          </p>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          title="آخر عمليات الإرسال"
          subtitle="أحدث الدفعات المرسلة وحالتها"
          action={
            <Link to="/send">
              <Button variant="secondary" size="sm">
                إرسال جديد
              </Button>
            </Link>
          }
        />
        {data.recent_batches?.length === 0 ? (
          <EmptyState
            title="لا توجد عمليات إرسال بعد"
            subtitle="ابدأ بإرسال أول رسالة خدمية لعملائك من صفحة الإرسال."
            action={
              <Link to="/send">
                <Button size="sm">إرسال رسالة</Button>
              </Link>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-stone-100 text-right text-xs text-stone-500">
                  <th className="px-5 py-3 font-bold">القالب</th>
                  <th className="px-5 py-3 font-bold">الحالة</th>
                  <th className="px-5 py-3 font-bold">وصلت / اتقرت / فاشلة / معلقة</th>
                  <th className="px-5 py-3 font-bold">التكلفة</th>
                  <th className="px-5 py-3 font-bold">التاريخ</th>
                </tr>
              </thead>
              <tbody>
                {data.recent_batches.map((batch) => (
                  <tr key={batch.id} className="border-b border-stone-50 last:border-0 hover:bg-stone-50/60">
                    <td className="px-5 py-3">
                      <Link to={`/sends/${batch.id}`} className="font-bold text-brand-700 hover:underline">
                        {batch.template?.name || batch.template?.meta_template_name || '—'}
                      </Link>
                    </td>
                    <td className="px-5 py-3">
                      <Badge color={batch.status === 'completed' ? 'green' : batch.status === 'failed' ? 'red' : 'amber'}>
                        {batch.status === 'completed' ? 'مكتمل' : batch.status === 'failed' ? 'فشل' : 'قيد الإرسال'}
                      </Badge>
                    </td>
                    <td className="px-5 py-3 text-stone-600">
                      {formatNumber(batch.delivered_count)} / {formatNumber(batch.read_count)} / {formatNumber(batch.failed_count)} / {formatNumber(batch.pending_count)}
                      <span className="block text-xs text-stone-400">من {formatNumber(batch.total)}</span>
                    </td>
                    <td className="px-5 py-3 text-stone-600">{formatMoney(batch.cost_actual_sar)}</td>
                    <td className="px-5 py-3 text-stone-600">{formatDate(batch.created_at)}</td>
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
