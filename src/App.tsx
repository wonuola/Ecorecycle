// ============================================================================
// ECOREC FACTORY SYSTEM — app shell, menu, page guards, alerts bell (v2 polished)
// ============================================================================
import { useState, useEffect, useRef } from 'react'
import { Routes, Route, Navigate, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { AuthProvider, useAuth } from '@/hooks/useAuth'
import { NOT_CONFIGURED, DEMO } from '@/services/supabase'
import { db } from '@/services/database'
import type { Permission } from '@/types'
import { ROLE_LABELS } from '@/types'

import { LoginPage, SetPasswordPage } from '@/sections/LoginPage'
import { Dashboard } from '@/sections/Dashboard'
import { BuyingModule } from '@/sections/BuyingModule'
import { ReceivingModule } from '@/sections/ReceivingModule'
import { BatchesModule } from '@/sections/BatchesModule'
import { OperationsModule } from '@/sections/OperationsModule'
import { ProductionLine } from '@/sections/ProductionLine'
import { FinanceModule } from '@/sections/FinanceModule'
import { BillsModule } from '@/sections/BillsModule'
import { VendorModule } from '@/sections/VendorModule'
import { ReportsModule } from '@/sections/ReportsModule'
import { AnalyticsDashboard } from '@/sections/AnalyticsDashboard'
import { AlertsPage } from '@/sections/AlertsPage'
import { AuditTrail } from '@/sections/AuditTrail'
import { UserManagement } from '@/sections/UserManagement'
import { SettingsPage } from '@/sections/SettingsPage'
import { TicketsModule } from '@/sections/TicketsModule'
import { ShiftScheduling } from '@/sections/ShiftScheduling'

import {
  LayoutDashboard, HandCoins, Scale, Boxes, Warehouse, Factory, Truck, Receipt, Handshake, FileBarChart, TrendingUp,
  Bell, History, ShieldCheck, SlidersHorizontal, Wrench, Clock, LogOut, Menu, Loader2, Recycle,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface RouteConfig { path: string; label: string; icon: React.ElementType; element: React.ReactNode; permission: Permission; group: string }

const ROUTES: RouteConfig[] = [
  { path: '/dashboard', label: 'Home', icon: LayoutDashboard, element: <Dashboard />, permission: 'view_dashboard', group: '' },
  { path: '/buying', label: 'Buying', icon: HandCoins, element: <BuyingModule />, permission: 'view_purchases', group: 'Daily work' },
  { path: '/receiving', label: 'Receive at gate', icon: Scale, element: <ReceivingModule />, permission: 'receive_goods', group: 'Daily work' },
  { path: '/batches', label: 'Batches', icon: Boxes, element: <BatchesModule />, permission: 'view_batches', group: 'Daily work' },
  { path: '/yard', label: 'Yard, sorting & trips', icon: Warehouse, element: <OperationsModule />, permission: 'view_operations', group: 'Daily work' },
  { path: '/production', label: 'Production line', icon: Factory, element: <ProductionLine />, permission: 'view_production', group: 'Daily work' },
  { path: '/sales', label: 'Sales & dispatch', icon: Truck, element: <FinanceModule />, permission: 'view_finance', group: 'Money' },
  { path: '/bills', label: 'Bills & payments', icon: Receipt, element: <BillsModule />, permission: 'request_bill', group: 'Money' },
  { path: '/vendors', label: 'Suppliers & buyers', icon: Handshake, element: <VendorModule />, permission: 'view_vendors', group: 'Money' },
  { path: '/reports', label: 'Reports', icon: FileBarChart, element: <ReportsModule />, permission: 'view_reports', group: 'Checks & reports' },
  { path: '/analytics', label: 'Analysis', icon: TrendingUp, element: <AnalyticsDashboard />, permission: 'view_reports', group: 'Checks & reports' },
  { path: '/alerts', label: 'Alerts', icon: Bell, element: <AlertsPage />, permission: 'view_dashboard', group: 'Checks & reports' },
  { path: '/audit', label: 'Audit trail', icon: History, element: <AuditTrail />, permission: 'view_audit_logs', group: 'Checks & reports' },
  { path: '/users', label: 'Staff & access', icon: ShieldCheck, element: <UserManagement />, permission: 'manage_users', group: 'Admin' },
  { path: '/settings', label: 'Owner controls', icon: SlidersHorizontal, element: <SettingsPage />, permission: 'manage_settings', group: 'Admin' },
  { path: '/tickets', label: 'Issues & repairs', icon: Wrench, element: <TicketsModule />, permission: 'view_tickets', group: 'Admin' },
  { path: '/shifts', label: 'Shifts', icon: Clock, element: <ShiftScheduling />, permission: 'view_operations', group: 'Admin' },
]
const OLD_PATHS: Record<string, string> = { '/procurement': '/buying', '/goods-receipt': '/receiving', '/batch-control': '/batches', '/warehouse': '/yard', '/finance': '/sales' }
const GROUPS = ['', 'Daily work', 'Money', 'Checks & reports', 'Admin']

function NoAccess() {
  const navigate = useNavigate()
  return (
    <div className="flex flex-col items-center justify-center h-full text-center gap-3 py-20">
      <ShieldCheck className="w-12 h-12 text-gray-300" />
      <h2 className="text-xl font-semibold text-gray-700">You don't have access to this page</h2>
      <p className="text-gray-500 max-w-md">Your role does not include this area. Ask the owner if you need it.</p>
      <button className="mt-2 px-4 h-11 rounded-lg bg-green-700 text-white font-semibold" onClick={() => navigate('/dashboard')}>Go home</button>
    </div>
  )
}

function Layout() {
  const { user, logout, hasPermission } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [alerts, setAlerts] = useState<any[]>([])
  const [showBell, setShowBell] = useState(false)
  const bellRef = useRef<HTMLDivElement>(null)

  const loadAlerts = async () => { try { setAlerts(await db.getAlerts()) } catch { /* shown by global handler */ } }
  useEffect(() => { loadAlerts(); const t = setInterval(loadAlerts, 60000); return () => clearInterval(t) }, [location.pathname])
  useEffect(() => {
    const h = (e: MouseEvent) => { if (bellRef.current && !bellRef.current.contains(e.target as Node)) setShowBell(false) }
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [])
  useEffect(() => {
    const h = (e: Event) => { const p = (e as CustomEvent<string>).detail; navigate(OLD_PATHS[p] || p) }
    window.addEventListener('navigate', h); return () => window.removeEventListener('navigate', h)
  }, [navigate])

  const unread = alerts.filter(a => !a.read && !a.resolved)
  const visible = ROUTES.filter(r => hasPermission(r.permission))
  const current = ROUTES.find(r => r.path === location.pathname)
  const title = current?.label || ''

  return (
    <div className="flex h-screen bg-gray-50">
      {sidebarOpen && <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />}
      <aside className={cn('fixed lg:static inset-y-0 left-0 z-50 w-64 bg-white border-r border-gray-200 flex flex-col transition-transform duration-200', sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0')}>
        <div className="p-4 border-b border-gray-100 flex items-center gap-2">
          <div className="w-9 h-9 bg-[#0B7A34] rounded-lg flex items-center justify-center"><Recycle className="w-5 h-5 text-white" /></div>
          <div><h1 className="font-bold text-gray-900 text-sm leading-tight">EcoRec Factory</h1><p className="text-xs text-gray-500">Bamboo Trybe · Osogbo</p></div>
        </div>
        <nav className="flex-1 overflow-y-auto p-3">
          {GROUPS.map(g => {
            const items = visible.filter(r => r.group === g)
            if (!items.length) return null
            return (
              <div key={g} className="mb-3">
                {g && <p className="px-3 py-1.5 text-xs font-semibold text-gray-400 uppercase tracking-wider">{g}</p>}
                {items.map(item => (
                  <NavLink key={item.path} to={item.path} onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) => cn('flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors', isActive ? 'bg-green-50 text-green-800' : 'text-gray-700 hover:bg-gray-50')}>
                    {({ isActive }) => (<>
                      <item.icon className={cn('w-5 h-5 shrink-0', isActive ? 'text-green-700' : 'opacity-60')} /><span className="truncate">{item.label}</span>
                      {item.path === '/alerts' && unread.length > 0 && <span className="ml-auto text-xs bg-red-500 text-white rounded-full px-1.5">{unread.length}</span>}
                    </>)}
                  </NavLink>))}
              </div>)
          })}
        </nav>
        <div className="p-4 border-t border-gray-200">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-9 h-9 rounded-full bg-green-100 flex items-center justify-center"><span className="text-sm font-bold text-green-800">{user?.name?.charAt(0) || 'U'}</span></div>
            <div className="flex-1 min-w-0"><p className="text-sm font-medium truncate">{user?.name}</p><p className="text-xs text-gray-500 truncate">{user ? ROLE_LABELS[user.role] : ''}</p></div>
          </div>
          <button className="w-full h-10 rounded-lg border border-gray-300 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-gray-50" onClick={() => { logout(); navigate('/login') }}><LogOut className="w-4 h-4" />Sign out</button>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-gray-200 flex items-center justify-between px-4 shrink-0">
          <div className="flex items-center gap-3">
            <button className="lg:hidden p-2" onClick={() => setSidebarOpen(true)} aria-label="Menu"><Menu className="w-5 h-5" /></button>
            {current && <span className="hidden sm:flex w-8 h-8 rounded-lg bg-green-50 items-center justify-center"><current.icon className="w-[18px] h-[18px] text-green-800" /></span>}
            <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
            {DEMO && <span className="text-xs font-semibold bg-amber-100 text-amber-800 rounded-full px-2 py-0.5">DEMO DATA</span>}
          </div>
          <div className="relative" ref={bellRef}>
            <button className="relative p-2 rounded-lg hover:bg-gray-100" onClick={() => setShowBell(!showBell)} aria-label="Alerts">
              <Bell className="w-5 h-5" />
              {unread.length > 0 && <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-xs font-bold rounded-full flex items-center justify-center">{unread.length > 99 ? '99+' : unread.length}</span>}
            </button>
            {showBell && (
              <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 bg-white rounded-xl shadow-xl border border-gray-200 z-50">
                <div className="flex items-center justify-between p-3 border-b"><h3 className="font-semibold">Alerts</h3><button className="text-sm text-green-800 font-semibold" onClick={() => { setShowBell(false); navigate('/alerts') }}>See all</button></div>
                <div className="max-h-96 overflow-y-auto divide-y">
                  {alerts.filter(a => !a.resolved).slice(0, 12).map(a => (
                    <button key={a.id} className={cn('w-full text-left p-3 hover:bg-gray-50', !a.read && 'bg-blue-50/40')} onClick={async () => { await db.markAlertRead(a.id); loadAlerts(); setShowBell(false); navigate('/alerts') }}>
                      <p className={cn('text-sm', !a.read ? 'font-semibold' : '')}><span className={cn('inline-block w-2 h-2 rounded-full mr-2', a.severity === 'critical' ? 'bg-red-500' : a.severity === 'high' ? 'bg-amber-500' : 'bg-blue-400')} />{a.title}</p>
                      <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{a.message}</p>
                    </button>))}
                  {alerts.filter(a => !a.resolved).length === 0 && <p className="p-6 text-center text-sm text-gray-500">No open alerts</p>}
                </div>
              </div>)}
          </div>
        </header>
        <main className="flex-1 overflow-auto p-4 lg:p-6">
          <Routes>
            {ROUTES.map(r => <Route key={r.path} path={r.path} element={hasPermission(r.permission) ? r.element : <NoAccess />} />)}
            {Object.entries(OLD_PATHS).map(([from, to]) => <Route key={from} path={from} element={<Navigate to={to} replace />} />)}
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  )
}

function NotConfigured() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-gray-50">
      <div className="max-w-lg bg-white rounded-2xl border p-6 space-y-3">
        <h1 className="text-xl font-bold">The app is not connected to its database</h1>
        <p className="text-gray-600 text-sm">Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in the hosting settings (Vercel → Project → Settings → Environment Variables) and redeploy. For a training copy with sample data, set <code>VITE_DEMO_MODE=true</code> instead.</p>
      </div>
    </div>
  )
}

function AppContent() {
  const { isAuthenticated, isLoading, passwordMode } = useAuth()
  const location = useLocation()
  if (NOT_CONFIGURED) return <NotConfigured />
  if (isLoading) return <div className="min-h-screen flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin text-green-700" /></div>
  if (passwordMode && isAuthenticated) return <SetPasswordPage />
  if (!isAuthenticated) return location.pathname === '/login' ? <LoginPage /> : <Navigate to="/login" state={{ from: location }} replace />
  if (location.pathname === '/login' || location.pathname === '/') {
    const from = (location.state as any)?.from?.pathname
    return <Navigate to={from && from !== '/login' ? from : '/dashboard'} replace />
  }
  return <Layout />
}

// Show every failure to the user instead of swallowing it
function GlobalErrors() {
  useEffect(() => {
    const onReject = (e: PromiseRejectionEvent) => { const m = e.reason?.message || String(e.reason || ''); if (m) toast.error(m) }
    const onDb = (e: Event) => toast.error((e as CustomEvent<string>).detail)
    window.addEventListener('unhandledrejection', onReject); window.addEventListener('db-error', onDb)
    return () => { window.removeEventListener('unhandledrejection', onReject); window.removeEventListener('db-error', onDb) }
  }, [])
  return null
}

export default function App() {
  return (
    <AuthProvider>
      <GlobalErrors />
      <AppContent />
    </AuthProvider>
  )
}
