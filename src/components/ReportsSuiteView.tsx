import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Lock,
  RefreshCw,
  Search,
  Unlock,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { db } from '../lib/firebase';
import { usePms } from '../context/PmsContext';
import type { Booking, MonthlySummary } from '../types/pms';
import {
  addDays,
  calculateBookingPaymentSummaryWithFallback,
  diffDays,
  formatCurrency,
  formatDateVN,
  getPaymentMethodLabel,
  getStatusLabel,
  normalizeVietnamese,
  todayISO,
} from '../lib/utils';
import { getRoomRevenueInRange } from '../lib/revenueMetrics';
import {
  rebuildMonthsBatch,
  rebuildYearSummaries,
  relockMonthlySummary,
  tempUnlockMonthlySummary,
} from '../lib/monthlySummaries';
import { DateInputVN } from './DateInputVN';
import { PaginationBar, usePagination } from './PaginationBar';
import { APP_INPUT_CLASS, AppModal, ConfirmDialog } from './AppDialogs';

export type ReportSubTab =
  | 'overview'
  | 'revenue'
  | 'operations'
  | 'pnl'
  | 'payments'
  | 'monthly'
  | 'services';

export const REPORT_SUB_TABS: Array<{ id: ReportSubTab; label: string }> = [
  { id: 'overview', label: 'Tổng quan' },
  { id: 'revenue', label: 'Doanh thu' },
  { id: 'operations', label: 'Vận hành' },
  { id: 'pnl', label: 'Tài chính' },
  { id: 'payments', label: 'Thanh toán' },
  { id: 'monthly', label: 'Báo cáo tháng' },
  { id: 'services', label: 'Dịch vụ' },
];

interface ReportsSuiteViewProps {
  activeTab: ReportSubTab;
  onChangeTab: (tab: ReportSubTab) => void;
  onSelectBooking: (booking: Booking) => void;
}

export const ReportsSuiteView: React.FC<ReportsSuiteViewProps> = ({
  activeTab,
  onChangeTab,
  onSelectBooking,
}) => {
  const {
    bookings,
    activeRooms: rooms,
    roomTypes,
    transactions,
    hotelConfig,
    actor,
    staffProfile,
    isAdmin,
    notify,
    loadBookingsWindow,
    ensureBookingsHistoryLoaded,
    ensureFinanceHistoryLoaded,
  } = usePms();

  useEffect(() => {
    void ensureBookingsHistoryLoaded();
    void ensureFinanceHistoryLoaded();
  }, [ensureBookingsHistoryLoaded, ensureFinanceHistoryLoaded]);

  // Committed query range (only hits Firestore when clicking "Áp dụng")
  const [draftFromDate, setDraftFromDate] = useState(() => `${todayISO().slice(0, 7)}-01`);
  const [draftToDate, setDraftToDate] = useState(() => todayISO());
  const [fromDate, setFromDate] = useState(() => `${todayISO().slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(() => todayISO());
  const [applyingRange, setApplyingRange] = useState(false);

  // Revenue tab filters (100% client-side in-memory after "Áp dụng" => 0 extra Reads)
  const [revenueReportType, setRevenueReportType] = useState<'daily_grouped' | 'booking_detail'>(
    'daily_grouped'
  );
  const [dateType, setDateType] = useState<'stay_date' | 'check_in' | 'check_out'>('stay_date');
  const [paymentStatMode, setPaymentStatMode] = useState<'by_payment_date' | 'by_booking'>(
    'by_booking'
  );
  const [roomTypeFilter, setRoomTypeFilter] = useState('all');
  const [roomFilter, setRoomFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [channelClassFilter, setChannelClassFilter] = useState<'all' | 'direct' | 'ota'>('all');
  const [staffFilter, setStaffFilter] = useState('all');
  const [codeSearch, setCodeSearch] = useState('');
  const [pageSize, setPageSize] = useState(20);

  // Monthly summaries (M3: 12 reads/year)
  const [monthlyRows, setMonthlyRows] = useState<MonthlySummary[]>([]);
  const [loadingMonthly, setLoadingMonthly] = useState(false);
  const [reconcilingMonth, setReconcilingMonth] = useState<string | null>(null);
  const [unlockModalMonth, setUnlockModalMonth] = useState<string | null>(null);
  const [unlockReason, setUnlockReason] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [relockConfirmMonth, setRelockConfirmMonth] = useState<{ month: string; unpostedCount: number } | null>(null);

  const tempUnlockedMonthlyRows = useMemo(
    () =>
      monthlyRows.filter(
        (m) =>
          Boolean(hotelConfig.accountingLockDate && `${m.month}-28` <= hotelConfig.accountingLockDate) &&
          m.isLocked === false
      ),
    [monthlyRows, hotelConfig.accountingLockDate]
  );

  const loadMonthlySummaries = async () => {
    setLoadingMonthly(true);
    try {
      const oldestYm = `${new Date().getFullYear() - 1}-01`;
      const snap = await getDocs(
        query(collection(db, 'monthly_summaries'), where('month', '>=', oldestYm))
      );
      const list = snap.docs
        .map((d) => d.data() as MonthlySummary)
        .sort((a, b) => b.month.localeCompare(a.month));
      setMonthlyRows(list);
    } catch {
      notify('Không thể tải bảng tổng hợp tháng', 'warning');
    } finally {
      setLoadingMonthly(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'monthly' && monthlyRows.length === 0) {
      void loadMonthlySummaries();
    }
  }, [activeTab]);

  const handleApplyDateRange = async () => {
    setApplyingRange(true);
    try {
      await loadBookingsWindow(draftFromDate, draftToDate);
      setFromDate(draftFromDate);
      setToDate(draftToDate);
    } finally {
      setApplyingRange(false);
    }
  };

  const shiftPeriod = (dir: -1 | 1) => {
    const days = Math.max(1, diffDays(draftFromDate, draftToDate) + 1);
    const nextFrom = addDays(draftFromDate, dir * days);
    const nextTo = addDays(draftToDate, dir * days);
    setDraftFromDate(nextFrom);
    setDraftToDate(nextTo);
    setFromDate(nextFrom);
    setToDate(nextTo);
    void loadBookingsWindow(nextFrom, nextTo);
  };

  // Single Source of Truth from revenueMetrics.ts
  const rangeRev = useMemo(
    () =>
      getRoomRevenueInRange(bookings, transactions, fromDate, toDate, {
        roomCount: rooms.length,
        sourceFilter,
        roomTypeFilter,
      }),
    [bookings, transactions, fromDate, toDate, rooms.length, sourceFilter, roomTypeFilter]
  );

  // Unique staff & sources for filters
  const staffOptions = useMemo(() => {
    const set = new Set<string>();
    for (const b of bookings) {
      if (b.createdBy) set.add(b.createdBy);
    }
    return Array.from(set).sort();
  }, [bookings]);

  // Filter eligible bookings for Revenue tab according to dateType + sub-filters
  const filteredRevenueBookings = useMemo(() => {
    const normCode = normalizeVietnamese(codeSearch.trim());
    const basePool =
      dateType === 'stay_date'
        ? rangeRev.eligibleBookings
        : bookings.filter(
            (b) =>
              (b.status === 'in_house' || b.status === 'checked_out' || b.status === 'transferred') &&
              b.cancellationType !== 'void_entry_error' &&
              !b.voidCheckedOutAt
          );
    return basePool.filter((b) => {
      if (dateType === 'check_in') {
        if (b.checkIn < fromDate || b.checkIn > toDate) return false;
      } else if (dateType === 'check_out') {
        if (b.checkOut < fromDate || b.checkOut > toDate) return false;
      }

      if (roomTypeFilter !== 'all' && b.roomTypeId !== roomTypeFilter) return false;
      if (roomFilter !== 'all' && b.roomNumber !== roomFilter) return false;
      if (sourceFilter !== 'all') {
        if (sourceFilter === 'ota' && b.source !== 'ota') return false;
        if (sourceFilter !== 'ota' && b.source !== sourceFilter) return false;
      }
      if (channelClassFilter === 'direct' && b.source === 'ota') return false;
      if (channelClassFilter === 'ota' && b.source !== 'ota') return false;
      if (staffFilter !== 'all' && (b.createdBy || '') !== staffFilter) return false;
      if (normCode) {
        const hay = normalizeVietnamese(
          `${b.bookingCode} P.${b.roomNumber} ${b.primaryGuestName} ${b.groupName || ''}`
        );
        if (!hay.includes(normCode)) return false;
      }
      return true;
    });
  }, [
    rangeRev.eligibleBookings,
    bookings,
    dateType,
    fromDate,
    toDate,
    roomTypeFilter,
    roomFilter,
    sourceFilter,
    channelClassFilter,
    staffFilter,
    codeSearch,
  ]);

  // Helper: compute room & service revenue for a booking under active dateType (reuses revenueMetrics.ts)
  const getBookingMetricsForMode = (b: Booking) => {
    const activeSvcs = (b.services || []).filter((s) => s.status !== 'voided');
    const singleRev = getRoomRevenueInRange([b], transactions, fromDate, toDate, { roomCount: 1 });
    const stayNights = (b.dailyRates || []).filter((d) => d.date >= fromDate && d.date <= toDate);

    const roomRev = dateType === 'stay_date' ? singleRev.roomRev : b.grossRoomTotal || 0;
    const svcRev =
      dateType === 'stay_date'
        ? singleRev.serviceRev
        : (b.serviceTotal || 0) + (b.hourlySurcharge || 0);
    const nightsInMode = dateType === 'stay_date' ? singleRev.soldNights : b.nights || 0;

    return {
      roomRev,
      svcRev,
      totalRev: roomRev + svcRev,
      nights: nightsInMode,
      dailyRatesInRange: stayNights,
      svcSummaryText: [
        ...activeSvcs.map((s) => `${s.name}: ${formatCurrency(s.total)}`),
        ...(b.hourlySurcharge ? [`Phụ thu: ${formatCurrency(b.hourlySurcharge)}`] : []),
      ].join('; '),
    };
  };

  // Mode 1: Grouped by groupId (or single booking)
  const groupedDailyRows = useMemo(() => {
    const map = new Map<string, Booking[]>();
    for (const b of filteredRevenueBookings) {
      const key = b.groupId ? `grp_${b.groupId}` : `bk_${b.id}`;
      const arr = map.get(key) || [];
      arr.push(b);
      map.set(key, arr);
    }

    return Array.from(map.entries())
      .map(([key, list]) => {
        const sorted = [...list].sort((a, b) =>
          a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true })
        );
        const lead = sorted[0];
        const isGroup = sorted.length > 1;
        const code = isGroup ? lead.bookingCode.replace(/-\d+$/, '') : lead.bookingCode;

        let roomRev = 0;
        let svcRev = 0;
        let nights = 0;
        const svcNotes: string[] = [];
        for (const b of sorted) {
          const m = getBookingMetricsForMode(b);
          roomRev += m.roomRev;
          svcRev += m.svcRev;
          nights += m.nights;
          if (m.svcSummaryText) svcNotes.push(m.svcSummaryText);
        }

        const relevantTxs =
          paymentStatMode === 'by_payment_date'
            ? transactions.filter((t) => t.date >= fromDate && t.date <= toDate)
            : transactions;
        const paySum = calculateBookingPaymentSummaryWithFallback(sorted, relevantTxs);

        const checkIns = sorted.map((b) => b.checkIn).sort();
        const checkOuts = sorted.map((b) => b.checkOut).sort();

        return {
          key,
          leadBooking: lead,
          code,
          status: lead.status,
          guestName: lead.primaryGuestName,
          checkIn: checkIns[0],
          checkOut: checkOuts[checkOuts.length - 1],
          roomsText: sorted.map((b) => b.roomNumber).join(', '),
          nights,
          roomRev,
          svcRev,
          totalRev: roomRev + svcRev,
          svcDetail: svcNotes.join(' | ') || '—',
          paid: paySum.paid,
          remaining: paySum.remaining,
        };
      })
      .sort((a, b) => b.checkIn.localeCompare(a.checkIn));
  }, [filteredRevenueBookings, transactions, paymentStatMode, fromDate, toDate, dateType]);

  // Mode 2: Per-room detailed rows
  const detailRoomRows = useMemo(() => {
    return filteredRevenueBookings
      .map((b) => {
        const m = getBookingMetricsForMode(b);
        const relevantTxs =
          paymentStatMode === 'by_payment_date'
            ? transactions.filter((t) => t.date >= fromDate && t.date <= toDate)
            : transactions;
        const paySum = calculateBookingPaymentSummaryWithFallback([b], relevantTxs);
        const rt = roomTypes.find((r) => r.id === b.roomTypeId);
        return {
          booking: b,
          code: b.bookingCode,
          checkIn: b.checkIn,
          checkOut: b.checkOut,
          roomNumber: b.roomNumber,
          roomTypeName: rt?.name || b.roomTypeName,
          guestName: b.primaryGuestName,
          staffName: b.createdBy || '—',
          sourceLabel: b.otaChannel || b.sourceLabel || b.source,
          channelClass: b.source === 'ota' ? 'OTA' : 'Direct',
          nights: m.nights,
          commission: b.otaCommissionAmount || 0,
          discount: b.discountAmount || 0,
          roomRev: m.roomRev,
          svcRev: m.svcRev,
          paid: paySum.paid,
          netRev: m.totalRev,
          dailyAllocText:
            m.dailyRatesInRange.length > 0
              ? m.dailyRatesInRange
                  .map((d) => `${formatDateVN(d.date).slice(0, 5)}: ${formatCurrency(d.rate)}`)
                  .join(' | ')
              : `${formatDateVN(b.checkIn).slice(0, 5)}: ${formatCurrency(m.roomRev)}`,
        };
      })
      .sort((a, b) => b.checkIn.localeCompare(a.checkIn));
  }, [filteredRevenueBookings, transactions, roomTypes, paymentStatMode, fromDate, toDate, dateType]);

  const groupedTotals = useMemo(
    () =>
      groupedDailyRows.reduce(
        (acc, r) => ({
          nights: acc.nights + r.nights,
          roomRev: acc.roomRev + r.roomRev,
          svcRev: acc.svcRev + r.svcRev,
          totalRev: acc.totalRev + r.totalRev,
          paid: acc.paid + r.paid,
          remaining: acc.remaining + r.remaining,
        }),
        { nights: 0, roomRev: 0, svcRev: 0, totalRev: 0, paid: 0, remaining: 0 }
      ),
    [groupedDailyRows]
  );

  const detailTotals = useMemo(
    () =>
      detailRoomRows.reduce(
        (acc, r) => ({
          nights: acc.nights + r.nights,
          commission: acc.commission + r.commission,
          discount: acc.discount + r.discount,
          roomRev: acc.roomRev + r.roomRev,
          svcRev: acc.svcRev + r.svcRev,
          paid: acc.paid + r.paid,
          netRev: acc.netRev + r.netRev,
        }),
        { nights: 0, commission: 0, discount: 0, roomRev: 0, svcRev: 0, paid: 0, netRev: 0 }
      ),
    [detailRoomRows]
  );

  const groupedPag = usePagination(
    groupedDailyRows,
    `grp|${fromDate}|${toDate}|${dateType}|${roomTypeFilter}|${roomFilter}|${sourceFilter}|${channelClassFilter}|${staffFilter}|${codeSearch}|${pageSize}`,
    pageSize
  );
  const detailPag = usePagination(
    detailRoomRows,
    `det|${fromDate}|${toDate}|${dateType}|${roomTypeFilter}|${roomFilter}|${sourceFilter}|${channelClassFilter}|${staffFilter}|${codeSearch}|${pageSize}`,
    pageSize
  );

  const handleExportRevenue = (fmt: 'xlsx' | 'csv') => {
    const data =
      revenueReportType === 'daily_grouped'
        ? groupedDailyRows.map((r) => ({
            'Mã ĐP': r.code,
            'Trạng thái': getStatusLabel(r.status),
            Khách: r.guestName,
            'Nhận phòng': formatDateVN(r.checkIn),
            'Trả phòng': formatDateVN(r.checkOut),
            Phòng: r.roomsText,
            'Số đêm': r.nights,
            'Tiền phòng phải thu': r.roomRev,
            'Dịch vụ': r.svcRev,
            'Tổng doanh thu': r.totalRev,
            'Chi tiết dịch vụ': r.svcDetail,
            'Tổng thanh toán': r.paid,
            'Dư nợ': r.remaining,
          }))
        : detailRoomRows.map((r) => ({
            'Mã ĐP': r.code,
            'Nhận phòng': formatDateVN(r.checkIn),
            'Trả phòng': formatDateVN(r.checkOut),
            Phòng: r.roomNumber,
            'Loại phòng': r.roomTypeName,
            Khách: r.guestName,
            'Nhân viên': r.staffName,
            Nguồn: r.sourceLabel,
            'Phân loại': r.channelClass,
            'Số đêm': r.nights,
            'Hoa hồng': r.commission,
            'Giảm giá': r.discount,
            'Tiền phòng phải thu': r.roomRev,
            'Dịch vụ': r.svcRev,
            'Thực thu': r.paid,
            'Doanh thu ròng': r.netRev,
            'Phân bổ tiền phòng từng ngày': r.dailyAllocText,
          }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'DoanhThu');
    XLSX.writeFile(wb, `BaoCao_DoanhThu_${fromDate}_${toDate}.${fmt}`);
  };

  // Daily trend chart data for Overview
  const dailyTrendData = useMemo(() => {
    const days = Math.min(31, Math.max(1, diffDays(fromDate, toDate) + 1));
    const arr: Array<{ date: string; label: string; revenue: number }> = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(fromDate, i);
      const dayRev = getRoomRevenueInRange(bookings, transactions, d, d, {
        roomCount: rooms.length,
      }).totalRevenue;
      arr.push({ date: d, label: formatDateVN(d).slice(0, 5), revenue: dayRev });
    }
    return arr;
  }, [bookings, transactions, fromDate, toDate, rooms.length]);

  // Operations (Occupancy by room)
  const roomOperationsRows = useMemo(() => {
    const totalDays = Math.max(1, diffDays(fromDate, toDate) + 1);
    return rooms.map((r) => {
      const rt = roomTypes.find((t) => t.id === r.roomTypeId);
      const rBookings = filteredRevenueBookings.filter((b) => b.roomId === r.id);
      const rm = getRoomRevenueInRange(rBookings, transactions, fromDate, toDate, { roomCount: 1 });
      const soldNights = rm.soldNights;
      const roomRev = rm.roomRev;
      const occPct = Math.round((soldNights / totalDays) * 1000) / 10;
      const adr = soldNights > 0 ? Math.round(roomRev / soldNights) : 0;
      return {
        roomNumber: r.roomNumber,
        roomTypeName: rt?.name || '—',
        capacityNights: totalDays,
        soldNights,
        occPct,
        roomRev,
        adr,
      };
    });
  }, [rooms, roomTypes, filteredRevenueBookings, fromDate, toDate]);

  // Expenses in range for P&L (strictly exclude UNPOSTED expenses)
  const expenseInRange = useMemo(() => {
    const list = transactions.filter(
      (t) =>
        t.status === 'active' &&
        t.direction === 'out' &&
        t.type === 'expense' &&
        t.postingStatus !== 'UNPOSTED' &&
        t.date >= fromDate &&
        t.date <= toDate
    );
    const byCat = new Map<string, number>();
    let total = 0;
    for (const t of list) {
      total += t.amount || 0;
      byCat.set(t.category, (byCat.get(t.category) || 0) + (t.amount || 0));
    }
    return {
      total,
      categories: Array.from(byCat.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [transactions, fromDate, toDate]);

  // Payment breakdown by method & cashier
  const paymentBreakdown = useMemo(() => {
    const active = transactions.filter(
      (t) =>
        t.status === 'active' &&
        t.direction === 'in' &&
        t.date >= fromDate &&
        t.date <= toDate &&
        t.type !== 'reclassification_in' &&
        t.type !== 'deposit_transfer_in' &&
        t.type !== 'internal_transfer_in' &&
        t.type !== 'cancellation_fee'
    );
    const byMethod = new Map<string, { label: string; count: number; amount: number }>();
    const byStaff = new Map<string, { name: string; count: number; amount: number }>();
    let total = 0;
    for (const t of active) {
      total += t.amount || 0;
      const mKey = t.method;
      const mCur = byMethod.get(mKey) || { label: getPaymentMethodLabel(t.method), count: 0, amount: 0 };
      mCur.count++;
      mCur.amount += t.amount || 0;
      byMethod.set(mKey, mCur);

      const sKey = t.createdByName || 'Hệ thống';
      const sCur = byStaff.get(sKey) || { name: sKey, count: 0, amount: 0 };
      sCur.count++;
      sCur.amount += t.amount || 0;
      byStaff.set(sKey, sCur);
    }
    return {
      total,
      methods: Array.from(byMethod.values()).sort((a, b) => b.amount - a.amount),
      staff: Array.from(byStaff.values()).sort((a, b) => b.amount - a.amount),
    };
  }, [transactions, fromDate, toDate]);

  // Service summary aggregated
  const serviceAggregated = useMemo(() => {
    const map = new Map<string, { name: string; groupLabel: string; qty: number; total: number }>();
    let grand = 0;
    for (const r of rangeRev.serviceDetailRows) {
      grand += r.total;
      const k = `${r.groupLabel}|${r.serviceName}`;
      const cur = map.get(k) || { name: r.serviceName, groupLabel: r.groupLabel, qty: 0, total: 0 };
      cur.qty += r.quantity;
      cur.total += r.total;
      map.set(k, cur);
    }
    return {
      grand,
      rows: Array.from(map.values()).sort((a, b) => b.total - a.total),
    };
  }, [rangeRev.serviceDetailRows]);

  const handleReconcileSingleMonth = async (month: string) => {
    if (hotelConfig.accountingLockDate && `${month}-28` <= hotelConfig.accountingLockDate) {
      notify(`Tháng ${month} đã khóa sổ (${hotelConfig.accountingLockDate}).`, 'warning');
      return;
    }
    setReconcilingMonth(month);
    try {
      await rebuildMonthsBatch([month], actor.name, { roomCount: rooms.length });
      await loadMonthlySummaries();
      notify(`Đã đối soát tháng ${month} khớp 100% revenueMetrics.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi đối soát tháng', 'error');
    } finally {
      setReconcilingMonth(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Mobile/Desktop Horizontal Sub-Tabs */}
      <div className="bg-white border border-[#E5E2DC] rounded-xl p-1.5 flex flex-nowrap items-center gap-1 overflow-x-auto">
        {REPORT_SUB_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={`report-tab-${t.id}`}
            onClick={() => onChangeTab(t.id)}
            className={`h-8 px-3 rounded-lg text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
              activeTab === t.id
                ? 'bg-[#0F5132] text-white'
                : 'text-[#57534E] hover:bg-[#FAF9F6] hover:text-[#1C1B18]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. TỔNG QUAN */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-4 rounded-xl bg-white border border-[#E5E2DC]">
              <div className="text-[11px] text-[#8A847C]">Tổng doanh thu ({formatDateVN(fromDate).slice(0, 5)}–{formatDateVN(toDate).slice(0, 5)})</div>
              <div className="text-[18px] font-mono-num font-bold text-[#0F5132] mt-1">
                {formatCurrency(rangeRev.totalRevenue)}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white border border-[#E5E2DC]">
              <div className="text-[11px] text-[#8A847C]">Đêm phòng bán được</div>
              <div className="text-[18px] font-mono-num font-bold text-[#1C1B18] mt-1">
                {rangeRev.soldNights} đêm
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white border border-[#E5E2DC]">
              <div className="text-[11px] text-[#8A847C]">Tỷ lệ lấp đầy</div>
              <div className="text-[18px] font-mono-num font-bold text-[#1C1B18] mt-1">
                {rangeRev.occupancyPct}%
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white border border-[#E5E2DC]">
              <div className="text-[11px] text-[#8A847C]">Giá bình quân đêm (ADR)</div>
              <div className="text-[18px] font-mono-num font-bold text-[#1C1B18] mt-1">
                {formatCurrency(rangeRev.adr)}
              </div>
            </div>
          </div>

          <div className="bg-white border border-[#E5E2DC] rounded-xl p-4">
            <div className="text-[13px] font-semibold text-[#1C1B18] mb-3">
              Xu hướng doanh thu theo ngày
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyTrendData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1EFEA" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000000)}tr`} />
                  <Tooltip formatter={(val: number) => formatCurrency(val)} />
                  <Bar dataKey="revenue" fill="#1B5E4B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* 2. DOANH THU (2 CHẾ ĐỘ XEM) */}
      {activeTab === 'revenue' && (
        <div className="space-y-3">
          {/* Top Filter Bar */}
          <div className="bg-white border border-[#E5E2DC] rounded-xl p-3 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <div>
                <label className="block text-[10px] font-medium text-[#8A847C] mb-0.5">Loại báo cáo</label>
                <select
                  data-testid="revenue-report-type-select"
                  value={revenueReportType}
                  onChange={(e) => setRevenueReportType(e.target.value as typeof revenueReportType)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white font-medium"
                >
                  <option value="daily_grouped">Báo cáo doanh thu theo ngày</option>
                  <option value="booking_detail">Chi tiết đặt phòng</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-medium text-[#8A847C] mb-0.5">Loại ngày</label>
                <select
                  data-testid="revenue-date-type-select"
                  value={dateType}
                  onChange={(e) => setDateType(e.target.value as typeof dateType)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
                >
                  <option value="stay_date">Ngày ở (Business Date)</option>
                  <option value="check_in">Ngày nhận phòng</option>
                  <option value="check_out">Ngày trả phòng</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-medium text-[#8A847C] mb-0.5">Từ ngày</label>
                <DateInputVN value={draftFromDate} onChange={setDraftFromDate} />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-[#8A847C] mb-0.5">Đến ngày</label>
                <div className="flex items-center gap-1">
                  <DateInputVN value={draftToDate} onChange={setDraftToDate} />
                  <button
                    type="button"
                    onClick={() => shiftPeriod(-1)}
                    className="h-9 w-8 rounded-lg border border-[#E5E2DC] flex items-center justify-center hover:bg-[#FAF9F6] shrink-0"
                    title="Kỳ trước"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => shiftPeriod(1)}
                    className="h-9 w-8 rounded-lg border border-[#E5E2DC] flex items-center justify-center hover:bg-[#FAF9F6] shrink-0"
                    title="Kỳ sau"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-medium text-[#8A847C] mb-0.5">Thống kê thanh toán</label>
                <select
                  value={paymentStatMode}
                  onChange={(e) => setPaymentStatMode(e.target.value as typeof paymentStatMode)}
                  className="w-full h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
                >
                  <option value="by_booking">Theo đơn đặt phòng</option>
                  <option value="by_payment_date">Theo ngày thanh toán</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 items-end">
              <select
                value={roomTypeFilter}
                onChange={(e) => setRoomTypeFilter(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
              >
                <option value="all">Tất cả loại phòng</option>
                {roomTypes.map((rt) => (
                  <option key={rt.id} value={rt.id}>{rt.name}</option>
                ))}
              </select>
              <select
                value={roomFilter}
                onChange={(e) => setRoomFilter(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
              >
                <option value="all">Tất cả phòng</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.roomNumber}>P.{r.roomNumber}</option>
                ))}
              </select>
              <select
                value={channelClassFilter}
                onChange={(e) => setChannelClassFilter(e.target.value as typeof channelClassFilter)}
                className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
              >
                <option value="all">Phân loại: Tất cả</option>
                <option value="direct">Direct (Trực tiếp)</option>
                <option value="ota">OTA</option>
              </select>
              <select
                value={staffFilter}
                onChange={(e) => setStaffFilter(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
              >
                <option value="all">Tất cả nhân viên</option>
                {staffOptions.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#8A847C] absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={codeSearch}
                  onChange={(e) => setCodeSearch(e.target.value)}
                  placeholder="Mã đặt phòng..."
                  className="w-full h-9 pl-8 pr-2.5 rounded-lg border border-[#E5E2DC] text-[12px]"
                />
              </div>
              <button
                type="button"
                data-testid="revenue-apply-btn"
                disabled={applyingRange}
                onClick={() => void handleApplyDateRange()}
                className="h-9 px-3 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[12px] font-semibold"
              >
                {applyingRange ? 'Đang nạp...' : 'Áp dụng'}
              </button>
            </div>
          </div>

          {/* Summary Bar + Exports */}
          <div className="bg-white border border-[#E5E2DC] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            {revenueReportType === 'daily_grouped' ? (
              <div className="flex flex-wrap items-center gap-4 text-[12px]">
                <span>
                  Tổng doanh thu:{' '}
                  <strong data-testid="revenue-summary-total" className="font-mono-num text-[#0F5132]">
                    {formatCurrency(groupedTotals.totalRev)}
                  </strong>
                </span>
                <span>
                  Tổng thanh toán:{' '}
                  <strong className="font-mono-num text-[#15803D]">
                    {formatCurrency(groupedTotals.paid)}
                  </strong>
                </span>
                <span>
                  Dư nợ:{' '}
                  <strong className="font-mono-num text-[#B45309]">
                    {formatCurrency(groupedTotals.remaining)}
                  </strong>
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-4 text-[12px]">
                <span>
                  Thực thu:{' '}
                  <strong className="font-mono-num text-[#15803D]">
                    {formatCurrency(detailTotals.paid)}
                  </strong>
                </span>
                <span>
                  Doanh thu ròng:{' '}
                  <strong className="font-mono-num text-[#0F5132]">
                    {formatCurrency(detailTotals.netRev)}
                  </strong>
                </span>
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="h-8 px-2 rounded-lg border border-[#E5E2DC] text-[11px] bg-white"
              >
                <option value={20}>Mỗi trang: 20</option>
                <option value={50}>Mỗi trang: 50</option>
                <option value={100}>Mỗi trang: 100</option>
              </select>
              <button
                type="button"
                onClick={() => handleExportRevenue('xlsx')}
                className="h-8 px-2.5 rounded-lg border border-[#E5E2DC] hover:bg-[#FAF9F6] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => handleExportRevenue('csv')}
                className="h-8 px-2.5 rounded-lg border border-[#E5E2DC] hover:bg-[#FAF9F6] text-[11px] font-medium inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> CSV (.csv)
              </button>
            </div>
          </div>

          {/* Mode 1 Table */}
          {revenueReportType === 'daily_grouped' ? (
            <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-[12px] whitespace-nowrap">
                  <thead className="bg-[#FAF9F6] border-b border-[#E5E2DC] text-[#57534E]">
                    <tr>
                      <th className="sticky left-0 z-10 bg-[#FAF9F6] text-left px-3 py-2 font-semibold">Mã ĐP</th>
                      <th className="text-left px-3 py-2">Trạng thái</th>
                      <th className="text-left px-3 py-2">Khách</th>
                      <th className="text-left px-3 py-2">Nhận phòng</th>
                      <th className="text-left px-3 py-2">Trả phòng</th>
                      <th className="text-left px-3 py-2">Phòng</th>
                      <th className="text-right px-3 py-2">Số đêm</th>
                      <th className="text-right px-3 py-2">Tiền phòng</th>
                      <th className="text-right px-3 py-2">Dịch vụ</th>
                      <th className="text-right px-3 py-2">Tổng doanh thu</th>
                      <th className="text-left px-3 py-2">Chi tiết dịch vụ</th>
                      <th className="text-right px-3 py-2">Tổng thanh toán</th>
                      <th className="text-right px-3 py-2">Dư nợ</th>
                    </tr>
                    <tr className="bg-[#E8F3EC]/60 border-b border-[#E5E2DC] font-semibold text-[#0F5132]">
                      <td className="sticky left-0 z-10 bg-[#E8F3EC] px-3 py-1.5">Tổng cộng</td>
                      <td colSpan={5} className="px-3 py-1.5 text-[11px]">{groupedDailyRows.length} đơn/đoàn</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{groupedTotals.nights}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(groupedTotals.roomRev)}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(groupedTotals.svcRev)}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(groupedTotals.totalRev)}</td>
                      <td className="px-3 py-1.5" />
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(groupedTotals.paid)}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(groupedTotals.remaining)}</td>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1EFEA]">
                    {groupedPag.pageItems.map((r) => (
                      <tr key={r.key} className="hover:bg-[#FAF9F6]">
                        <td className="sticky left-0 z-10 bg-white px-3 py-2 font-mono-num font-semibold">
                          <button
                            type="button"
                            onClick={() => onSelectBooking(r.leadBooking)}
                            className="text-[#0F5132] hover:underline"
                          >
                            {r.code}
                          </button>
                        </td>
                        <td className="px-3 py-2">{getStatusLabel(r.status)}</td>
                        <td className="px-3 py-2 max-w-[160px] truncate">{r.guestName}</td>
                        <td className="px-3 py-2 font-mono-num">{formatDateVN(r.checkIn)}</td>
                        <td className="px-3 py-2 font-mono-num">{formatDateVN(r.checkOut)}</td>
                        <td className="px-3 py-2 font-mono-num">{r.roomsText}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{r.nights}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(r.roomRev)}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(r.svcRev)}</td>
                        <td className="px-3 py-2 text-right font-mono-num font-semibold">{formatCurrency(r.totalRev)}</td>
                        <td className="px-3 py-2 max-w-[220px] truncate text-[#57534E]">{r.svcDetail}</td>
                        <td className="px-3 py-2 text-right font-mono-num text-[#15803D]">{formatCurrency(r.paid)}</td>
                        <td className="px-3 py-2 text-right font-mono-num text-[#B45309]">{formatCurrency(r.remaining)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#E8F3EC]/60 border-t border-[#E5E2DC] font-semibold text-[#0F5132]">
                    <tr>
                      <td className="sticky left-0 z-10 bg-[#E8F3EC] px-3 py-2">Tổng cộng</td>
                      <td colSpan={5} className="px-3 py-2" />
                      <td className="px-3 py-2 text-right font-mono-num">{groupedTotals.nights}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(groupedTotals.roomRev)}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(groupedTotals.svcRev)}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(groupedTotals.totalRev)}</td>
                      <td className="px-3 py-2" />
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(groupedTotals.paid)}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(groupedTotals.remaining)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <PaginationBar
                page={groupedPag.page}
                pageSize={groupedPag.pageSize}
                totalItems={groupedPag.totalItems}
                onPageChange={groupedPag.setPage}
                onPageSizeChange={groupedPag.setPageSize}
              />
            </div>
          ) : (
            /* Mode 2 Table */
            <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-[12px] whitespace-nowrap">
                  <thead className="bg-[#FAF9F6] border-b border-[#E5E2DC] text-[#57534E]">
                    <tr>
                      <th className="sticky left-0 z-10 bg-[#FAF9F6] text-left px-3 py-2 font-semibold">Mã ĐP</th>
                      <th className="text-left px-3 py-2">Nhận phòng</th>
                      <th className="text-left px-3 py-2">Trả phòng</th>
                      <th className="text-left px-3 py-2">Phòng</th>
                      <th className="text-left px-3 py-2">Loại phòng</th>
                      <th className="text-left px-3 py-2">Khách</th>
                      <th className="text-left px-3 py-2">Nhân viên</th>
                      <th className="text-left px-3 py-2">Nguồn</th>
                      <th className="text-left px-3 py-2">Phân loại</th>
                      <th className="text-right px-3 py-2">Số đêm</th>
                      <th className="text-right px-3 py-2">Hoa hồng</th>
                      <th className="text-right px-3 py-2">Giảm giá</th>
                      <th className="text-right px-3 py-2">Tiền phòng</th>
                      <th className="text-right px-3 py-2">Dịch vụ</th>
                      <th className="text-right px-3 py-2">Thực thu</th>
                      <th className="text-right px-3 py-2">Doanh thu ròng</th>
                      <th className="text-left px-3 py-2">Phân bổ tiền phòng từng ngày</th>
                    </tr>
                    <tr className="bg-[#E8F3EC]/60 border-b border-[#E5E2DC] font-semibold text-[#0F5132]">
                      <td className="sticky left-0 z-10 bg-[#E8F3EC] px-3 py-1.5">Tổng cộng</td>
                      <td colSpan={8} className="px-3 py-1.5 text-[11px]">{detailRoomRows.length} phòng</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{detailTotals.nights}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(detailTotals.commission)}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(detailTotals.discount)}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(detailTotals.roomRev)}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(detailTotals.svcRev)}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(detailTotals.paid)}</td>
                      <td className="px-3 py-1.5 text-right font-mono-num">{formatCurrency(detailTotals.netRev)}</td>
                      <td className="px-3 py-1.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1EFEA]">
                    {detailPag.pageItems.map((r) => (
                      <tr key={r.booking.id} className="hover:bg-[#FAF9F6]">
                        <td className="sticky left-0 z-10 bg-white px-3 py-2 font-mono-num font-semibold">
                          <button
                            type="button"
                            onClick={() => onSelectBooking(r.booking)}
                            className="text-[#0F5132] hover:underline"
                          >
                            {r.code}
                          </button>
                        </td>
                        <td className="px-3 py-2 font-mono-num">{formatDateVN(r.checkIn)}</td>
                        <td className="px-3 py-2 font-mono-num">{formatDateVN(r.checkOut)}</td>
                        <td className="px-3 py-2 font-mono-num">P.{r.roomNumber}</td>
                        <td className="px-3 py-2">{r.roomTypeName}</td>
                        <td className="px-3 py-2">{r.guestName}</td>
                        <td className="px-3 py-2">{r.staffName}</td>
                        <td className="px-3 py-2">{r.sourceLabel}</td>
                        <td className="px-3 py-2">{r.channelClass}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{r.nights}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(r.commission)}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(r.discount)}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(r.roomRev)}</td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(r.svcRev)}</td>
                        <td className="px-3 py-2 text-right font-mono-num text-[#15803D]">{formatCurrency(r.paid)}</td>
                        <td className="px-3 py-2 text-right font-mono-num font-semibold">{formatCurrency(r.netRev)}</td>
                        <td className="px-3 py-2 font-mono-num text-[11px] text-[#57534E]">{r.dailyAllocText}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-[#E8F3EC]/60 border-t border-[#E5E2DC] font-semibold text-[#0F5132]">
                    <tr>
                      <td className="sticky left-0 z-10 bg-[#E8F3EC] px-3 py-2">Tổng cộng</td>
                      <td colSpan={8} className="px-3 py-2" />
                      <td className="px-3 py-2 text-right font-mono-num">{detailTotals.nights}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(detailTotals.commission)}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(detailTotals.discount)}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(detailTotals.roomRev)}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(detailTotals.svcRev)}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(detailTotals.paid)}</td>
                      <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(detailTotals.netRev)}</td>
                      <td className="px-3 py-2" />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <PaginationBar
                page={detailPag.page}
                pageSize={detailPag.pageSize}
                totalItems={detailPag.totalItems}
                onPageChange={detailPag.setPage}
                onPageSizeChange={detailPag.setPageSize}
              />
            </div>
          )}
        </div>
      )}

      {/* 3. VẬN HÀNH */}
      {activeTab === 'operations' && (
        <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E2DC] flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[#1C1B18]">
              Công suất phòng ({formatDateVN(fromDate)} – {formatDateVN(toDate)})
            </span>
            <span className="text-[12px] font-mono-num text-[#0F5132] font-semibold">
              TB toàn KS: {rangeRev.occupancyPct}% • ADR: {formatCurrency(rangeRev.adr)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-[#FAF9F6] text-[#57534E] border-b border-[#E5E2DC]">
                <tr>
                  <th className="text-left px-4 py-2">Phòng</th>
                  <th className="text-left px-4 py-2">Loại phòng</th>
                  <th className="text-right px-4 py-2">Quỹ đêm</th>
                  <th className="text-right px-4 py-2">Đêm đã bán</th>
                  <th className="text-right px-4 py-2">Công suất</th>
                  <th className="text-right px-4 py-2">Doanh thu phòng</th>
                  <th className="text-right px-4 py-2">ADR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1EFEA]">
                {roomOperationsRows.map((r) => (
                  <tr key={r.roomNumber} className="hover:bg-[#FAF9F6]">
                    <td className="px-4 py-2 font-mono-num font-semibold">P.{r.roomNumber}</td>
                    <td className="px-4 py-2">{r.roomTypeName}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{r.capacityNights}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{r.soldNights}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{r.occPct}%</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatCurrency(r.roomRev)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatCurrency(r.adr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. TÀI CHÍNH (P&L) */}
      {activeTab === 'pnl' && (
        <div className="bg-white border border-[#E5E2DC] rounded-xl p-4 space-y-3">
          <div className="text-[13px] font-semibold text-[#1C1B18]">
            Báo cáo Kết quả Kinh doanh (P&L) — {formatDateVN(fromDate)} đến {formatDateVN(toDate)}
          </div>
          {!staffProfile?.permissions.canViewProfit ? (
            <div className="p-6 text-center text-[13px] text-[#8A847C]">
              Tài khoản chưa được cấp quyền xem Lợi nhuận ròng.
            </div>
          ) : (
            <div className="space-y-2 text-[13px]">
              <div className="flex justify-between py-1.5 border-b border-[#F1EFEA]">
                <span>Doanh thu tiền phòng</span>
                <span className="font-mono-num font-semibold">{formatCurrency(rangeRev.roomRev)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#F1EFEA]">
                <span>Doanh thu dịch vụ & phụ thu</span>
                <span className="font-mono-num font-semibold">{formatCurrency(rangeRev.serviceRev)}</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#F1EFEA]">
                <span>Phí hủy phòng giữ lại</span>
                <span className="font-mono-num font-semibold">{formatCurrency(rangeRev.forfeitedCancelFees)}</span>
              </div>
              <div className="flex justify-between py-2 bg-[#E8F3EC]/50 px-2 rounded-lg font-semibold text-[#0F5132]">
                <span>Tổng doanh thu</span>
                <span className="font-mono-num">{formatCurrency(rangeRev.totalRevenue)}</span>
              </div>
              {expenseInRange.categories.map(([cat, amt]) => (
                <div key={cat} className="flex justify-between py-1 text-[12px] text-[#57534E] pl-2">
                  <span>Chi phí: {cat}</span>
                  <span className="font-mono-num">-{formatCurrency(amt)}</span>
                </div>
              ))}
              <div className="flex justify-between py-1.5 border-t border-[#E5E2DC] font-semibold text-[#B91C1C]">
                <span>Tổng chi phí vận hành</span>
                <span className="font-mono-num">-{formatCurrency(expenseInRange.total)}</span>
              </div>
              <div className="flex justify-between py-2.5 bg-[#FAF9F6] px-2 rounded-lg font-bold text-[15px] text-[#1C1B18]">
                <span>
                  Lợi nhuận ròng (Biên{' '}
                  {rangeRev.totalRevenue > 0
                    ? Math.round(((rangeRev.totalRevenue - expenseInRange.total) / rangeRev.totalRevenue) * 1000) / 10
                    : 0}
                  %)
                </span>
                <span className="font-mono-num text-[#0F5132]">
                  {formatCurrency(rangeRev.totalRevenue - expenseInRange.total)}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. THANH TOÁN */}
      {activeTab === 'payments' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white border border-[#E5E2DC] rounded-xl p-4 space-y-2">
            <div className="text-[13px] font-semibold text-[#1C1B18]">
              Dòng tiền thu theo Phương thức (Tổng: {formatCurrency(paymentBreakdown.total)})
            </div>
            {paymentBreakdown.methods.map((m) => (
              <div key={m.label} className="flex items-center justify-between py-1.5 border-b border-[#F1EFEA] text-[12px]">
                <span>{m.label} ({m.count} GD)</span>
                <span className="font-mono-num font-semibold text-[#0F5132]">{formatCurrency(m.amount)}</span>
              </div>
            ))}
          </div>
          <div className="bg-white border border-[#E5E2DC] rounded-xl p-4 space-y-2">
            <div className="text-[13px] font-semibold text-[#1C1B18]">
              Dòng tiền thu theo Nhân viên thu ngân
            </div>
            {paymentBreakdown.staff.map((s) => (
              <div key={s.name} className="flex items-center justify-between py-1.5 border-b border-[#F1EFEA] text-[12px]">
                <span>{s.name} ({s.count} GD)</span>
                <span className="font-mono-num font-semibold">{formatCurrency(s.amount)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. BÁO CÁO THÁNG (M3 monthly_summaries) */}
      {activeTab === 'monthly' && (
        <div className="space-y-3">
          {tempUnlockedMonthlyRows.length > 0 && (
            <div
              data-testid="monthly-temp-unlock-banner"
              className="px-4 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-[12px] flex flex-wrap items-center justify-between gap-2"
            >
              <span>
                Kỳ{' '}
                <strong>
                  {tempUnlockedMonthlyRows
                    .map((m) => `${m.month.slice(5, 7)}/${m.month.slice(0, 4)}`)
                    .join(', ')}
                </strong>{' '}
                đang mở khóa tạm thời để bổ sung chứng từ — Bấm <strong>Khóa sổ lại</strong> sau khi
                hoàn tất.
              </span>
            </div>
          )}
          <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E2DC] flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-[#1C1B18]">
              Tổng hợp 12 tháng (`monthly_summaries`)
            </span>
            <div className="flex items-center gap-1.5">
              {isAdmin && (
                <button
                  type="button"
                  data-testid="reconcile-year-btn"
                  disabled={loadingMonthly}
                  onClick={async () => {
                    setLoadingMonthly(true);
                    try {
                      await rebuildYearSummaries(new Date().getFullYear(), actor.name, {
                        roomCount: rooms.length,
                      });
                      await loadMonthlySummaries();
                      notify('Đã đối soát & tái tạo bảng tổng hợp 12 tháng.');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Lỗi đối soát năm', 'error');
                    } finally {
                      setLoadingMonthly(false);
                    }
                  }}
                  className="h-8 px-2.5 rounded-lg bg-[#0F5132] text-white text-[12px] font-medium disabled:opacity-40"
                >
                  Đối soát 12 tháng
                </button>
              )}
              <button
                type="button"
                disabled={loadingMonthly}
                onClick={() => void loadMonthlySummaries()}
                className="h-8 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingMonthly ? 'animate-spin' : ''}`} /> Tải lại
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-[#FAF9F6] text-[#57534E] border-b border-[#E5E2DC]">
                <tr>
                  <th className="text-left px-4 py-2">Tháng</th>
                  <th className="text-right px-4 py-2">Tiền phòng</th>
                  <th className="text-right px-4 py-2">Dịch vụ & Phụ thu</th>
                  <th className="text-right px-4 py-2">Tổng doanh thu</th>
                  <th className="text-right px-4 py-2">Chi phí</th>
                  <th className="text-right px-4 py-2">Lưu chuyển thuần</th>
                  <th className="text-right px-4 py-2">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1EFEA]">
                {monthlyRows.map((m) => {
                  const isByLockDate = Boolean(
                    hotelConfig.accountingLockDate && `${m.month}-28` <= hotelConfig.accountingLockDate
                  );
                  const isTempUnlocked = isByLockDate && m.isLocked === false;
                  const locked = isByLockDate && !isTempUnlocked;
                  return (
                    <tr key={m.month} data-testid={`monthly-row-${m.month}`} className="hover:bg-[#FAF9F6]">
                      <td className="px-4 py-2 font-mono-num font-semibold flex items-center gap-1.5">
                        {m.month}
                        {locked && <Lock className="w-3 h-3 text-[#B45309]" />}
                        {isTempUnlocked && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#FEF3C7] text-[#B45309] text-[10px] font-sans font-medium">
                            <Unlock className="w-3 h-3" /> Mở khóa tạm
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right font-mono-num">{formatCurrency(m.revenue?.room || 0)}</td>
                      <td className="px-4 py-2 text-right font-mono-num">
                        {formatCurrency((m.revenue?.total || 0) - (m.revenue?.room || 0))}
                      </td>
                      <td className="px-4 py-2 text-right font-mono-num font-semibold text-[#0F5132]">
                        {formatCurrency(m.revenue?.total || 0)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono-num text-[#B91C1C]">
                        {formatCurrency(m.expenses?.total || 0)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono-num">
                        {formatCurrency(m.cashFlow?.netCashFlow || 0)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {isAdmin && (
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            {locked ? (
                              <>
                                <span className="text-[11px] text-[#8A847C]">Đã khóa sổ</span>
                                <button
                                  type="button"
                                  data-testid={`unlock-month-${m.month}`}
                                  onClick={() => {
                                    setUnlockModalMonth(m.month);
                                    setUnlockReason('');
                                  }}
                                  className="h-7 px-2.5 rounded-md border border-[#F59E0B] text-[#B45309] hover:bg-[#FFFBEB] text-[11px] font-medium"
                                >
                                  Mở khóa
                                </button>
                              </>
                            ) : isTempUnlocked ? (
                              <button
                                type="button"
                                data-testid={`relock-month-${m.month}`}
                                disabled={reconcilingMonth === m.month}
                                onClick={async () => {
                                  const unpostedInMonth = transactions.filter(
                                    (t) =>
                                      t.status === 'active' &&
                                      t.type === 'expense' &&
                                      t.postingStatus === 'UNPOSTED' &&
                                      t.date.startsWith(m.month)
                                  );
                                  if (unpostedInMonth.length > 0) {
                                    setRelockConfirmMonth({
                                      month: m.month,
                                      unpostedCount: unpostedInMonth.length,
                                    });
                                    return;
                                  }
                                  setReconcilingMonth(m.month);
                                  try {
                                    await relockMonthlySummary({
                                      month: m.month,
                                      actor: { uid: actor.uid, name: actor.name, role: 'owner' },
                                      roomCount: rooms.length,
                                    });
                                    await loadMonthlySummaries();
                                    notify(`Đã đối soát & khóa sổ lại kỳ ${m.month}.`);
                                  } catch (err) {
                                    notify(
                                      err instanceof Error ? err.message : 'Lỗi khóa sổ lại tháng',
                                      'error'
                                    );
                                  } finally {
                                    setReconcilingMonth(null);
                                  }
                                }}
                                className="h-7 px-2.5 rounded-md bg-[#B45309] hover:bg-[#92400E] text-white text-[11px] font-semibold disabled:opacity-40"
                              >
                                {reconcilingMonth === m.month ? 'Đang đối soát...' : 'Khóa sổ lại'}
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={reconcilingMonth === m.month}
                                onClick={() => void handleReconcileSingleMonth(m.month)}
                                className="h-7 px-2.5 rounded-md border border-[#E5E2DC] hover:border-[#0F5132] text-[11px] disabled:opacity-40"
                              >
                                {reconcilingMonth === m.month ? 'Đang đối soát...' : 'Đối soát'}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </div>
      )}

      <AppModal
        open={Boolean(unlockModalMonth)}
        title={`Mở khóa tạm thời kỳ ${unlockModalMonth || ''}`}
        description="Chỉ Chủ khách sạn mới được bổ sung chứng từ cho kỳ đã khóa. Bấm Khóa sổ lại sau khi hoàn tất."
        onClose={() => setUnlockModalMonth(null)}
        onSubmit={async (e) => {
          e.preventDefault();
          if (!unlockModalMonth) return;
          if (!unlockReason.trim()) {
            notify('Vui lòng nhập lý do mở khóa tạm thời', 'warning');
            return;
          }
          setUnlockBusy(true);
          try {
            await tempUnlockMonthlySummary({
              month: unlockModalMonth,
              reason: unlockReason,
              actor: { uid: actor.uid, name: actor.name, role: 'owner' },
            });
            await loadMonthlySummaries();
            notify(`Đã mở khóa tạm thời kỳ ${unlockModalMonth}.`);
            setUnlockModalMonth(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Lỗi mở khóa tạm thời', 'error');
          } finally {
            setUnlockBusy(false);
          }
        }}
        submitLabel="Xác nhận mở khóa"
        saving={unlockBusy}
        testId="temp-unlock-month-modal"
      >
        <div>
          <label className="block text-[12px] font-medium text-[#57534E] mb-1">
            Lý do mở khóa tạm thời <span className="text-[#B91C1C]">*</span>
          </label>
          <input
            type="text"
            required
            value={unlockReason}
            onChange={(e) => setUnlockReason(e.target.value)}
            placeholder="VD: Bổ sung hóa đơn điện tháng 10"
            className={APP_INPUT_CLASS}
          />
        </div>
      </AppModal>

      <ConfirmDialog
        open={Boolean(relockConfirmMonth)}
        title={`Cảnh báo: Còn phiếu chi Chưa ghi sổ trong kỳ ${relockConfirmMonth?.month || ''}`}
        message={
          relockConfirmMonth ? (
            <span>
              Kỳ <strong>{relockConfirmMonth.month}</strong> vẫn còn{' '}
              <strong>{relockConfirmMonth.unpostedCount} phiếu chi</strong> đang ở trạng thái{' '}
              <strong>Chưa ghi sổ</strong>. Nếu khóa sổ lại ngay, các phiếu này sẽ chưa được tính
              vào báo cáo tháng. Bạn có muốn tiếp tục khóa sổ lại không?
            </span>
          ) : (
            ''
          )
        }
        variant="danger"
        confirmLabel="Vẫn khóa sổ lại"
        busy={Boolean(reconcilingMonth)}
        onConfirm={async () => {
          if (!relockConfirmMonth) return;
          const targetMonth = relockConfirmMonth.month;
          setReconcilingMonth(targetMonth);
          try {
            await relockMonthlySummary({
              month: targetMonth,
              actor: { uid: actor.uid, name: actor.name, role: 'owner' },
              roomCount: rooms.length,
            });
            await loadMonthlySummaries();
            notify(`Đã đối soát & khóa sổ lại kỳ ${targetMonth}.`);
            setRelockConfirmMonth(null);
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Lỗi khóa sổ lại tháng', 'error');
          } finally {
            setReconcilingMonth(null);
          }
        }}
        onCancel={() => setRelockConfirmMonth(null)}
        testId="relock-unposted-warning-confirm"
      />

      {/* 7. DỊCH VỤ */}
      {activeTab === 'services' && (
        <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E2DC] flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[#1C1B18]">
              Doanh thu Dịch vụ & Phụ thu (Tổng: {formatCurrency(serviceAggregated.grand)})
            </span>
            <button
              type="button"
              onClick={() => {
                const ws = XLSX.utils.json_to_sheet(
                  serviceAggregated.rows.map((r) => ({
                    Nhóm: r.groupLabel,
                    'Dịch vụ': r.name,
                    'Số lượng': r.qty,
                    'Doanh thu': r.total,
                  }))
                );
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, ws, 'DichVu');
                XLSX.writeFile(wb, `BaoCao_DichVu_${fromDate}_${toDate}.xlsx`);
              }}
              className="h-8 px-2.5 rounded-lg border border-[#E5E2DC] text-[11px] font-medium inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" /> Excel (.xlsx)
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-[#FAF9F6] text-[#57534E] border-b border-[#E5E2DC]">
                <tr>
                  <th className="text-left px-4 py-2">Nhóm</th>
                  <th className="text-left px-4 py-2">Tên dịch vụ / phụ thu</th>
                  <th className="text-right px-4 py-2">Số lượng</th>
                  <th className="text-right px-4 py-2">Doanh thu</th>
                  <th className="text-right px-4 py-2">Tỷ trọng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1EFEA]">
                {serviceAggregated.rows.map((r) => (
                  <tr key={`${r.groupLabel}|${r.name}`} className="hover:bg-[#FAF9F6]">
                    <td className="px-4 py-2">{r.groupLabel}</td>
                    <td className="px-4 py-2 font-medium">{r.name}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{r.qty}</td>
                    <td className="px-4 py-2 text-right font-mono-num font-semibold">{formatCurrency(r.total)}</td>
                    <td className="px-4 py-2 text-right font-mono-num">
                      {serviceAggregated.grand > 0
                        ? `${Math.round((r.total / serviceAggregated.grand) * 1000) / 10}%`
                        : '0%'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
