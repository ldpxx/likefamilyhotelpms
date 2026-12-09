import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  BedDouble,
  Brush,
  Building2,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileSliders,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react';
import { usePms } from './context/PmsContext';
import type { Booking, FormTemplateType, Room } from './types/pms';
import { LoginScreen } from './components/LoginScreen';
import { SuperAdminLoginPage } from './components/SuperAdminLoginPage';
import { DashboardView } from './components/DashboardView';
import { RoomGridView } from './components/RoomGridView';
import { HousekeepingView } from './components/HousekeepingView';
import { TimelineCalendarView } from './components/TimelineCalendarView';
import { AvailabilityFinder } from './components/AvailabilityFinder';
import { BookingsAndGroupsView } from './components/BookingsAndGroupsView';
import { OtaReconciliationView } from './components/OtaReconciliationView';
import { ReportsSuiteView, REPORT_SUB_TABS, type ReportSubTab } from './components/ReportsSuiteView';
import { FinanceSuiteView, FINANCE_SUB_TABS, type FinanceSubTab } from './components/FinanceSuiteView';
import { FormCustomizerView } from './components/FormCustomizerView';
import { StaffAndAuditView } from './components/StaffAndAuditView';
import { SettingsAndAdminView } from './components/SettingsAndAdminView';
import { BookingCreateModal } from './components/BookingCreateModal';
import { GroupBookingModal } from './components/GroupBookingModal';
import { BookingDetailModal } from './components/BookingDetailModal';
import { BookingQuickPreviewSheet } from './components/BookingQuickPreviewSheet';
import { PrintableFormModal } from './components/PrintableFormModal';
import { RoomMaintenanceModal } from './components/RoomMaintenanceModal';
import { DepositResolutionModal } from './components/DepositResolutionModal';
import { APP_INPUT_CLASS, AppModal } from './components/AppDialogs';
import { undoBookingAction } from './lib/pmsActions';
import { formatCurrency, formatDateVN, getRoleLabel, getRoomHkStatus, todayISO } from './lib/utils';

export const APP_VERSION = 'v2.3.4';

type NavKey =
  | 'dashboard'
  | 'rooms'
  | 'housekeeping'
  | 'calendar'
  | 'finder'
  | 'bookings'
  | 'ota'
  | 'reports'
  | 'finance'
  | 'forms'
  | 'staff'
  | 'settings';

export const App: React.FC = () => {
  const {
    authLoading,
    staffProfile,
    hotelConfig,
    rooms,
    bookings,
    actor,
    dataHydrating,
    hydrationSteps,
    hydrationProgressPct,
    hydrationElapsedSec,
    hydrationTimedOut,
    hydrationError,
    retryHydration,
    completeFirstLoginPasswordChange,
    logout,
    toasts,
    dismissToast,
    undoBanner,
    clearUndoBanner,
    notify,
  } = usePms();

  const [firstPass, setFirstPass] = useState('');
  const [firstPassConfirm, setFirstPassConfirm] = useState('');
  const [firstPassError, setFirstPassError] = useState<string | null>(null);
  const [savingFirstPass, setSavingFirstPass] = useState(false);

  const [nav, setNav] = useState<NavKey>('rooms');
  const [reportsSubTab, setReportsSubTab] = useState<ReportSubTab>('overview');
  const [financeSubTab, setFinanceSubTab] = useState<FinanceSubTab>('overview');
  const [reportsMenuOpen, setReportsMenuOpen] = useState(true);
  const [financeMenuOpen, setFinanceMenuOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isSuperAdminRoute, setIsSuperAdminRoute] = useState(
    () => window.location.pathname.toLowerCase().startsWith('/superadmin')
  );

  useEffect(() => {
    const syncPath = () => {
      setIsSuperAdminRoute(window.location.pathname.toLowerCase().startsWith('/superadmin'));
    };
    window.addEventListener('popstate', syncPath);
    return () => window.removeEventListener('popstate', syncPath);
  }, []);

  useEffect(() => {
    if (staffProfile?.role === 'housekeeping' && nav !== 'housekeeping') {
      setNav('housekeeping');
    }
  }, [staffProfile?.role, nav]);

  const navigateAuthRoute = (path: '/' | '/superadmin') => {
    window.history.pushState({}, '', path);
    setIsSuperAdminRoute(path === '/superadmin');
  };

  // Global Modals
  const [createSingleDraft, setCreateSingleDraft] = useState<{
    room?: Room;
    checkIn?: string;
    checkOut?: string;
  } | null>(null);

  const [createGroupDraft, setCreateGroupDraft] = useState<{
    rooms?: Room[];
    checkIn?: string;
    checkOut?: string;
  } | null>(null);

  const [quickPreviewBookingId, setQuickPreviewBookingId] = useState<string | null>(null);

  const [activeBookingModal, setActiveBookingModal] = useState<{
    bookingId: string;
    initialTab?: 'details' | 'occupants' | 'payment' | 'history';
    openTransfer?: boolean;
    preselectedTransferRoom?: Room | null;
  } | null>(null);

  const [printFormModal, setPrintFormModal] = useState<{
    booking: Booking;
    type: FormTemplateType;
  } | null>(null);

  const [maintenanceRoom, setMaintenanceRoom] = useState<Room | null>(null);
  const [quickResolveDeposit, setQuickResolveDeposit] = useState<Booking | null>(null);
  const [showQuickUndoModal, setShowQuickUndoModal] = useState(false);
  const [quickUndoReason, setQuickUndoReason] = useState('Thao tác nhầm tại quầy');
  const [savingQuickUndo, setSavingQuickUndo] = useState(false);

  const pendingDepositBookings = bookings.filter(
    (b) => b.depositResolutionStatus === 'pending_deposit_resolution'
  );
  const pendingDepositSum = pendingDepositBookings.reduce(
    (s, b) => s + (b.pendingDepositAmount || 0),
    0
  );

  if (authLoading) {
    return (
      <div
        data-testid="auth-checking-screen"
        className="min-h-screen bg-[#FAF9F6] flex items-center justify-center p-4"
      >
        <div className="w-full max-w-sm bg-white border border-[#E7E3DA] rounded-2xl p-6 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-[#0F5132] text-white flex items-center justify-center mx-auto shadow-xs">
            <Building2 className="w-6 h-6" strokeWidth={1.6} />
          </div>
          <div className="text-[15px] font-semibold text-[#1C1B18]">Like Family Hotel PMS</div>
          <div className="text-[13px] text-[#57534E]">Đang xác thực phiên đăng nhập...</div>
        </div>
      </div>
    );
  }

  if (!staffProfile) {
    return isSuperAdminRoute ? (
      <SuperAdminLoginPage onGoToStaffLogin={() => navigateAuthRoute('/')} />
    ) : (
      <LoginScreen onGoToSuperAdmin={() => navigateAuthRoute('/superadmin')} />
    );
  }

  if (staffProfile.mustChangePassword) {
    const isFirstPassMismatch = Boolean(firstPassConfirm && firstPass !== firstPassConfirm);

    const handleForcePasswordSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      setFirstPassError(null);
      if (firstPass.trim().length < 6) {
        const msg = 'Mật khẩu mới cần ít nhất 6 ký tự.';
        setFirstPassError(msg);
        notify(msg, 'error');
        return;
      }
      if (firstPass !== firstPassConfirm) {
        const msg = 'Mật khẩu nhập 2 lần không giống nhau. Vui lòng kiểm tra và nhập lại.';
        setFirstPassError(msg);
        notify(msg, 'error');
        return;
      }
      setSavingFirstPass(true);
      try {
        await completeFirstLoginPasswordChange(firstPass);
        setFirstPass('');
        setFirstPassConfirm('');
        setFirstPassError(null);
        notify('Đã đổi mật khẩu bảo mật thành công');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi đổi mật khẩu';
        setFirstPassError(msg);
        notify(msg, 'error');
      } finally {
        setSavingFirstPass(false);
      }
    };

    return (
      <div className="min-h-screen bg-[#FAF9F6] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-[#E7E3DA] rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0F5132] text-white flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" strokeWidth={1.5} />
            </div>
            <div>
              <h1 className="text-[16px] font-semibold text-[#1C1B18]">
                Đổi mật khẩu lần đầu đăng nhập
              </h1>
              <p className="text-[12px] text-[#57534E]">
                Tài khoản @{staffProfile.username} ({staffProfile.fullName}) cần đặt mật khẩu cá nhân mới trước khi sử dụng hệ thống.
              </p>
            </div>
          </div>

          <form onSubmit={handleForcePasswordSubmit} className="space-y-3">
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Mật khẩu mới (tối thiểu 6 ký tự)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={firstPass}
                onChange={(e) => {
                  setFirstPass(e.target.value);
                  setFirstPassError(null);
                }}
                placeholder="Nhập mật khẩu mới..."
                className="w-full h-10 px-3 rounded-lg border border-[#E7E3DA] text-[13px] focus:outline-none focus:border-[#0F5132]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Nhập lại mật khẩu mới
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={firstPassConfirm}
                onChange={(e) => {
                  setFirstPassConfirm(e.target.value);
                  setFirstPassError(null);
                }}
                placeholder="Xác nhận mật khẩu mới..."
                className={`w-full h-10 px-3 rounded-lg border text-[13px] focus:outline-none ${
                  isFirstPassMismatch
                    ? 'border-[#DC2626] bg-[#FEF2F2]/40 focus:border-[#DC2626]'
                    : 'border-[#E7E3DA] focus:border-[#0F5132]'
                }`}
              />
              {isFirstPassMismatch && (
                <p className="mt-1.5 text-[12px] font-medium text-[#B91C1C]">
                  Cảnh báo: Mật khẩu nhập 2 lần không giống nhau. Vui lòng nhập lại cho khớp.
                </p>
              )}
            </div>

            {firstPassError && !isFirstPassMismatch && (
              <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[12px] font-medium text-[#B91C1C]">
                {firstPassError}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 gap-2">
              <button
                type="button"
                onClick={logout}
                className="h-9 px-3.5 rounded-lg border border-[#E7E3DA] text-[13px] text-[#57534E] hover:bg-[#FAF9F6]"
              >
                Đăng xuất
              </button>
              <button
                type="submit"
                disabled={savingFirstPass}
                className="flex-1 h-9 px-4 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[13px] font-medium disabled:opacity-60"
              >
                {savingFirstPass ? 'Đang cập nhật...' : 'Lưu mật khẩu & Vào hệ thống'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Stage 2 & 3 Gate: Wait until all core Firestore snapshots have hydrated before mounting operational views
  if (dataHydrating) {
    const logoSrc = hotelConfig.hotelLogoBase64 || hotelConfig.logoBase64 || '';
    const remainingSec = Math.max(0, 15 - hydrationElapsedSec);

    return (
      <div
        data-testid="hydration-loading-screen"
        className="min-h-screen bg-[#FAF9F6] flex items-center justify-center p-4"
      >
        <div className="w-full max-w-md bg-white border border-[#E7E3DA] rounded-2xl p-6 space-y-5 shadow-md">
          {/* Brand Header */}
          <div className="flex items-center gap-3.5">
            {logoSrc ? (
              <img
                src={logoSrc}
                alt="Like Family Hotel"
                className="w-12 h-12 rounded-xl object-contain border border-[#E7E3DA] bg-white p-1 shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-2xl bg-[#0F5132] text-white flex items-center justify-center shrink-0 shadow-xs">
                <Building2 className="w-6 h-6" strokeWidth={1.6} />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-[16px] font-semibold text-[#1C1B18] truncate">
                {hotelConfig.hotelName || 'Like Family Hotel'}
              </div>
              <div
                data-testid="hydration-title"
                className="text-[13px] font-medium text-[#0F5132]"
              >
                Đang đồng bộ dữ liệu khách sạn...
              </div>
            </div>
          </div>

          {/* Progress Bar + Percentage + Countdown Timer */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <span
                data-testid="hydration-timer"
                className="text-[#57534E] font-mono-num"
              >
                {hydrationTimedOut
                  ? `Kết nối mạng chậm (${hydrationElapsedSec}s)`
                  : `Đang kết nối máy chủ... ${hydrationElapsedSec}s (còn ${remainingSec}s)`}
              </span>
              <span
                data-testid="hydration-progress-pct"
                className="font-mono-num font-bold text-[#0F5132]"
              >
                {hydrationProgressPct}%
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#EFECE4] overflow-hidden">
              <div
                data-testid="hydration-progress-bar"
                style={{ width: `${Math.max(12, hydrationProgressPct)}%` }}
                className="h-full rounded-full bg-[#0F5132] transition-all duration-300"
              />
            </div>
          </div>

          {/* Step-by-Step Checklist */}
          <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#EFECE4] space-y-2 text-[12px]">
            {hydrationSteps.map((step) => (
              <div
                key={step.key}
                data-testid={`hydration-step-${step.key}`}
                className="flex items-center justify-between gap-2"
              >
                <span className={`truncate ${step.done ? 'text-[#1C1B18] font-medium' : 'text-[#57534E]'}`}>
                  {step.label}
                </span>
                <span
                  className={`shrink-0 whitespace-nowrap font-mono-num text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                    step.done
                      ? 'bg-[#E8F3EC] text-[#0F5132]'
                      : 'bg-[#FFFBEB] text-[#B45309]'
                  }`}
                >
                  {step.done ? 'Đã xong' : 'Đang tải...'}
                </span>
              </div>
            ))}
          </div>

          {/* Slow Network / Error Banner with Retry & Logout */}
          {(hydrationTimedOut || hydrationError) && (
            <div
              data-testid="hydration-slow-banner"
              className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] space-y-2.5 text-[12px] text-[#92400E]"
            >
              <div className="font-semibold">
                {hydrationError
                  ? `Gián đoạn kết nối: ${hydrationError}`
                  : 'Mạng Wi-Fi / 4G đang phản hồi chậm hơn bình thường.'}
              </div>
              <p className="text-[#78350F] leading-relaxed">
                Hệ thống vẫn đang giữ phiên đăng nhập an toàn và chờ tải dữ liệu thật của khách sạn. Bạn có thể bấm thử tải lại ngay bên dưới.
              </p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={retryHydration}
                  data-testid="hydration-retry-btn"
                  className="flex-1 min-h-[40px] px-4 rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <RotateCcw className="w-4 h-4" strokeWidth={1.75} />
                  Thử tải lại
                </button>
                <button
                  type="button"
                  onClick={logout}
                  className="min-h-[40px] px-3.5 rounded-xl border border-[#E7E3DA] bg-white hover:bg-[#F5F4F0] text-[#57534E] text-[12px] font-medium"
                >
                  Đăng xuất
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const isHousekeepingOnly = staffProfile.role === 'housekeeping';
  const dirtyRoomsCount = rooms.filter((r) => {
    if (!r.isActive) return false;
    const hk = getRoomHkStatus(r);
    return hk === 'dirty' || hk === 'cleaning';
  }).length;

  const navItems: Array<{
    id: NavKey;
    label: string;
    icon: LucideIcon;
    group: 'frontdesk' | 'management';
    badge?: number;
  }> = [
      { id: 'dashboard', label: 'Tổng quan', icon: LayoutDashboard, group: 'frontdesk' },
      { id: 'rooms', label: 'Sơ đồ phòng', icon: BedDouble, group: 'frontdesk' },
      { id: 'housekeeping', label: 'Buồng phòng', icon: Brush, group: 'frontdesk', badge: dirtyRoomsCount },
      { id: 'calendar', label: 'Lịch Calendar', icon: CalendarRange, group: 'frontdesk' },
      { id: 'finder', label: 'Tìm phòng trống', icon: Search, group: 'frontdesk' },
      { id: 'bookings', label: 'Đơn, Đoàn & ASM', icon: ClipboardList, group: 'frontdesk' },
      { id: 'ota', label: 'Đối soát OTA', icon: Landmark, group: 'management' },
      { id: 'reports', label: 'Báo cáo', icon: BarChart3, group: 'management' },
      { id: 'finance', label: 'Tài chính', icon: Wallet, group: 'management' },
      { id: 'forms', label: 'Tùy chỉnh biểu mẫu', icon: FileSliders, group: 'management' },
      { id: 'staff', label: 'Nhân viên & Nhật ký', icon: ShieldCheck, group: 'management' },
      { id: 'settings', label: 'Cài đặt & Sao lưu', icon: Settings, group: 'management' },
    ];

  const visibleNavItems = isHousekeepingOnly
    ? navItems.filter((i) => i.id === 'housekeeping')
    : navItems;

  const activeTitle =
    visibleNavItems.find((i) => i.id === (isHousekeepingOnly ? 'housekeeping' : nav))?.label ||
    'Like Family PMS';

  const handleQuickUndoFromBanner = () => {
    if (!undoBanner?.bookingId) return;
    setQuickUndoReason('Thao tác nhầm tại quầy');
    setShowQuickUndoModal(true);
  };

  const handleConfirmQuickUndo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!undoBanner?.bookingId || !quickUndoReason.trim()) return;
    const booking = bookings.find((b) => b.id === undoBanner.bookingId);
    if (!booking) return;
    setSavingQuickUndo(true);
    try {
      await undoBookingAction({
        booking,
        reason: quickUndoReason.trim(),
        actor,
        overridePrevState: undoBanner.previousState,
      });
      setShowQuickUndoModal(false);
      clearUndoBanner();
      notify('Đã hoàn tác thao tác thành công');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi hoàn tác', 'error');
    } finally {
      setSavingQuickUndo(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF9F6] flex">
      {/* Desktop Sidebar (248px quiet chrome — Forest Emerald + Warm Cream) */}
      <aside className="no-print hidden lg:flex flex-col w-[248px] shrink-0 bg-white border-r border-[#E7E3DA] h-screen sticky top-0">
        <div className="p-4 border-b border-[#E7E3DA] flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#0F5132] text-white flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <div className="text-[14px] font-semibold text-[#1C1B18] truncate">
                {hotelConfig.hotelName}
              </div>
              <span className="px-1.5 py-0.5 rounded bg-[#E8F3EC] text-[#0F5132] font-mono-num text-[10px] font-semibold shrink-0">
                {APP_VERSION}
              </span>
            </div>
            <div className="text-[11px] text-[#8A847C]">Like Family PMS · {APP_VERSION}</div>
          </div>
        </div>

        <nav className="flex-1 p-3 overflow-y-auto space-y-5">
          <div>
            <div className="px-2.5 mb-1.5 text-[11px] font-medium text-[#8A847C]">
              Nghiệp vụ lễ tân
            </div>
            <div className="space-y-0.5">
              {visibleNavItems
                .filter((i) => i.group === 'frontdesk')
                .map((item) => {
                  const Icon = item.icon;
                  const active = (isHousekeepingOnly ? 'housekeeping' : nav) === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`sidebar-nav-${item.id}`}
                      onClick={() => setNav(item.id)}
                      className={`w-full h-9 px-2.5 rounded-lg text-[13px] font-medium flex items-center justify-between gap-2 transition-colors ${active
                        ? 'bg-[#E8F3EC] text-[#0F5132]'
                        : 'text-[#57534E] hover:bg-[#FAF9F6] hover:text-[#1C1B18]'
                        }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {typeof item.badge === 'number' && item.badge > 0 && (
                        <span
                          data-testid={`nav-badge-${item.id}`}
                          className="px-1.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309] text-[10px] font-mono-num font-bold shrink-0"
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>
          </div>

          {!isHousekeepingOnly && (
          <div>
            <div className="px-2.5 mb-1.5 text-[11px] font-medium text-[#8A847C]">
              Quản trị & Tài chính
            </div>
            <div className="space-y-0.5">
              {visibleNavItems
                .filter((i) => i.group === 'management')
                .map((item) => {
                  const Icon = item.icon;
                  const active = nav === item.id;
                  if (item.id === 'reports' || item.id === 'finance') {
                    const isReports = item.id === 'reports';
                    const isOpen = isReports ? reportsMenuOpen : financeMenuOpen;
                    const toggleOpen = () =>
                      isReports ? setReportsMenuOpen((v) => !v) : setFinanceMenuOpen((v) => !v);
                    const subList = isReports ? REPORT_SUB_TABS : FINANCE_SUB_TABS;
                    return (
                      <div key={item.id} className="space-y-0.5">
                        <button
                          type="button"
                          data-testid={`sidebar-group-${item.id}`}
                          onClick={() => {
                            setNav(item.id);
                            toggleOpen();
                          }}
                          className={`w-full h-9 px-2.5 rounded-lg text-[13px] font-medium flex items-center justify-between transition-colors ${
                            active
                              ? 'bg-[#E8F3EC] text-[#0F5132]'
                              : 'text-[#57534E] hover:bg-[#FAF9F6] hover:text-[#1C1B18]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 truncate">
                            <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                          )}
                        </button>
                        {isOpen && (
                          <div className="pl-7 pr-1 space-y-0.5">
                            {subList.map((sub) => {
                              const subActive =
                                active &&
                                (isReports ? reportsSubTab === sub.id : financeSubTab === sub.id);
                              return (
                                <button
                                  key={sub.id}
                                  type="button"
                                  data-testid={`sidebar-${item.id}-${sub.id}`}
                                  onClick={() => {
                                    setNav(item.id);
                                    if (isReports) setReportsSubTab(sub.id as ReportSubTab);
                                    else setFinanceSubTab(sub.id as FinanceSubTab);
                                  }}
                                  className={`w-full h-7 px-2 rounded-md text-[12px] text-left truncate transition-colors ${
                                    subActive
                                      ? 'bg-[#E8F3EC]/80 text-[#0F5132] font-semibold'
                                      : 'text-[#57534E] hover:bg-[#FAF9F6] hover:text-[#1C1B18]'
                                  }`}
                                >
                                  {sub.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setNav(item.id)}
                      className={`w-full h-9 px-2.5 rounded-lg text-[13px] font-medium flex items-center gap-2.5 transition-colors ${active
                        ? 'bg-[#E8F3EC] text-[#0F5132]'
                        : 'text-[#57534E] hover:bg-[#FAF9F6] hover:text-[#1C1B18]'
                        }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
            </div>
          </div>
          )}
        </nav>

        <div className="p-3 border-t border-[#E5E2DC] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-[#1C1B18] truncate">
              {staffProfile.fullName}
            </div>
            <div className="text-[11px] text-[#8A847C] truncate">
              {getRoleLabel(staffProfile.role)}
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            title="Đăng xuất"
            className="w-8 h-8 rounded-lg hover:bg-[#F1EFEA] text-[#57534E] flex items-center justify-center shrink-0"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-black/40 flex">
          <div className="w-64 bg-white h-full flex flex-col p-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E5E2DC]">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-semibold text-[14px] truncate">{hotelConfig.hotelName}</span>
                <span className="px-1.5 py-0.5 rounded bg-[#E8F3EC] text-[#0F5132] font-mono-num text-[10px] font-semibold shrink-0">
                  {APP_VERSION}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-[#57534E]"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex-1 py-3 space-y-1 overflow-y-auto">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`mobile-nav-${item.id}`}
                    onClick={() => {
                      setNav(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full h-9 px-2.5 rounded-lg text-[13px] font-medium flex items-center justify-between gap-2 ${(isHousekeepingOnly ? 'housekeeping' : nav) === item.id
                      ? 'bg-[#E8F2EE] text-[#1B5E4B]'
                      : 'text-[#57534E] hover:bg-[#F7F6F3]'
                      }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && item.badge > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309] text-[10px] font-mono-num font-bold shrink-0">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={logout}
              className="h-9 rounded-lg border border-[#E5E2DC] text-[13px] font-medium flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" strokeWidth={1.5} /> Đăng xuất
            </button>
          </div>
          <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header
          className={`no-print h-14 bg-white border-b border-[#E5E2DC] px-4 lg:px-6 items-center justify-between gap-3 sticky top-0 z-20 ${
            nav === 'calendar' ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden w-8 h-8 rounded-lg border border-[#E5E2DC] flex items-center justify-center text-[#1C1B18]"
            >
              <Menu className="w-4 h-4" strokeWidth={1.5} />
            </button>
            <h1 className="text-[16px] font-semibold text-[#1C1B18] truncate">{activeTitle}</h1>
            <span
              data-testid="app-version-badge"
              className="px-1.5 py-0.5 rounded bg-[#E8F3EC] text-[#0F5132] font-mono-num text-[10px] font-semibold shrink-0"
            >
              {APP_VERSION}
            </span>
            <span className="hidden sm:inline text-[12px] font-mono-num text-[#8A847C]">
              Hôm nay: {formatDateVN(todayISO())}
            </span>
          </div>

          {!isHousekeepingOnly && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCreateGroupDraft({})}
              className="hidden sm:inline-flex h-8 px-3 rounded-lg border border-[#E5E2DC] hover:bg-[#F7F6F3] text-[12px] font-medium text-[#1C1B18] items-center"
            >
              + Đặt đoàn
            </button>
            <button
              type="button"
              onClick={() => setCreateSingleDraft({})}
              className="h-8 px-3.5 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[12px] font-medium transition-colors"
            >
              + Đặt phòng mới
            </button>
          </div>
          )}
        </header>

        <main
          className={`flex-1 max-w-[1520px] w-full mx-auto ${
            nav === 'calendar' ? 'p-0 md:p-4 lg:p-6' : 'p-4 lg:p-6'
          }`}
        >
          {!isHousekeepingOnly && pendingDepositBookings.length > 0 && (
            <div className="no-print mb-4 px-4 py-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#92400E]">
              <div>
                <strong>Nhắc chủ khách sạn:</strong> Hiện có{' '}
                <strong className="font-mono-num">{pendingDepositBookings.length}</strong> đơn hủy
                đang treo tiền cọc chờ xử lý (Tổng:{' '}
                <strong className="font-mono-num">{formatCurrency(pendingDepositSum)}</strong> —
                chưa tính vào doanh thu).
              </div>
              <button
                type="button"
                onClick={() => setQuickResolveDeposit(pendingDepositBookings[0])}
                className="h-8 px-3 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-[12px] font-medium shrink-0"
              >
                Xử lý cọc treo ngay
              </button>
            </div>
          )}

          {(isHousekeepingOnly || nav === 'housekeeping') && <HousekeepingView />}

          {!isHousekeepingOnly && nav === 'dashboard' && (
            <DashboardView
              onSelectBooking={(b) => setActiveBookingModal({ bookingId: b.id })}
              onOpenNewSingle={() => setCreateSingleDraft({})}
              onOpenNewGroup={() => setCreateGroupDraft({})}
              onGoToFinder={() => setNav('finder')}
              onGoToRooms={() => setNav('rooms')}
              onGoToCalendar={() => setNav('calendar')}
            />
          )}

          {!isHousekeepingOnly && nav === 'rooms' && (
            <RoomGridView
              onSelectBooking={(b) => setActiveBookingModal({ bookingId: b.id })}
              onQuickCreateBooking={(room) => setCreateSingleDraft({ room })}
              onOpenMaintenance={(room) => setMaintenanceRoom(room)}
              onSwitchToFinder={() => setNav('finder')}
            />
          )}

          {!isHousekeepingOnly && nav === 'calendar' && (
            <TimelineCalendarView
              onSelectBooking={(b) => setQuickPreviewBookingId(b.id)}
              onOpenMobileMenu={() => setMobileMenuOpen(true)}
              onOpenNewBooking={() => setCreateSingleDraft({})}
              onCreateFromRange={({ room, checkIn, checkOut }) =>
                setCreateSingleDraft({ room, checkIn, checkOut })
              }
              onRequestTransferRoom={(booking, targetRoom) =>
                setActiveBookingModal({
                  bookingId: booking.id,
                  openTransfer: true,
                  preselectedTransferRoom: targetRoom,
                })
              }
            />
          )}

          {!isHousekeepingOnly && nav === 'finder' && (
            <AvailabilityFinder
              onCreateSingleBooking={({ room, checkIn, checkOut }) =>
                setCreateSingleDraft({ room, checkIn, checkOut })
              }
              onCreateGroupBooking={({ rooms, checkIn, checkOut }) =>
                setCreateGroupDraft({ rooms, checkIn, checkOut })
              }
            />
          )}

          {!isHousekeepingOnly && nav === 'bookings' && (
            <BookingsAndGroupsView
              onSelectBooking={(b) => setActiveBookingModal({ bookingId: b.id })}
              onOpenNewSingle={() => setCreateSingleDraft({})}
              onOpenNewGroup={() => setCreateGroupDraft({})}
            />
          )}

          {!isHousekeepingOnly && nav === 'ota' && (
            <OtaReconciliationView
              onSelectBooking={(b) => setActiveBookingModal({ bookingId: b.id })}
            />
          )}

          {!isHousekeepingOnly && nav === 'reports' && (
            <ReportsSuiteView
              activeTab={reportsSubTab}
              onChangeTab={setReportsSubTab}
              onSelectBooking={(b) => setActiveBookingModal({ bookingId: b.id })}
            />
          )}
          {!isHousekeepingOnly && nav === 'finance' && (
            <FinanceSuiteView
              activeTab={financeSubTab}
              onChangeTab={setFinanceSubTab}
              onSelectBooking={(b) => setActiveBookingModal({ bookingId: b.id })}
            />
          )}
          {!isHousekeepingOnly && nav === 'forms' && <FormCustomizerView />}
          {!isHousekeepingOnly && nav === 'staff' && <StaffAndAuditView />}
          {!isHousekeepingOnly && nav === 'settings' && <SettingsAndAdminView />}
        </main>
      </div>

      {/* Global Modals */}
      {createSingleDraft && (
        <BookingCreateModal
          initialRoom={createSingleDraft.room}
          initialCheckIn={createSingleDraft.checkIn}
          initialCheckOut={createSingleDraft.checkOut}
          onClose={() => setCreateSingleDraft(null)}
        />
      )}

      {createGroupDraft && (
        <GroupBookingModal
          initialRooms={createGroupDraft.rooms}
          initialCheckIn={createGroupDraft.checkIn}
          initialCheckOut={createGroupDraft.checkOut}
          onClose={() => setCreateGroupDraft(null)}
        />
      )}

      {quickPreviewBookingId && (
        <BookingQuickPreviewSheet
          bookingId={quickPreviewBookingId}
          onClose={() => setQuickPreviewBookingId(null)}
          onOpenDetail={(opts) =>
            setActiveBookingModal({
              bookingId: quickPreviewBookingId,
              initialTab: opts?.initialTab || 'details',
              openTransfer: opts?.openTransfer,
            })
          }
        />
      )}

      {activeBookingModal && (
        <BookingDetailModal
          bookingId={activeBookingModal.bookingId}
          initialTab={activeBookingModal.initialTab}
          openTransferInitially={activeBookingModal.openTransfer}
          preselectedTransferRoom={activeBookingModal.preselectedTransferRoom}
          onClose={() => setActiveBookingModal(null)}
          onOpenFormPreview={(booking, type) => setPrintFormModal({ booking, type })}
          onJumpToOtaReconciliation={() => {
            setActiveBookingModal(null);
            setQuickPreviewBookingId(null);
            setNav('ota');
          }}
        />
      )}

      {printFormModal && (
        <PrintableFormModal
          booking={printFormModal.booking}
          initialType={printFormModal.type}
          onClose={() => setPrintFormModal(null)}
        />
      )}

      {maintenanceRoom && (
        <RoomMaintenanceModal
          room={maintenanceRoom}
          onClose={() => setMaintenanceRoom(null)}
        />
      )}

      {quickResolveDeposit && (
        <DepositResolutionModal
          booking={quickResolveDeposit}
          onClose={() => setQuickResolveDeposit(null)}
        />
      )}

      <AppModal
        open={showQuickUndoModal}
        title="Hoàn tác thao tác vừa thực hiện"
        description={undoBanner?.label}
        onClose={() => setShowQuickUndoModal(false)}
        onSubmit={handleConfirmQuickUndo}
        submitLabel="Xác nhận hoàn tác"
        saving={savingQuickUndo}
        submitDisabled={!quickUndoReason.trim()}
        testId="quick-undo-modal"
      >
        <div>
          <label className="block text-[12px] font-medium text-[#57534E] mb-1">
            Lý do hoàn tác (ghi vào nhật ký kiểm toán) *
          </label>
          <input
            type="text"
            required
            autoFocus
            value={quickUndoReason}
            onChange={(e) => setQuickUndoReason(e.target.value)}
            placeholder="Nhập lý do hoàn tác..."
            className={APP_INPUT_CLASS}
          />
        </div>
      </AppModal>

      {/* 15-Second Instant Universal Undo Bar */}
      {undoBanner && (
        <div className="no-print fixed bottom-5 right-5 z-50 bg-[#1C1B18] text-white rounded-xl px-4 py-3 shadow-lg flex items-center gap-3 text-[13px]">
          <span>{undoBanner.label}</span>
          <button
            type="button"
            onClick={handleQuickUndoFromBanner}
            className="h-7 px-2.5 rounded-md bg-[#F59E0B] hover:bg-[#D97706] text-[#1C1B18] font-semibold inline-flex items-center gap-1 text-[12px]"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
            Hoàn tác
          </button>
          <button
            type="button"
            onClick={clearUndoBanner}
            className="text-white/60 hover:text-white"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {/* Toast Notifications */}
      <div className="no-print fixed top-16 right-4 z-50 space-y-2 w-80 max-w-[calc(100vw-2rem)]">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`px-3.5 py-2.5 rounded-xl border text-[12px] shadow-sm flex items-start justify-between gap-2 ${t.type === 'error'
              ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
              : t.type === 'warning'
                ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                : t.type === 'info'
                  ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF]'
                  : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
              }`}
          >
            <span>{t.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="opacity-60 hover:opacity-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export default App;
