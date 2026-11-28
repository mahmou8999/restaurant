import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  FiFileText,
  FiHome,
  FiLogOut,
  FiMessageCircle,
  FiSend,
  FiSettings,
  FiUsers,
} from 'react-icons/fi'
import { useAuth } from '../context/AuthContext'

const NAV = [
  { to: '/dashboard', label: 'لوحة التحكم', icon: FiHome },
  { to: '/customers', label: 'العملاء', icon: FiUsers },
  { to: '/templates', label: 'القوالب', icon: FiFileText },
  { to: '/send', label: 'إرسال رسالة', icon: FiSend },
  { to: '/conversations', label: 'المحادثات', icon: FiMessageCircle },
  { to: '/settings', label: 'الإعدادات', icon: FiSettings },
]

export default function Layout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  return (
    <div className="flex min-h-screen">
      {/* Sidebar (appears on the right in RTL) */}
      <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col bg-brand-950 text-white">
        <div className="flex items-center gap-3 px-5 pb-6 pt-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500 text-white shadow-sm">
            <FiMessageCircle size={22} />
          </div>
          <div>
            <p className="text-lg font-extrabold leading-tight">وِصال</p>
            <p className="text-xs font-medium text-brand-200/80">نظام واتساب المطعم</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-bold transition-colors ${
                  isActive
                    ? 'bg-white/10 text-white shadow-sm'
                    : 'text-brand-100/70 hover:bg-white/5 hover:text-white'
                }`
              }
            >
              <item.icon size={18} className="shrink-0" />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-white/10 p-4">
          <div className="rounded-xl bg-white/5 px-3.5 py-3">
            <p className="truncate text-sm font-bold">{user?.name || 'المستخدم'}</p>
            <p className="truncate text-xs text-brand-200/70" dir="ltr">
              {user?.email || ''}
            </p>
          </div>
          <button
            onClick={handleLogout}
            className="mt-2 flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-right text-sm font-bold text-red-300 transition-colors hover:bg-red-500/10 hover:text-red-200"
          >
            <FiLogOut size={16} />
            تسجيل الخروج
          </button>
        </div>
      </aside>

      {/* Main content */}
      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-6xl px-6 py-8">
          <Outlet />
        </div>
        <footer className="border-t border-stone-200/60 py-4 text-center text-xs text-stone-400">
          وِصال — واتساب رسمي (Meta) · رسائل خدمية فقط · بدون خطر حظر
        </footer>
      </main>
    </div>
  )
}
