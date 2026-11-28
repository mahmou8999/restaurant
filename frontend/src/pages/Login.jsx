import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FiMessageCircle } from 'react-icons/fi'
import { useAuth } from '../context/AuthContext'
import { errorMessage } from '../lib/api'
import { Alert, Button, Input, Label } from '../components/ui'

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await login(email, password)
      navigate('/dashboard')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream px-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-500 text-white shadow-pop">
            <FiMessageCircle size={30} />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-stone-900">وِصال</h1>
          <p className="mt-1 text-sm font-medium text-stone-500">
            نظام واتساب الرسمي للمطعم — رسائل خدمية فقط
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200/70 bg-white p-6 shadow-card">
          <h2 className="mb-5 text-lg font-bold text-stone-900">تسجيل الدخول</h2>
          {error && (
            <div className="mb-4">
              <Alert>{error}</Alert>
            </div>
          )}
          <form onSubmit={submit} className="space-y-4">
            <div>
              <Label>البريد الإلكتروني</Label>
              <Input
                type="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="test@example.com"
                required
              />
            </div>
            <div>
              <Label>كلمة المرور</Label>
              <Input
                type="password"
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
              />
            </div>
            <Button type="submit" disabled={busy} className="w-full" size="lg">
              {busy ? 'جاري الدخول...' : 'دخول'}
            </Button>
          </form>
        </div>
        <p className="mt-4 text-center text-xs text-stone-400">
          واتساب رسمي (Meta Cloud API) · لا يوجد خطر حظر من طريقة الإرسال
        </p>
      </div>
    </div>
  )
}
