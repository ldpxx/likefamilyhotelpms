import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, CheckCircle2, Sparkles, Wallet } from 'lucide-react';
import type {
  Booking,
  DailyRate,
  HotelConfig,
  PaymentMethod,
  RoomMaintenance,
  RoomType,
  Transaction,
} from '../types/pms';
import {
  doBookingIntervalsOverlap,
  isRoomBlockedByMaintenance,
} from '../lib/revenueMetrics';
import {
  addDays,
  buildDailyRates,
  formatCurrency,
  formatDateVN,
  formatShortDate,
  getBookingFinancialSummary,
  isBookingBlockingCalendar,
  isBookingOtaCollect,
  sumDailyRates,
} from '../lib/utils';
import { APP_INPUT_CLASS, AppModal, CurrencyInput } from './AppDialogs';
import { DateInputVN } from './DateInputVN';

export type StayPricingMode =
  | 'auto_per_night'
  | 'keep_total_prorate'
  | 'custom_total_prorate'
  | 'custom_per_night';

export const STAY_PRICING_MODE_LABELS: Record<StayPricingMode, string> = {
  auto_per_night: 'Tự động cộng / trừ theo đơn giá đêm',
  keep_total_prorate: 'Giữ nguyên Tổng tiền phòng cũ & Phân bổ đều',
  custom_total_prorate: 'Nhập Tổng tiền phòng thỏa thuận mới & Phân bổ đều',
  custom_per_night: 'Chỉnh sửa chi tiết đơn giá từng đêm',
};

/**
 * Evenly distributes `targetTotal` across `dates` with integer VND rates,
 * folding any remainder (1–N VND) into the final night so `sumDailyRates === targetTotal` (0đ P&L variance).
 */
export function prorateTotalToDailyRates(dates: string[], targetTotal: number): DailyRate[] {
  const n = dates.length;
  if (n === 0) return [];
  const cleanTotal = Math.max(0, Math.round(Number(targetTotal) || 0));
  const baseRate = Math.floor(cleanTotal / n);
  const remainder = cleanTotal - baseRate * n;
  return dates.map((date, idx) => ({
    date,
    rate: idx === n - 1 ? baseRate + remainder : baseRate,
  }));
}

export function buildDateRangeList(checkIn: string, checkOut: string): string[] {
  if (!checkIn || !checkOut || checkOut <= checkIn) return [];
  const dates: string[] = [];
  let cursor = checkIn;
  let guard = 0;
  while (cursor < checkOut && guard < 400) {
    dates.push(cursor);
    cursor = addDays(cursor, 1);
    guard++;
  }
  return dates;
}

export interface EditBookingDatesSubmitPayload {
  booking: Booking;
  checkIn: string;
  checkOut: string;
  checkInTime: string;
  checkOutTime: string;
  hourlyHours?: number;
  pricingMode: StayPricingMode;
  pricingModeLabel: string;
  dailyRates: DailyRate[];
  newRoomTotal: number;
  autoRefundOverpaid: boolean;
  overpaidRefundAmount: number;
  refundMethod: PaymentMethod;
  reason?: string;
}

export interface EditBookingDatesModalProps {
  booking: Booking | null;
  allBookings: Booking[];
  roomTypes: RoomType[];
  maintenances: RoomMaintenance[];
  bookingTransactions: Transaction[];
  hotelConfig: HotelConfig;
  saving?: boolean;
  onClose: () => void;
  onSave: (payload: EditBookingDatesSubmitPayload) => Promise<void>;
}

export const EditBookingDatesModal: React.FC<EditBookingDatesModalProps> = ({
  booking,
  allBookings,
  roomTypes,
  maintenances,
  bookingTransactions,
  hotelConfig,
  saving = false,
  onClose,
  onSave,
}) => {
  const defaultCiTime = hotelConfig.checkInTime || '14:00';
  const defaultCoTime = hotelConfig.checkOutTime || '12:00';

  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [checkInTime, setCheckInTime] = useState(defaultCiTime);
  const [checkOutTime, setCheckOutTime] = useState(defaultCoTime);
  const [hourlyHours, setHourlyHours] = useState(2);
  const [pricingMode, setPricingMode] = useState<StayPricingMode>('auto_per_night');
  const [customTotalAmount, setCustomTotalAmount] = useState(0);
  const [customRatesMap, setCustomRatesMap] = useState<Record<string, number>>({});
  const [uniformNightRate, setUniformNightRate] = useState(0);
  const [autoRefundOverpaid, setAutoRefundOverpaid] = useState(true);
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('cash');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (!booking) return;
    setCheckIn(booking.checkIn);
    setCheckOut(
      booking.bookingMode === 'hourly' ? booking.checkIn : booking.checkOut
    );
    setCheckInTime(booking.checkInTime || defaultCiTime);
    setCheckOutTime(booking.checkOutTime || defaultCoTime);
    setHourlyHours(booking.hourlyHours || 2);
    setPricingMode('auto_per_night');
    setCustomTotalAmount(booking.grossRoomTotal || 0);

    const initialMap: Record<string, number> = {};
    for (const dr of booking.dailyRates || []) {
      initialMap[dr.date] = dr.rate;
    }
    setCustomRatesMap(initialMap);

    const rt = roomTypes.find((t) => t.id === booking.roomTypeId);
    const defTier = rt?.priceTiers.find((p) => p.isDefault) || rt?.priceTiers[0];
    const fallback =
      booking.dailyRates?.[booking.dailyRates.length - 1]?.rate ||
      booking.dailyRates?.[0]?.rate ||
      defTier?.price ||
      400000;
    setUniformNightRate(fallback);
    setAutoRefundOverpaid(true);
    setRefundMethod(
      booking.paymentMethod === 'bank_transfer' ? 'bank_transfer' : 'cash'
    );
    setReason('');
  }, [booking, defaultCiTime, defaultCoTime, roomTypes]);

  const fallbackNightRate = useMemo(() => {
    if (!booking) return 400000;
    const rt = roomTypes.find((t) => t.id === booking.roomTypeId);
    const defTier = rt?.priceTiers.find((p) => p.isDefault) || rt?.priceTiers[0];
    return (
      booking.dailyRates?.[booking.dailyRates.length - 1]?.rate ||
      booking.dailyRates?.[0]?.rate ||
      defTier?.price ||
      400000
    );
  }, [booking, roomTypes]);

  const dateList = useMemo(() => {
    if (!booking) return [];
    if (booking.bookingMode === 'hourly') return checkIn ? [checkIn] : [];
    return buildDateRangeList(checkIn, checkOut);
  }, [booking, checkIn, checkOut]);

  // Ensure customRatesMap has entries for any newly added dates
  useEffect(() => {
    if (!booking || dateList.length === 0) return;
    setCustomRatesMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const d of dateList) {
        if (next[d] === undefined) {
          const existing = booking.dailyRates?.find((r) => r.date === d);
          next[d] = existing ? existing.rate : fallbackNightRate;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [booking, dateList, fallbackNightRate]);

  const handleQuickExtend = (addNights: number) => {
    if (!booking || booking.bookingMode === 'hourly') return;
    const baseCo = checkOut > checkIn ? checkOut : addDays(checkIn, 1);
    const nextCo = addDays(baseCo, addNights);
    setCheckOut(nextCo);
    setReason(`Gia hạn thêm +${addNights} đêm (đến ${formatDateVN(nextCo)})`);
  };

  const handleQuickEarlyCheckOut = (reduceNights: number) => {
    if (!booking || booking.bookingMode === 'hourly') return;
    const minCo = addDays(checkIn, 1);
    const candidateCo = addDays(checkOut, -reduceNights);
    const nextCo = candidateCo < minCo ? minCo : candidateCo;
    setCheckOut(nextCo);
    setReason(`Trả phòng sớm / rút ngắn lưu trú (Check-out mới: ${formatDateVN(nextCo)})`);
  };

  const handleApplyUniformRate = () => {
    const clean = Math.max(0, Math.round(uniformNightRate || 0));
    const next: Record<string, number> = {};
    for (const d of dateList) {
      next[d] = clean;
    }
    setCustomRatesMap(next);
  };

  // Conflict detection (Bookings + Maintenance blocks)
  const stayConflictInfo = useMemo(() => {
    if (!booking || !checkIn || !checkOut) return null;
    const isHourly = booking.bookingMode === 'hourly';
    if (!isHourly && checkOut <= checkIn) {
      return 'Ngày trả phòng phải sau ngày nhận phòng ít nhất 1 đêm.';
    }

    if (
      isRoomBlockedByMaintenance(
        booking.roomId,
        maintenances,
        checkIn,
        isHourly ? addDays(checkIn, 1) : checkOut
      )
    ) {
      return `Phòng P.${booking.roomNumber} đang có lịch bảo trì trong khoảng ngày đã chọn.`;
    }

    const candidate = {
      id: booking.id,
      bookingMode: booking.bookingMode,
      checkIn,
      checkOut: isHourly ? checkIn : checkOut,
      checkInTime: checkInTime || defaultCiTime,
      checkOutTime: checkOutTime || defaultCoTime,
      hourlyHours: isHourly ? hourlyHours : undefined,
    };

    const conflictBooking = allBookings.find(
      (b) =>
        b.id !== booking.id &&
        b.roomId === booking.roomId &&
        isBookingBlockingCalendar(b.status) &&
        doBookingIntervalsOverlap(
          b,
          candidate,
          defaultCiTime,
          defaultCoTime,
          hotelConfig.hourlyCleaningBufferMinutes ?? 5
        )
    );
    if (conflictBooking) {
      return `Trùng lịch phòng P.${booking.roomNumber} với đơn ${conflictBooking.bookingCode} — Khách: ${conflictBooking.primaryGuestName} (${formatDateVN(
        conflictBooking.checkIn
      )} → ${formatDateVN(conflictBooking.checkOut)}).`;
    }
    return null;
  }, [
    booking,
    checkIn,
    checkOut,
    checkInTime,
    checkOutTime,
    hourlyHours,
    maintenances,
    allBookings,
    defaultCiTime,
    defaultCoTime,
    hotelConfig.hourlyCleaningBufferMinutes,
  ]);

  // Compute preview dailyRates & roomTotal for all 4 pricing modes
  const pricingPreview = useMemo(() => {
    if (!booking) {
      return {
        nights: 0,
        dailyRates: [] as DailyRate[],
        newRoomTotal: 0,
        avgNightRate: 0,
        autoRoomTotal: 0,
        keepOldRoomTotal: 0,
      };
    }

    const originalRoomTotal = Math.max(0, Math.round(booking.grossRoomTotal || 0));
    if (booking.bookingMode === 'hourly') {
      const rate =
        pricingMode === 'custom_total_prorate'
          ? Math.max(0, Math.round(customTotalAmount || 0))
          : originalRoomTotal;
      return {
        nights: 0,
        dailyRates: [{ date: checkIn, rate }],
        newRoomTotal: rate,
        avgNightRate: rate,
        autoRoomTotal: originalRoomTotal,
        keepOldRoomTotal: originalRoomTotal,
      };
    }

    if (dateList.length === 0) {
      return {
        nights: 0,
        dailyRates: [] as DailyRate[],
        newRoomTotal: 0,
        avgNightRate: 0,
        autoRoomTotal: 0,
        keepOldRoomTotal: originalRoomTotal,
      };
    }

    const discount = Math.max(0, Math.round(booking.discountAmount || 0));
    const autoRates = buildDailyRates(
      checkIn,
      checkOut,
      fallbackNightRate,
      booking.dailyRates
    );
    const autoRoomTotal = Math.max(0, sumDailyRates(autoRates) - discount);

    let resolvedRates: DailyRate[] = autoRates;
    let newRoomTotal = autoRoomTotal;

    if (pricingMode === 'auto_per_night') {
      resolvedRates = autoRates;
      newRoomTotal = autoRoomTotal;
    } else if (pricingMode === 'keep_total_prorate') {
      resolvedRates = prorateTotalToDailyRates(dateList, originalRoomTotal);
      newRoomTotal = sumDailyRates(resolvedRates);
    } else if (pricingMode === 'custom_total_prorate') {
      const target = Math.max(0, Math.round(customTotalAmount || 0));
      resolvedRates = prorateTotalToDailyRates(dateList, target);
      newRoomTotal = sumDailyRates(resolvedRates);
    } else if (pricingMode === 'custom_per_night') {
      resolvedRates = dateList.map((d) => ({
        date: d,
        rate: Math.max(0, Math.round(customRatesMap[d] ?? fallbackNightRate)),
      }));
      newRoomTotal = sumDailyRates(resolvedRates);
    }

    const avgNightRate =
      dateList.length > 0 ? Math.round(newRoomTotal / dateList.length) : 0;

    return {
      nights: dateList.length,
      dailyRates: resolvedRates,
      newRoomTotal,
      avgNightRate,
      autoRoomTotal,
      keepOldRoomTotal: originalRoomTotal,
    };
  }, [
    booking,
    checkIn,
    checkOut,
    dateList,
    fallbackNightRate,
    pricingMode,
    customTotalAmount,
    customRatesMap,
  ]);

  // Financial reconciliation: New Room Total + Service Total = New Total Bill vs Guest Paid
  const financialRecon = useMemo(() => {
    if (!booking) {
      return {
        oldRoomTotal: 0,
        newRoomTotal: 0,
        serviceAndSurchargeTotal: 0,
        newTotalBill: 0,
        guestPaidSoFar: 0,
        otaCoveredAmount: 0,
        effectivePaidOrCovered: 0,
        balanceDueToCollect: 0,
        overpaidToRefund: 0,
      };
    }

    const oldRoomTotal = Math.max(0, Math.round(booking.grossRoomTotal || 0));
    const newRoomTotal = pricingPreview.newRoomTotal;
    const serviceAndSurchargeTotal =
      Math.max(0, Math.round(booking.serviceTotal || 0)) +
      Math.max(0, Math.round(booking.hourlySurcharge || 0)) +
      Math.max(0, Math.round(booking.transferredBalance || 0)) -
      Math.max(0, Math.round(booking.balanceTransferredOut || 0));
    const newTotalBill = Math.max(0, newRoomTotal + serviceAndSurchargeTotal);

    const txForBooking = bookingTransactions.filter((t) => t.bookingId === booking.id);
    const guestPaidSoFar = getBookingFinancialSummary(
      booking,
      txForBooking
    ).guestPaidAtHotel;

    // If booking is OTA Collect where OTA pays room & guest only pays services at desk
    // AND guest has not paid the room at desk, keep reconciliation accurate
    const isOtaCollect = isBookingOtaCollect(booking);
    const otaCoveredAmount =
      isOtaCollect && guestPaidSoFar < oldRoomTotal ? newRoomTotal : 0;
    const effectivePaidOrCovered = guestPaidSoFar + otaCoveredAmount;

    const diff = newTotalBill - effectivePaidOrCovered;
    const balanceDueToCollect = diff > 0 ? diff : 0;
    const overpaidToRefund =
      diff < 0 ? Math.min(guestPaidSoFar, Math.abs(diff)) : 0;

    return {
      oldRoomTotal,
      newRoomTotal,
      serviceAndSurchargeTotal: Math.max(0, serviceAndSurchargeTotal),
      newTotalBill,
      guestPaidSoFar,
      otaCoveredAmount,
      effectivePaidOrCovered,
      balanceDueToCollect,
      overpaidToRefund,
    };
  }, [booking, pricingPreview.newRoomTotal, bookingTransactions]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking || stayConflictInfo) return;
    await onSave({
      booking,
      checkIn,
      checkOut: booking.bookingMode === 'hourly' ? checkIn : checkOut,
      checkInTime: checkInTime || defaultCiTime,
      checkOutTime: checkOutTime || defaultCoTime,
      hourlyHours: booking.bookingMode === 'hourly' ? hourlyHours : undefined,
      pricingMode,
      pricingModeLabel: STAY_PRICING_MODE_LABELS[pricingMode],
      dailyRates: pricingPreview.dailyRates,
      newRoomTotal: pricingPreview.newRoomTotal,
      autoRefundOverpaid:
        financialRecon.overpaidToRefund > 0 && autoRefundOverpaid,
      overpaidRefundAmount:
        financialRecon.overpaidToRefund > 0 && autoRefundOverpaid
          ? financialRecon.overpaidToRefund
          : 0,
      refundMethod,
      reason: reason.trim() || undefined,
    });
  };

  const nightsDelta = booking
    ? pricingPreview.nights - (booking.nights || 0)
    : 0;

  return (
    <AppModal
      open={Boolean(booking)}
      title={
        booking
          ? `Chỉnh sửa Ngày, Giờ & Giá lưu trú — P.${booking.roomNumber}`
          : 'Chỉnh sửa Ngày, Giờ & Giá lưu trú'
      }
      description={
        booking
          ? `Đơn ${booking.bookingCode} · Khách: ${booking.primaryGuestName} · Hiện tại: ${booking.nights} đêm (${formatCurrency(
              booking.grossRoomTotal
            )})`
          : undefined
      }
      onClose={onClose}
      onSubmit={handleSubmit}
      submitLabel="Lưu lịch & Cập nhật giá"
      saving={saving}
      submitDisabled={Boolean(stayConflictInfo)}
      maxWidthClass="max-w-2xl"
      testId="stay-datetime-form-modal"
    >
      {booking && (
        <div className="space-y-4">
          {/* 1. QUICK EXTEND / EARLY CHECK-OUT CHIPS */}
          {booking.bookingMode !== 'hourly' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#57534E]">
                  Gia hạn nhanh / Trả phòng sớm 1 chạm
                </span>
                {nightsDelta !== 0 && (
                  <span
                    data-testid="stay-nights-delta-badge"
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold font-mono-num ${
                      nightsDelta > 0
                        ? 'bg-[#E8F3EC] text-[#0F5132]'
                        : 'bg-[#FFFBEB] text-[#B45309]'
                    }`}
                  >
                    {nightsDelta > 0 ? `+${nightsDelta} đêm` : `${nightsDelta} đêm`} (
                    {booking.nights} → {pricingPreview.nights} đêm)
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {([1, 2, 7, 30] as const).map((n) => (
                  <button
                    key={`ext_${n}`}
                    type="button"
                    data-testid={`quick-extend-${n}`}
                    onClick={() => handleQuickExtend(n)}
                    className="min-h-[38px] px-2 rounded-xl border border-[#0F5132]/30 bg-[#E8F3EC] hover:bg-[#0F5132] hover:text-white text-[#0F5132] font-mono-num text-[12px] font-semibold transition-colors"
                  >
                    +{n} đêm
                  </button>
                ))}
                {([1, 2] as const).map((n) => (
                  <button
                    key={`early_${n}`}
                    type="button"
                    data-testid={`quick-early-checkout-${n}`}
                    onClick={() => handleQuickEarlyCheckOut(n)}
                    className="min-h-[38px] px-2 rounded-xl border border-[#D97706]/35 bg-[#FFFBEB] hover:bg-[#D97706] hover:text-white text-[#B45309] font-mono-num text-[12px] font-semibold transition-colors"
                  >
                    -{n} đêm
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 2. CHECK-IN & CHECK-OUT DATE/TIME PICKERS */}
          <div className="p-3.5 rounded-2xl bg-[#FAF9F6] border border-[#E7E3DA] space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                  Ngày nhận phòng (Check-in)
                </label>
                <div data-testid="stay-modal-checkin-date">
                  <DateInputVN
                    value={checkIn}
                    onChange={(v) => {
                      setCheckIn(v);
                      if (booking.bookingMode !== 'hourly' && v >= checkOut) {
                        setCheckOut(addDays(v, 1));
                      }
                    }}
                  />
                </div>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                  Giờ nhận phòng
                </label>
                <input
                  type="time"
                  data-testid="stay-modal-checkin-time"
                  value={checkInTime}
                  onChange={(e) => setCheckInTime(e.target.value)}
                  className={`${APP_INPUT_CLASS} font-mono-num`}
                />
              </div>
            </div>

            {booking.bookingMode === 'hourly' ? (
              <div>
                <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                  Số giờ lưu trú
                </label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={hourlyHours}
                  onChange={(e) =>
                    setHourlyHours(Math.max(1, Number(e.target.value) || 1))
                  }
                  className={`${APP_INPUT_CLASS} font-mono-num`}
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                    Ngày trả phòng (Check-out)
                  </label>
                  <div data-testid="stay-modal-checkout-date">
                    <DateInputVN
                      value={checkOut}
                      min={addDays(checkIn, 1)}
                      onChange={setCheckOut}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                    Giờ trả phòng
                  </label>
                  <input
                    type="time"
                    data-testid="stay-modal-checkout-time"
                    value={checkOutTime}
                    onChange={(e) => setCheckOutTime(e.target.value)}
                    className={`${APP_INPUT_CLASS} font-mono-num`}
                  />
                </div>
              </div>
            )}
          </div>

          {/* CONFLICT ALERT */}
          {stayConflictInfo && (
            <div
              data-testid="stay-conflict-alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-[12px] font-medium leading-relaxed"
            >
              {stayConflictInfo}
            </div>
          )}

          {/* 3. FOUR BIDIRECTIONAL PRICING MODES (Requirement 1) */}
          {booking.bookingMode !== 'hourly' && dateList.length > 0 && (
            <div className="space-y-2.5" data-testid="stay-pricing-modes-section">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#57534E] inline-flex items-center gap-1.5">
                  <Calculator className="w-3.5 h-3.5 text-[#0F5132]" />
                  <span>Chế độ tính giá phòng ({pricingPreview.nights} đêm)</span>
                </span>
                <span className="text-[11px] font-mono-num text-[#8A847C]">
                  Giá cũ: {formatCurrency(booking.grossRoomTotal)} ({booking.nights} đêm)
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2">
                {/* Mode 1: auto_per_night */}
                <label
                  data-testid="pricing-mode-auto_per_night"
                  onClick={() => setPricingMode('auto_per_night')}
                  className={`p-3 rounded-xl border cursor-pointer transition-colors flex items-start gap-2.5 ${
                    pricingMode === 'auto_per_night'
                      ? 'border-[#0F5132] bg-[#E8F3EC]/50'
                      : 'border-[#E7E3DA] bg-white hover:bg-[#FAF9F6]'
                  }`}
                >
                  <input
                    type="radio"
                    name="stayPricingMode"
                    checked={pricingMode === 'auto_per_night'}
                    onChange={() => setPricingMode('auto_per_night')}
                    className="mt-1 accent-[#0F5132]"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#1C1B18]">
                        1. Tự động cộng / trừ theo đơn giá đêm
                      </span>
                      <span className="font-mono-num text-[13px] font-bold text-[#0F5132]">
                        {formatCurrency(pricingPreview.autoRoomTotal)}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#57534E] mt-0.5 leading-snug">
                      Tăng đêm giữ nguyên giá các đêm cũ và cộng thêm đêm mới theo đơn giá hiện hành (
                      {formatCurrency(fallbackNightRate)}/đêm); giảm đêm tự động trừ tiền các đêm đã cắt.
                    </p>
                  </div>
                </label>

                {/* Mode 2: keep_total_prorate */}
                <label
                  data-testid="pricing-mode-keep_total_prorate"
                  onClick={() => setPricingMode('keep_total_prorate')}
                  className={`p-3 rounded-xl border cursor-pointer transition-colors flex items-start gap-2.5 ${
                    pricingMode === 'keep_total_prorate'
                      ? 'border-[#0F5132] bg-[#E8F3EC]/50'
                      : 'border-[#E7E3DA] bg-white hover:bg-[#FAF9F6]'
                  }`}
                >
                  <input
                    type="radio"
                    name="stayPricingMode"
                    checked={pricingMode === 'keep_total_prorate'}
                    onChange={() => setPricingMode('keep_total_prorate')}
                    className="mt-1 accent-[#0F5132]"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#1C1B18]">
                        2. Giữ nguyên Tổng tiền phòng cũ &amp; Phân bổ đều ({pricingPreview.nights} đêm)
                      </span>
                      <span className="font-mono-num text-[13px] font-bold text-[#0F5132]">
                        {formatCurrency(pricingPreview.keepOldRoomTotal)}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#57534E] mt-0.5 leading-snug">
                      Giữ chính xác tổng tiền phòng ban đầu{' '}
                      <strong className="font-mono-num text-[#1C1B18]">
                        {formatCurrency(pricingPreview.keepOldRoomTotal)}
                      </strong>{' '}
                      bất kể tăng hay giảm ngày; tự động chia đều ~
                      <strong className="font-mono-num text-[#0F5132]">
                        {formatCurrency(
                          Math.floor(
                            pricingPreview.keepOldRoomTotal /
                              Math.max(1, pricingPreview.nights)
                          )
                        )}
                        /đêm
                      </strong>{' '}
                      (dồn số lẻ vào đêm cuối, lệch P&amp;L = 0đ).
                    </p>
                  </div>
                </label>

                {/* Mode 3: custom_total_prorate */}
                <div
                  data-testid="pricing-mode-custom_total_prorate"
                  onClick={() => setPricingMode('custom_total_prorate')}
                  className={`p-3 rounded-xl border cursor-pointer transition-colors space-y-2.5 ${
                    pricingMode === 'custom_total_prorate'
                      ? 'border-[#0F5132] bg-[#E8F3EC]/50'
                      : 'border-[#E7E3DA] bg-white hover:bg-[#FAF9F6]'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="stayPricingMode"
                      checked={pricingMode === 'custom_total_prorate'}
                      onChange={() => setPricingMode('custom_total_prorate')}
                      className="mt-1 accent-[#0F5132]"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#1C1B18]">
                          3. Nhập Tổng tiền phòng thỏa thuận mới &amp; Phân bổ đều
                        </span>
                        {pricingMode === 'custom_total_prorate' && (
                          <span className="font-mono-num text-[13px] font-bold text-[#0F5132]">
                            {formatCurrency(customTotalAmount)}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#57534E] mt-0.5 leading-snug">
                        Nhập tổng tiền phòng trọn gói mới theo thỏa thuận với khách, hệ thống tự chia đều cho{' '}
                        {pricingPreview.nights} đêm.
                      </p>
                    </div>
                  </div>

                  {pricingMode === 'custom_total_prorate' && (
                    <div
                      className="pl-6 space-y-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div>
                        <label className="block text-[11px] font-semibold text-[#57534E] mb-1">
                          Tổng tiền phòng thỏa thuận mới (VNĐ)
                        </label>
                        <CurrencyInput
                          value={customTotalAmount}
                          onChange={setCustomTotalAmount}
                          testId="custom-total-prorate-input"
                        />
                      </div>
                      <div
                        data-testid="custom-total-prorate-preview"
                        className="p-2.5 rounded-lg bg-white border border-[#0F5132]/25 text-[12px] text-[#1C1B18] font-mono-num"
                      >
                        Đơn giá bình quân mới:{' '}
                        <strong className="text-[#0F5132]">
                          {formatCurrency(
                            Math.floor(
                              customTotalAmount / Math.max(1, pricingPreview.nights)
                            )
                          )}{' '}
                          /đêm
                        </strong>{' '}
                        × <strong>{pricingPreview.nights} đêm</strong> ={' '}
                        <strong className="text-[#0F5132]">
                          {formatCurrency(pricingPreview.newRoomTotal)}
                        </strong>
                      </div>
                    </div>
                  )}
                </div>

                {/* Mode 4: custom_per_night */}
                <div
                  data-testid="pricing-mode-custom_per_night"
                  onClick={() => setPricingMode('custom_per_night')}
                  className={`p-3 rounded-xl border cursor-pointer transition-colors space-y-2.5 ${
                    pricingMode === 'custom_per_night'
                      ? 'border-[#0F5132] bg-[#E8F3EC]/50'
                      : 'border-[#E7E3DA] bg-white hover:bg-[#FAF9F6]'
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="stayPricingMode"
                      checked={pricingMode === 'custom_per_night'}
                      onChange={() => setPricingMode('custom_per_night')}
                      className="mt-1 accent-[#0F5132]"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-[#1C1B18]">
                          4. Chỉnh sửa chi tiết đơn giá từng đêm
                        </span>
                        {pricingMode === 'custom_per_night' && (
                          <span className="font-mono-num text-[13px] font-bold text-[#0F5132]">
                            {formatCurrency(pricingPreview.newRoomTotal)}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#57534E] mt-0.5 leading-snug">
                        Tùy chỉnh đơn giá riêng cho từng ngày cụ thể (cuối tuần, giảm giá đêm trả sớm/nhận sớm...).
                      </p>
                    </div>
                  </div>

                  {pricingMode === 'custom_per_night' && (
                    <div
                      className="pl-6 space-y-2.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {/* Apply 1 uniform price to all nights */}
                      <div className="p-2.5 rounded-xl bg-white border border-[#E7E3DA] flex flex-col sm:flex-row sm:items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <CurrencyInput
                            value={uniformNightRate}
                            onChange={setUniformNightRate}
                            testId="uniform-night-rate-input"
                          />
                        </div>
                        <button
                          type="button"
                          data-testid="apply-uniform-night-rate-btn"
                          onClick={handleApplyUniformRate}
                          className="min-h-[40px] px-3 rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Áp dụng 1 giá chung cho tất cả các đêm</span>
                        </button>
                      </div>

                      {/* Per-night rate rows */}
                      <div
                        data-testid="custom-per-night-list"
                        className="max-h-52 overflow-y-auto pr-1 space-y-1.5"
                      >
                        {dateList.map((d, idx) => (
                          <div
                            key={d}
                            className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white border border-[#E7E3DA]"
                          >
                            <span className="text-[12px] font-mono-num text-[#1C1B18] font-medium">
                              Đêm {idx + 1} · {formatShortDate(d)} ({formatDateVN(d)})
                            </span>
                            <div className="w-44 shrink-0">
                              <CurrencyInput
                                value={customRatesMap[d] ?? fallbackNightRate}
                                onChange={(val) =>
                                  setCustomRatesMap((prev) => ({
                                    ...prev,
                                    [d]: val,
                                  }))
                                }
                                testId={`custom-night-rate-${d}`}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 4. REAL-TIME FINANCIAL RECONCILIATION & DIFFERENCE HANDLING (Requirement 2) */}
          <div
            data-testid="stay-financial-reconciliation"
            className="p-3.5 rounded-2xl bg-[#FAF9F6] border border-[#E7E3DA] space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#57534E] inline-flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-[#0F5132]" />
                <span>Đối chiếu tài chính &amp; Chênh lệch</span>
              </span>
              <span className="text-[11px] font-mono-num text-[#8A847C]">
                {booking.bookingMode === 'hourly'
                  ? `${hourlyHours} giờ`
                  : `${pricingPreview.nights} đêm`}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
              <div className="p-2.5 rounded-xl bg-white border border-[#E7E3DA]">
                <div className="text-[11px] text-[#8A847C]">Tổng tiền phòng mới</div>
                <div
                  data-testid="recon-new-room-total"
                  className="font-mono-num font-bold text-[14px] text-[#1C1B18] mt-0.5"
                >
                  {formatCurrency(financialRecon.newRoomTotal)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-[#E7E3DA]">
                <div className="text-[11px] text-[#8A847C]">Tiền dịch vụ &amp; phụ thu</div>
                <div
                  data-testid="recon-service-total"
                  className="font-mono-num font-semibold text-[14px] text-[#57534E] mt-0.5"
                >
                  {formatCurrency(financialRecon.serviceAndSurchargeTotal)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-[#E7E3DA]">
                <div className="text-[11px] text-[#8A847C]">Tổng hóa đơn mới</div>
                <div
                  data-testid="recon-new-bill-total"
                  className="font-mono-num font-bold text-[14px] text-[#0F5132] mt-0.5"
                >
                  {formatCurrency(financialRecon.newTotalBill)}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-white border border-[#E7E3DA]">
                <div className="text-[11px] text-[#8A847C]">Khách đã thanh toán</div>
                <div
                  data-testid="recon-guest-paid"
                  className="font-mono-num font-bold text-[14px] text-[#0F5132] mt-0.5"
                >
                  {formatCurrency(financialRecon.guestPaidSoFar)}
                </div>
              </div>
            </div>

            {/* Difference Alert: Collect More vs Refund Overpaid vs Balanced */}
            {financialRecon.balanceDueToCollect > 0 ? (
              <div
                data-testid="recon-balance-due"
                className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-between gap-2 text-[13px]"
              >
                <span className="font-semibold text-[#92400E]">
                  Còn thiếu cần thu thêm:
                </span>
                <span className="font-mono-num font-bold text-[15px] text-[#B45309]">
                  {formatCurrency(financialRecon.balanceDueToCollect)}
                </span>
              </div>
            ) : financialRecon.overpaidToRefund > 0 ? (
              <div
                data-testid="recon-overpaid-alert"
                className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#991B1B]">
                    Khách thanh toán dư (Cần hoàn tiền thừa):
                  </span>
                  <span className="font-mono-num font-bold text-[15px] text-[#B91C1C]">
                    {formatCurrency(financialRecon.overpaidToRefund)}
                  </span>
                </div>
                <div className="pt-2 border-t border-[#FECACA]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-[12px] font-medium text-[#7F1D1D] cursor-pointer">
                    <input
                      type="checkbox"
                      data-testid="auto-refund-overpaid-checkbox"
                      checked={autoRefundOverpaid}
                      onChange={(e) => setAutoRefundOverpaid(e.target.checked)}
                      className="w-4 h-4 accent-[#0F5132] rounded"
                    />
                    <span>Tự động tạo phiếu chi hoàn tiền thừa sau khi lưu</span>
                  </label>
                  {autoRefundOverpaid && (
                    <select
                      data-testid="auto-refund-method-select"
                      value={refundMethod}
                      onChange={(e) =>
                        setRefundMethod(e.target.value as PaymentMethod)
                      }
                      className="min-h-[36px] px-2.5 rounded-lg border border-[#FECACA] bg-white text-[13px] text-[#1C1B18] font-medium"
                    >
                      <option value="cash">Hoàn Tiền mặt</option>
                      <option value="bank_transfer">Hoàn Chuyển khoản / VietQR</option>
                    </select>
                  )}
                </div>
              </div>
            ) : (
              <div
                data-testid="recon-balanced"
                className="p-2.5 rounded-xl bg-[#E8F3EC] border border-[#0F5132]/20 flex items-center justify-between gap-2 text-[12px] text-[#0F5132] font-semibold"
              >
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Đã cân bằng (Không phát sinh chênh lệch cần thu/hoàn)</span>
                </span>
                <span className="font-mono-num">0đ</span>
              </div>
            )}
          </div>

          {/* 5. REASON / NOTE */}
          <div>
            <label className="block text-[12px] font-medium text-[#57534E] mb-1">
              Ghi chú điều chỉnh lịch &amp; giá (lưu vào Nhật ký Lịch sử)
            </label>
            <input
              type="text"
              data-testid="stay-modal-reason-input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="VD: Khách gia hạn thêm 2 đêm / Trả phòng sớm hoàn tiền thừa..."
              className={APP_INPUT_CLASS}
            />
          </div>
        </div>
      )}
    </AppModal>
  );
};
