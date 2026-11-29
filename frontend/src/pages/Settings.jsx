import { useEffect, useState } from 'react'
import { FiCheck, FiZap } from 'react-icons/fi'
import api, { errorMessage, payloadOf } from '../lib/api'
import { Alert, Badge, Button, Card, LoadingState, PageHeader, Spinner } from '../components/ui'

export default function Settings() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)
  const [copied, setCopied] = useState(false)
  const [profile, setProfile] = useState(null)
  const [profileFile, setProfileFile] = useState(null)
  const [uploadingPicture, setUploadingPicture] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get('/settings/whatsapp')
      setData(payloadOf(res))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const loadProfile = async () => {
    try {
      const res = await api.get('/settings/whatsapp/profile')
      setProfile(payloadOf(res))
    } catch {
      setProfile(null)
    }
  }

  useEffect(() => {
    load()
    loadProfile()
  }, [])

  const test = async () => {
    setTesting(true)
    setTestResult(null)
    setError('')
    try {
      const res = await api.post('/settings/whatsapp/test')
      setTestResult({ ok: true, info: payloadOf(res)?.phone_info })
    } catch (err) {
      setTestResult({ ok: false, error: errorMessage(err) })
    } finally {
      setTesting(false)
    }
  }

  const copyWebhook = async () => {
    if (!data?.webhook_url) return
    try {
      await navigator.clipboard.writeText(data.webhook_url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* clipboard unavailable */
    }
  }

  // Upload the restaurant logo as the WhatsApp business profile picture.
  const uploadPicture = async (e) => {
    e.preventDefault()
    if (!profileFile) return
    setUploadingPicture(true)
    setError('')
    setNotice('')
    try {
      const formData = new FormData()
      formData.append('picture', profileFile)
      const res = await api.post('/settings/whatsapp/profile-picture', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      const payload = payloadOf(res)
      setNotice(payload?.message || 'تم تحديث صورة الملف التجاري.')
      setProfileFile(null)
      loadProfile()
    } catch (err) {
      setError(errorMessage(err) || 'تعذّر رفع الصورة.')
    } finally {
      setUploadingPicture(false)
    }
  }

  if (loading) return <LoadingState />

  return (
    <div>
      <PageHeader title="الإعدادات" subtitle="ربط واتساب الرسمي (Meta Cloud API) — حالة الاتصال وصورة الملف التجاري." />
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

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="text-base font-bold text-stone-900">حالة الاتصال</h3>
          <div className="mt-3">
            {data?.connected ? (
              <Badge color="green">● متصل بواتساب الرسمي</Badge>
            ) : (
              <Badge color="red">● غير متصل</Badge>
            )}
          </div>
          {data?.phone_info && (
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-stone-600">الرقم الظاهر</dt>
                <dd className="font-bold text-stone-900" dir="ltr">
                  {data.phone_info.display_phone_number || '—'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-stone-600">الاسم الموثق</dt>
                <dd className="font-bold text-stone-900">{data.phone_info.verified_name || '—'}</dd>
              </div>
            </dl>
          )}
          <Button onClick={test} disabled={testing} variant="secondary" className="mt-4 w-full">
            {testing ? <Spinner className="h-4 w-4" /> : <><FiZap size={16} /> اختبار الاتصال</>}
          </Button>
          {testResult && (
            <div className="mt-3">
              {testResult.ok ? (
                <Alert type="success">الاتصال يعمل — {testResult.info?.display_phone_number || 'تم التحقق'}.</Alert>
              ) : (
                <Alert>فشل الاتصال: {testResult.error}</Alert>
              )}
            </div>
          )}
          <div className="mt-5 rounded-2xl bg-sand/70 p-3 text-sm leading-relaxed text-stone-600">
            <p className="font-bold text-stone-700">رابط الويبهوك (ضعه في Meta):</p>
            <p className="mt-1 break-all font-mono" dir="ltr">
              {data?.webhook_url || '—'}
            </p>
            <Button variant="secondary" size="sm" onClick={copyWebhook} className="mt-2">
              {copied ? <><FiCheck size={15} /> تم النسخ</> : 'نسخ الرابط'}
            </Button>
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="text-base font-bold text-stone-900">صورة الملف التجاري (لوجو المطعم)</h3>
          <p className="mt-1 text-sm text-stone-500">
            دي الصورة اللي بيشوفها العميل لما يفتح محادثة المطعم على واتساب. ارفع صورة مربعة
            (640×640 بيكسل أفضل) بصيغة JPG أو PNG — واتساب بيقصّها على شكل دايرة، فخلي اللوجو في النص.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-4">
            {profile?.profile_picture_url ? (
              <img
                src={profile.profile_picture_url}
                alt="صورة الملف التجاري الحالية"
                className="h-20 w-20 rounded-full object-cover ring-2 ring-sand-line"
              />
            ) : (
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-sand text-sm font-bold text-stone-500">
                بلا صورة
              </div>
            )}
            <form onSubmit={uploadPicture} className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                accept="image/jpeg,image/png"
                onChange={(e) => setProfileFile(e.target.files?.[0] || null)}
                className="text-sm text-stone-600"
              />
              <Button type="submit" disabled={!profileFile || uploadingPicture}>
                {uploadingPicture ? 'جاري الرفع...' : 'رفع اللوجو'}
              </Button>
            </form>
          </div>
          {profile?.about && (
            <p className="mt-3 text-sm text-stone-600">نبذة: {profile.about}</p>
          )}
        </Card>
      </div>
    </div>
  )
}
