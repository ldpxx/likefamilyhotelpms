import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, Eye, Plus, RotateCcw, Search } from 'lucide-react';
import * as XLSX from 'xlsx';
import { usePms } from '../context/PmsContext';
import type { Booking, PaymentMethod, Transaction } from '../types/pms';
import {
  addDays,
  calculateBookingPaymentSummaryWithFallback,
  deduplicateTransactions,
  diffDays,
  formatCurrency,
  formatDateVN,
  getPaymentMethodLabel,
  normalizeVietnamese,
  todayISO,
} from '../lib/utils';
import { recordTransaction } from '../lib/pmsActions';
import { DateInputVN } from './DateInputVN';
import { PaginationBar, usePagination } from './PaginationBar';

export type FinanceSubTab =
  | 'overview'
  | 'payments'
  | 'debts'
  | 'receipts'
  | 'expenses'
  | 'recurring'
  | 'einvoices';

export const FINANCE_SUB_TABS: Array<{ id: FinanceSubTab; label: string }> = [
  { id: 'overview', label: 'Tổng quan' },
  { id: 'payments', label: 'Thanh toán' },
  { id: 'debts', label: 'Công nợ' },
  { id: 'receipts', label: 'Phiếu thu' },
  { id: 'expenses', label: 'Chi phí' },
  { id: 'recurring', label: 'Chi phí định kỳ' },
  { id: 'einvoices', label: 'Hóa đơn điện tử' },
];

interface RecurringExpenseItem {
  id: string;
  name: string;
  category: string;
  amount: number;
  method: PaymentMethod;
}

const DEFAULT_RECURRING_EXPENSES: RecurringExpenseItem[] = [
  { id: 'rec_rent', name: 'Thuê mặt bằng khách sạn', category: 'Mặt bằng / Thuê nhà', amount: 25000000, method: 'bank_transfer' },
  { id: 'rec_net', name: 'Internet & Truyền hình cáp', category: 'Điện / Nước / Internet', amount: 850000, method: 'bank_transfer' },
  { id: 'rec_pms', name: 'Phần mềm & Hóa đơn điện tử', category: 'Phần mềm / Vận hành', amount: 500000, method: 'bank_transfer' },
  { id: 'rec_salary', name: 'Lương cơ bản nhân sự', category: 'Lương nhân sự', amount: 18000000, method: 'bank_transfer' },
];

interface FinanceSuiteViewProps {
  activeTab: FinanceSubTab;
  onChangeTab: (tab: FinanceSubTab) => void;
  onSelectBooking: (booking: Booking) => void;
}

export const FinanceSuiteView: React.FC<FinanceSuiteViewProps> = ({
  activeTab,
  onChangeTab,
  onSelectBooking,
}) => {
  const {
    bookings,
    transactions,
    otaBatches,
    hotelConfig,
    actor,
    notify,
    ensureBookingsHistoryLoaded,
    ensureFinanceHistoryLoaded,
  } = usePms();

  useEffect(() => {
    void ensureBookingsHistoryLoaded();
    void ensureFinanceHistoryLoaded();
  }, [ensureBookingsHistoryLoaded, ensureFinanceHistoryLoaded]);

  const [fromDate, setFromDate] = useState(() => addDays(todayISO(), -29));
  const [toDate, setToDate] = useState(() => todayISO());

  // Payments tab filters
  const [methodPill, setMethodPill] = useState<'all' | 'bank_transfer' | 'cash' | 'ota_debt' | 'other'>('all');
  const [payDateType, setPayDateType] = useState<'payment_date' | 'check_in'>('payment_date');
  const [payStaffFilter, setPayStaffFilter] = useState('all');
  const [paySourceFilter, setPaySourceFilter] = useState('all');
  const [paySearch, setPaySearch] = useState('');
  const [selectedPayIds, setSelectedPayIds] = useState<string[]>([]);

  // Receipts tab selection
  const [selectedReceiptIds, setSelectedReceiptIds] = useState<string[]>([]);

  // Expenses form
  const [expCategory, setExpCategory] = useState(
    hotelConfig.expenseCategories[0] || 'Điện / Nước / Internet'
  );
  const [expAmount, setExpAmount] = useState(0);
  const [expMethod, setExpMethod] = useState<PaymentMethod>('cash');
  const [expDate, setExpDate] = useState(todayISO());
  const [expNote, setExpNote] = useState('');
  const [expCatFilter, setExpCatFilter] = useState('all');
  const [busy, setBusy] = useState(false);

  // Recurring & E-invoice local states
  const [recurringItems] = useState<RecurringExpenseItem[]>(DEFAULT_RECURRING_EXPENSES);
  const [eInvoiceOverrides, setEInvoiceOverrides] = useState<
    Record<string, { status: 'not_issued' | 'issued' | 'sent'; invoiceNo: string; taxId: string }>
  >({});

  const dedupedTxs = useMemo(() => deduplicateTransactions(transactions), [transactions]);
  const bookingMap = useMemo(() => {
    const m = new Map<string, Booking>();
    for (const b of bookings) m.set(b.id, b);
    return m;
  }, [bookings]);

  // 1. OVERVIEW CASHFLOW
  const overviewStats = useMemo(() => {
    let cashIn = 0;
    let bankIn = 0;
    let cardIn = 0;
    let totalIn = 0;
    let totalOut = 0;

    for (const t of dedupedTxs) {
      if (t.status !== 'active' || t.date < fromDate || t.date > toDate) continue;
      if (
        t.type === 'reclassification_in' ||
        t.type === 'reclassification_out' ||
        t.type === 'deposit_transfer_in' ||
        t.type === 'deposit_transfer_out' ||
        t.type === 'internal_transfer_in' ||
        t.type === 'internal_transfer_out' ||
        t.type === 'cancellation_fee' ||
        t.method === 'ota_debt'
      ) {
        continue;
      }
      if (t.direction === 'in') {
        totalIn += t.amount || 0;
        if (t.method === 'cash') cashIn += t.amount || 0;
        else if (t.method === 'card') cardIn += t.amount || 0;
        else bankIn += t.amount || 0;
      } else if (t.direction === 'out') {
        totalOut += t.amount || 0;
      }
    }

    const days = Math.min(31, Math.max(1, diffDays(fromDate, toDate) + 1));
    const map = new Map<string, { date: string; label: string; thu: number; chi: number }>();
    for (let i = 0; i < days; i++) {
      const d = addDays(toDate, -(days - 1 - i));
      map.set(d, { date: d, label: formatDateVN(d).slice(0, 5), thu: 0, chi: 0 });
    }
    for (const t of dedupedTxs) {
      if (t.status !== 'active' || t.method === 'ota_debt') continue;
      if (
        t.type === 'reclassification_in' ||
        t.type === 'reclassification_out' ||
        t.type === 'deposit_transfer_in' ||
        t.type === 'deposit_transfer_out' ||
        t.type === 'internal_transfer_in' ||
        t.type === 'internal_transfer_out' ||
        t.type === 'cancellation_fee'
      ) {
        continue;
      }
      const b = map.get(t.date);
      if (!b) continue;
      if (t.direction === 'in') b.thu += t.amount || 0;
      else b.chi += t.amount || 0;
    }

    return {
      totalIn,
      totalOut,
      net: totalIn - totalOut,
      cashIn,
      bankIn,
      cardIn,
      chart: Array.from(map.values()),
    };
  }, [dedupedTxs, fromDate, toDate]);

  // 2. PAYMENTS TAB
  const paymentStaffList = useMemo(() => {
    const s = new Set<string>();
    for (const t of dedupedTxs) if (t.createdByName) s.add(t.createdByName);
    return Array.from(s).sort();
  }, [dedupedTxs]);

  const filteredPaymentRows = useMemo(() => {
    const normQ = normalizeVietnamese(paySearch.trim());
    return dedupedTxs
      .filter((t) => {
        if (t.status !== 'active' || t.type === 'expense') return false;
        if (
          t.type === 'reclassification_in' ||
          t.type === 'reclassification_out' ||
          t.type === 'internal_transfer_in' ||
          t.type === 'internal_transfer_out'
        ) {
          return false;
        }
        const bk = t.bookingId ? bookingMap.get(t.bookingId) : undefined;
        const refDate = payDateType === 'check_in' ? bk?.checkIn || t.date : t.date;
        if (refDate < fromDate || refDate > toDate) return false;

        if (methodPill === 'bank_transfer' && t.method !== 'bank_transfer') return false;
        if (methodPill === 'cash' && t.method !== 'cash') return false;
        if (methodPill === 'ota_debt' && t.method !== 'ota_debt') return false;
        if (methodPill === 'other' && t.method !== 'card') return false;

        if (payStaffFilter !== 'all' && (t.createdByName || '') !== payStaffFilter) return false;
        if (paySourceFilter !== 'all' && bk && bk.source !== paySourceFilter) return false;
        if (normQ) {
          const hay = normalizeVietnamese(
            `${t.bookingCode || ''} P.${t.roomNumber || ''} ${bk?.primaryGuestName || ''} ${t.note || ''} ${t.category}`
          );
          if (!hay.includes(normQ)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [
    dedupedTxs,
    bookingMap,
    payDateType,
    fromDate,
    toDate,
    methodPill,
    payStaffFilter,
    paySourceFilter,
    paySearch,
  ]);

  const payPag = usePagination(
    filteredPaymentRows,
    `finpay|${fromDate}|${toDate}|${methodPill}|${payDateType}|${payStaffFilter}|${paySourceFilter}|${paySearch}`,
    25
  );

  const pagePayTotal = useMemo(
    () =>
      payPag.pageItems.reduce(
        (s, t) => s + (t.direction === 'out' ? -(t.amount || 0) : t.amount || 0),
        0
      ),
    [payPag.pageItems]
  );
  const allPayTotal = useMemo(
    () =>
      filteredPaymentRows.reduce(
        (s, t) => s + (t.direction === 'out' ? -(t.amount || 0) : t.amount || 0),
        0
      ),
    [filteredPaymentRows]
  );

  // 3. DEBTS TAB (Guest/Group + OTA)
  const guestDebtRows = useMemo(() => {
    const map = new Map<string, Booking[]>();
    for (const b of bookings) {
      if (b.status === 'cancelled' || b.status === 'no_show') continue;
      const k = b.groupId ? `grp_${b.groupId}` : `bk_${b.id}`;
      const arr = map.get(k) || [];
      arr.push(b);
      map.set(k, arr);
    }
    return Array.from(map.entries())
      .map(([key, list]) => {
        const sorted = [...list].sort((a, b) =>
          a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true })
        );
        const sum = calculateBookingPaymentSummaryWithFallback(sorted, dedupedTxs);
        const lead = sorted[0];
        return {
          key,
          lead,
          code: sorted.length > 1 ? lead.bookingCode.replace(/-\d+$/, '') : lead.bookingCode,
          roomsText: sorted.map((b) => `P.${b.roomNumber}`).join(', '),
          guestName: lead.primaryGuestName,
          totalAmount: sum.totalAmount,
          paid: sum.paid,
          otaPending: sum.otaPendingDebt,
          remaining: sum.remaining,
        };
      })
      .filter((r) => r.remaining > 0 || r.otaPending > 0)
      .sort((a, b) => b.remaining - a.remaining);
  }, [bookings, dedupedTxs]);

  // 4. RECEIPTS TAB (ota_payout_batches + non-room receipts)
  const receiptRows = useMemo(() => {
    const batchRows = otaBatches.map((b, idx) => ({
      id: b.id,
      receiptCode: b.batchCode || `PT${String(idx + 1).padStart(6, '0')}`,
      createdAt: b.createdAt.slice(0, 10),
      payoutDate: b.payoutDate,
      createdBy: b.createdBy || 'Quản lý',
      amount: b.actualReceivedAmount,
      channel: b.otaChannel,
      referenceCode: b.batchCode || b.id,
      note: b.note || `Đối soát ${b.bookingIds.length} đơn OTA`,
    }));
    const nonRoomIn = dedupedTxs
      .filter((t) => t.status === 'active' && t.direction === 'in' && !t.bookingId && t.type !== 'ota_payout')
      .map((t, idx) => ({
        id: t.id,
        receiptCode: `PTN${String(idx + 1).padStart(5, '0')}`,
        createdAt: t.createdAt.slice(0, 10),
        payoutDate: t.date,
        createdBy: t.createdByName || 'Quản lý',
        amount: t.amount,
        channel: getPaymentMethodLabel(t.method),
        referenceCode: t.id,
        note: t.note || t.category,
      }));
    return [...batchRows, ...nonRoomIn].sort((a, b) => b.payoutDate.localeCompare(a.payoutDate));
  }, [otaBatches, dedupedTxs]);

  const receiptTotal = useMemo(
    () => receiptRows.reduce((s, r) => s + (r.amount || 0), 0),
    [receiptRows]
  );

  // 5. EXPENSES TAB
  const expenseRows = useMemo(() => {
    return dedupedTxs
      .filter(
        (t) =>
          t.status === 'active' &&
          t.direction === 'out' &&
          t.type === 'expense' &&
          t.date >= fromDate &&
          t.date <= toDate &&
          (expCatFilter === 'all' || t.category === expCatFilter)
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [dedupedTxs, fromDate, toDate, expCatFilter]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (expAmount <= 0) {
      notify('Vui lòng nhập số tiền chi > 0', 'warning');
      return;
    }
    setBusy(true);
    try {
      await recordTransaction({
        type: 'expense',
        direction: 'out',
        category: expCategory,
        amount: expAmount,
        method: expMethod,
        date: expDate,
        note: expNote,
        actor,
        accountingLockDate: hotelConfig.accountingLockDate,
      });
      setExpAmount(0);
      setExpNote('');
      notify(`Đã ghi nhận phiếu chi ${expCategory}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi ghi nhận phiếu chi', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickCreateRecurring = async (item: RecurringExpenseItem) => {
    setBusy(true);
    try {
      await recordTransaction({
        type: 'expense',
        direction: 'out',
        category: item.category,
        amount: item.amount,
        method: item.method,
        date: todayISO(),
        note: `Chi định kỳ tháng ${todayISO().slice(0, 7)}: ${item.name}`,
        actor,
        accountingLockDate: hotelConfig.accountingLockDate,
      });
      notify(`Đã tạo phiếu chi định kỳ: ${item.name} (${formatCurrency(item.amount)})`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi tạo phiếu chi định kỳ', 'error');
    } finally {
      setBusy(false);
    }
  };

  // 7. E-INVOICES TAB
  const eInvoiceRows = useMemo(() => {
    return bookings
      .filter((b) => b.status === 'in_house' || b.status === 'checked_out')
      .slice(0, 60)
      .map((b) => {
        const ov = eInvoiceOverrides[b.id];
        return {
          booking: b,
          status: ov?.status || 'not_issued',
          invoiceNo: ov?.invoiceNo || '',
          taxId: ov?.taxId || '',
          total: (b.grossRoomTotal || 0) + (b.serviceTotal || 0) + (b.hourlySurcharge || 0),
        };
      });
  }, [bookings, eInvoiceOverrides]);

  return (
    <div className="space-y-4">
      {/* Mobile/Desktop Horizontal Sub-Tabs */}
      <div className="bg-white border border-[#E5E2DC] rounded-xl p-1.5 flex flex-nowrap items-center gap-1 overflow-x-auto">
        {FINANCE_SUB_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={`finance-tab-${t.id}`}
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
              <div className="text-[11px] text-[#8A847C]">Tổng thực thu</div>
              <div className="text-[18px] font-mono-num font-bold text-[#15803D] mt-1">
                {formatCurrency(overviewStats.totalIn)}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white border border-[#E5E2DC]">
              <div className="text-[11px] text-[#8A847C]">Tổng chi phí</div>
              <div className="text-[18px] font-mono-num font-bold text-[#B91C1C] mt-1">
                {formatCurrency(overviewStats.totalOut)}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white border border-[#E5E2DC]">
              <div className="text-[11px] text-[#8A847C]">Lưu chuyển tiền thuần</div>
              <div className="text-[18px] font-mono-num font-bold text-[#0F5132] mt-1">
                {formatCurrency(overviewStats.net)}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-white border border-[#E5E2DC]">
              <div className="text-[11px] text-[#8A847C]">Theo kênh thu (TM / CK / Thẻ)</div>
              <div className="text-[11px] font-mono-num text-[#1C1B18] mt-1 space-y-0.5">
                <div>TM: {formatCurrency(overviewStats.cashIn)}</div>
                <div>CK: {formatCurrency(overviewStats.bankIn)}</div>
              </div>
            </div>
          </div>

          <div className="bg-white border border-[#E5E2DC] rounded-xl p-4">
            <div className="text-[13px] font-semibold text-[#1C1B18] mb-3">Biểu đồ Thu – Chi</div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overviewStats.chart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1EFEA" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `${Math.round(v / 1000000)}tr`} />
                  <Tooltip formatter={(val: number) => formatCurrency(val)} />
                  <Bar dataKey="thu" name="Thu" fill="#15803D" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="chi" name="Chi" fill="#B91C1C" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* 2. THANH TOÁN */}
      {activeTab === 'payments' && (
        <div className="space-y-3">
          {/* Quick Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', 'Tất cả'],
                ['bank_transfer', 'Chuyển khoản NH'],
                ['cash', 'Tiền mặt'],
                ['ota_debt', 'Công nợ'],
                ['other', 'WeChat Pay / Khác'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMethodPill(id)}
                className={`h-8 px-3 rounded-full text-[12px] font-medium border transition-colors ${
                  methodPill === id
                    ? 'bg-[#0F5132] text-white border-[#0F5132]'
                    : 'bg-white text-[#57534E] border-[#E5E2DC] hover:bg-[#FAF9F6]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Filters */}
          <div className="bg-white border border-[#E5E2DC] rounded-xl p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2 items-end">
            <select
              value={payDateType}
              onChange={(e) => setPayDateType(e.target.value as typeof payDateType)}
              className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
            >
              <option value="payment_date">Ngày thanh toán</option>
              <option value="check_in">Ngày nhận phòng</option>
            </select>
            <DateInputVN value={fromDate} onChange={setFromDate} />
            <DateInputVN value={toDate} onChange={setToDate} />
            <select
              value={payStaffFilter}
              onChange={(e) => setPayStaffFilter(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
            >
              <option value="all">Tất cả nhân viên</option>
              {paymentStaffList.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <select
              value={paySourceFilter}
              onChange={(e) => setPaySourceFilter(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
            >
              <option value="all">Tất cả nguồn</option>
              <option value="walk_in">Khách lẻ</option>
              <option value="ota">OTA</option>
            </select>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8A847C] absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={paySearch}
                onChange={(e) => setPaySearch(e.target.value)}
                placeholder="Tìm kiếm..."
                className="w-full h-9 pl-8 pr-2.5 rounded-lg border border-[#E5E2DC] text-[12px]"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMethodPill('all');
                  setPayStaffFilter('all');
                  setPaySourceFilter('all');
                  setPaySearch('');
                }}
                className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Đặt lại
              </button>
              <button
                type="button"
                onClick={() => {
                  const ws = XLSX.utils.json_to_sheet(
                    filteredPaymentRows.map((t) => ({
                      'Mã ĐP': t.bookingCode || '',
                      Phòng: t.roomNumber || '',
                      'Số tiền': t.direction === 'out' ? -t.amount : t.amount,
                      'Phương thức': getPaymentMethodLabel(t.method),
                      'Ngày TT': formatDateVN(t.date),
                      'Nhân viên': t.createdByName,
                      'Ghi chú': t.note || t.category,
                    }))
                  );
                  const wb = XLSX.utils.book_new();
                  XLSX.utils.book_append_sheet(wb, ws, 'ThanhToan');
                  XLSX.writeFile(wb, `TaiChinh_ThanhToan_${fromDate}_${toDate}.xlsx`);
                }}
                className="h-9 px-2.5 rounded-lg bg-[#0F5132] text-white text-[12px] inline-flex items-center gap-1 shrink-0"
              >
                <Download className="w-3.5 h-3.5" /> Xuất dữ liệu
              </button>
            </div>
          </div>

          {/* Table */}
          <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-[12px] whitespace-nowrap">
                <thead className="bg-[#FAF9F6] border-b border-[#E5E2DC] text-[#57534E]">
                  <tr>
                    <th className="px-3 py-2 w-8">
                      <input
                        type="checkbox"
                        checked={
                          payPag.pageItems.length > 0 &&
                          payPag.pageItems.every((t) => selectedPayIds.includes(t.id))
                        }
                        onChange={(e) =>
                          setSelectedPayIds(
                            e.target.checked ? payPag.pageItems.map((t) => t.id) : []
                          )
                        }
                      />
                    </th>
                    <th className="text-left px-3 py-2">Mã đặt phòng</th>
                    <th className="text-left px-3 py-2">Phòng</th>
                    <th className="text-left px-3 py-2">Khách hàng</th>
                    <th className="text-right px-3 py-2">Số tiền</th>
                    <th className="text-right px-3 py-2">Số tiền quy đổi</th>
                    <th className="text-left px-3 py-2">Phương thức</th>
                    <th className="text-left px-3 py-2">Ghi chú</th>
                    <th className="text-left px-3 py-2">Ngày thanh toán</th>
                    <th className="text-left px-3 py-2">Nhân viên</th>
                    <th className="text-right px-3 py-2">Xem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1EFEA]">
                  {payPag.pageItems.map((t) => {
                    const bk = t.bookingId ? bookingMap.get(t.bookingId) : undefined;
                    const signedAmt = t.direction === 'out' ? -(t.amount || 0) : t.amount || 0;
                    return (
                      <tr key={t.id} className="hover:bg-[#FAF9F6]">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={selectedPayIds.includes(t.id)}
                            onChange={(e) =>
                              setSelectedPayIds((prev) =>
                                e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id)
                              )
                            }
                          />
                        </td>
                        <td className="px-3 py-2 font-mono-num font-semibold text-[#0F5132]">
                          {t.bookingCode || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono-num">{t.roomNumber ? `P.${t.roomNumber}` : '—'}</td>
                        <td className="px-3 py-2">{bk?.primaryGuestName || '—'}</td>
                        <td className={`px-3 py-2 text-right font-mono-num font-semibold ${signedAmt < 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}>
                          {formatCurrency(signedAmt)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(signedAmt)}</td>
                        <td className="px-3 py-2">{getPaymentMethodLabel(t.method)}</td>
                        <td className="px-3 py-2 max-w-[200px] truncate text-[#57534E]">{t.note || t.category}</td>
                        <td className="px-3 py-2 font-mono-num">{formatDateVN(t.date)}</td>
                        <td className="px-3 py-2">{t.createdByName}</td>
                        <td className="px-3 py-2 text-right">
                          {bk && (
                            <button
                              type="button"
                              onClick={() => onSelectBooking(bk)}
                              className="h-7 px-2 rounded-md border border-[#E5E2DC] hover:border-[#0F5132] text-[11px] inline-flex items-center gap-1"
                            >
                              <Eye className="w-3 h-3" /> Xem
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-[#FAF9F6] border-t border-[#E5E2DC] font-semibold">
                  <tr>
                    <td colSpan={4} className="px-3 py-2">Trang này</td>
                    <td className="px-3 py-2 text-right font-mono-num text-[#0F5132]">{formatCurrency(pagePayTotal)}</td>
                    <td colSpan={6} />
                  </tr>
                  <tr className="bg-[#E8F3EC]/60 text-[#0F5132]">
                    <td colSpan={4} className="px-3 py-2">Tất cả Thanh toán ({filteredPaymentRows.length} GD)</td>
                    <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(allPayTotal)}</td>
                    <td colSpan={6} />
                  </tr>
                </tfoot>
              </table>
            </div>
            <PaginationBar
              page={payPag.page}
              pageSize={payPag.pageSize}
              totalItems={payPag.totalItems}
              onPageChange={payPag.setPage}
              onPageSizeChange={payPag.setPageSize}
            />
          </div>
        </div>
      )}

      {/* 3. CÔNG NỢ */}
      {activeTab === 'debts' && (
        <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E2DC] flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[#1C1B18]">
              Công nợ Khách lẻ / Đoàn & Công nợ OTA ({guestDebtRows.length})
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-[#FAF9F6] text-[#57534E] border-b border-[#E5E2DC]">
                <tr>
                  <th className="text-left px-4 py-2">Mã ĐP / Đoàn</th>
                  <th className="text-left px-4 py-2">Phòng</th>
                  <th className="text-left px-4 py-2">Khách hàng</th>
                  <th className="text-right px-4 py-2">Tổng hóa đơn</th>
                  <th className="text-right px-4 py-2">Đã thanh toán</th>
                  <th className="text-right px-4 py-2">Công nợ OTA</th>
                  <th className="text-right px-4 py-2">Khách còn thiếu</th>
                  <th className="text-right px-4 py-2">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1EFEA]">
                {guestDebtRows.map((r) => (
                  <tr key={r.key} data-testid={`debt-row-${r.code}`} className="hover:bg-[#FAF9F6]">
                    <td className="px-4 py-2 font-mono-num font-semibold text-[#0F5132]">{r.code}</td>
                    <td className="px-4 py-2 font-mono-num">{r.roomsText}</td>
                    <td className="px-4 py-2">{r.guestName}</td>
                    <td className="px-4 py-2 text-right font-mono-num">{formatCurrency(r.totalAmount)}</td>
                    <td className="px-4 py-2 text-right font-mono-num text-[#15803D]">{formatCurrency(r.paid)}</td>
                    <td className="px-4 py-2 text-right font-mono-num text-[#B45309]">{formatCurrency(r.otaPending)}</td>
                    <td className="px-4 py-2 text-right font-mono-num font-semibold text-[#B45309]">{formatCurrency(r.remaining)}</td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => onSelectBooking(r.lead)}
                        className="h-7 px-2.5 rounded-md bg-[#0F5132] text-white text-[11px] font-medium"
                      >
                        Xem / Thu tiền
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. PHIẾU THU (OTA Payout Batches & Non-Room Receipts) */}
      {activeTab === 'receipts' && (
        <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E2DC] flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[#1C1B18]">
              Phiếu thu đối soát OTA & Thu ngoài phòng ({receiptRows.length})
            </span>
            <button
              type="button"
              onClick={() => {
                const ws = XLSX.utils.json_to_sheet(
                  receiptRows.map((r) => ({
                    'Mã PT': r.receiptCode,
                    'Ngày tạo': formatDateVN(r.createdAt),
                    'Ngày thanh toán': formatDateVN(r.payoutDate),
                    'Người tạo': r.createdBy,
                    'Số tiền thanh toán': r.amount,
                    Kênh: r.channel,
                    'Mã tham chiếu': r.referenceCode,
                    'Ghi chú': r.note,
                  }))
                );
                const wb = XLSX.utils.book_new();
                XLSX.utils.book_append_sheet(wb, ws, 'PhieuThu');
                XLSX.writeFile(wb, `PhieuThu_${todayISO()}.xlsx`);
              }}
              className="h-8 px-2.5 rounded-lg bg-[#0F5132] text-white text-[11px] font-medium inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" /> Xuất dữ liệu
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] whitespace-nowrap">
              <thead className="bg-[#FAF9F6] border-b border-[#E5E2DC] text-[#57534E]">
                <tr>
                  <th className="px-3 py-2 w-8">
                    <input
                      type="checkbox"
                      checked={receiptRows.length > 0 && receiptRows.every((r) => selectedReceiptIds.includes(r.id))}
                      onChange={(e) => setSelectedReceiptIds(e.target.checked ? receiptRows.map((r) => r.id) : [])}
                    />
                  </th>
                  <th className="text-left px-3 py-2">Mã PT</th>
                  <th className="text-left px-3 py-2">Ngày tạo</th>
                  <th className="text-left px-3 py-2">Ngày thanh toán</th>
                  <th className="text-left px-3 py-2">Người tạo</th>
                  <th className="text-right px-3 py-2">Số tiền thanh toán</th>
                  <th className="text-left px-3 py-2">Kênh</th>
                  <th className="text-left px-3 py-2">Mã tham chiếu</th>
                  <th className="text-left px-3 py-2">Ghi chú</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1EFEA]">
                {receiptRows.map((r) => (
                  <tr key={r.id} className="hover:bg-[#FAF9F6]">
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={selectedReceiptIds.includes(r.id)}
                        onChange={(e) =>
                          setSelectedReceiptIds((prev) =>
                            e.target.checked ? [...prev, r.id] : prev.filter((x) => x !== r.id)
                          )
                        }
                      />
                    </td>
                    <td className="px-3 py-2 font-mono-num font-semibold text-[#0F5132]">{r.receiptCode}</td>
                    <td className="px-3 py-2 font-mono-num">{formatDateVN(r.createdAt)}</td>
                    <td className="px-3 py-2 font-mono-num">{formatDateVN(r.payoutDate)}</td>
                    <td className="px-3 py-2">{r.createdBy}</td>
                    <td className="px-3 py-2 text-right font-mono-num font-semibold text-[#15803D]">{formatCurrency(r.amount)}</td>
                    <td className="px-3 py-2">{r.channel}</td>
                    <td className="px-3 py-2 font-mono-num">{r.referenceCode}</td>
                    <td className="px-3 py-2 text-[#57534E]">{r.note}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-[#E8F3EC]/60 border-t border-[#E5E2DC] font-semibold text-[#0F5132]">
                <tr>
                  <td colSpan={5} className="px-3 py-2">Tổng số tiền thanh toán</td>
                  <td className="px-3 py-2 text-right font-mono-num">{formatCurrency(receiptTotal)}</td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* 5. CHI PHÍ */}
      {activeTab === 'expenses' && (
        <div className="space-y-4">
          <form onSubmit={(e) => void handleAddExpense(e)} className="bg-white border border-[#E5E2DC] rounded-xl p-4 space-y-3">
            <div className="text-[13px] font-semibold text-[#1C1B18]">Tạo phiếu chi vận hành</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <select
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
              >
                {hotelConfig.expenseCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <input
                type="number"
                min={0}
                step={1000}
                value={expAmount || ''}
                onChange={(e) => setExpAmount(Number(e.target.value) || 0)}
                placeholder="Số tiền chi..."
                className="h-9 px-3 rounded-lg border border-[#E5E2DC] text-[12px] font-mono-num"
              />
              <select
                value={expMethod}
                onChange={(e) => setExpMethod(e.target.value as PaymentMethod)}
                className="h-9 px-2.5 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
              >
                <option value="cash">Tiền mặt</option>
                <option value="bank_transfer">Chuyển khoản</option>
              </select>
              <DateInputVN value={expDate} onChange={setExpDate} />
              <button
                type="submit"
                disabled={busy}
                className="h-9 px-3 rounded-lg bg-[#0F5132] text-white text-[12px] font-semibold inline-flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Ghi nhận chi
              </button>
            </div>
            <input
              type="text"
              value={expNote}
              onChange={(e) => setExpNote(e.target.value)}
              placeholder="Ghi chú phiếu chi..."
              className="w-full h-9 px-3 rounded-lg border border-[#E5E2DC] text-[12px]"
            />
          </form>

          <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E2DC] flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[#1C1B18]">
                Danh sách phiếu chi ({expenseRows.length})
              </span>
              <select
                value={expCatFilter}
                onChange={(e) => setExpCatFilter(e.target.value)}
                className="h-8 px-2 rounded-lg border border-[#E5E2DC] text-[12px] bg-white"
              >
                <option value="all">Tất cả nhóm chi</option>
                {hotelConfig.expenseCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead className="bg-[#FAF9F6] text-[#57534E] border-b border-[#E5E2DC]">
                  <tr>
                    <th className="text-left px-4 py-2">Ngày</th>
                    <th className="text-left px-4 py-2">Nhóm chi</th>
                    <th className="text-left px-4 py-2">Phương thức</th>
                    <th className="text-left px-4 py-2">Ghi chú</th>
                    <th className="text-right px-4 py-2">Số tiền</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1EFEA]">
                  {expenseRows.map((t) => (
                    <tr key={t.id} className="hover:bg-[#FAF9F6]">
                      <td className="px-4 py-2 font-mono-num">{formatDateVN(t.date)}</td>
                      <td className="px-4 py-2 font-medium">{t.category}</td>
                      <td className="px-4 py-2">{getPaymentMethodLabel(t.method)}</td>
                      <td className="px-4 py-2 text-[#57534E]">{t.note || '—'}</td>
                      <td className="px-4 py-2 text-right font-mono-num font-semibold text-[#B91C1C]">
                        -{formatCurrency(t.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 6. CHI PHÍ ĐỊNH KỲ */}
      {activeTab === 'recurring' && (
        <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E2DC] text-[13px] font-semibold text-[#1C1B18]">
            Danh mục Chi phí cố định hàng tháng
          </div>
          <div className="divide-y divide-[#F1EFEA]">
            {recurringItems.map((item) => (
              <div key={item.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold text-[#1C1B18]">{item.name}</div>
                  <div className="text-[11px] text-[#8A847C]">
                    {item.category} • {getPaymentMethodLabel(item.method)}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono-num font-semibold text-[#B91C1C]">
                    {formatCurrency(item.amount)}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleQuickCreateRecurring(item)}
                    className="h-8 px-3 rounded-lg bg-[#0F5132] text-white text-[11px] font-semibold disabled:opacity-40"
                  >
                    Tạo phiếu chi kỳ này
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 7. HÓA ĐƠN ĐIỆN TỬ */}
      {activeTab === 'einvoices' && (
        <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E2DC] text-[13px] font-semibold text-[#1C1B18]">
            Theo dõi Hóa đơn điện tử (VAT / Bán hàng)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead className="bg-[#FAF9F6] text-[#57534E] border-b border-[#E5E2DC]">
                <tr>
                  <th className="text-left px-4 py-2">Mã ĐP</th>
                  <th className="text-left px-4 py-2">Khách hàng</th>
                  <th className="text-right px-4 py-2">Tổng tiền</th>
                  <th className="text-left px-4 py-2">Số hóa đơn</th>
                  <th className="text-left px-4 py-2">Mã số thuế</th>
                  <th className="text-left px-4 py-2">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1EFEA]">
                {eInvoiceRows.map((row) => (
                  <tr key={row.booking.id} className="hover:bg-[#FAF9F6]">
                    <td className="px-4 py-2 font-mono-num font-semibold text-[#0F5132]">
                      {row.booking.bookingCode}
                    </td>
                    <td className="px-4 py-2">{row.booking.primaryGuestName}</td>
                    <td className="px-4 py-2 text-right font-mono-num font-semibold">
                      {formatCurrency(row.total)}
                    </td>
                    <td className="px-4 py-2">
                      <input
                        type="text"
                        value={row.invoiceNo}
                        onChange={(e) =>
                          setEInvoiceOverrides((prev) => ({
                            ...prev,
                            [row.booking.id]: {
                              status: row.status,
                              taxId: row.taxId,
                              invoiceNo: e.target.value,
                            },
                          }))
                        }
                        placeholder="Số HĐ..."
                        className="h-7 w-24 px-2 rounded border border-[#E5E2DC] text-[11px] font-mono-num"
                      />
                    </td>
                    <td className="px-4 py-2">
                      <input
                        type="text"
                        value={row.taxId}
                        onChange={(e) =>
                          setEInvoiceOverrides((prev) => ({
                            ...prev,
                            [row.booking.id]: {
                              status: row.status,
                              invoiceNo: row.invoiceNo,
                              taxId: e.target.value,
                            },
                          }))
                        }
                        placeholder="MST..."
                        className="h-7 w-28 px-2 rounded border border-[#E5E2DC] text-[11px] font-mono-num"
                      />
                    </td>
                    <td className="px-4 py-2">
                      <select
                        value={row.status}
                        onChange={(e) =>
                          setEInvoiceOverrides((prev) => ({
                            ...prev,
                            [row.booking.id]: {
                              invoiceNo: row.invoiceNo,
                              taxId: row.taxId,
                              status: e.target.value as 'not_issued' | 'issued' | 'sent',
                            },
                          }))
                        }
                        className="h-7 px-2 rounded border border-[#E5E2DC] text-[11px] bg-white"
                      >
                        <option value="not_issued">Chưa xuất</option>
                        <option value="issued">Đã xuất</option>
                        <option value="sent">Đã gửi khách</option>
                      </select>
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
