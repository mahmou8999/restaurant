import { useCallback, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  FiFileText,
  FiHome,
  FiLogOut,
  FiMenu,
  FiMessageCircle,
  FiSend,
  FiSettings,
  FiUsers,
  FiX,
} from 'react-icons/fi'
import { useAuth } from '../context/AuthContext'
import api, { listOf } from '../lib/api'

const NAV = [
  { to: '/dashboard', label: 'لوحة التحكم', icon: FiHome },
  { to: '/customers', label: 'العملاء', icon: FiUsers },
  { to: '/templates', label: 'القوالب', icon: FiFileText },
  { to: '/send', label: 'إرسال رسالة', icon: FiSend },
  { to: '/conversations', label: 'المحادثات', icon: FiMessageCircle },
  { to: '/settings', label: 'الإعدادات', icon: FiSettings },
]

function SidebarContent({ user, onLogout, onNavigate }) {
  return (
    <>
      <div className="flex items-center gap-3 px-5 pb-6 pt-6">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-white shadow-sm">
          <FiMessageCircle size={22} />
        </div>
        <div className="min-w-0">
          <p className="text-lg font-extrabold leading-tight">وِصال</p>
          <p className="truncate text-xs font-medium text-brand-100/90">نظام واتساب المطعم</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-bold transition-colors ${
                isActive
                  ? 'bg-white/10 text-white shadow-sm'
                  : 'text-brand-100/85 hover:bg-white/5 hover:text-white'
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
          <p className="truncate text-xs text-brand-100/85" dir="ltr">
            {user?.email || ''}
          </p>
        </div>
        <button
          onClick={onLogout}
          className="mt-2 flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-right text-sm font-bold text-red-300 transition-colors hover:bg-red-500/10 hover:text-red-200"
        >
          <FiLogOut size={16} />
          تسجيل الخروج
        </button>
      </div>
    </>
  )
}

const BOTTOM_TABS = [
  { to: '/conversations', label: 'المحادثات', icon: FiMessageCircle },
  { to: '/customers', label: 'العملاء', icon: FiUsers },
  { to: '/send', label: 'إرسال', icon: FiSend },
  { to: '/settings', label: 'الإعدادات', icon: FiSettings },
]

// WhatsApp-style bottom navigation — mobile only (below 800px), hidden on
// the Conversations route (it already pins its own send bar at the very
// bottom) and hidden on desktop (the sidebar stays as is).
function BottomNav({ unreadTotal }) {
  const location = useLocation()
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-sand-line bg-white shadow-[0_-4px_16px_rgba(0,0,0,0.06)] md:hidden"
      aria-label="التنقل السفلي"
    >
      <div className="grid grid-cols-4">
        {BOTTOM_TABS.map((tab) => {
          const active = location.pathname === tab.to
          const badge = tab.to === '/conversations' ? unreadTotal : 0
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              className="relative flex flex-col items-center gap-0.5 py-2"
              aria-current={active ? 'page' : undefined}
            >
              <span
                className={`relative flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
                  active ? 'bg-brand-50 text-brand-500' : 'text-stone-400'
                }`}
              >
                <tab.icon size={22} />
                {badge > 0 && (
                  <span className="absolute -left-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1 text-[11px] font-extrabold leading-none text-white">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              <span
                className={`text-[11px] font-bold leading-tight ${
                  active ? 'text-brand-500' : 'text-stone-500'
                }`}
              >
                {tab.label}
              </span>
            </NavLink>
          )
        })}
      </div>
    </nav>
  )
}

export default function Layout() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [unreadTotal, setUnreadTotal] = useState(0)
  // The Conversations page is full-bleed: no content padding and no footer,
  // so the chat runs from the very top of the viewport to the very bottom.
  const fullBleed = location.pathname === '/conversations'

  const handleLogout = async () => {
    setDrawerOpen(false)
    await logout()
    navigate('/login')
  }

  // Lock body scroll while the mobile drawer is open.
  useEffect(() => {
    document.body.style.overflow = drawerOpen ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [drawerOpen])

  // Total unread messages for the bottom-nav badge on the المحادثات tab.
  // Reuses the Conversations list API (it returns unread_count per
  // customer). Refreshed on navigation and every 30s; skipped on the
  // Conversations route itself, where the bottom nav is hidden.
  const refreshUnread = useCallback(async () => {
    try {
      const res = await api.get('/conversations')
      const list = listOf(res)
      setUnreadTotal(list.reduce((sum, c) => sum + (Number(c.unread_count) || 0), 0))
    } catch {
      // Keep the last value on failure.
    }
  }, [])
  useEffect(() => {
    if (location.pathname === '/conversations') return undefined
    refreshUnread()
    const timer = setInterval(refreshUnread, 30000)
    return () => clearInterval(timer)
  }, [location.pathname, refreshUnread])

  return (
    <div className={fullBleed ? 'flex h-dvh overflow-hidden' : 'flex min-h-screen overflow-x-clip'}>
      {/* Desktop sidebar (appears on the right in RTL) — 800px and up only */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-brand-950 text-white md:flex">
        <SidebarContent user={user} onLogout={handleLogout} onNavigate={undefined} />
      </aside>

      {/* Mobile drawer (slides in from the right in RTL) — below 800px only */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-40 bg-stone-900/50 md:hidden"
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 right-0 z-50 flex w-72 max-w-[85vw] flex-col bg-brand-950 text-white shadow-pop transition-[transform,visibility] duration-300 md:hidden ${
          drawerOpen ? 'visible translate-x-0' : 'invisible translate-x-full'
        }`}
        aria-hidden={!drawerOpen}
      >
        <button
          onClick={() => setDrawerOpen(false)}
          className="absolute left-3 top-4 rounded-lg p-2 text-brand-100/85 hover:bg-white/10 hover:text-white"
          aria-label="إغلاق القائمة"
        >
          <FiX size={20} />
        </button>
        <SidebarContent user={user} onLogout={handleLogout} onNavigate={() => setDrawerOpen(false)} />
      </aside>

      {/* Main content — on the full-bleed Conversations route it is a flex
          column whose height is the viewport: the navbar takes its natural
          height and the page fills the rest, so no hardcoded navbar height
          is needed anywhere. */}
      <main className={fullBleed ? 'flex min-w-0 flex-1 flex-col' : 'min-w-0 flex-1'}>
        {/* Mobile top bar — below 800px only */}
        <header className="sticky top-0 z-30 flex shrink-0 items-center gap-3 bg-brand-950 px-4 py-3 text-white shadow-sm md:hidden">
          <button
            onClick={() => setDrawerOpen(true)}
            className="rounded-lg p-2 hover:bg-white/10"
            aria-label="فتح القائمة"
          >
            <FiMenu size={22} />
          </button>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white">
            <FiMessageCircle size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-base font-extrabold leading-tight">وِصال</p>
            <p className="truncate text-xs text-brand-100/90">نظام واتساب المطعم</p>
          </div>
        </header>

        {fullBleed ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <Outlet />
          </div>
        ) : (
          <>
            <div className="mx-auto max-w-6xl px-4 py-5 md:px-6 md:py-8">
              <Outlet />
            </div>
            <footer className="border-t border-sand-line/70 px-4 py-4 text-center text-xs text-stone-500">
              وِصال — واتساب رسمي (Meta) · رسائل خدمية فقط
            </footer>
            {/* Spacer so the fixed mobile bottom nav never covers the footer. */}
            <div className="h-16 shrink-0 md:hidden" aria-hidden="true" />
          </>
        )}
      </main>

      {/* Mobile bottom navigation — hidden on Conversations (own send bar)
          and on desktop (sidebar). */}
      {!fullBleed && <BottomNav unreadTotal={unreadTotal} />}
    </div>
  )
}
