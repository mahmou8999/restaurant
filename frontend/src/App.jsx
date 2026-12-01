import { useEffect } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import { initPush } from './push'
import Layout from './components/Layout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Customers from './pages/Customers'
import Templates from './pages/Templates'
import Send from './pages/Send'
import SendDetail from './pages/SendDetail'
import Conversations from './pages/Conversations'
import Settings from './pages/Settings'
import { LoadingState } from './components/ui'

function ProtectedRoute({ children }) {
  const { token, loading } = useAuth()
  if (loading) return <LoadingState text="جاري التحقق من الجلسة..." />
  return token ? children : <Navigate to="/login" replace />
}

export default function App() {
  const { token } = useAuth()

  // Once logged in, register this device for push notifications (native
  // app only — initPush is a no-op on the website).
  useEffect(() => {
    if (token) initPush()
  }, [token])

  return (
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
  )
}
