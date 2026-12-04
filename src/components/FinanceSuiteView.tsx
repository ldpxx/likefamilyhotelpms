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
import { Lock, Plus, Eye, Pencil, Trash2, Download, RotateCcw, Search, CheckCircle2 } from 'lucide-react';
import { collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import * as XLSX from 'xlsx';
import { usePms } from '../context/PmsContext';
import { db } from '../lib/firebase';
import type { Booking, MonthlySummary, PaymentMethod, Transaction } from '../types/pms';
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
import {
  deleteExpenseTransaction,
  postUnpostedExpenseTransactions,
  recordTransaction,
  updateExpenseTransaction,
} from '../lib/pmsActions';
import { DateInputVN } from './DateInputVN';
import { PaginationBar, usePagination } from './PaginationBar';
import {
  APP_INPUT_CLASS,
  APP_SELECT_CLASS,
  AppModal,
  ConfirmDialog,
  CurrencyInput,
} from './AppDialogs';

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
  dueDay?: number;
}

const RECURRING_BASE_CATEGORIES = [
  'Mặt bằng / Thuê nhà',
  'Điện / Nước / Internet',
  'Phần mềm / Vận hành',
  'Lương nhân sự',
  'Vệ sinh / Rác',
  'Khác',
];

const DEFAULT_RECURRING_EXPENSES: RecurringExpenseItem[] = [
  { id: 'rec_rent', name: 'Thuê mặt bằng khách sạn', category: 'Mặt bằng / Thuê nhà', amount: 25000000, method: 'bank_transfer', dueDay: 5 },
  { id: 'rec_net', name: 'Internet & Truyền hình cáp', category: 'Điện / Nước / Internet', amount: 850000, method: 'bank_transfer', dueDay: 10 },
  { id: 'rec_pms', name: 'Phần mềm & Hóa đơn điện tử', category: 'Phần mềm / Vận hành', amount: 500000, method: 'bank_transfer', dueDay: 15 },
  { id: 'rec_salary', name: 'Lương cơ bản nhân sự', category: 'Lương nhân sự', amount: 18000000, method: 'bank_transfer', dueDay: 5 },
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
    isAdmin,
    notify,
    ensureBookingsHistoryLoaded,
    ensureFinanceHistoryLoaded,
    upsertLocalTransaction,
    removeLocalTransaction,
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

  // Recurring & E-invoice states (1-doc Firestore storage at hotel_config/recurring_expenses)
  const [recurringItems, setRecurringItems] = useState<RecurringExpenseItem[]>(DEFAULT_RECURRING_EXPENSES);
  const [recurringLoaded, setRecurringLoaded] = useState(false);
  const [recurringLoading, setRecurringLoading] = useState(false);
  const [recurringSaving, setRecurringSaving] = useState(false);
  const [recurringModalOpen, setRecurringModalOpen] = useState(false);
  const [editingRecurringId, setEditingRecurringId] = useState<string | null>(null);
  const [recFormName, setRecFormName] = useState('');
  const [recFormCategory, setRecFormCategory] = useState(RECURRING_BASE_CATEGORIES[0]);
  const [recFormAmount, setRecFormAmount] = useState(0);
  const [recFormMethod, setRecFormMethod] = useState<PaymentMethod>('bank_transfer');
  const [recFormDueDay, setRecFormDueDay] = useState('');
  const [deletingRecurringItem, setDeletingRecurringItem] = useState<RecurringExpenseItem | null>(null);
  const [tempUnlockedMonths, setTempUnlockedMonths] = useState<MonthlySummary[]>([]);
  const [viewingExpense, setViewingExpense] = useState<Transaction | null>(null);
  const [editingExpense, setEditingExpense] = useState<Transaction | null>(null);
  const [editExpCat, setEditExpCat] = useState('');
  const [editExpAmt, setEditExpAmt] = useState(0);
  const [editExpMethod, setEditExpMethod] = useState<PaymentMethod>('cash');
  const [editExpDate, setEditExpDate] = useState('');
  const [editExpNote, setEditExpNote] = useState('');
  const [deletingExpense, setDeletingExpense] = useState<Transaction | null>(null);
  const [eInvoiceOverrides, setEInvoiceOverrides] = useState<
    Record<string, { status: 'not_issued' | 'issued' | 'sent'; invoiceNo: string; taxId: string }>
  >({});

  useEffect(() => {
    if (activeTab !== 'expenses') return;
    let cancelled = false;
    const loadTempUnlocked = async () => {
      try {
        const snap = await getDocs(
          query(collection(db, 'monthly_summaries'), where('tempUnlocked', '==', true))
        );
        if (cancelled) return;
        setTempUnlockedMonths(
          snap.docs
            .map((d) => d.data() as MonthlySummary)
            .filter((m) => m.isLocked === false)
        );
      } catch {
        // Non-blocking
      }
    };
    void loadTempUnlocked();
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'recurring' || recurringLoaded) return;
    let cancelled = false;
    const loadRecurring = async () => {
      setRecurringLoading(true);
      try {
        const ref = doc(db, 'hotel_config', 'recurring_expenses');
        const snap = await getDoc(ref);
        if (cancelled) return;
        if (snap.exists() && Array.isArray(snap.data()?.items)) {
          setRecurringItems(snap.data().items as RecurringExpenseItem[]);
        } else {
          setRecurringItems(DEFAULT_RECURRING_EXPENSES);
          try {
            await setDoc(
              ref,
              {
                items: DEFAULT_RECURRING_EXPENSES,
                updatedAt: new Date().toISOString(),
                updatedBy: actor || 'system',
              },
              { merge: true }
            );
          } catch {
            // Non-owner views defaults without failing
          }
        }
        setRecurringLoaded(true);
      } catch (err) {
        if (!cancelled) {
          notify(err instanceof Error ? err.message : 'Không tải được danh mục chi phí định kỳ', 'error');
        }
      } finally {
        if (!cancelled) setRecurringLoading(false);
      }
    };
    void loadRecurring();
    return () => {
      cancelled = true;
    };
  }, [activeTab, recurringLoaded, actor, notify]);

  const recurringCategoryOptions = useMemo(() => {
    const set = new Set<string>([...RECURRING_BASE_CATEGORIES, ...hotelConfig.expenseCategories]);
    return Array.from(set);
  }, [hotelConfig.expenseCategories]);

  const totalRecurringMonthly = useMemo(
    () => recurringItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0),
    [recurringItems]
  );

  const currentYm = todayISO().slice(0, 7);
  const currentMonthBadge = `${currentYm.slice(5, 7)}/${currentYm.slice(0, 4)}`;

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
      if (t.status !== 'active' || t.postingStatus === 'UNPOSTED' || t.date < fromDate || t.date > toDate) continue;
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
      if (t.status !== 'active' || t.postingStatus === 'UNPOSTED' || t.method === 'ota_debt') continue;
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
  const isDateLockedByConfig = (dateStr: string) =>
    Boolean(hotelConfig.accountingLockDate && dateStr <= hotelConfig.accountingLockDate);

  const isMonthTempUnlockedForAdmin = (dateStr: string) => {
    const ym = dateStr.slice(0, 7);
    return isAdmin && tempUnlockedMonths.some((m) => m.month === ym && m.isLocked === false);
  };

  const isExpensePeriodLocked = (dateStr: string) =>
    isDateLockedByConfig(dateStr) && !isMonthTempUnlockedForAdmin(dateStr);

  const unpostedExpenses = useMemo(
    () =>
      dedupedTxs.filter(
        (t) =>
          t.status === 'active' &&
          t.direction === 'out' &&
          t.type === 'expense' &&
          t.postingStatus === 'UNPOSTED'
      ),
    [dedupedTxs]
  );

  const postableUnlockedExpenses = useMemo(
    () => unpostedExpenses.filter((t) => !isExpensePeriodLocked(t.date)),
    [unpostedExpenses, hotelConfig.accountingLockDate, tempUnlockedMonths, isAdmin]
  );

  const expenseRows = useMemo(() => {
    return dedupedTxs
      .filter(
        (t) =>
          t.status === 'active' &&
          t.direction === 'out' &&
          t.type === 'expense' &&
          (t.postingStatus === 'UNPOSTED' || (t.date >= fromDate && t.date <= toDate)) &&
          (expCatFilter === 'all' || t.category === expCatFilter)
      )
      .sort((a, b) => {
        const aUn = a.postingStatus === 'UNPOSTED' ? 0 : 1;
        const bUn = b.postingStatus === 'UNPOSTED' ? 0 : 1;
        if (aUn !== bUn) return aUn - bUn;
        return b.date.localeCompare(a.date);
      });
  }, [dedupedTxs, fromDate, toDate, expCatFilter]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (expAmount <= 0) {
      notify('Vui lòng nhập số tiền chi > 0', 'warning');
      return;
    }
    const lockedPeriod = isExpensePeriodLocked(expDate);
    const expMonth = expDate.slice(0, 7);
    const mmYyyy = `${expMonth.slice(5, 7)}/${expMonth.slice(0, 4)}`;
    setBusy(true);
    try {
      const created = await recordTransaction({
        type: 'expense',
        direction: 'out',
        category: expCategory,
        amount: expAmount,
        method: expMethod,
        date: expDate,
        note: expNote,
        actor,
        accountingLockDate: hotelConfig.accountingLockDate,
        allowUnlockedOverride: isDateLockedByConfig(expDate) && isMonthTempUnlockedForAdmin(expDate),
        postingStatus: lockedPeriod ? 'UNPOSTED' : 'POSTED',
      });
      upsertLocalTransaction(created);
      setExpAmount(0);
      setExpNote('');
      if (lockedPeriod) {
        notify(
          `Ngày chi thuộc kỳ ${mmYyyy} đã khóa sổ. Phiếu chi đã được lưu treo ở trạng thái Chưa ghi sổ (chưa tính vào báo cáo). Hãy mở khóa kỳ ${mmYyyy} để hoàn tất ghi sổ.`,
          'warning'
        );
      } else {
        notify(`Đã ghi nhận phiếu chi ${expCategory}`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi ghi nhận phiếu chi', 'error');
    } finally {
      setBusy(false);
    }
  };

  const openEditExpenseModal = (t: Transaction) => {
    const ym = t.date.slice(0, 7);
    const mmYyyy = `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
    if (t.postingStatus !== 'UNPOSTED' && isExpensePeriodLocked(t.date)) {
      notify(
        `Kỳ kế toán tháng ${mmYyyy} đã khóa sổ. Vui lòng mở khóa sổ kỳ này tại Báo cáo → Báo cáo tháng trước khi chỉnh sửa hoặc xóa.`,
        'error'
      );
      return;
    }
    setEditingExpense(t);
    setEditExpCat(t.category);
    setEditExpAmt(t.amount);
    setEditExpMethod(t.method);
    setEditExpDate(t.date);
    setEditExpNote(t.note || '');
  };

  const handleRequestDeleteExpense = (t: Transaction) => {
    const ym = t.date.slice(0, 7);
    const mmYyyy = `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
    if (t.postingStatus !== 'UNPOSTED' && isExpensePeriodLocked(t.date)) {
      notify(
        `Kỳ kế toán tháng ${mmYyyy} đã khóa sổ. Vui lòng mở khóa sổ kỳ này tại Báo cáo → Báo cáo tháng trước khi chỉnh sửa hoặc xóa.`,
        'error'
      );
      return;
    }
    setDeletingExpense(t);
  };

  const handleSubmitEditExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExpense) return;
    if (editExpAmt <= 0) {
      notify('Số tiền chi phải lớn hơn 0đ', 'warning');
      return;
    }
    setBusy(true);
    try {
      await updateExpenseTransaction({
        tx: editingExpense,
        category: editExpCat,
        amount: editExpAmt,
        method: editExpMethod,
        date: editExpDate,
        note: editExpNote,
        actor,
        accountingLockDate: hotelConfig.accountingLockDate,
        allowUnlockedOverrideOld:
          isDateLockedByConfig(editingExpense.date) && isMonthTempUnlockedForAdmin(editingExpense.date),
        allowUnlockedOverrideNew:
          isDateLockedByConfig(editExpDate) && isMonthTempUnlockedForAdmin(editExpDate),
      });
      upsertLocalTransaction({
        ...editingExpense,
        category: editExpCat,
        amount: Math.max(0, Math.round(editExpAmt)),
        method: editExpMethod,
        date: editExpDate,
        note: editExpNote.trim(),
      });
      notify(`Đã cập nhật phiếu chi ${editExpCat}`);
      setEditingExpense(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi cập nhật phiếu chi', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteExpense = async () => {
    if (!deletingExpense) return;
    setBusy(true);
    try {
      await deleteExpenseTransaction({
        tx: deletingExpense,
        actor,
        accountingLockDate: hotelConfig.accountingLockDate,
        allowUnlockedOverride:
          isDateLockedByConfig(deletingExpense.date) && isMonthTempUnlockedForAdmin(deletingExpense.date),
      });
      removeLocalTransaction(deletingExpense.id);
      notify(`Đã xóa phiếu chi ${deletingExpense.category}`);
      setDeletingExpense(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi xóa phiếu chi', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePostExpenses = async (txsToPost: Transaction[]) => {
    if (txsToPost.length === 0) return;
    setBusy(true);
    try {
      const count = await postUnpostedExpenseTransactions({
        txs: txsToPost,
        actor,
        accountingLockDate: hotelConfig.accountingLockDate,
        allowUnlockedOverride: true,
      });
      for (const tx of txsToPost) {
        if (tx.postingStatus === 'UNPOSTED') {
          upsertLocalTransaction({ ...tx, postingStatus: 'POSTED' });
        }
      }
      notify(`Đã ghi sổ ${count} phiếu chi vào báo cáo.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi ghi sổ phiếu chi', 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveRecurringItems = async (nextItems: RecurringExpenseItem[], successMessage: string) => {
    setRecurringSaving(true);
    try {
      await setDoc(
        doc(db, 'hotel_config', 'recurring_expenses'),
        {
          items: nextItems,
          updatedAt: new Date().toISOString(),
          updatedBy: actor || 'owner',
        },
        { merge: true }
      );
      setRecurringItems(nextItems);
      setRecurringLoaded(true);
      notify(successMessage);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi lưu danh mục chi phí định kỳ', 'error');
      throw err;
    } finally {
      setRecurringSaving(false);
    }
  };

  const openAddRecurringModal = () => {
    setEditingRecurringId(null);
    setRecFormName('');
    setRecFormCategory(recurringCategoryOptions[0] || 'Mặt bằng / Thuê nhà');
    setRecFormAmount(0);
    setRecFormMethod('bank_transfer');
    setRecFormDueDay('');
    setRecurringModalOpen(true);
  };

  const openEditRecurringModal = (item: RecurringExpenseItem) => {
    setEditingRecurringId(item.id);
    setRecFormName(item.name);
    setRecFormCategory(item.category);
    setRecFormAmount(item.amount);
    setRecFormMethod(item.method);
    setRecFormDueDay(item.dueDay ? String(item.dueDay) : '');
    setRecurringModalOpen(true);
  };

  const handleSubmitRecurringModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = recFormName.trim();
    if (!cleanName) {
      notify('Vui lòng nhập tên khoản chi định kỳ', 'error');
      return;
    }
    if (!recFormAmount || recFormAmount <= 0) {
      notify('Số tiền định kỳ phải lớn hơn 0đ', 'error');
      return;
    }
    const parsedDue = recFormDueDay.trim() ? Number(recFormDueDay.trim()) : undefined;
    if (parsedDue !== undefined && (!Number.isInteger(parsedDue) || parsedDue < 1 || parsedDue > 31)) {
      notify('Ngày nhắc hạn hàng tháng phải từ 1 đến 31', 'error');
      return;
    }
    const nextEntry: RecurringExpenseItem = {
      id: editingRecurringId || `rec_${Date.now()}`,
      name: cleanName,
      category: recFormCategory,
      amount: recFormAmount,
      method: recFormMethod,
      ...(parsedDue !== undefined ? { dueDay: parsedDue } : {}),
    };
    const nextItems = editingRecurringId
      ? recurringItems.map((it) => (it.id === editingRecurringId ? nextEntry : it))
      : [...recurringItems, nextEntry];

    await saveRecurringItems(
      nextItems,
      editingRecurringId ? `Đã cập nhật: ${cleanName}` : `Đã thêm chi phí định kỳ: ${cleanName}`
    );
    setRecurringModalOpen(false);
  };

  const handleConfirmDeleteRecurring = async () => {
    if (!deletingRecurringItem) return;
    const target = deletingRecurringItem;
    const nextItems = recurringItems.filter((it) => it.id !== target.id);
    await saveRecurringItems(nextItems, `Đã xóa khỏi danh mục định kỳ: ${target.name}`);
    setDeletingRecurringItem(null);
  };

  const reversedTxIds = useMemo(() => {
    const s = new Set<string>();
    for (const t of dedupedTxs) {
      if (t.type === 'reversal' && t.reversalOfTxId) s.add(t.reversalOfTxId);
    }
    return s;
  }, [dedupedTxs]);

  const isRecurringCreatedThisMonth = (item: RecurringExpenseItem) => {
    const marker = `Chi định kỳ tháng ${currentYm}: ${item.name}`;
    return dedupedTxs.some(
      (t) =>
        t.type === 'expense' &&
        t.direction === 'out' &&
        !reversedTxIds.has(t.id) &&
        t.date.startsWith(currentYm) &&
        (t.note || '').includes(marker)
    );
  };

  const handleQuickCreateRecurring = async (item: RecurringExpenseItem) => {
    if (isRecurringCreatedThisMonth(item)) {
      notify(`Khoản "${item.name}" đã được tạo phiếu chi trong kỳ ${currentMonthBadge}`, 'error');
      return;
    }
    setBusy(true);
    try {
      await recordTransaction({
        type: 'expense',
        direction: 'out',
        category: item.category,
        amount: item.amount,
        method: item.method,
        date: todayISO(),
        note: `Chi định kỳ tháng ${currentYm}: ${item.name}`,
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
          {tempUnlockedMonths.length > 0 && (
            <div
              data-testid="expenses-temp-unlock-banner"
              className="px-4 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-[12px]"
            >
              Kỳ{' '}
              <strong>
                {tempUnlockedMonths
                  .map((m) => `${m.month.slice(5, 7)}/${m.month.slice(0, 4)}`)
                  .join(', ')}
              </strong>{' '}
              đang mở khóa tạm thời để bổ sung chứng từ — Bấm <strong>Khóa sổ lại</strong> tại Báo
              cáo tháng sau khi hoàn tất.
            </div>
          )}
          {unpostedExpenses.length > 0 && (
            <div
              data-testid="unposted-expenses-banner"
              className="px-4 py-2.5 rounded-xl bg-[#FFFBEB] border border-[#F59E0B] text-[#92400E] text-[12px] flex flex-wrap items-center justify-between gap-2"
            >
              <span>
                Có <strong>{unpostedExpenses.length} phiếu chi</strong> đang ở trạng thái{' '}
                <strong>Chưa ghi sổ</strong> (chưa tính vào báo cáo) —{' '}
                <a
                  href="#expenses-table-section"
                  className="underline font-semibold text-[#B45309]"
                >
                  Xem ngay
                </a>
              </span>
              {postableUnlockedExpenses.length > 0 && (
                <button
                  type="button"
                  data-testid="post-all-unlocked-expenses-btn"
                  disabled={busy}
                  onClick={() => void handlePostExpenses(postableUnlockedExpenses)}
                  className="h-8 px-3 rounded-lg bg-[#0F5132] text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Ghi sổ tất cả phiếu treo của kỳ đang mở ({postableUnlockedExpenses.length})
                </button>
              )}
            </div>
          )}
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

          <div id="expenses-table-section" className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E2DC] flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[#1C1B18]">
                Danh sách phiếu chi ({expenseRows.length})
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <div data-testid="expenses-from-date">
                  <DateInputVN value={fromDate} onChange={setFromDate} />
                </div>
                <div data-testid="expenses-to-date">
                  <DateInputVN value={toDate} onChange={setToDate} />
                </div>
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
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px] whitespace-nowrap">
                <thead className="bg-[#FAF9F6] text-[#57534E] border-b border-[#E5E2DC]">
                  <tr>
                    <th className="text-left px-4 py-2">Ngày</th>
                    <th className="text-left px-4 py-2">Nhóm chi</th>
                    <th className="text-left px-4 py-2">Phương thức</th>
                    <th className="text-left px-4 py-2">Ghi chú</th>
                    <th className="text-left px-4 py-2">Trạng thái</th>
                    <th className="text-right px-4 py-2">Số tiền</th>
                    <th className="text-right px-4 py-2">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1EFEA]">
                  {expenseRows.map((t) => {
                    const isUnposted = t.postingStatus === 'UNPOSTED';
                    const isPeriodLocked = isExpensePeriodLocked(t.date);
                    const isPostedAndLocked = !isUnposted && isPeriodLocked;
                    const ym = t.date.slice(0, 7);
                    const mmYyyy = `${ym.slice(5, 7)}/${ym.slice(0, 4)}`;
                    const lockHint = `Kỳ kế toán tháng ${mmYyyy} đã khóa sổ. Vui lòng mở khóa sổ kỳ này tại Báo cáo → Báo cáo tháng trước khi chỉnh sửa hoặc xóa.`;

                    return (
                      <tr key={t.id} data-testid={`expense-row-${t.id}`} className="hover:bg-[#FAF9F6]">
                        <td className="px-4 py-2 font-mono-num">{formatDateVN(t.date)}</td>
                        <td className="px-4 py-2 font-medium">{t.category}</td>
                        <td className="px-4 py-2">{getPaymentMethodLabel(t.method)}</td>
                        <td className="px-4 py-2 text-[#57534E] max-w-[220px] truncate">{t.note || '—'}</td>
                        <td className="px-4 py-2">
                          <div className="inline-flex items-center gap-1.5">
                            {isUnposted ? (
                              <span
                                data-testid={`expense-status-${t.id}`}
                                className="px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#F59E0B] text-[#92400E] text-[11px] font-medium"
                              >
                                Chưa ghi sổ
                              </span>
                            ) : (
                              <span
                                data-testid={`expense-status-${t.id}`}
                                className="px-2 py-0.5 rounded-full bg-[#E8F3EC] border border-[#BBF7D0] text-[#0F5132] text-[11px] font-medium"
                              >
                                Đã ghi sổ
                              </span>
                            )}
                            {isPostedAndLocked && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-[#B45309]">
                                <Lock className="w-3 h-3" /> Đã khóa sổ
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2 text-right font-mono-num font-semibold text-[#B91C1C]">
                          -{formatCurrency(t.amount)}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isUnposted && !isPeriodLocked && (
                              <button
                                type="button"
                                data-testid={`post-expense-${t.id}`}
                                disabled={busy}
                                onClick={() => void handlePostExpenses([t])}
                                className="h-7 px-2 rounded-md bg-[#0F5132] text-white text-[11px] font-semibold disabled:opacity-40"
                              >
                                Ghi sổ
                              </button>
                            )}
                            {isUnposted && isPeriodLocked && isAdmin && (
                              <span className="text-[10px] text-[#B45309] mr-1">
                                Mở khóa kỳ để ghi sổ
                              </span>
                            )}
                            <button
                              type="button"
                              data-testid={`view-expense-${t.id}`}
                              onClick={() => setViewingExpense(t)}
                              className="h-7 px-2 rounded-md border border-[#E5E2DC] hover:border-[#0F5132] text-[11px] inline-flex items-center gap-1"
                            >
                              <Eye className="w-3 h-3" /> Xem
                            </button>
                            <button
                              type="button"
                              data-testid={`edit-expense-${t.id}`}
                              title={isPostedAndLocked ? lockHint : 'Sửa phiếu chi'}
                              onClick={() => openEditExpenseModal(t)}
                              className={`h-7 px-2 rounded-md border text-[11px] inline-flex items-center gap-1 ${
                                isPostedAndLocked
                                  ? 'border-[#E5E2DC] text-[#A8A29E] bg-[#FAF9F6] cursor-not-allowed'
                                  : 'border-[#E5E2DC] hover:border-[#0F5132] text-[#1C1B18]'
                              }`}
                            >
                              <Pencil className="w-3 h-3" /> Sửa
                            </button>
                            <button
                              type="button"
                              data-testid={`delete-expense-${t.id}`}
                              title={isPostedAndLocked ? lockHint : 'Xóa phiếu chi'}
                              onClick={() => handleRequestDeleteExpense(t)}
                              className={`h-7 px-2 rounded-md border text-[11px] inline-flex items-center gap-1 ${
                                isPostedAndLocked
                                  ? 'border-[#E5E2DC] text-[#A8A29E] bg-[#FAF9F6] cursor-not-allowed'
                                  : 'border-[#FECACA] hover:bg-[#FEF2F2] text-[#B91C1C]'
                              }`}
                            >
                              <Trash2 className="w-3 h-3" /> Xóa
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <AppModal
            open={Boolean(viewingExpense)}
            title="Chi tiết phiếu chi"
            onClose={() => setViewingExpense(null)}
            submitLabel="Đóng"
            onSubmit={(e) => {
              e.preventDefault();
              setViewingExpense(null);
            }}
            testId="view-expense-modal"
          >
            {viewingExpense && (
              <div className="space-y-2 text-[13px]">
                <div className="flex justify-between py-1 border-b border-[#F1EFEA]">
                  <span className="text-[#57534E]">Ngày chi:</span>
                  <span className="font-mono-num font-semibold">{formatDateVN(viewingExpense.date)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#F1EFEA]">
                  <span className="text-[#57534E]">Nhóm chi:</span>
                  <span className="font-semibold">{viewingExpense.category}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#F1EFEA]">
                  <span className="text-[#57534E]">Số tiền:</span>
                  <span className="font-mono-num font-bold text-[#B91C1C]">
                    -{formatCurrency(viewingExpense.amount)}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#F1EFEA]">
                  <span className="text-[#57534E]">Phương thức:</span>
                  <span>{getPaymentMethodLabel(viewingExpense.method)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#F1EFEA]">
                  <span className="text-[#57534E]">Trạng thái:</span>
                  <span className="font-medium">
                    {viewingExpense.postingStatus === 'UNPOSTED' ? 'Chưa ghi sổ' : 'Đã ghi sổ'}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[#F1EFEA]">
                  <span className="text-[#57534E]">Người tạo:</span>
                  <span>{viewingExpense.createdByName || '—'}</span>
                </div>
                <div className="py-1">
                  <div className="text-[#57534E] mb-1">Ghi chú:</div>
                  <div className="p-2.5 rounded-lg bg-[#FAF9F6] border border-[#E5E2DC]">
                    {viewingExpense.note || '—'}
                  </div>
                </div>
              </div>
            )}
          </AppModal>

          <AppModal
            open={Boolean(editingExpense)}
            title="Chỉnh sửa phiếu chi"
            onClose={() => setEditingExpense(null)}
            onSubmit={handleSubmitEditExpense}
            submitLabel="Lưu thay đổi"
            saving={busy}
            testId="edit-expense-modal"
          >
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#57534E] mb-1">Nhóm chi</label>
                  <select
                    value={editExpCat}
                    onChange={(e) => setEditExpCat(e.target.value)}
                    className={APP_SELECT_CLASS}
                  >
                    {hotelConfig.expenseCategories.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#57534E] mb-1">Phương thức</label>
                  <select
                    value={editExpMethod}
                    onChange={(e) => setEditExpMethod(e.target.value as PaymentMethod)}
                    className={APP_SELECT_CLASS}
                  >
                    <option value="cash">Tiền mặt</option>
                    <option value="bank_transfer">Chuyển khoản</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#57534E] mb-1">Số tiền (VNĐ)</label>
                  <CurrencyInput value={editExpAmt} onChange={setEditExpAmt} />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#57534E] mb-1">Ngày chi</label>
                  <DateInputVN value={editExpDate} onChange={setEditExpDate} />
                </div>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[#57534E] mb-1">Ghi chú</label>
                <input
                  type="text"
                  value={editExpNote}
                  onChange={(e) => setEditExpNote(e.target.value)}
                  className={APP_INPUT_CLASS}
                />
              </div>
            </div>
          </AppModal>

          <ConfirmDialog
            open={Boolean(deletingExpense)}
            title="Xóa phiếu chi?"
            message={
              deletingExpense ? (
                <span>
                  Bạn có chắc muốn xóa phiếu chi <strong>{deletingExpense.category}</strong> (
                  {formatCurrency(deletingExpense.amount)}) ngày{' '}
                  <strong>{formatDateVN(deletingExpense.date)}</strong>?
                </span>
              ) : (
                ''
              )
            }
            variant="danger"
            confirmLabel="Xóa phiếu chi"
            busy={busy}
            onConfirm={handleConfirmDeleteExpense}
            onCancel={() => setDeletingExpense(null)}
            testId="delete-expense-confirm"
          />
        </div>
      )}

      {/* 6. CHI PHÍ ĐỊNH KỲ */}
      {activeTab === 'recurring' && (
        <div className="bg-white border border-[#E5E2DC] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E2DC] flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-semibold text-[#1C1B18]">
                Danh mục Chi phí cố định hàng tháng
              </div>
              <div className="text-[11px] text-[#8A847C]">
                {recurringLoading
                  ? 'Đang tải danh mục...'
                  : `${recurringItems.length} khoản chi cố định • Lưu 1 document Firestore`}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                data-testid="recurring-total-monthly"
                className="px-3 py-1.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[12px] font-semibold font-mono-num text-[#B91C1C]"
              >
                Tổng định kỳ: {formatCurrency(totalRecurringMonthly)}/tháng
              </div>
              <button
                type="button"
                data-testid="add-recurring-expense-btn"
                onClick={openAddRecurringModal}
                className="min-h-[38px] px-3 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[12px] font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                Thêm chi phí định kỳ
              </button>
            </div>
          </div>

          <div className="divide-y divide-[#F1EFEA]">
            {recurringItems.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12px] text-[#8A847C]">
                Chưa có khoản chi phí định kỳ nào. Bấm "+ Thêm chi phí định kỳ" để bắt đầu.
              </div>
            ) : (
              recurringItems.map((item) => {
                const createdThisMonth = isRecurringCreatedThisMonth(item);
                return (
                  <div
                    key={item.id}
                    data-testid={`recurring-row-${item.id}`}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-semibold text-[#1C1B18]">{item.name}</span>
                        {createdThisMonth && (
                          <span
                            data-testid={`recurring-created-badge-${item.id}`}
                            className="px-2 py-0.5 rounded-full bg-[#E8F3EC] border border-[#BBF7D0] text-[#0F5132] text-[11px] font-medium"
                          >
                            Đã tạo kỳ {currentMonthBadge}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#8A847C] mt-0.5">
                        {item.category} • {getPaymentMethodLabel(item.method)}
                        {item.dueDay
                          ? ` • Ngày ${String(item.dueDay).padStart(2, '0')} hàng tháng`
                          : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-num font-semibold text-[#B91C1C] mr-1">
                        {formatCurrency(item.amount)}
                      </span>
                      <button
                        type="button"
                        data-testid={`edit-recurring-${item.id}`}
                        aria-label={`Sửa ${item.name}`}
                        onClick={() => openEditRecurringModal(item)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#E5E2DC] bg-white hover:bg-[#FAF9F6] text-[#1C1B18] text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#57534E]" strokeWidth={1.75} />
                        Sửa
                      </button>
                      <button
                        type="button"
                        data-testid={`delete-recurring-${item.id}`}
                        aria-label={`Xóa ${item.name}`}
                        onClick={() => setDeletingRecurringItem(item)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#FECACA] bg-white hover:bg-[#FEF2F2] text-[#B91C1C] text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        Xóa
                      </button>
                      <button
                        type="button"
                        data-testid={`create-recurring-tx-${item.id}`}
                        disabled={busy || createdThisMonth}
                        onClick={() => void handleQuickCreateRecurring(item)}
                        className="min-h-[34px] px-3 rounded-lg bg-[#0F5132] text-white text-[11px] font-semibold disabled:opacity-45"
                      >
                        {createdThisMonth ? `Đã tạo kỳ ${currentMonthBadge}` : 'Tạo phiếu chi kỳ này'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      <AppModal
        open={recurringModalOpen}
        title={editingRecurringId ? 'Chỉnh sửa chi phí định kỳ' : 'Thêm chi phí định kỳ'}
        description="Lưu tập trung vào 1 document cấu hình duy nhất trên Firestore."
        onClose={() => setRecurringModalOpen(false)}
        onSubmit={handleSubmitRecurringModal}
        submitLabel={editingRecurringId ? 'Lưu thay đổi' : 'Thêm vào danh mục'}
        saving={recurringSaving}
        testId="recurring-expense-modal"
      >
        <div className="space-y-3">
          <div>
            <label className="block text-[12px] font-medium text-[#57534E] mb-1">
              Tên khoản chi <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              type="text"
              required
              value={recFormName}
              onChange={(e) => setRecFormName(e.target.value)}
              placeholder="VD: Phí thu gom rác & vệ sinh"
              className={APP_INPUT_CLASS}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Danh mục chi
              </label>
              <select
                value={recFormCategory}
                onChange={(e) => setRecFormCategory(e.target.value)}
                className={APP_SELECT_CLASS}
              >
                {recurringCategoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Hình thức thanh toán mặc định
              </label>
              <select
                value={recFormMethod}
                onChange={(e) => setRecFormMethod(e.target.value as PaymentMethod)}
                className={APP_SELECT_CLASS}
              >
                <option value="bank_transfer">Chuyển khoản (VietQR)</option>
                <option value="cash">Tiền mặt</option>
                <option value="card">Thẻ</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Số tiền mặc định (VNĐ) <span className="text-[#B91C1C]">*</span>
              </label>
              <CurrencyInput
                value={recFormAmount}
                onChange={setRecFormAmount}
                placeholder="300.000"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Ngày nhắc hạn hàng tháng (tùy chọn)
              </label>
              <input
                type="number"
                min={1}
                max={31}
                value={recFormDueDay}
                onChange={(e) => setRecFormDueDay(e.target.value)}
                placeholder="VD: 5 (1–31)"
                className={APP_INPUT_CLASS}
              />
            </div>
          </div>
        </div>
      </AppModal>

      <ConfirmDialog
        open={Boolean(deletingRecurringItem)}
        title="Xóa khoản chi phí định kỳ?"
        message={
          deletingRecurringItem ? (
            <span>
              Bạn có chắc muốn xóa <strong>{deletingRecurringItem.name}</strong> (
              {formatCurrency(deletingRecurringItem.amount)}) khỏi danh mục chi phí cố định hàng
              tháng? Các phiếu chi đã tạo trong quá khứ vẫn được giữ nguyên.
            </span>
          ) : (
            ''
          )
        }
        variant="danger"
        confirmLabel="Xóa khỏi danh mục"
        busy={recurringSaving}
        onConfirm={handleConfirmDeleteRecurring}
        onCancel={() => setDeletingRecurringItem(null)}
        testId="delete-recurring-confirm"
      />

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
