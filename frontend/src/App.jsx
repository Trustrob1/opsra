/**
 * App.jsx — Opsra application shell
 *
 * PWA-1 additions:
 *   - Mobile-responsive layout (useIsMobile hook)
 *   - Sidebar becomes a slide-in drawer on mobile (hamburger toggle)
 *   - Topbar adapts: hamburger left, simplified right on mobile
 *   - Drawer overlay + close-on-outside-tap
 *   - Push notification subscription triggered after login
 *   - Main content full-width on mobile (no sidebar offset)
 *
 * Structure:
 *   ┌─ ErrorBoundary   (9E-H: wraps entire app — catches render errors)
 *   ├─ LoginScreen     (shown when token === null)
 *   └─ AppShell        (shown when authenticated)
 *       ├─ Topbar      (fixed 60px — hamburger on mobile)
 *       ├─ Sidebar     (fixed 248px desktop, collapsible to 72px / slide drawer mobile)
 *       ├─ Main
 *       │   ├─ view === 'leads'        → LeadsPipeline
 *       │   └─ view === 'lead-profile' → LeadProfile
 *       ├─ AriaButton  (fixed FAB — always visible)
 *       ├─ AriaPanel   (fixed slide-in panel)
 *       └─ OnboardingChecklist
 *
 * Routing: Zustand view-state (no react-router — not in package.json).
 *
 * SECURITY (Technical Spec §11.1):
 *   - JWT held in Zustand and mirrored to local/sessionStorage (AUTH-SESSION-1).
 *   - Auth state survives refresh and restart while the session is valid (AUTH-SESSION-1).
 *   - 401 responses trigger silent JWT refresh via the global interceptor in
 *     frontend/src/services/api.js (9E-H).  If refresh fails, clearAuth() is
 *     called and this component re-renders to LoginScreen.
 */
import BranchSwitcher from './modules/hospitality/BranchSwitcher'   // BRANCHES-3a
import { useBranchStore } from './modules/hospitality/branchStore'
import { goHosp } from './modules/hospitality/hospNav'
import { getApprovalBranch } from './services/hospitality.service'
import useStockWaiting from './modules/hospitality/useStockWaiting'
import useRefundsWaiting from './modules/hospitality/useRefundsWaiting'
import { Undo2 } from 'lucide-react'
import RefundsModule from './modules/hospitality/RefundsModule'   // REFUND-1
import NavCount from './components/NavCount'
import { useState, useEffect, useRef, useCallback } from 'react'
import axios from 'axios'
import useAuthStore from './store/authStore'
import { ds } from './utils/ds'
import { useIsMobile } from './hooks/useIsMobile'
import UpdateNotice from './components/UpdateNotice'
import ErrorBoundary from './components/ErrorBoundary'
import LeadsPipeline from './modules/leads/LeadsPipeline'
import LeadProfile   from './modules/leads/LeadProfile'
import WhatsAppModule from './modules/whatsapp/WhatsAppModule'
import SupportModule from './modules/support/SupportModule'
import RenewalModule from './modules/renewal/RenewalModule'
import OpsModule     from './modules/ops/OpsModule'
import BusinessActivitiesModule from './modules/ops/BusinessActivitiesModule'
import ProjectPlannerModule from './modules/projectplanner/ProjectPlannerModule'
import TaskBoard     from './modules/tasks/TaskBoard'
import AdminModule   from './modules/admin/AdminModule'
import NotificationsDrawer from './modules/notifications/NotificationsDrawer'
import { isHotelManager, canSeeAdmin, hotelScreens, hotelHome, hotelTabs, HOTEL_TAB_SHORT, screenForAlert } from './utils/hotelJobs'   // MENU-1
import CommissionsModule   from './modules/commissions/CommissionsModule'
import DemoQueue from './modules/leads/DemoQueue'
import AriaButton from './modules/assistant/AriaButton'
import AriaPanel  from './modules/assistant/AriaPanel'
import OnboardingChecklist from './modules/onboarding/OnboardingChecklist'
import IOSInstallBanner from './components/IOSInstallBanner'
import { getBriefing } from './services/assistant.service'
import PrivacyPolicy from './pages/PrivacyPolicy'
import DataDeletion from './pages/DataDeletion'
import CreateOrg from "./modules/superadmin/CreateOrg.jsx"
import SuperadminShell from "./modules/superadmin/SuperadminShell.jsx"   // ACCOUNT-PLANS AP-8
import { getPlatformStatus } from "./services/accountPlan.service"      // ACCOUNT-PLANS AP-8
import ConversationsModule from './modules/conversations/ConversationsModule'
import KnowledgeModule from './modules/knowledge/KnowledgeModule'                 // WA-AUTO-4a
import WaSetupWizard from './modules/waonboarding/WaSetupWizard'                // WA-AUTO-3
import { getWaOnboarding } from './services/waOnboarding.service'              // WA-AUTO-3
import TermsOfService from './pages/TermsOfService'
import { _supabase } from './services/api'
import PublicCatalogShell from './catalog/PublicCatalogShell'
import ReportsModule from './modules/reports/ReportsModule'
import PerformanceModule from './modules/performance/PerformanceModule'
import EventFunnelsModule from './modules/funnels/EventFunnelsModule'   // FUNNEL-1B
import WaSignupPage from './pages/WaSignupPage'                      // WA-AUTO-5
import ChatSignupPage from './pages/ChatSignupPage'                  // WEB-ONLY-1b
import HotelSignupPage from './pages/HotelSignupPage'                // HOTEL-SIGNUP-1
import LaundryBookPage from './pages/LaundryBookPage'                // LAUNDRY-2
import LaundryOrderPage from './pages/LaundryOrderPage'              // LAUNDRY-2
import PartnerStartPage from './pages/PartnerStartPage'              // PARTNER-SIGNUP-1
import HotelSignupBanner from './modules/hotelsignup/HotelSignupBanner'
import SetupPlan from './modules/hotelsignup/SetupPlan'   // HOTEL-SETUP-PLAN-1
import { getHotelSignupStatus } from './services/hotelSignup.service'
import SitesModule from './modules/sites/SitesModule'                   // SITE-1A
import WebChatModule from './modules/webchat/WebChatModule'             // WEBCHAT-RESULTS-1
import InvoicesModule from './modules/invoices/InvoicesModule'          // INV-2
import InventoryModule from './modules/inventory/InventoryModule'       // STOCK-1
import HospitalityModule from './modules/hospitality/HospitalityModule'   // HOSP-1
import ReservationsModule from './modules/hospitality/ReservationsModule'   // HOSP-2a
import HousekeepingModule from './modules/hospitality/HousekeepingModule'   // HOSP-4a
import RestaurantModule from './modules/hospitality/RestaurantModule'   // HOSP-6a
import QuickActions from './modules/hospitality/QuickActions'   // QUICK-1
import GamesModule from './modules/hospitality/GamesModule'   // GAMES-1
import { StockHubModule } from './modules/hospitality/StockHub'              // STOCK-ONE-1
import StockRequestsModule from './modules/hospitality/StockRequestsModule'   // STORE-RECEIVE-1
import DeliveriesModule from './modules/deliveries/DeliveriesModule'    // DELIVERY-1
import SalesModule from './modules/sales/SalesModule'                   // SALE-1
import AccountsModule from './modules/accounts/AccountsModule'   // ACCOUNTS-1
import HrModule from './modules/hr/HrModule'   // HR-1
import MyWork from './modules/hr/MyWork'   // HR-2
import { getHrMe } from './services/hr.service'   // HR-2
import { setHotelPlan, useHotelPlan, planOpens } from './utils/hotelPlan'   // PLAN-HOTEL-1
import LockedFeature from './modules/billing/LockedFeature'   // PLAN-HOTEL-1
import PrintingSettings from './modules/invoices/PrintingSettings'     // PRINT-SET-1
import PinSignIn from './modules/auth/PinSignIn'                       // PIN-1
import StaffPinDialog from './modules/auth/StaffPinDialog'             // PIN-1
import { pinDevice, setPinResume } from './services/pin.service'       // PIN-1
import { getWebchatSettings } from './services/webchat.service'          // WEBCHAT-RESULTS-1: is the chat switched on (the Web chat menu item)
import BillingModule from './modules/billing/BillingModule'             // ACCOUNT-PLANS AP-3
import BillingBanner from './modules/billing/BillingBanner'             // ACCOUNT-PLANS AP-3
import PlanNotice from './modules/billing/PlanNotice'                   // ACCOUNT-PLANS AP-6
import LaundryPrices from './modules/laundry/LaundryPrices'   // LAUNDRY-1
import LaundryFees from './modules/laundry/LaundryFees'
import LaundryQr from './modules/laundry/LaundryQr'   // LAUNDRY-2
import LaundryOrders from './modules/laundry/LaundryOrders'   // LAUNDRY-3
import LaundryReports from './modules/laundry/LaundryReports'   // LAUNDRY-4
import LaundryDiscounts from './modules/laundry/LaundryDiscounts'
import LaundryMessages from './modules/laundry/LaundryMessages'
import OpsraMark from './components/OpsraMark'
import AppSidebar from './components/AppSidebar'   // NAV-3
import {
  Target, MessageSquare, MessageCircle, Ticket, RefreshCw, BarChart2,
  CheckSquare, Briefcase, ClipboardList, Settings, Bell, Circle,
  Menu, X, Eye, EyeOff, Lock, Mail, Lightbulb, Zap, AlertTriangle,
  ChevronRight, ChevronLeft, FolderKanban, Layers, CalendarClock, Globe, CreditCard, BookOpen, MessagesSquare, Receipt, Boxes, ShoppingCart, Wallet, Truck, IdCard, QrCode,
  Hotel, CalendarDays, Sparkles, UtensilsCrossed, Dices, PackagePlus,   // HOSP-1
  Tag,   // LAUNDRY-1
  BarChart3, Gift,   // LAUNDRY-4
} from 'lucide-react'
import OwnerDashboardPage from './pages/OwnerDashboardPage'
import SiteLandingPage from './pages/SiteLandingPage'   // SITE-LANDING
import HostLandingPage from './pages/HostLandingPage'   // HOST-1
import OwnerLandingPage from './pages/OwnerLandingPage'   // OWNER-LANDING-1
import ChiomaLandingPage from './pages/ChiomaLandingPage'   // CHIOMA-LANDING-1
import HospitalityLandingPage from './pages/HospitalityLandingPage'

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

// Auth service for password reset (avoids circular dependency with api.js which needs a token)
const _authPost  = (path, body)    => axios.post(`${BASE}${path}`, body)
const _authPatch = (path, body, token) => axios.patch(`${BASE}${path}`, body, { headers: { Authorization: `Bearer ${token}` } })

// ─── Session timeout (Phase 9D) ───────────────────────────────────────────────
let _idleLogout = false
// Idle limits now live in store/authStore.js (30 days when 'Keep me signed in', 12h otherwise)

// ─── Main sidebar collapse widths (desktop only — mobile drawer is unaffected) ─
const SIDEBAR_W_OPEN   = 248
const SIDEBAR_W_CLOSED = 72

// ─── Sidebar navigation definition ───────────────────────────────────────────
// REPORTS-DEPT-1 Phase 3: `group` added to collapse the flat 11-item list
// into 3 sections in the sidebar. Nothing else about each item changed —
// same id/label/icon/module/active fields every existing consumer reads.
const NAV = [
  { id: 'leads',    label: 'Lead Center', icon: 'leads', module: '01', active: true, group: 'sales_marketing' },
  { id: 'conversations', label: 'Conversations',      icon: 'conversations', module: '02',  active: true, group: 'sales_marketing' },
  { id: 'webchat', label: 'Web chat', icon: 'webchat', module: '16', active: true, group: 'sales_marketing' },   // WEBCHAT-RESULTS-1: right under Conversations
  { id: 'knowledge', label: 'Knowledge', icon: 'knowledge', module: '15', active: true, group: 'sales_marketing' },   // WA-AUTO-4a (WhatsApp-only businesses)
  { id: 'whatsapp', label: 'WhatsApp Engine',      icon: 'whatsapp', module: '03', active: true, group: 'sales_marketing' },
  { id: 'event-funnels', label: 'Event Funnels', icon: 'event-funnels', module: '13', active: true, group: 'sales_marketing' },   // FUNNEL-1B
  { id: 'sites', label: 'Sites', icon: 'sites', module: '14', active: true, group: 'sales_marketing' },   // SITE-1A
  { id: 'business-activities', label: 'Business Activities', icon: 'business-activities', module: '12', active: true, group: 'business_activities' },
  { id: 'hospitality', label: 'Home', icon: 'hospitality', module: '20', active: true, group: 'hospitality' },   // HOSP-1
  { id: 'hosp-quick', label: 'Quick Sale', icon: 'hosp-quick', module: '20', active: true, group: 'hospitality' },   // QUICK-1
  { id: 'hosp-res', label: 'Reservations', icon: 'hosp-res', module: '20', active: true, group: 'hospitality' },   // HOSP-2a
  { id: 'hosp-hk', label: 'Housekeeping', icon: 'hosp-hk', module: '20', active: true, group: 'hospitality' },   // HOSP-4a
  { id: 'hosp-rb', label: 'Restaurant & Bar', icon: 'hosp-rb', module: '20', active: true, group: 'hospitality' },   // HOSP-6a
  { id: 'hosp-games', label: 'Games', icon: 'hosp-games', module: '20', active: true, group: 'hospitality' },   // GAMES-1: managers (staff screens don't list it)
  { id: 'hosp-stock', label: 'Stock', icon: 'inventory', module: '20', active: true, group: 'hospitality' },   // STOCK-ONE-1
  { id: 'hosp-store', label: 'Stock requests', icon: 'hosp-store', module: '20', active: true, group: 'hospitality' },   // STORE-RECEIVE-1
  { id: 'hosp-refunds', label: 'Refunds', icon: 'hosp-refunds', module: '20', active: true, group: 'hospitality' },   // REFUND-1: owner and managers
  { id: 'laundry-orders', label: 'Orders', icon: 'laundry-orders', module: '23', active: true, group: 'laundry' },   // LAUNDRY-3
  { id: 'laundry-reports', label: 'Reports', icon: 'laundry-reports', module: '23', active: true, group: 'laundry' },   // LAUNDRY-4
  { id: 'laundry-prices', label: 'Services and prices', icon: 'laundry-prices', module: '23', active: true, group: 'laundry' },   // LAUNDRY-1
  { id: 'laundry-fees', label: 'Fees and delivery', icon: 'laundry-fees', module: '23', active: true, group: 'laundry' },
  { id: 'laundry-discounts', label: 'Discounts', icon: 'laundry-discounts', module: '23', active: true, group: 'laundry' },   // LAUNDRY-4
  { id: 'laundry-messages', label: 'Payments and messages', icon: 'laundry-messages', module: '23', active: true, group: 'laundry' },
  { id: 'laundry-qr', label: 'QR code', icon: 'laundry-qr', module: '23', active: true, group: 'laundry' },   // LAUNDRY-2
  { id: 'support',  label: 'Support Tickets',      icon: 'support', module: '04', active: true, group: 'operations' },
  { id: 'renewal',  label: 'Client Subscription',     icon: 'renewal', module: '05', active: true, group: 'operations' },
  { id: 'ops',      label: 'Operations Hub',     icon: 'ops', module: '06', active: true, group: 'operations' },
  { id: 'sales', label: 'Sales', icon: 'sales', module: '19', active: true, group: 'operations' },   // SALE-1
  { id: 'accounts', label: 'Accounts', icon: 'accounts', module: '21', active: true, group: 'operations' },   // ACCOUNTS-1
  { id: 'hr', label: 'HR', icon: 'hr', module: '22', active: true, group: 'operations' },   // HR-1
  { id: 'mywork', label: 'My work', icon: 'mywork', module: '22', active: true, group: 'operations' },   // HR-2
  { id: 'invoices', label: 'Invoices', icon: 'invoices', module: '17', active: true, group: 'operations' },   // INV-2
  { id: 'inventory', label: 'Inventory', icon: 'inventory', module: '18', active: true, group: 'operations' },   // STOCK-1
  { id: 'deliveries', label: 'Deliveries', icon: 'deliveries', module: '18', active: true, group: 'operations' },   // DELIVERY-1
  { id: 'tasks',    label: 'Tasks Board',            icon: 'tasks', module: '08', active: true, group: 'operations' },
  { id: 'commissions', label: 'Commissions',        icon: 'commissions', module: '09',  active: true, group: 'operations' },
  { id: 'performance', label: 'Performance Hub',    icon: 'performance', module: '07',  active: true, group: 'insights' },
  { id: 'reports',     label: 'Analytics', icon: 'reports', module: '10',  active: true, group: 'insights' },
  { id: 'project-planner', label: 'Project Planner', icon: 'project-planner', module: '11', active: true, group: 'insights' },
]

const NAV_GROUPS = [
  { id: 'laundry', label: 'Laundry' },   // LAUNDRY-1 (only shown to laundry businesses)
  { id: 'hospitality', label: 'Hotel & Shortlets' },   // HOSP-1 (only shown to hospitality businesses)
  { id: 'sales_marketing', label: 'Sales & Marketing' },
  { id: 'business_activities', label: 'Business Activities' },
  { id: 'operations',      label: 'Operations' },
  { id: 'insights',        label: 'Insights' },
]


// ─── Nav icon map (Lucide components keyed by nav id) ────────────────────────
const NAV_ICONS = {
  'laundry-orders': ClipboardList,   // LAUNDRY-3
  'laundry-prices': Tag,   // LAUNDRY-1
  'laundry-reports':   BarChart3,   // LAUNDRY-4
  'laundry-discounts': Gift,
  'laundry-messages':  MessageSquare,
  'laundry-fees':   Truck,
  'laundry-qr':     QrCode,   // LAUNDRY-2
  leads:         Target,
  conversations: MessageSquare,
  webchat:       MessagesSquare,   // WEBCHAT-RESULTS-1
  knowledge:     BookOpen,
  whatsapp:      MessageCircle,
  support:       Ticket,
  renewal:       RefreshCw,
  ops:           BarChart2,
  performance:   BarChart2,
  tasks:         CheckSquare,
  commissions:   Briefcase,
  reports:       ClipboardList,
  'project-planner': FolderKanban,
  'business-activities': Layers,
  'event-funnels': CalendarClock,   // FUNNEL-1B
  sites: Globe,   // SITE-1A
  invoices: Receipt,   // INV-2
  inventory: Boxes,   // STOCK-1
  hospitality: Hotel, 'hosp-res': CalendarDays, 'hosp-hk': Sparkles, 'hosp-rb': UtensilsCrossed, 'hosp-games': Dices, 'hosp-quick': Zap, 'hosp-store': PackagePlus, 'hosp-stock': Boxes, 'hosp-refunds': Undo2,   // HOSP-1
  deliveries: Truck,   // DELIVERY-1
  sales: ShoppingCart,   // SALE-1
  accounts: Wallet,   // ACCOUNTS-1
  hr: IdCard,   // HR-1
  mywork: CalendarClock,   // HR-2
}

// ─── Root ─────────────────────────────────────────────────────────────────────

export default function App() {
  const { token, setAuth } = useAuthStore()


  useEffect(() => {
    if (document.getElementById('opsra-fonts')) return
    const link  = document.createElement('link')
    link.id     = 'opsra-fonts'
    link.rel    = 'stylesheet'
    link.href   = 'https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700;800&display=swap'
    document.head.appendChild(link)
  }, [])

  useEffect(() => {
    if (document.getElementById('opsra-keyframes')) return
    const style = document.createElement('style')
    style.id    = 'opsra-keyframes'
    style.textContent = `
      @keyframes spin { to { transform: rotate(360deg); } }
      @keyframes fadeIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.4; } }
      @keyframes pulse-badge { 0%,100% { transform: scale(1); } 50% { transform: scale(1.2); } }
      @keyframes slideInLeft { from { transform: translateX(-100%); } to { transform: translateX(0); } }
      @keyframes slideInRight { from { transform: translateX(100%); } to { transform: translateX(0); } }
    `
    document.head.appendChild(style)
  }, [])

  if (window.location.pathname.startsWith('/catalog/') || window.location.pathname.startsWith('/shop/')) return <PublicCatalogShell />   // STORE-5: /shop/ is the short link
  if (window.location.pathname === '/privacy') return <PrivacyPolicy />
  if (window.location.pathname === '/data-deletion') return <DataDeletion />
  if (window.location.pathname.startsWith('/owner-dashboard/')) return <OwnerDashboardPage />
  if (window.location.pathname === '/terms') return <TermsOfService />
  if (window.location.pathname === '/auth/update-password') return <UpdatePasswordScreen />
  const _logMatch = window.location.pathname.match(/^\/log\/([a-f0-9]{64})$/)
  if (_logMatch) {
    const PublicLogPage = require('./pages/PublicLogPage').default
    return <PublicLogPage token={_logMatch[1]} />
  }
  // LAUNDRY-2 - a laundry's booking page (by QR code) and the customer's order page. No login.
  const _washOrder = window.location.pathname.match(/^\/wash\/order\/([A-Za-z0-9_-]{32,80})$/)
  if (_washOrder) {
    return <LaundryOrderPage token={_washOrder[1]} />
  }
  const _washBook = window.location.pathname.match(/^\/wash\/([A-Za-z0-9_-]{2,80})\/?$/)
  if (_washBook) {
    return <LaundryBookPage slug={_washBook[1]} />
  }
  // PARTNER-1A — a Launch Partner's permanent link: opens a fresh client brief form.
  const _partnerMatch = window.location.pathname.match(/^\/p\/([A-Za-z0-9_-]{6,64})$/)
  if (_partnerMatch) {
    const PartnerLinkPage = require('./pages/PartnerLinkPage').default
    return <PartnerLinkPage slug={_partnerMatch[1]} />
  }
  // GIVEAWAY-1 — a group giveaway page with the live slot counter.
  const _giveawayMatch = window.location.pathname.match(/^\/g\/([A-Za-z0-9_-]{6,64})$/)
  if (_giveawayMatch) {
    const GiveawayPage = require('./pages/GiveawayPage').default
    return <GiveawayPage slug={_giveawayMatch[1]} />
  }
  // WEBCHAT-1 — a business's public chat page (the key names the business; no login).
  const _chatMatch = window.location.pathname.match(/^\/c\/(wc_[A-Za-z0-9_-]{8,40})$/)
  if (_chatMatch) {
    const WebChatPage = require('./pages/WebChatPage').default
    return <WebChatPage chatKey={_chatMatch[1]} />
  }
  // BILL-4 — a business's invoice-style billing page (the token names the business; no login).
  // INV-3 — a customer's quote or invoice from a business on Opsra (no login; the token is the key)
  const _invMatch = window.location.pathname.match(/^\/i\/([A-Za-z0-9_-]{20,64})$/)
  if (_invMatch) {
    const InvoicePublicPage = require('./pages/InvoicePublicPage').default
    return <InvoicePublicPage token={_invMatch[1]} />
  }
  const _stMatch = window.location.pathname.match(/^\/st\/([A-Za-z0-9_-]{48})$/)   // LEDGER-2: the guest's statement
  if (_stMatch) {
    const StatementPublicPage = require('./pages/StatementPublicPage').default
    return <StatementPublicPage token={_stMatch[1]} />
  }
  const _payMatch = window.location.pathname.match(/^\/pay\/([A-Za-z0-9_-]{20,80})$/)
  if (_payMatch) {
    const PayLinkPage = require('./pages/PayLinkPage').default
    return <PayLinkPage token={_payMatch[1]} />
  }
  // HOSP-3 — a hotel or shortlet's public booking page (/stay/:slug) and the guest's own booking (/stay/manage/:token); no login.
  const _stayManage = window.location.pathname.match(/^\/stay\/manage\/([A-Za-z0-9_-]{16,80})$/)
  const _stayGroup = window.location.pathname.match(/^\/stay\/group\/([A-Za-z0-9_-]{16,80})$/)    // ONLINE-GROUP-1: the booker's page for several rooms
  const _stayMatch = window.location.pathname.match(/^\/stay\/([a-z0-9][a-z0-9-]{1,38}[a-z0-9])\/?$/)
  if (_stayManage || _stayGroup || _stayMatch) {
    const StayPage = require('./pages/StayPage').default
    return <StayPage slug={_stayMatch?.[1]} token={_stayManage?.[1]} groupToken={_stayGroup?.[1]} />
  }
  // HOSP-3k — a guest orders room service from the QR code in their room (/room/:code) and follows the order (/room/order/:token); no login.
  const _roomApprove = window.location.pathname.match(/^\/room\/approve\/([A-Za-z0-9_-]{16,80})$/)      // ROOMPIN-1: the room guest answers a visitor's request
  if (_roomApprove) {
    const RoomApprovePage = require('./pages/RoomApprovePage').default
    return <RoomApprovePage token={_roomApprove[1]} />
  }
  const _roomOrder = window.location.pathname.match(/^\/room\/order\/([A-Za-z0-9_-]{16,80})$/)
  const _roomRequest = window.location.pathname.match(/^\/room\/request\/([A-Za-z0-9_-]{16,80})$/)
  const _roomMatch = window.location.pathname.match(/^\/room\/([A-Za-z0-9_-]{16,80})$/)
  if (_roomOrder || _roomRequest || _roomMatch) {
    const RoomOrderPage = require('./pages/RoomOrderPage').default
    return <RoomOrderPage code={_roomMatch?.[1]} orderToken={_roomOrder?.[1]} requestToken={_roomRequest?.[1]} />
  }
  // ROOM-REQ-1 — an outside driver opens the trip link the hotel sends (/trip/:token); no login, no money.
  const _tripMatch = window.location.pathname.match(/^\/trip\/([A-Za-z0-9_-]{16,80})$/)
  if (_tripMatch) {
    const TripPage = require('./pages/TripPage').default
    return <TripPage token={_tripMatch[1]} />
  }
  // HOSP-9a — anyone in the restaurant orders from the QR code on their table (/table/:code); no login.
  const _tableMatch = window.location.pathname.match(/^\/table\/([A-Za-z0-9_-]{16,80})$/)
  if (_tableMatch) {
    const TableOrderPage = require('./pages/TableOrderPage').default
    return <TableOrderPage code={_tableMatch[1]} />
  }
  // BOOKING-1 — a lead's private booking page (the token names the lead and the business; no login).
  const _bookMatch = window.location.pathname.match(/^\/b\/([A-Za-z0-9_-]{20,64})$/)
  if (_bookMatch) {
    const BookingPage = require('./pages/BookingPage').default
    return <BookingPage token={_bookMatch[1]} />
  }
  // GIVEAWAY-1 — a winner's private page: preview, terms and payment.
  const _winnerMatch = window.location.pathname.match(/^\/w\/([A-Za-z0-9_-]{20,128})$/)
  if (_winnerMatch) {
    const WinnerPage = require('./pages/WinnerPage').default
    return <WinnerPage token={_winnerMatch[1]} />
  }
  // PARTNER-1B — Partner sign in / apply (/partner) and the partner portal (/partner/login?t=…).
  if (window.location.pathname === '/partner' || window.location.pathname === '/partner/login') {
    const PartnerPage = require('./pages/PartnerPage').default
    return <PartnerPage />
  }
  // SITE-1B — public brief-form link, spec §7.3. Tokens are secrets.token_urlsafe(32)
  // (~43 URL-safe base64 chars, no padding); the range below is a safe margin.
  const _formMatch = window.location.pathname.match(/^\/f\/([A-Za-z0-9_-]{20,80})$/)
  if (_formMatch) {
    const SiteBriefFormPage = require('./pages/SiteBriefFormPage').default
    return <SiteBriefFormPage token={_formMatch[1]} />
  }
  // SITE-2B — builder web editor/portal. Entry is always a magic link
  // (`/b/login?t=<token>`); the page reads `t` itself and owns every other
  // screen (My sites / Editor / Account) as in-memory view state, same
  // standalone-page pattern as SiteBriefFormPage above.
  // HOST-1 — public "Host with Opsra" page for people who built their site elsewhere: sign in, then upload.
  if (window.location.pathname === '/host') {
    return <HostLandingPage />
  }
  // WA-AUTO-5 — public sign-up for WhatsApp-automation-only businesses.
  if (window.location.pathname === '/start/whatsapp') {
    return <WaSignupPage />
  }
  // WEB-ONLY-1b — public sign-up for web-chat-only businesses (Chioma on the website).
  if (window.location.pathname === '/start/chat') {
    return <ChatSignupPage />
  }
  // HOTEL-SIGNUP-1 — public sign-up for hotels and shortlets.
  if (window.location.pathname.startsWith('/go/')) {      // PARTNER-SIGNUP-1: the QR on a partner's Setup Pack
    return <PartnerStartPage />
  }
  if (window.location.pathname === '/start/hotel') {
    return <HotelSignupPage />
  }
  // OWNER-LANDING-1 — public landing page + pricing for business owners.
  if (window.location.pathname === '/business') {
    return <OwnerLandingPage />
  }
  // CHIOMA-LANDING-1 — public landing page for Chioma, the web chat assistant.
  if (window.location.pathname === '/chioma') {
    return <ChiomaLandingPage />
  }
  // HOSP-LANDING-1 — public landing page for Opsra hospitality (hotels, restaurants, bars).
  if (window.location.pathname === '/hospitality') {
    return <HospitalityLandingPage />
  }
  // SITE-LANDING — public builder landing page + sign-in. `/b/*` with no magic-link
  // token (bookmarked, or the link was already used) lands here instead of a dead end.
  if (
    window.location.pathname === '/sites' ||
    window.location.pathname === '/builders' ||
    (window.location.pathname.startsWith('/b/') && !new URLSearchParams(window.location.search).get('t'))
  ) {
    return <SiteLandingPage />
  }
  if (window.location.pathname.startsWith('/b/')) {
    const BuilderPortalPage = require('./pages/BuilderPortalPage').default
    return <BuilderPortalPage />
  }
  if (!token) return <LoginScreen onAuth={setAuth} />
  return (
    <ErrorBoundary>
      <AppShell />
      <UpdateNotice />   {/* UPDATE-NOTICE-1: signed-in staff only, never on the public pages */}
    </ErrorBoundary>
  )
}

// ─── Update Password screen (reset link landing page) ────────────────────────

function UpdatePasswordScreen() {
  const { setAuth } = useAuthStore()

  // Supabase embeds the token in the URL hash as access_token
  const [accessToken] = useState(() => {
    const h = new URLSearchParams(window.location.hash.replace('#', ''))
    const q = new URLSearchParams(window.location.search)
    return h.get('access_token') || q.get('access_token') || null
  })
  const [errorCode] = useState(() => {
    const h = new URLSearchParams(window.location.hash.replace('#', ''))
    const q = new URLSearchParams(window.location.search)
    return h.get('error_code') || q.get('error_code') || null
  })
  const [errorDesc] = useState(() => {
    const h = new URLSearchParams(window.location.hash.replace('#', ''))
    const q = new URLSearchParams(window.location.search)
    return h.get('error_description') || q.get('error_description') || null
  })

  const [password, setPassword]   = useState('')
  const [confirm, setConfirm]     = useState('')
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState(
    errorCode ? (errorCode === 'otp_expired'
      ? 'This reset link has expired. Please request a new one.'
      : decodeURIComponent((errorDesc ?? '').replace(/\+/g, ' ')) || 'Invalid reset link.')
    : null
  )
  const [done, setDone]           = useState(false)
  const [showPwd, setShowPwd]     = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)

  const handleSubmit = async () => {
    if (!password || password.length < 8) { setError('Password must be at least 8 characters.'); return }
    if (password !== confirm) { setError('Passwords do not match.'); return }
    if (!accessToken) { setError('Invalid or missing reset token. Please request a new reset link.'); return }
    setLoading(true)
    setError(null)
    try {
      await _authPatch('/api/v1/auth/update-password', { new_password: password }, accessToken)
      setDone(true)
      // Redirect to login after 3 seconds
      setTimeout(() => { window.location.href = '/' }, 3000)
    } catch (e) {
      const msg = e?.response?.data?.detail?.message
      setError(msg || 'Password update failed. The link may have expired — please request a new one.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: ds.light, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
      <div style={{ background: 'white', border: `1px solid ${ds.border}`, borderRadius: 28, padding: '48px 44px', width: '100%', maxWidth: 420, boxShadow: '0 24px 60px rgba(20,24,31,0.10)' }}>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
          <OpsraMark size={44} />
          <div>
            <p style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 22, color: ds.dark, margin: 0 }}>Opsra</p>
            <p style={{ fontSize: 11, color: '#5B6270', letterSpacing: '1px', textTransform: 'uppercase', margin: 0 }}>AI Growth System</p>
          </div>
        </div>

        {done ? (
          <>
            <div style={{ display:'flex',justifyContent:'center',marginBottom:16}}><CheckSquare size={40} color={ds.green} strokeWidth={1.5} /></div>
            <h1 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 22, color: ds.dark, margin: '0 0 12px', textAlign: 'center' }}>Password updated</h1>
            <p style={{ fontSize: 13, color: '#5B6270', textAlign: 'center', lineHeight: 1.6 }}>
              Your password has been changed successfully.<br />
              Redirecting you to sign in…
            </p>
          </>
        ) : (
          <>
            <h1 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 24, color: ds.dark, margin: '0 0 8px' }}>Set new password</h1>
            <p style={{ fontSize: 13, color: '#5B6270', marginBottom: 28, lineHeight: 1.6 }}>Choose a strong password for your Opsra account.</p>

            {error && (
              <div style={{ background: '#FDECEA', border: '1px solid #F5C6C2', borderRadius: 8, padding: '10px 14px', marginBottom: 20 }}>
                <p style={{ fontSize: 13, color: '#B3261E', margin: 0 }}>{error}</p>
                {(errorCode || !accessToken) && (
                  <a href="/" style={{ fontSize: 12, color: '#1F54B8', display: 'block', marginTop: 8, textDecoration: 'underline' }}>
                    ← Back to sign in to request a new link
                  </a>
                )}
              </div>
            )}

            {!errorCode && accessToken && (
              <>
                {/* AI-SUGGEST-1 eye toggle state */}
            <label style={loginLabel}>New password</label>
            <div style={{ position: 'relative', marginBottom: 20 }}>
              <input
                type={showPwd ? 'text' : 'password'} placeholder="Min 8 characters"
                value={password} onChange={e => { setPassword(e.target.value); setError(null) }}
                onKeyDown={e => { if (e.key === 'Enter') handleSubmit() }}
                style={{ ...loginInput, marginBottom: 0, paddingRight: 44 }}
              />
              <button
                type="button" onClick={() => setShowPwd(p => !p)}
                style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#5B6270', fontSize: 16, padding: 4, lineHeight: 1 }}
                title={showPwd ? 'Hide password' : 'Show password'}
              >{showPwd ? <EyeOff size={16} /> : <Eye size={16} />}</button>
            </div>
            <label style={loginLabel}>Confirm new password</label>
            <div style={{ position: 'relative', marginBottom: 28 }}>
              <input
                type={showConfirm ? 'text' : 'password'} placeholder="Repeat your password"
                value={confirm} onChange={e => { setConfirm(e.target.value); setError(null) }}
                onKeyDown={e => { if (e.key === 'Enter') handleSubmit() }}
                style={{ ...loginInput, marginBottom: 0, paddingRight: 44 }}
              />
              <button
                type="button" onClick={() => setShowConfirm(p => !p)}
                style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#5B6270', fontSize: 16, padding: 4, lineHeight: 1 }}
                title={showConfirm ? 'Hide password' : 'Show password'}
              >{showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}</button>
            </div>
                <button onClick={handleSubmit} disabled={loading} style={loginBtn(loading)}>
                  {loading ? <Spinner label="Updating…" /> : 'Set New Password'}
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// ─── Login screen ─────────────────────────────────────────────────────────────

function LoginScreen({ onAuth }) {
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState(null)

  const [keepSignedIn, setKeepSignedIn] = useState(true)   // AUTH-SESSION-1
  const [idleMsg] = useState(() => {
    if (_idleLogout) { _idleLogout = false; return true }
    return false
  })

  // Forgot password flow: 'login' | 'forgot' | 'reset_sent'
  const [forgotView, setForgotView]   = useState('login')
  const [forgotEmail, setForgotEmail] = useState('')
  const [forgotLoading, setForgotLoading] = useState(false)
  const [forgotError, setForgotError]   = useState(null)

  const handleForgotSubmit = async () => {
    if (!forgotEmail.trim()) { setForgotError('Please enter your email address.'); return }
    setForgotLoading(true)
    setForgotError(null)
    try {
      await _authPost('/api/v1/auth/reset-password', { email: forgotEmail.trim().toLowerCase() })
      setForgotView('reset_sent')
    } catch {
      // Always show success — never reveal if email exists
      setForgotView('reset_sent')
    } finally {
      setForgotLoading(false)
    }
  }

  const [usePin, setUsePin] = useState(() => !!pinDevice()?.token)   // PIN-1: an approved device opens on the names
  const [showLoginPwd, setShowLoginPwd] = useState(false)
  const [mfaStep, setMfaStep]           = useState(false)
  const [mfaCode, setMfaCode]       = useState('')
  const [pendingAuth, setPendingAuth] = useState(null)

  const handleLogin = async () => {
    if (!email || !password) { setError('Email and password are required.'); return }
    setLoading(true)
    setError(null)
    try {
      const res = await axios.post(`${BASE}/api/v1/auth/login`, { email, password })
      if (res.data.success) {
        const { access_token, refresh_token, user, mfa_required, factor_id } = res.data.data
        if (mfa_required && factor_id) {
          setPendingAuth({ access_token, factor_id, user })
          setMfaStep(true)
          return
        }
        await _finishLogin(access_token, user, refresh_token)
      } else {
        setError(res.data.error?.message ?? res.data.error ?? 'Login failed')
      }
    } catch (err) {
      const status = err?.response?.status
      if (status === 401 || status === 400) setError('Invalid email or password.')
      else setError('Unable to connect — please try again.')
    } finally {
      setLoading(false)
    }
  }

  const handleMfaVerify = async () => {
    if (!mfaCode || mfaCode.length !== 6) { setError('Enter the 6-digit code from your authenticator app.'); return }
    setLoading(true)
    setError(null)
    try {
      const { access_token, factor_id, user } = pendingAuth
      const challengeRes = await axios.post(
        `${BASE}/api/v1/auth/mfa/challenge`,
        { factor_id },
        { headers: { Authorization: `Bearer ${access_token}` } },
      )
      const { challenge_id } = challengeRes.data.data
      const verifyRes = await axios.post(
        `${BASE}/api/v1/auth/mfa/verify`,
        { factor_id, challenge_id, code: mfaCode },
        { headers: { Authorization: `Bearer ${access_token}` } },
      )
      await _finishLogin(verifyRes.data.data.access_token, user, verifyRes.data.data.refresh_token)
    } catch (err) {
      const status = err?.response?.status
      if (status === 422) setError('Invalid code. Please try again.')
      else setError('Verification failed. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const _finishLogin = async (access_token, user, refresh_token, keep = keepSignedIn) => {
    // refresh_token may be missing (older API); store null so keep/expiry still apply
    const refresh = refresh_token ?? null
    try {
      const meRes = await axios.get(`${BASE}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${access_token}` },
      })
      onAuth(access_token, meRes.data?.data ?? user, refresh, keep)
    } catch {
      onAuth(access_token, user, refresh, keep)
    }
    // PWA-1: subscribe to push notifications after login (non-blocking)
    if (typeof window.opsraSubscribeToPush === 'function') {
      window.opsraSubscribeToPush(access_token)
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') mfaStep ? handleMfaVerify() : handleLogin()
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: ds.light, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
      <div style={{
        background:   'white',
        border:       `1px solid ${ds.border}`,
        borderRadius: 28,
        padding:      '48px 44px',
        width:        '100%',
        maxWidth:     420,
        boxShadow:    '0 24px 60px rgba(20,24,31,0.10)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
          <OpsraMark size={44} />
          <div>
            <p style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 22, color: ds.dark, margin: 0 }}>Opsra</p>
            <p style={{ fontSize: 11, color: '#5B6270', letterSpacing: '1px', textTransform: 'uppercase', margin: 0 }}>AI Growth System</p>
          </div>
        </div>

        {usePin ? (
          <PinSignIn onSignedIn={(s) => _finishLogin(s.access_token, s.user, s.refresh_token, false)}
            onUseEmail={(message) => { setUsePin(false); if (message) setError(message) }} />
        ) : mfaStep ? (
          <>
            <h1 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 22, color: ds.dark, margin: '0 0 8px' }}>Two-factor authentication</h1>
            <p style={{ fontSize: 13, color: '#5B6270', marginBottom: 24, lineHeight: 1.6 }}>Enter the 6-digit code from your authenticator app.</p>
            <label style={loginLabel}>Authentication code</label>
            <input
              type="text" inputMode="numeric" placeholder="000000" maxLength={6}
              value={mfaCode} onChange={e => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={handleKeyDown} autoComplete="one-time-code"
              style={{ ...loginInput, marginBottom: 24, letterSpacing: '0.3em', textAlign: 'center', fontSize: 22 }}
            />
            {error && <p style={{ fontSize: 13, color: '#B3261E', marginBottom: 16 }}>{error}</p>}
            <button onClick={handleMfaVerify} disabled={loading} style={loginBtn(loading)}>
              {loading ? <Spinner label="Verifying…" /> : 'Verify code'}
            </button>
            <button onClick={() => { setMfaStep(false); setPendingAuth(null); setMfaCode(''); setError(null) }}
              style={{ width: '100%', background: 'none', border: 'none', marginTop: 12, fontSize: 13, color: '#5B6270', cursor: 'pointer', textDecoration: 'underline' }}>
              ← Back to sign in
            </button>
          </>
        ) : forgotView === 'forgot' ? (
          <>
            <h1 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 22, color: ds.dark, margin: '0 0 8px' }}>Reset your password</h1>
            <p style={{ fontSize: 13, color: '#5B6270', marginBottom: 24, lineHeight: 1.6 }}>Enter your email address and we'll send you a reset link.</p>
            <label style={loginLabel}>Email address</label>
            <input
              type="email" placeholder="you@example.com"
              value={forgotEmail} onChange={e => setForgotEmail(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') handleForgotSubmit() }}
              autoComplete="email"
              style={{ ...loginInput, marginBottom: 24 }}
            />
            {forgotError && <p style={{ fontSize: 13, color: '#B3261E', marginBottom: 16 }}>{forgotError}</p>}
            <button onClick={handleForgotSubmit} disabled={forgotLoading} style={loginBtn(forgotLoading)}>
              {forgotLoading ? <Spinner label="Sending…" /> : 'Send Reset Link'}
            </button>
            <button
              onClick={() => { setForgotView('login'); setForgotError(null) }}
              style={{ width: '100%', background: 'none', border: 'none', marginTop: 12, fontSize: 13, color: '#5B6270', cursor: 'pointer', textDecoration: 'underline' }}
            >
              ← Back to sign in
            </button>
          </>
        ) : forgotView === 'reset_sent' ? (
          <>
            <div style={{ display:'flex',justifyContent:'center',marginBottom: 16 }}><Mail size={40} color={ds.teal} strokeWidth={1.5} /></div>
            <h1 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 22, color: ds.dark, margin: '0 0 12px', textAlign: 'center' }}>Check your email</h1>
            <p style={{ fontSize: 13, color: '#5B6270', marginBottom: 24, lineHeight: 1.6, textAlign: 'center' }}>
              If an account exists for <strong style={{ color: '#5B6270' }}>{forgotEmail}</strong>, a reset link has been sent.<br />
              The link expires in 1 hour.
            </p>
            <p style={{ fontSize: 12, color: '#5B6270', background: '#F6F7FA', borderRadius: 8, padding: '10px 14px', lineHeight: 1.6, marginBottom: 20 }}>
              Didn't receive it? Check your spam folder, or contact your administrator who can send the link directly.
            </p>
            <button
              onClick={() => { setForgotView('login'); setForgotError(null); setForgotEmail('') }}
              style={loginBtn(false)}
            >
              Back to sign in
            </button>
          </>
        ) : (
          <>
            <h1 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 26, color: ds.dark, margin: '0 0 8px' }}>Welcome back</h1>
            <p style={{ fontSize: 14, color: '#5B6270', marginBottom: 28, lineHeight: 1.6 }}>Sign in to access your operations dashboard.</p>
            <label style={loginLabel}>Email address</label>
            <input type="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} onKeyDown={handleKeyDown} autoComplete="email" style={loginInput} />
            <label style={loginLabel}>Password</label>
            <div style={{ position: 'relative', marginBottom: 24 }}>
              <input
                type={showLoginPwd ? 'text' : 'password'}
                placeholder="••••••••" value={password}
                onChange={e => setPassword(e.target.value)}
                onKeyDown={handleKeyDown} autoComplete="current-password"
                style={{ ...loginInput, marginBottom: 0, paddingRight: 44 }}
              />
              <button
                type="button" onClick={() => setShowLoginPwd(p => !p)}
                style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#5B6270', fontSize: 16, padding: 4, lineHeight: 1 }}
                title={showLoginPwd ? 'Hide password' : 'Show password'}
              >{showLoginPwd ? <EyeOff size={16} /> : <Eye size={16} />}</button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, fontSize: 13, color: '#5B6270', cursor: 'pointer', userSelect: 'none' }}>
              <input
                type="checkbox"
                checked={keepSignedIn}
                onChange={(e) => setKeepSignedIn(e.target.checked)}
                style={{ width: 16, height: 16, accentColor: '#2467E3', cursor: 'pointer' }}
              />
              Keep me signed in
            </label>
            {idleMsg && (
              <div style={{ background: '#E4EDFD', border: '1px solid #C9DAF8', borderRadius: 8, padding: '10px 14px', marginBottom: 16, fontSize: 13, color: '#1F54B8', lineHeight: 1.5 }}>
                <span style={{display:'inline-flex',alignItems:'center',gap:6}}><Lock size={14} />You have been logged out due to inactivity.</span>
              </div>
            )}
            {error && <p style={{ fontSize: 13, color: '#B3261E', marginBottom: 16 }}>{error}</p>}
            <button onClick={handleLogin} disabled={loading} style={loginBtn(loading)}>
              {loading ? <Spinner label="Signing in…" /> : 'Sign In'}
            </button>
            <p style={{ fontSize: 12, color: '#5B6270', textAlign: 'center', marginTop: 16 }}>
              <button
                onClick={() => { setForgotView('forgot'); setForgotEmail(''); setForgotError(null) }}
                style={{ background: 'none', border: 'none', color: '#1F54B8', cursor: 'pointer', fontSize: 12, textDecoration: 'underline', padding: 0 }}
              >
                Forgot your password?
              </button>
            </p>
            {pinDevice()?.token && (
              <p style={{ textAlign: 'center', margin: '8px 0 0' }}>
                <button type="button" onClick={() => { setError(null); setUsePin(true) }} style={{ background: 'none', border: 'none', color: '#1F54B8', cursor: 'pointer', fontSize: 14, fontWeight: 600, textDecoration: 'underline', padding: 4 }}>Sign in with a PIN</button>
              </p>)}
            <p style={{ fontSize: 11, color: '#5B6270', textAlign: 'center', marginTop: 8 }}>
              <a href="/privacy" style={{ color: '#5B6270', textDecoration: 'none' }}>Privacy Policy</a>
              {" · "}
              <a href="/terms" style={{ color: '#5B6270', textDecoration: 'none' }}>Terms of Service</a>
            </p>
          </>
        )}
      </div>
    </div>
  )
}

// ─── App shell ────────────────────────────────────────────────────────────────

function AppShell() {
  const { user, clearAuth }       = useAuthStore()
  const org = user
  const isMobile                  = useIsMobile()
  const [activeNav, setActiveNav] = useState('leads')
  const [sidebarOpen, setSidebarOpen] = useState(false)    // mobile drawer state
  const sidebarRef = useRef(null)

  // Desktop sidebar collapsed/expanded — persisted preference (mirrors AdminModule pattern)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('main_sidebar_collapsed') === 'true'
    } catch { return false }
  })

  function toggleSidebarCollapsed() {
    setSidebarCollapsed(prev => {
      const next = !prev
      try { localStorage.setItem('main_sidebar_collapsed', String(next)) } catch {}
      return next
    })
  }

  // Close drawer when tapping backdrop on mobile
  const handleBackdropClick = () => setSidebarOpen(false)

  // Close drawer on nav click on mobile
  const closeSidebarOnMobile = () => { if (isMobile) setSidebarOpen(false) }

  // ── Session idle timeout (Phase 9D → AUTH-SESSION-1) ────────────────────
  // Timestamp based: record activity (throttled in the store) and check on a
  // timer and whenever the tab becomes visible again.
  useEffect(() => {
    const store = useAuthStore.getState
    const check = () => {
      if (store().isSessionExpired()) { _idleLogout = true; clearAuth() }
    }
    const touch = () => store().touchActivity()
    const EVENTS = ['mousemove', 'keydown', 'mousedown', 'touchstart', 'scroll']
    EVENTS.forEach(ev => window.addEventListener(ev, touch, { passive: true }))
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVisible)
    const iv = setInterval(check, 60 * 1000)
    check()
    return () => {
      clearInterval(iv)
      document.removeEventListener('visibilitychange', onVisible)
      EVENTS.forEach(ev => window.removeEventListener(ev, touch))
    }
  }, [clearAuth])

  const _userTemplate = user?.roles?.template ?? ''
  // AP-8: Sites and Superadmin belong to Opsra's own organisation only. This hides them; the server checks again on every route.
  const [isPlatformOrg, setIsPlatformOrg] = useState(false)
  // WA-AUTO-1: 'wa_automation' orgs see the inbox, billing and admin only. Remembered locally so the first paint is right; the server is the real gate.
  // WEB-ONLY-1b: 'web_chat' orgs (Chioma on the website) see the same trimmed app, with their own admin tabs and no WhatsApp set-up wizard.
  const [productMode, setProductMode] = useState(() => {
    try { const v = localStorage.getItem('opsra_product_mode'); return v === 'wa_automation' || v === 'web_chat' ? v : 'full' } catch { return 'full' }
  })
  // HOSP-1: a business switched to the hospitality vertical gets the hotel menu; remembered locally for the first paint, the server is the real gate.
  const [vertical, setVertical] = useState(() => {
    try { const v = localStorage.getItem('opsra_vertical'); return v === 'hospitality' || v === 'laundry' ? v : 'general' } catch { return 'general' }
  })
  const isHospitality = vertical === 'hospitality'
  const isLaundry = vertical === 'laundry'   // LAUNDRY-1: its own menu; none of the sales, marketing or hotel screens
  const branchId = useBranchStore((s) => s.branchId)     // BRANCHES-3a: hotel screens start afresh for the chosen branch
  const stockWaiting = useStockWaiting(isHospitality)    // NAV-BADGE-1
  const [approvalOpened, setApprovalOpened] = useState(0)     // APPROVE-OPEN-1: start Reservations afresh, even if it is already open
  const [pointOnly, setPointOnly] = useState(false)   // SALES-LOGIN-1: a cashier limited to their sales point's screens
  const hotelManager = ['owner', 'ops_manager'].includes(user?.roles?.template)
    || ['is_admin', 'manage_property_settings'].some((k) => user?.roles?.permissions?.[k] === true)     // same people the server calls managers
  const refundsWaiting = useRefundsWaiting(isHospitality && hotelManager)   // REFUND-1
  const isWaOnly = productMode === 'wa_automation'
  const isChatOnly = productMode === 'web_chat'
  const isNoCrm = isWaOnly || isChatOnly
  // WEBCHAT-RESULTS-1: show the Web chat menu item only when the website chat is switched on. Only the owner, operations manager and admin can read the settings
  // (everyone else gets a 403 and never sees the item); the page checks the role again on the server.
  const [webchatOn, setWebchatOn] = useState(false)
  useEffect(() => {
    if (!user?.id || !['owner', 'ops_manager', 'admin'].includes(user?.roles?.template ?? '')) { setWebchatOn(false); return undefined }
    let live = true
    getWebchatSettings().then((d) => { if (live) setWebchatOn(!!d?.config?.enabled) }).catch(() => { if (live) setWebchatOn(false) })
    return () => { live = false }
  }, [user])
  // WA-AUTO-3: the owner of a WhatsApp-only business sees the set-up wizard until it is finished (or put off for now).
  const [waWizard, setWaWizard] = useState('unknown')   // unknown | show | hide
  useEffect(() => {
    if (!isWaOnly || !user || !['owner', 'ops_manager'].includes(user?.roles?.template ?? '')) { setWaWizard('hide'); return undefined }
    let live = true
    getWaOnboarding().then((s) => { if (live) setWaWizard(s?.completed ? 'hide' : 'show') }).catch(() => { if (live) setWaWizard('hide') })
    return () => { live = false }
  }, [isWaOnly, user?.id])
  useEffect(() => {
    let live = true
    if (!user) { setIsPlatformOrg(false); setHotelPlan(null); setPointOnly(false); return undefined }
    getPlatformStatus().then((r) => {
      if (!live) return
      setIsPlatformOrg(!!r?.is_platform)
      setHotelPlan(r?.hotel_plan || null)   // PLAN-HOTEL-1
      setPointOnly(!!r?.point_only)   // SALES-LOGIN-1
      const m = r?.product_mode === 'wa_automation' || r?.product_mode === 'web_chat' ? r.product_mode : 'full'
      setProductMode(m)
      try { localStorage.setItem('opsra_product_mode', m) } catch {}
      const vt = ['hospitality', 'laundry'].includes(r?.vertical) ? r.vertical : 'general'   // HOSP-1, LAUNDRY-1
      setVertical(vt)
      try { localStorage.setItem('opsra_vertical', vt) } catch { /* storage unavailable */ }
    }).catch(() => { if (live) setIsPlatformOrg(false) })
    return () => { live = false }
  }, [user?.id])
  const hotelPlan = useHotelPlan()   // PLAN-HOTEL-1
  // HOTEL-SIGNUP-1: waiting for approval / free trial. Asked again when the screen changes, so approval shows without signing in again.
  const [hotelSignup, setHotelSignup] = useState(null)
  const [signupTick, setSignupTick] = useState(0)
  useEffect(() => {
    let live = true
    if (!user || !isHospitality) { setHotelSignup(null); return undefined }
    getHotelSignupStatus().then((r) => { if (live) setHotelSignup(r) }).catch(() => { if (live) setHotelSignup({}) })   // {} = not a waiting hotel
    return () => { live = false }
  }, [user?.id, isHospitality, signupTick])
  const awaitingApproval = hotelSignup?.approval === 'pending'
  const trialEnded = !!hotelSignup?.trial?.ended
  const [hrMe, setHrMe] = useState(null)   // HR-2: my shifts menu, and heads of department
  useEffect(() => {
    let live = true
    setHrMe(null)
    if (user) getHrMe().then((r) => { if (live) setHrMe(r) }).catch(() => { /* HR is simply not shown */ })
    return () => { live = false }
  }, [user?.id])
  // REPORTS-DEPT-1 Phase 2/3: a department-scoped role (department_id set
  // on their role, e.g. "Marketing Lead") can now also see Reports —
  // mirrors ReportsModule.jsx's own RBAC gate exactly, so nav visibility
  // and actual page access never disagree.
  const _departmentId = user?.roles?.department_id ?? null
  // ACCOUNTS-1: who sees Accounts
  const canAccounts = _userTemplate !== 'affiliate_partner' && (['owner', 'ops_manager'].includes(_userTemplate)
    || ['is_admin', 'expenses_record', 'expenses_view_all', 'expenses_approve', 'expenses_settings', 'cash_handle', 'bills_record', 'bills_pay'].some((k) => user?.roles?.permissions?.[k] === true))
  // HR-1: the owner, operations manager, admins and roles ticked "Manage HR" (the server decides again)
  const canHr = _userTemplate !== 'affiliate_partner' && (['owner', 'ops_manager'].includes(_userTemplate)
    || ['is_admin', 'hr_manage'].some((k) => user?.roles?.permissions?.[k] === true) || (hrMe?.head_of?.length || 0) > 0)   // HR-2: department heads
  // MENU-1: in a hotel, staff who are not managers see only the screens of their job.
  const hotelStaff = isHospitality && _userTemplate !== 'affiliate_partner' && !isHotelManager(user)
  const staffScreens = hotelStaff ? hotelScreens(user, { canHr, canAccounts, hasDepartment: !!_departmentId, pointOnly }) : null
  // PLAN-HOTEL-2: no housekeeping in the plan = not one of their screens (unless it's the only one they have, which then explains why)
  if (staffScreens && staffScreens.size > 1 && !planOpens(hotelPlan, 'hotel_housekeeping')) staffScreens.delete('hosp-hk')
  const showAdmin = !hotelStaff || canSeeAdmin(user)
  const laundryManager = ['owner', 'ops_manager', 'admin'].includes(_userTemplate) || user?.roles?.permissions?.is_admin === true   // LAUNDRY-1 (the server decides again)
  const visibleNav = NAV.filter(item => {
    if (hotelStaff) return staffScreens.has(item.id)
    if (isLaundry) return item.group === 'laundry' && laundryManager
    if (item.group === 'laundry') return false
    // HOSP-1: the hotel menu belongs to hospitality businesses; they see it instead of the sales-and-marketing items
    if (item.id === 'hospitality' && !hotelManager) return false   // DASH-2: Home is the owner's and manager's dashboard
    if (item.id === 'hosp-refunds' && !hotelManager) return false   // REFUND-1: guests' account details are for managers
    if (isHospitality && item.id === 'inventory' && _userTemplate !== 'inventory_manager') return false   // STOCK-ONE-1: hotels use Stock
    if (item.group === 'hospitality') return isHospitality && _userTemplate !== 'affiliate_partner' && _userTemplate !== 'inventory_manager'
    if (isHospitality && !['conversations', 'sales', 'accounts', 'hr', 'mywork', 'invoices', 'inventory', 'reports'].includes(item.id)) return false   // everything else is for other kinds of business
    // STOCK-4: the Inventory Manager sees Inventory and nothing else (the server answers 403 everywhere else)
    if (_userTemplate === 'inventory_manager') return item.id === 'inventory' || item.id === 'deliveries' || (item.id === 'mywork' && !!hrMe?.my_work) || (item.id === 'hr' && canHr)
    // SCOPE-1: everyone but affiliates; reps see only their own sales there
    if (item.id === 'deliveries') return _userTemplate !== 'affiliate_partner'
    // WEBCHAT-RESULTS-1: Web chat results for the owner, operations manager and admin of a business whose website chat is switched on
    if (item.id === 'webchat') return webchatOn && ['owner', 'ops_manager', 'admin'].includes(_userTemplate) && !isWaOnly
    // INV-2: Invoices for every product mode, but not for affiliate partners
    if (item.id === 'invoices') return _userTemplate !== 'affiliate_partner'
    // STOCK-1: Inventory for every product mode too (plan feature inventory; the page explains when it's not in the plan)
    if (item.id === 'inventory') return _userTemplate !== 'affiliate_partner'
    // SALE-1: Make a sale goes with Inventory (the page explains when stock is off)
    if (item.id === 'sales') return _userTemplate !== 'affiliate_partner'
    // ACCOUNTS-1: owners, managers, and roles ticked for Accounts (the server decides again)
    if (item.id === 'accounts') return canAccounts
    if (item.id === 'hr') return canHr
    if (item.id === 'mywork') return !!hrMe?.my_work
    if (isNoCrm) return item.id === 'conversations' || item.id === 'knowledge'
    if (item.id === 'knowledge') return false
    if (item.id === 'ops'     && ['sales_agent', 'affiliate_partner'].includes(_userTemplate)) return false
    // FUNNEL-1B: Event Funnels — owner / ops_manager (edit) and admin (read-only)
    if (item.id === 'event-funnels' && !['owner', 'ops_manager', 'admin'].includes(_userTemplate)) return false
    // SITE-1A: Sites — owner / ops_manager (edit) and admin (read-only), same gate as Event Funnels
    if (item.id === 'sites' && (!isPlatformOrg || !['owner', 'ops_manager', 'admin'].includes(_userTemplate))) return false
    if (item.id === 'reports' && !['owner', 'ops_manager'].includes(_userTemplate) && !_departmentId) return false
    // Project Planner: owner + ops_manager only — a planning tool for leadership, not day-to-day staff
    if (item.id === 'project-planner' && !['owner', 'ops_manager'].includes(_userTemplate)) return false
    // Performance Hub: visible to all roles (each role sees their own scoped view)
    if (item.id === 'renewal' && _userTemplate === 'affiliate_partner') return false
    if (item.id === 'commissions') {
      return ['owner', 'ops_manager', 'sales_agent', 'affiliate_partner'].includes(_userTemplate)
        || useAuthStore.getState().hasPermission('is_admin')
    }
    return true
  }).filter(item => {
    // PLAN-HOTEL-1: what the hotel's plan leaves out is hidden from staff; the owner keeps it, with a padlock
    const need = { hr: 'hotel_hr', mywork: 'hotel_hr', accounts: 'hotel_accounting', 'hosp-hk': 'hotel_housekeeping' }[item.id]
    if (!need || planOpens(hotelPlan, need)) return true
    return item.id !== 'mywork' && ['owner', 'ops_manager', 'admin'].includes(_userTemplate)
  }).map(item => (hotelStaff && item.id === 'hr' ? { ...item, label: 'Team' } : item))
    .map(item => {
      const need = { hr: 'hotel_hr', accounts: 'hotel_accounting', 'hosp-hk': 'hotel_housekeeping' }[item.id]
      return need && !planOpens(hotelPlan, need) ? { ...item, locked: need } : item
    })

  const [view, setView]                     = useState('leads')
  useEffect(() => { if (awaitingApproval) setSignupTick((n) => n + 1) }, [view])   // HOTEL-SIGNUP-1
  // STOCK-4: the Inventory Manager always lands on (and stays on) Inventory.
  useEffect(() => {
    if (_userTemplate === 'inventory_manager' && !['inventory', 'deliveries', 'mywork', 'hr'].includes(view)) { setView('inventory'); setActiveNav('inventory') }
  }, [_userTemplate, view])
  // MENU-1: hotel staff open on, and stay on, the screens of their job.
  const staffScreenKey = staffScreens ? [...staffScreens, ...(showAdmin ? ['admin'] : [])].join(' ') : ''
  useEffect(() => {
    if (!staffScreenKey) return
    const allowed = new Set(staffScreenKey.split(' '))
    if (!allowed.has(view)) { const home = hotelHome(allowed, user); setView(home); setActiveNav(home) }
  }, [staffScreenKey, view, user])
  // HOSP-1 / DASH-2: owners and managers open on Home; everyone else opens on the screen for their work.
  useEffect(() => {
    if (!isHospitality || hotelStaff || !(view === 'leads' || (view === 'hospitality' && !hotelManager))) return
    const p = user?.roles?.permissions || {}
    let home = 'hosp-res'
    if (hotelManager) home = 'hospitality'
    else if (!p.front_desk && p.guest_services) home = 'hosp-res'     // ROOM-REQ-1: guest-services staff open on their requests
    else if (!p.front_desk && (p.hk_supervisor || p.housekeeping)) home = 'hosp-hk'     // HK-CLEAN-1: cleaners start on their rooms
    else if (!p.front_desk && (p.pos_cashier || p.order_taker || p.kitchen || p.storekeeper)) home = 'hosp-rb'
    setView(home); setActiveNav(home)
  }, [isHospitality, view, user, hotelManager, hotelStaff])
  // LAUNDRY-1: a laundry opens on, and stays on, its own screens.
  useEffect(() => {
    if (isLaundry && !['laundry-orders', 'laundry-reports', 'laundry-prices', 'laundry-fees', 'laundry-discounts', 'laundry-messages', 'laundry-qr', 'admin'].includes(view)) { setView('laundry-orders'); setActiveNav('laundry-orders') }
  }, [isLaundry, view])
  // WA-AUTO-1: keep wa_automation orgs on screens they own (WEB-ONLY-1b: and web_chat orgs).
  useEffect(() => {
    if (!isNoCrm) return
    if (!['conversations', 'knowledge', 'billing', 'admin', 'webchat', 'invoices', 'inventory', 'deliveries', 'sales', 'accounts', 'hr', 'mywork'].includes(view)) { setView('conversations'); setActiveNav('conversations') }
  }, [isNoCrm, view])
  // MENU-1: a tapped phone alert arrives as /?open=<screen>; go there once the menu is ready.
  const [alertOpen, setAlertOpen] = useState(() => new URLSearchParams(window.location.search).get('open'))
  const alertTarget = alertOpen ? screenForAlert({ resource_type: alertOpen }, { hotel: isHospitality }) : null
  const alertReady = !!alertTarget && visibleNav.some(n => n.id === alertTarget)
  useEffect(() => {
    if (!alertReady) return
    setView(alertTarget); setActiveNav(alertTarget); setAlertOpen(null)
    window.history.replaceState({}, '', window.location.pathname)
  }, [alertReady, alertTarget])
  const [selectedLeadId, setSelectedLeadId] = useState(null)
  const [showNotif, setShowNotif]           = useState(false)
  const [unreadCount, setUnreadCount]       = useState(0)

  const [ariaOpen,     setAriaOpen]    = useState(false)
  const closeAria = useCallback(() => setAriaOpen(false), [])
  const [ariaBriefing, setAriaBriefing] = useState(null)
  const [ariaBadge,    setAriaBadge]   = useState(false)
  const [ariaMinimised, setAriaMinimised] = useState(() => {
    try { return localStorage.getItem('aria_minimised') === '1' } catch { return false }
  })

  // ACCOUNT-PLANS AP-3: coming back from Paystack after paying for a plan (?plan=1) lands on Billing.
  useEffect(() => {
    try {
      if (new URLSearchParams(window.location.search).get('plan') && ['owner', 'ops_manager', 'admin'].includes(_userTemplate)) {
        setActiveNav('billing'); setView('billing')
      }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const token = useAuthStore.getState().token
    if (!token) return
    if (useAuthStore.getState().getRoleTemplate() === 'inventory_manager') return   // STOCK-4: no briefing for this role
    if (localStorage.getItem('opsra_vertical') === 'laundry') return   // LAUNDRY-1
    if (isHospitality && !isHotelManager(useAuthStore.getState().user)) return     // MENU-1: no briefing for hotel staff
    getBriefing().then(result => {
      if (result?.show && result?.content) {
        setAriaBriefing(result.content)
        setAriaBadge(true)
      }
    }).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const token = useAuthStore.getState().token
    if (!token) return
    axios.get(`${BASE}/api/v1/notifications?page_size=1`, {
      headers: { Authorization: `Bearer ${token}` },
    }).then(res => {
      setUnreadCount(res.data?.data?.unread_count ?? 0)
    }).catch(() => {})
  }, [showNotif])

  const openLeadProfile = (leadId) => { setSelectedLeadId(leadId); setView('lead-profile') }
  const backToPipeline  = () => { setSelectedLeadId(null); setView('leads') }
  const openDemoQueue   = () => { setActiveNav('leads'); setView('demo-queue'); setSelectedLeadId(null) }

  const handleNavClick = (navId) => {
    if (!visibleNav.find(n => n.id === navId)?.active) return
    setActiveNav(navId)
    setView(navId)
    setSelectedLeadId(null)
    closeSidebarOnMobile()
  }

  const [loggingOut, setLoggingOut] = useState(false)
  const [nameMenu, setNameMenu] = useState(false)       // PRINT-SET-1: the menu under the user's name
  const [printingOpen, setPrintingOpen] = useState(false)
  const [pinDialog, setPinDialog] = useState(null)       // PIN-1: 'manage' | 'mine'
  const [isOOO, setIsOOO] = useState(user?.is_out_of_office ?? false)
  const [oooLoading, setOooLoading] = useState(false)

  const handleAvailabilityToggle = async () => {
    const newVal = !isOOO
    setIsOOO(newVal)
    setOooLoading(true)
    try {
      const token = useAuthStore.getState().token
      await axios.patch(
        `${BASE}/api/v1/auth/me/availability`,
        { is_out_of_office: newVal },
        { headers: { Authorization: `Bearer ${token}` } }
      )
    } catch {
      setIsOOO(!newVal)
    } finally {
      setOooLoading(false)
    }
  }

  const handleLogout = async () => {
    setLoggingOut(true)
    try {
      const token = useAuthStore.getState().token
      await axios.post(`${BASE}/api/v1/auth/logout`, {}, { headers: { Authorization: `Bearer ${token}` } })
    } catch {}
    clearAuth()
  }

  // PIN-1: managers look after PINs. PIN-2: everyone but the owner and admins may have one, managers included
  const pinBoss = hotelManager || user?.roles?.template === 'admin' || ['is_admin', 'manage_users', 'manage_property_settings'].some((k) => user?.roles?.permissions?.[k] === true)
  const passwordOnly = ['owner', 'admin'].includes(user?.roles?.template) || user?.roles?.permissions?.is_admin === true
  const pinStaff = !passwordOnly && user?.roles?.template !== 'affiliate_partner'
  const onPinDevice = !!pinDevice()?.token
  const leave = async (resume) => { setPinResume(resume); await handleLogout(); window.location.reload() }
  const pinMenu = [
    onPinDevice && ['Switch user', () => leave(null)],
    onPinDevice && pinStaff && ['Lock screen', () => leave(user?.id)],
    pinStaff && ['Change my PIN', () => setPinDialog('mine')],
    pinBoss && ['Staff PIN sign-in', () => setPinDialog('manage')],
  ].filter(Boolean)
  useEffect(() => {          // a tapped "needs a PIN code" alert
    if (alertOpen !== 'staff-pins' || !user?.roles) return
    if (pinBoss) setPinDialog('manage')
    setAlertOpen(null); window.history.replaceState({}, '', window.location.pathname)
  }, [alertOpen, pinBoss, user])

  const userInitial = user?.full_name?.[0]?.toUpperCase() ?? user?.email?.[0]?.toUpperCase() ?? '?'
  const userName    = user?.full_name ?? user?.email ?? 'User'

  // ── UI-REDESIGN-1 shell: light sidebar (no module numbers), light top bar, mobile bottom tab bar + More sheet ──
  const collapsed = !isMobile && sidebarCollapsed   // desktop-only collapse
  const [moreOpen, setMoreOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)   // NAV-3: the sidebar as a drawer, on phones
  // The Setup checklist's floating tab is gone; the checklist opens from the Admin section instead.
  const [setupAvailable, setSetupAvailable] = useState(false)
  useEffect(() => {
    const sync = () => setSetupAvailable(window.__opsraSetupAvailable === true)
    sync()
    window.addEventListener('opsra:setup-state', sync)
    return () => window.removeEventListener('opsra:setup-state', sync)
  }, [])
  const [threadOpen, setThreadOpen] = useState(false)   // a conversation is open on a phone: hide the tab bar for the message box
  useEffect(() => {
    const sync = () => setThreadOpen(window.__opsraThreadOpen === true)
    sync()
    window.addEventListener('opsra:thread-state', sync)
    return () => window.removeEventListener('opsra:thread-state', sync)
  }, [])
  const hideTabs = isMobile && view === 'conversations' && threadOpen
  const canBilling = ['owner', 'ops_manager', 'admin'].includes(_userTemplate)
  const openSetup = () => { setMoreOpen(false); window.dispatchEvent(new Event('opsra:open-setup')) }
  const goTo = (id) => { setMoreOpen(false); setActiveNav(id); setView(id); setSelectedLeadId(null) }
  useEffect(() => {          // WEBCHAT-RESULTS-1: other screens (Admin > Web chat) open a menu page without knowing about this component
    const go = (e) => { const id = e?.detail; if (['webchat', 'conversations', 'hospitality', 'hosp-res', 'hosp-rb', 'hosp-hk', 'hosp-store', 'hosp-stock', 'hosp-refunds', 'accounts', 'hr', 'admin'].includes(id)) goTo(id) }
    window.addEventListener('opsra:goto', go)
    return () => window.removeEventListener('opsra:goto', go)
  }, [])
  const NAV_INK = '#3C4352'
  // NAV-3: hotel businesses get the dark menu, every other business the light one. Each module's sections open inside it.
  const openApproval = async (requestId) => {
    try {
      const at = await getApprovalBranch(requestId)
      if (at?.property_id) useBranchStore.getState().setBranch(at.property_id)
    } catch { /* stay on the branch already chosen */ }
    goHosp('hosp-res', { tab: 'today' })
    setApprovalOpened((n) => n + 1)
  }
  const badges = { 'hosp-store': stockWaiting.total, 'hosp-refunds': refundsWaiting.total }   // NAV-BADGE-1, REFUND-1
  const sideItems = [
    ...NAV_GROUPS.flatMap(g => visibleNav.filter(item => item.group === g.id)).map(item => ({
      id: item.id, label: item.label, group: item.group, icon: NAV_ICONS[item.id], locked: !!item.locked, disabled: !item.active,
      go: () => handleNavClick(item.id), n: badges[item.id] || 0,
    })),
    ...(canBilling && !isLaundry ? [{ id: 'billing', label: 'Billing', group: 'admin', icon: CreditCard, go: () => goTo('billing') }] : []),
    ...(showAdmin ? [{ id: 'admin', label: 'Admin Dashboard', group: 'admin', icon: Settings, go: () => goTo('admin') }] : []),
    ...(setupAvailable && !hotelStaff && !isLaundry ? [{ id: 'setup', label: 'Setup checklist', group: 'admin', icon: CheckSquare, go: openSetup }] : []),
  ]
  const sideW = sidebarCollapsed ? SIDEBAR_W_CLOSED : SIDEBAR_W_OPEN
  const lightShell = !isMobile && !isHospitality

  // Mobile bottom tabs: the same modules the drawer showed, in the same role rules, with the rest under More.
  const TAB_ORDER = ['leads', 'conversations', 'tasks', 'support']
  const HOSP_TAB_ORDER = ['hospitality', 'hosp-res', 'hosp-rb', 'conversations', 'hosp-hk', 'mywork']
  const TAB_SHORT = { conversations: 'Chats', tasks: 'Tasks', support: 'Support', knowledge: 'Knowledge', 'hosp-res': 'Bookings', 'hosp-rb': 'Restaurant', 'hosp-hk': 'Rooms', 'laundry-orders': 'Orders', 'laundry-prices': 'Prices', 'laundry-fees': 'Delivery', 'laundry-qr': 'QR code', 'laundry-reports': 'Reports', 'laundry-discounts': 'Discounts', 'laundry-messages': 'Messages' }
  const tabOrder = hotelStaff ? hotelTabs(staffScreens) : isLaundry ? ['laundry-orders', 'laundry-reports', 'laundry-prices', 'laundry-qr'] : (isHospitality ? HOSP_TAB_ORDER : TAB_ORDER)
  const tabItems = (isNoCrm && !hotelStaff ? visibleNav : tabOrder.map(id => visibleNav.find(n => n.id === id))).filter(Boolean).slice(0, 4)
  const tabIds = tabItems.map(n => n.id)
  const moreActive = !tabIds.includes(activeNav)
  const tile = (key, label, Icon, onClick, tone, n = 0) => (
    <button key={key} type="button" onClick={onClick} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, minHeight: 44, border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 12.5, fontWeight: 600, color: ds.dark, textAlign: 'center', padding: 0 }}>
      <span style={{ width: 52, height: 52, borderRadius: 16, background: tone === 'admin' ? '#EFE6FB' : ds.mint, color: tone === 'admin' ? ds.purple : ds.tealDark, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}><Icon size={23} strokeWidth={1.9} /><NavCount n={n} corner /></span>
      <span style={{ lineHeight: 1.2 }}>{label}</span>
    </button>
  )

  const pillBtn = { ...topbarBtn }

  return (
    <div style={{ fontFamily: ds.fontDm, background: lightShell ? '#EEF1F6' : ds.light, minHeight: '100vh' }}>

      {/* ── Topbar ─────────────────────────────────────────────────────────── */}
      <header style={{
        position: 'fixed', top: 0, left: isMobile ? 0 : sideW, right: 0,
        height: 60, background: lightShell ? '#EEF1F6' : 'white', zIndex: ds.z.topbar,
        borderBottom: lightShell ? 'none' : `1px solid ${ds.border}`, transition: 'left 0.2s ease',
        display: 'flex', alignItems: 'center', padding: isMobile ? '0 8px 0 6px' : '0 20px', gap: isMobile ? 4 : 12,
      }}>
        {isMobile && (
          <button type="button" onClick={() => { setMoreOpen(false); setDrawerOpen(true) }} aria-label="Open menu" aria-expanded={drawerOpen}
            style={{ width: 44, height: 44, border: 'none', borderRadius: 12, background: 'transparent', color: NAV_INK, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Menu size={23} />
          </button>
        )}
        {isMobile && <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontFamily: ds.fontSyne, fontWeight: 700, fontSize: isMobile ? 18 : 19, letterSpacing: '-0.03em', color: ds.dark, flex: isMobile ? 1 : undefined }}>
          <OpsraMark size={isMobile ? 28 : 32} />
          Opsra
        </div>}

        <div style={{ marginLeft: isMobile ? 0 : 'auto', display: 'flex', alignItems: 'center', gap: isMobile ? 4 : 14 }}>
          {isHospitality && ['hospitality', 'hosp-quick', 'hosp-res', 'hosp-hk', 'hosp-rb', 'hosp-games', 'hosp-store', 'hosp-stock', 'hosp-refunds'].includes(view) && <BranchSwitcher userId={user?.id} compact={isMobile} canAll={hotelManager} onHome={view === 'hospitality'} />}
          {!isMobile && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{ width: 8, height: 8, background: ds.green, borderRadius: '50%', animation: 'pulse 2s infinite' }} />
                <span style={{ fontSize: 13, color: ds.gray }}>Live</span>
              </div>
              {isPlatformOrg && ['owner', 'ops_manager'].includes(_userTemplate) && (
                <button onClick={() => { setView('superadmin'); setActiveNav('') }} style={pillBtn}>Superadmin</button>
              )}
            </>
          )}

          {/* OPSRA-AI-1: the AI chat, always in reach for the people who may use it */}
          {!isNoCrm && !isLaundry && !hotelStaff && _userTemplate !== 'affiliate_partner' && planOpens(hotelPlan, 'hotel_ask_opsra') && (
            <button type="button" onClick={() => setAriaOpen(true)} aria-label="Opsra AI" title="Opsra AI"
              style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 44, minWidth: 44, padding: isMobile ? 0 : '0 18px', border: 'none', borderRadius: 999, background: ds.teal, color: 'white', cursor: 'pointer', fontFamily: ds.fontDm, fontSize: 14, fontWeight: 700 }}>
              <Sparkles size={isMobile ? 20 : 17} aria-hidden="true" />{!isMobile && 'Opsra AI'}
              {ariaBadge && <span aria-hidden="true" style={{ position: 'absolute', top: 2, right: 2, width: 10, height: 10, borderRadius: '50%', background: '#F59E0B', border: '2px solid white' }} />}
            </button>
          )}

          {/* Notification bell — always visible */}
          <button
            onClick={() => setShowNotif(true)}
            aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
            style={{ position: 'relative', background: 'white', border: isMobile ? 'none' : `1px solid ${ds.border}`, borderRadius: 999, cursor: 'pointer', color: NAV_INK, width: 44, height: 44, minWidth: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <Bell size={isMobile ? 22 : 19} />
            {unreadCount > 0 && (
              <span style={{ position: 'absolute', top: isMobile ? 4 : -4, right: isMobile ? 2 : -4, background: '#E53E3E', color: 'white', borderRadius: 9, minWidth: 18, height: 18, padding: '0 4px', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 700 }}>
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          {/* Desktop: user + availability toggle + sign out */}
          {!isMobile && (
            <>
              <div style={{ position: 'relative' }}>
              <button type="button" onClick={() => setNameMenu((v) => !v)} aria-haspopup="menu" aria-expanded={nameMenu} style={{ display: 'flex', alignItems: 'center', gap: 9, border: 0, background: 'none', padding: 0, cursor: 'pointer', fontFamily: ds.fontDm }}>
                <div style={{ position: 'relative' }}>
                  <div style={{ width: 34, height: 34, borderRadius: '50%', background: isOOO ? '#6B7280' : ds.teal, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 700, color: 'white' }}>
                    {userInitial}
                  </div>
                  <div style={{ position: 'absolute', bottom: 0, right: 0, width: 10, height: 10, borderRadius: '50%', background: isOOO ? '#F59E0B' : ds.green, border: '2px solid white' }} />
                </div>
                <span style={{ fontSize: 14, color: NAV_INK, fontWeight: 500 }}>{userName} ▾</span>
              </button>
              {nameMenu && (
                <>
                  <div onClick={() => setNameMenu(false)} style={{ position: 'fixed', inset: 0, zIndex: 1 }} />
                  <div role="menu" style={{ position: 'absolute', right: 0, top: 'calc(100% + 10px)', zIndex: 2, width: 230, background: 'white', border: `1px solid ${ds.border}`, borderRadius: 12, boxShadow: '0 12px 32px rgba(27,31,40,.14)', padding: 6 }}>
                    <div style={{ padding: '8px 10px', borderBottom: `1px solid ${ds.border}`, marginBottom: 4, fontSize: 14, fontWeight: 700, color: ds.dark }}>{userName}
                      {user?.roles?.name && <div style={{ fontSize: 12, fontWeight: 400, color: ds.gray }}>{user.roles.name}</div>}</div>
                    <button type="button" role="menuitem" onClick={() => { setNameMenu(false); setPrintingOpen(true) }} style={{ display: 'flex', width: '100%', alignItems: 'center', gap: 10, minHeight: 40, padding: '0 10px', border: 0, borderRadius: 8, background: ds.mint, color: ds.tealDark, fontSize: 14, fontWeight: 700, fontFamily: ds.fontDm, cursor: 'pointer' }}>Printing</button>
                    {pinMenu.map(([label, run]) => (
                      <button key={label} type="button" role="menuitem" onClick={() => { setNameMenu(false); run() }} style={{ display: 'flex', width: '100%', alignItems: 'center', minHeight: 40, padding: '0 10px', border: 0, borderRadius: 8, background: 'none', color: NAV_INK, fontSize: 14, fontWeight: 600, fontFamily: ds.fontDm, cursor: 'pointer' }}>{label}</button>))}
                  </div>
                </>)}
              </div>
              <button
                onClick={handleAvailabilityToggle}
                disabled={oooLoading}
                title={isOOO ? 'You are out of office — click to mark available' : 'Click to go out of office'}
                style={{ ...pillBtn, borderColor: isOOO ? '#F59E0B' : ds.border, color: isOOO ? '#B45309' : NAV_INK }}
              >
                {oooLoading ? '…' : isOOO ? 'OOO' : 'Available'}
              </button>
              <button onClick={handleLogout} disabled={loggingOut} style={pillBtn}>
                {loggingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </>
          )}
        </div>
      </header>

      {/* ── Sidebar (NAV-3): fixed on a laptop, a drawer on a phone ────────── */}
      <AppSidebar dark={isHospitality} items={sideItems} activeId={activeNav}
        onPick={(item) => { item.go(); if (item.id === 'setup') setDrawerOpen(false) }}
        collapsed={sidebarCollapsed} onToggle={toggleSidebarCollapsed} width={sideW}
        mobile={isMobile} open={drawerOpen} onClose={() => setDrawerOpen(false)} />

      {/* ── Mobile: bottom tab bar + More sheet ───────────────────────────── */}
      {isMobile && (
        <>
          <nav aria-label="Main" style={{
            position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: ds.z.mobileDrawer - 1,
            background: 'white', borderTop: `1px solid ${ds.border}`,
            display: hideTabs ? 'none' : 'flex', padding: '6px 4px', paddingBottom: 'calc(6px + env(safe-area-inset-bottom))', boxSizing: 'border-box',
          }}>
            {tabItems.map(item => {
              const Icon = NAV_ICONS[item.id]
              const on = activeNav === item.id
              return (
                <button key={item.id} type="button" onClick={() => goTo(item.id)} aria-current={on ? 'page' : undefined}
                  style={{ flex: 1, minWidth: 0, minHeight: 56, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, fontFamily: ds.fontDm, fontSize: 12, fontWeight: on ? 700 : 600, color: on ? ds.tealDark : ds.gray }}>
                  <span style={{ width: 56, height: 30, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', background: on ? ds.mint : 'transparent' }}>{Icon && <Icon size={22} strokeWidth={on ? 2.2 : 1.8} />}<NavCount n={badges[item.id]} corner /></span>
                  {TAB_SHORT[item.id] ?? (hotelStaff ? HOTEL_TAB_SHORT[item.id] : null) ?? item.label}
                </button>
              )
            })}
            <button type="button" onClick={() => setMoreOpen(true)} aria-label="More" aria-expanded={moreOpen}
              style={{ flex: 1, minWidth: 0, minHeight: 56, border: 'none', background: 'transparent', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, fontFamily: ds.fontDm, fontSize: 12, fontWeight: moreActive ? 700 : 600, color: moreActive ? ds.tealDark : ds.gray }}>
              <span style={{ width: 56, height: 30, borderRadius: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', background: moreActive ? ds.mint : 'transparent' }}><Menu size={22} strokeWidth={moreActive ? 2.2 : 1.8} /><NavCount n={(tabIds.includes('hosp-store') ? 0 : badges['hosp-store']) + (badges['hosp-refunds'] || 0)} corner /></span>
              More
            </button>
          </nav>

          {moreOpen && (
            <>
              <div onClick={() => setMoreOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(20,24,31,0.45)', zIndex: ds.z.mobileDrawer, animation: 'fadeIn 0.15s ease' }} />
              <div role="dialog" aria-label="All modules" style={{
                position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: ds.z.mobileDrawer + 1,
                background: 'white', borderRadius: '24px 24px 0 0', maxHeight: '88vh', overflowY: 'auto',
                padding: '10px 16px', paddingBottom: 'calc(20px + env(safe-area-inset-bottom))', boxSizing: 'border-box',
                animation: 'fadeIn 0.2s ease',
              }}>
                <div style={{ width: 40, height: 5, borderRadius: 999, background: ds.border, margin: '0 auto 14px' }} />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '14px 6px' }}>
                  {visibleNav.map(item => tile(item.id, item.label, item.locked ? Lock : (NAV_ICONS[item.id] ?? Settings), () => { if (item.active) goTo(item.id) }, undefined, badges[item.id]))}
                </div>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: ds.gray, textTransform: 'uppercase', letterSpacing: '0.06em', margin: '18px 0 8px', display: (canBilling && !isLaundry) || showAdmin ? 'block' : 'none' }}>Admin</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '14px 6px' }}>
                  {canBilling && tile('billing', 'Billing', CreditCard, () => goTo('billing'), 'admin')}
                  {showAdmin && tile('admin', 'Admin Dashboard', Settings, () => goTo('admin'), 'admin')}
                  {setupAvailable && !hotelStaff && !isLaundry && tile('setup', 'Setup checklist', CheckSquare, openSetup, 'admin')}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 18, paddingTop: 14, borderTop: `1px solid ${ds.border}` }}>
                  <div style={{ position: 'relative', flexShrink: 0 }}>
                    <div style={{ width: 40, height: 40, borderRadius: '50%', background: isOOO ? '#6B7280' : ds.teal, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, fontWeight: 700, color: 'white' }}>{userInitial}</div>
                    <div style={{ position: 'absolute', bottom: 0, right: 0, width: 10, height: 10, borderRadius: '50%', background: isOOO ? '#F59E0B' : ds.green, border: '2px solid white' }} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 15, color: ds.dark, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{userName}</div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, color: isOOO ? '#B45309' : '#176A3C', marginTop: 2 }}><Circle size={8} fill="currentColor" strokeWidth={0} />{isOOO ? 'Out of office' : 'Available'}</div>
                  </div>
                </div>
                <button type="button" onClick={() => { setMoreOpen(false); setPrintingOpen(true) }} style={{ width: '100%', minHeight: 46, marginTop: 12, border: `1px solid ${ds.border}`, borderRadius: 999, background: 'white', color: NAV_INK, fontFamily: ds.fontDm, fontSize: 14.5, fontWeight: 600, cursor: 'pointer' }}>Printing</button>
                {pinMenu.map(([label, run]) => (
                  <button key={label} type="button" onClick={() => { setMoreOpen(false); run() }} style={{ width: '100%', minHeight: 46, marginTop: 8, border: `1px solid ${ds.border}`, borderRadius: 999, background: 'white', color: NAV_INK, fontFamily: ds.fontDm, fontSize: 14.5, fontWeight: 600, cursor: 'pointer' }}>{label}</button>))}
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button type="button" onClick={handleAvailabilityToggle} disabled={oooLoading}
                    style={{ flex: 1, minHeight: 46, border: `1px solid ${isOOO ? '#F59E0B' : ds.border}`, borderRadius: 999, background: 'white', color: isOOO ? '#B45309' : NAV_INK, fontFamily: ds.fontDm, fontSize: 14.5, fontWeight: 600, cursor: 'pointer' }}>
                    {oooLoading ? '…' : isOOO ? 'Mark as Available' : 'Go Out of Office'}
                  </button>
                  <button type="button" onClick={handleLogout} disabled={loggingOut}
                    style={{ flex: 1, minHeight: 46, border: `1px solid ${ds.border}`, borderRadius: 999, background: 'white', color: NAV_INK, fontFamily: ds.fontDm, fontSize: 14.5, fontWeight: 600, cursor: 'pointer' }}>
                    {loggingOut ? 'Signing out…' : 'Sign out'}
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}

      {/* ── Main content ──────────────────────────────────────────────────── */}
      <main style={{
        marginLeft:   isMobile ? 0 : sideW,
        marginTop:    60,
        ...(lightShell ? { background: ds.light, borderTopLeftRadius: 18, borderTop: '1px solid #E1E6EF', borderLeft: '1px solid #E1E6EF', overflowX: 'clip' } : {}),
        minHeight:    'calc(100vh - 60px)',
        transition:   isMobile ? undefined : 'margin-left 0.2s ease',
        // Bottom padding on mobile to not clip content behind potential bottom bars
        paddingBottom: isMobile ? (hideTabs ? 0 : 'calc(84px + env(safe-area-inset-bottom))') : 0,
      }}>
        <HotelSignupBanner status={hotelSignup} canBilling={canBilling} onBilling={() => goTo('billing')} onSetup={hotelManager && view !== 'hosp-setup' ? () => goTo('hosp-setup') : undefined} />
        {hotelPlan?.mode === 'read_only' && !trialEnded && (
          <div role="status" style={{ background: '#FDECEC', color: '#7A1F1F', borderBottom: '1px solid #F5C2C2', padding: '10px 16px', fontSize: 14, fontFamily: ds.fontDm, display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' }}>
            <span><strong>Your subscription has ended.</strong> You can still see your records, but nothing can be changed until it&rsquo;s renewed.</span>
            {canBilling && <button type="button" onClick={() => goTo('billing')} style={{ minHeight: 36, padding: '0 14px', borderRadius: 8, border: 0, background: '#9B2C2C', color: '#fff', fontWeight: 700, fontFamily: ds.fontDm, cursor: 'pointer' }}>Renew</button>}
          </div>)}
        {!isLaundry && <><BillingBanner role={_userTemplate} onOpen={() => { setActiveNav('billing'); setView('billing') }} />
        <PlanNotice role={_userTemplate} onOpenBilling={() => { setActiveNav('billing'); setView('billing') }} /></>}
        {view === 'laundry-orders' && isLaundry && <LaundryOrders />}
        {view === 'laundry-prices' && isLaundry && <LaundryPrices />}
        {view === 'laundry-fees' && isLaundry && <LaundryFees />}
        {view === 'laundry-qr' && isLaundry && <LaundryQr />}
        {view === 'laundry-reports' && isLaundry && <LaundryReports />}
        {view === 'laundry-discounts' && isLaundry && <LaundryDiscounts />}
        {view === 'laundry-messages' && isLaundry && <LaundryMessages />}
        {view === 'leads' && !isHospitality && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}>
            <LeadsPipeline onOpenLead={openLeadProfile} onOpenDemoQueue={openDemoQueue} />
          </div>
        )}
        {view === 'demo-queue' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}>
            <DemoQueue onBack={() => { setView('leads'); setActiveNav('leads') }} onOpenLead={(leadId) => openLeadProfile(leadId)} />
          </div>
        )}
        {view === 'lead-profile' && selectedLeadId && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}>
            <LeadProfile leadId={selectedLeadId} onBack={backToPipeline} />
          </div>
        )}
        {view === 'whatsapp' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><WhatsAppModule org={org} /></div>
        )}
        {view === 'support' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><SupportModule user={user} /></div>
        )}
        {view === 'renewal' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><RenewalModule user={user} /></div>
        )}
        {view === 'ops' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><OpsModule user={user} /></div>
        )}
        {view === 'business-activities' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><BusinessActivitiesModule user={user} /></div>
        )}
        {view === 'event-funnels' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><EventFunnelsModule user={user} onOpenLead={openLeadProfile} /></div>
        )}
        {view === 'sites' && isPlatformOrg && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><SitesModule user={user} /></div>
        )}
        {view === 'invoices' && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><InvoicesModule /></div>
        )}
        {view === 'hospitality' && isHospitality && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><HospitalityModule key={branchId} signup={hotelSignup} onSetup={() => setView('hosp-setup')} /></div>
        )}
        {view === 'hosp-setup' && isHospitality && hotelManager && (   // HOTEL-SETUP-PLAN-1
          <div style={{ padding: isMobile ? 16 : 28 }}><SetupPlan awaiting={awaitingApproval} onDone={() => goTo('hospitality')} /></div>
        )}
        {view === 'hosp-quick' && isHospitality && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><QuickActions key={branchId} /></div>
        )}
        {view === 'hosp-res' && isHospitality && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><ReservationsModule key={`${branchId}-${approvalOpened}`} /></div>
        )}
        {view === 'hosp-hk' && isHospitality && _userTemplate !== 'affiliate_partner' && !planOpens(hotelPlan, 'hotel_housekeeping') && (
          <LockedFeature feature="hotel_housekeeping" staff={hotelStaff} onOpenBilling={canBilling ? () => goTo('billing') : null} />
        )}
        {view === 'hosp-hk' && isHospitality && _userTemplate !== 'affiliate_partner' && planOpens(hotelPlan, 'hotel_housekeeping') && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><HousekeepingModule key={branchId} /></div>
        )}
        {view === 'hosp-rb' && isHospitality && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><RestaurantModule key={branchId} /></div>
        )}
        {view === 'hosp-games' && isHospitality && _userTemplate !== 'affiliate_partner' && !hotelStaff && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><GamesModule key={branchId} /></div>
        )}
        {view === 'hosp-stock' && isHospitality && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><StockHubModule key={branchId} /></div>
        )}
        {view === 'hosp-store' && isHospitality && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><StockRequestsModule key={branchId} /></div>
        )}
        {view === 'hosp-refunds' && isHospitality && hotelManager && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><RefundsModule key={branchId} /></div>
        )}
        {view === 'inventory' && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><InventoryModule /></div>
        )}
        {view === 'deliveries' && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><DeliveriesModule /></div>
        )}
        {view === 'sales' && _userTemplate !== 'affiliate_partner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><SalesModule hotel={isHospitality} hotelReports={isHospitality && canAccounts && planOpens(hotelPlan, 'hotel_accounting')} /></div>
        )}
        {view === 'accounts' && canAccounts && !planOpens(hotelPlan, 'hotel_accounting') && (
          <LockedFeature feature="hotel_accounting" onOpenBilling={canBilling ? () => goTo('billing') : null} />
        )}
        {view === 'accounts' && canAccounts && planOpens(hotelPlan, 'hotel_accounting') && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><AccountsModule /></div>
        )}
        {view === 'hr' && canHr && !planOpens(hotelPlan, 'hotel_hr') && (
          <LockedFeature feature="hotel_hr" onOpenBilling={canBilling ? () => goTo('billing') : null} />
        )}
        {view === 'hr' && canHr && planOpens(hotelPlan, 'hotel_hr') && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><HrModule /></div>
        )}
        {view === 'mywork' && hrMe?.my_work && planOpens(hotelPlan, 'hotel_hr') && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><MyWork /></div>
        )}
        {view === 'tasks' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><TaskBoard user={user} onOpenLead={(leadId) =>openLeadProfile(leadId)} /></div>
        )}
        {view === 'admin' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><AdminModule user={user} waOnly={isWaOnly} chatOnly={isChatOnly} /></div>
        )}
        {view === 'billing' && ['owner', 'ops_manager', 'admin'].includes(_userTemplate) && (
          <div style={{ animation: 'fadeIn 0.25s ease', padding: 24 }}><BillingModule onOpenAdmin={() => { setActiveNav('admin'); setView('admin') }} /></div>
        )}
        {view === 'knowledge' && isNoCrm && <KnowledgeModule />}
        {view === 'conversations' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}>
            {isWaOnly && waWizard === 'show'
              ? <WaSetupWizard onDone={() => setWaWizard('hide')} onSkip={() => setWaWizard('hide')} onOpenBilling={() => { setWaWizard('hide'); setActiveNav('billing'); setView('billing') }} />
              : <ConversationsModule user={user} simple={isNoCrm} onOpenBilling={() => { setActiveNav('billing'); setView('billing') }} onOpenAria={hotelStaff || !planOpens(hotelPlan, 'hotel_ask_opsra') ? undefined : () => setAriaOpen(true)} />}
          </div>
        )}
        {view === 'webchat' && webchatOn && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><WebChatModule onOpenLead={openLeadProfile} /></div>
        )}
        {view === 'commissions' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><CommissionsModule user={user} /></div>
        )}
        {view === 'reports' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><ReportsModule user={user} /></div>
        )}
        {view === 'project-planner' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><ProjectPlannerModule /></div>
        )}
        {view === 'performance' && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><PerformanceModule user={user} /></div>
        )}
        {(view === 'superadmin' || view === 'superadmin_health' || view === 'superadmin_create_org') && isPlatformOrg && (
          <div style={{ animation: 'fadeIn 0.25s ease' }}><SuperadminShell initial={view === 'superadmin_create_org' ? 'create' : 'health'} /></div>
        )}
        {!['leads', 'lead-profile', 'demo-queue', 'whatsapp', 'support', 'renewal', 'ops', 'tasks', 'admin', 'conversations', 'commissions', 'superadmin', 'superadmin_create_org', 'superadmin_health', 'reports', 'performance', 'project-planner', 'business-activities', 'event-funnels', 'sites', 'billing', 'knowledge', 'webchat', 'invoices', 'inventory', 'deliveries', 'sales', 'accounts', 'hr', 'mywork', 'hospitality', 'hosp-res', 'hosp-hk', 'hosp-rb', 'hosp-games', 'hosp-quick', 'hosp-store', 'hosp-stock', 'hosp-refunds', 'hosp-setup'].includes(view) && (
          <ComingSoon navId={view} />
        )}
      </main>

      {/* Notifications drawer */}
      {showNotif && (
        <NotificationsDrawer onClose={() => setShowNotif(false)} onUnreadChange={setUnreadCount}
          onOpen={(alert) => {
            if (alert?.resource_type === 'staff-pins' && pinBoss) { setShowNotif(false); setPinDialog('manage'); return }
            const target = screenForAlert(alert, { hotel: isHospitality, canHr })
            if (alert?.resource_type === 'discount_request' && target && visibleNav.some(n => n.id === target)) {   // APPROVE-OPEN-1
              setShowNotif(false); openApproval(alert.resource_id); return
            }
            if (target && visibleNav.some(n => n.id === target)) { setShowNotif(false); goTo(target) }
          }} />
      )}

      {/* Opsra AI (M01-10b, OPSRA-AI-1) */}
      {/* OPSRA-AI-1: opens from the Opsra AI button in the top bar, on every screen (and from a conversation's header). */}
      {printingOpen && <PrintingSettings mobile={isMobile} onClose={() => setPrintingOpen(false)} />}
      {pinDialog && <StaffPinDialog mode={pinDialog} mobile={isMobile} onClose={() => setPinDialog(null)} />}
      {!isNoCrm && !isLaundry && !hotelStaff && <AriaPanel open={ariaOpen} onClose={closeAria} hotel={isHospitality && _userTemplate !== 'affiliate_partner'} briefing={ariaBriefing} onBadgeClear={() => { setAriaBadge(false); setAriaBriefing(null) }} />}

      {/* Onboarding Checklist (ORG-ONBOARDING-B) */}
      <IOSInstallBanner />
      {!awaitingApproval && !isLaundry && <OnboardingChecklist setView={(v) => { setView(v); setActiveNav(v); setSelectedLeadId(null) }} setActiveNav={setActiveNav} />}
    </div>
  )
}

// ─── Placeholder for future modules ──────────────────────────────────────────

function ComingSoon({ navId }) {
  const item = NAV.find(n => n.id === navId)
  return (
    <div style={{ padding: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'center' }}>{(() => { const Icon = NAV_ICONS[item?.id]; return Icon ? <Icon size={48} color={ds.teal} strokeWidth={1.5} /> : <Settings size={48} color={ds.teal} strokeWidth={1.5} /> })()}</div>
        <h2 style={{ fontFamily: ds.fontSyne, fontWeight: 700, fontSize: 22, color: ds.dark, margin: '0 0 8px' }}>
          {item?.label ?? 'Module'} — Coming Soon
        </h2>
        <p style={{ fontSize: 14, color: ds.gray }}>This module is under construction.</p>
      </div>
    </div>
  )
}

// ─── Small helpers ────────────────────────────────────────────────────────────

function Spinner({ label }) {
  return (
    <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      <span style={{ width: 16, height: 16, border: '2px solid rgba(255,255,255,0.35)', borderTopColor: 'white', borderRadius: '50%', display: 'inline-block', animation: 'spin 0.7s linear infinite' }} />
      {label}
    </span>
  )
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const loginLabel = {
  display: 'block', fontSize: 14, fontWeight: 600,
  color: '#3C4352', marginBottom: 6,
}

const loginInput = {
  width: '100%', background: 'white', border: `1.5px solid ${ds.border}`,
  borderRadius: 14, padding: '15px 16px', fontSize: 16,
  color: ds.dark, fontFamily: ds.fontDm, outline: 'none',
  transition: 'border-color 0.2s', marginBottom: 20, boxSizing: 'border-box',
}

const loginBtn = (loading) => ({
  width: '100%', background: loading ? '#1F54B8' : ds.teal,
  color: 'white', border: 'none', borderRadius: 999, padding: 15,
  fontSize: 16, fontWeight: 600, fontFamily: ds.fontSyne,
  cursor: loading ? 'not-allowed' : 'pointer', transition: 'background 0.2s',
})

const topbarBtn = {
  background: 'white', border: `1px solid ${ds.border}`,
  borderRadius: 999, padding: '0 16px', minHeight: 40,
  fontSize: 13.5, fontWeight: 600, color: '#3C4352', cursor: 'pointer',
  transition: 'all 0.15s', fontFamily: ds.fontDm,
}
