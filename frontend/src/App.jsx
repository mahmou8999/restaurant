import { useEffect } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { App as CapacitorApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { useAuth } from './context/AuthContext'
import { initPush } from './push'
import { autoSyncContacts } from './lib/contactsSync'
import Layout from './components/Layout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Customers from './pages/Customers'
import Templates from './pages/Templates'
import Send from './pages/Send'
import SendDetail from './pages/SendDetail'
import Conversations from './pages/Conversations'
import Settings from './pages/Settings'
import { LoadingState, ToastHost } from './components/ui'

function ProtectedRoute({ children }) {
  const { token, loading } = useAuth()
  if (loading) return <LoadingState text="جاري التحقق من الجلسة..." />
  return token ? children : <Navigate to="/login" replace />
}

// Android hardware back button (native app only — the browser back button
// already works on the website). The open chat is in the URL as
// ?customer=<id> (see Conversations), so: inside a chat → the
// conversations list; on the list → the dashboard; on the dashboard →
// exit the app; any other page → the previous page (or the dashboard
// when there is no history).
function useAndroidBackButton() {
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined
    let handle
    let cancelled = false
    CapacitorApp.addListener('backButton', () => {
      const { pathname, search } = location
      const params = new URLSearchParams(search)
      const idx = window.history.state?.idx
      const canGoBack = typeof idx === 'number' && idx > 0
      if (pathname === '/conversations' && params.get('customer')) {
        // In a chat: POP the chat entry off the history stack. Pushing
        // a fresh list entry here (navigate('/conversations')) leaves
        // the chat entry underneath, so the next back press returns to
        // the chat instead of the dashboard. When there is no history
        // to pop (deep link / refresh straight into a chat), replace
        // the entry with the list instead.
        if (canGoBack) navigate(-1)
        else navigate('/conversations', { replace: true })
        return
      }
      if (pathname === '/conversations') {
        // On the list: back goes to the dashboard (then back again
        // exits the app).
        navigate('/dashboard')
        return
      }
      if (pathname === '/dashboard' || pathname === '/') {
        CapacitorApp.exitApp()
        return
      }
      if (canGoBack) {
        navigate(-1)
      } else {
        navigate('/dashboard')
      }
    }).then((h) => {
      if (cancelled) h.remove()
      else handle = h
    })
    return () => {
      cancelled = true
      handle?.remove()
    }
  }, [location, navigate])
}

export default function App() {
  const { token } = useAuth()

  // Once logged in, register this device for push notifications (native
  // app only — initPush is a no-op on the website) and sync the phone's
  // contacts into customers (Android app only; silent on the web).
  useEffect(() => {
    if (token) {
      initPush()
      autoSyncContacts()
    }
  }, [token])

  useAndroidBackButton()

  return (
    <>
    <ToastHost />
    <Routes>
      <Route path="/login" element={token ? <Navigate to="/dashboard" replace /> : <Login />} />
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <Layout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="customers" element={<Customers />} />
        <Route path="templates" element={<Templates />} />
        <Route path="send" element={<Send />} />
        <Route path="sends/:id" element={<SendDetail />} />
        <Route path="conversations" element={<Conversations />} />
        <Route path="settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to={token ? '/dashboard' : '/login'} replace />} />
    </Routes>
    </>
  )
}
