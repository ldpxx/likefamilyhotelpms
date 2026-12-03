import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { CheckSquare, ChevronDown, ChevronUp, Download, Printer, SlidersHorizontal, Square, X } from 'lucide-react';
import { usePms } from '../context/PmsContext';
import type { Booking, FormTemplate, FormTemplateType, Transaction } from '../types/pms';
import {
  formatCurrency,
  formatDateVN,
  getBookingFinancialSummary,
  getPaymentMethodLabel,
  todayISO,
} from '../lib/utils';
import { buildVietQrUrl } from '../lib/vietqr';

/** Shared hotel Wi-Fi display string (no per-floor auto generation). */
export function resolveWifiText(cfg: {
  wifiDisplayText?: string;
  wifiSsid?: string;
  wifiPassword?: string;
}): string {
  const direct = (cfg.wifiDisplayText || '').trim();
  if (direct) return direct;
  const ssid = (cfg.wifiSsid || '').trim();
  const pass = (cfg.wifiPassword || '').trim();
  return [ssid, pass].filter(Boolean).join(' / ');
}

interface PrintableFormModalProps {
  booking: Booking;
  initialType: FormTemplateType;
  onClose: () => void;
}

export const FormPaperPreview: React.FC<{
  template: FormTemplate;
  booking: Booking;
  selectedBookings?: Booking[];
  transactions?: Transaction[];
  groupCode?: string | null;
  groupName?: string | null;
  scopeMode?: 'all' | 'custom';
  showPaymentHistory?: boolean;
  showDepositHold?: boolean;
  showDailyRatesOverride?: boolean;
  hotelName: string;
  hotelAddress: string;
  hotelPhone: string;
  hotelLogoBase64?: string | null;
  wifiText?: string;
  vietQrUrl: string | null;
  staffName: string;
}> = ({
  template,
  booking,
  selectedBookings,
  transactions = [],
  groupCode,
  groupName,
  scopeMode = 'all',
  showPaymentHistory = true,
  showDepositHold = true,
  showDailyRatesOverride,
  hotelName,
  hotelAddress,
  hotelPhone,
  hotelLogoBase64,
  wifiText,
  vietQrUrl,
  staffName,
}) => {
  const vf = template.visibleFields || {};
  const bookingsList = useMemo(() => {
    const raw = selectedBookings && selectedBookings.length > 0 ? selectedBookings : [booking];
    return [...raw].sort((a, b) =>
      a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true })
    );
  }, [selectedBookings, booking]);

  const isMultiRoom = bookingsList.length > 1;
  const showRoom = vf.showRoomNumber === true || isMultiRoom;
  const stripRoomPrefix = (text: string) =>
    showRoom ? text : text.replace(/\s*\bP\.?\s?\d{3}\b/gi, '').replace(/\s{2,}/g, ' ').trim();
  const showVi = template.language === 'vi' || template.language === 'bilingual';
  const showEn = template.language === 'en' || template.language === 'bilingual';
  const shouldShowLogo = template.showLogo ?? true;
  const resolvedLogo = shouldShowLogo
    ? hotelLogoBase64 || template.logoBase64 || null
    : null;

  const displayCode =
    isMultiRoom && (groupCode || booking.bookingCode)
      ? groupCode || booking.bookingCode.replace(/-\d+$/, '')
      : booking.bookingCode;

  const minCheckIn = useMemo(
    () => bookingsList.reduce((min, b) => (b.checkIn < min ? b.checkIn : min), bookingsList[0].checkIn),
    [bookingsList]
  );
  const maxCheckOut = useMemo(
    () => bookingsList.reduce((max, b) => (b.checkOut > max ? b.checkOut : max), bookingsList[0].checkOut),
    [bookingsList]
  );

  const totalAdults = useMemo(
    () => bookingsList.reduce((s, b) => s + (b.adultsCount ?? b.occupantCount ?? 1), 0),
    [bookingsList]
  );
  const totalChildren = useMemo(
    () => bookingsList.reduce((s, b) => s + (b.childrenCount ?? 0), 0),
    [bookingsList]
  );

  const selectedIdSet = useMemo(() => new Set(bookingsList.map((b) => b.id)), [bookingsList]);

  // Financial aggregation across selectedBookings
  const financials = useMemo(() => {
    let grandTotal = 0;
    let totalPaid = 0;
    let totalOtaDebt = 0;

    const txByBooking = new Map<string, Transaction[]>();
    for (const t of transactions) {
      if (t.status !== 'active' || !t.bookingId) continue;
      const arr = txByBooking.get(t.bookingId) || [];
      arr.push(t);
      txByBooking.set(t.bookingId, arr);
    }

    for (const b of bookingsList) {
      const bTotal =
        (b.grossRoomTotal || 0) + (b.serviceTotal || 0) + (b.hourlySurcharge || 0);
      grandTotal += bTotal;

      const bTx = txByBooking.get(b.id) || [];
      if (bTx.length > 0) {
        let paid = 0;
        for (const t of bTx) {
          if (t.method === 'ota_debt') continue;
          if (
            t.type === 'deposit' ||
            t.type === 'payment' ||
            t.type === 'reclassification_in' ||
            t.type === 'internal_transfer_in'
          ) {
            paid += t.amount || 0;
          } else if (
            t.type === 'refund' ||
            t.type === 'reclassification_out' ||
            t.type === 'internal_transfer_out'
          ) {
            paid -= t.amount || 0;
          }
        }
        totalPaid += Math.max(0, paid);
      } else {
        totalPaid += (b.depositPaid || 0) + (b.guestPaid || 0);
      }

      const fin = getBookingFinancialSummary(b);
      totalOtaDebt += fin.otaPendingDebt || 0;
    }

    // Group-level unattributed payments (if any transaction has groupId but no bookingId)
    let groupSharedPaid = 0;
    if (booking.groupId) {
      for (const t of transactions) {
        if (
          t.status === 'active' &&
          t.groupId === booking.groupId &&
          !t.bookingId &&
          t.method !== 'ota_debt'
        ) {
          if (t.direction === 'in') groupSharedPaid += t.amount || 0;
          else if (t.direction === 'out') groupSharedPaid -= t.amount || 0;
        }
      }
    }
    if (scopeMode === 'all' && groupSharedPaid > 0) {
      totalPaid += groupSharedPaid;
    }

    const balance = Math.max(0, grandTotal - totalPaid - totalOtaDebt);
    return { grandTotal, totalPaid, totalOtaDebt, groupSharedPaid, balance };
  }, [bookingsList, transactions, booking.groupId, scopeMode]);

  const relevantTransactions = useMemo(() => {
    return transactions
      .filter(
        (t) =>
          t.status === 'active' &&
          t.method !== 'ota_debt' &&
          t.type !== 'internal_transfer_in' &&
          t.type !== 'internal_transfer_out' &&
          ((t.bookingId && selectedIdSet.has(t.bookingId)) ||
            (scopeMode === 'all' && booking.groupId && t.groupId === booking.groupId && !t.bookingId))
      )
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }, [transactions, selectedIdSet, scopeMode, booking.groupId]);

  const allOccupants = useMemo(() => {
    const list: Array<{ key: string; roomNumber: string; fullName: string; idNumber?: string; nationality?: string }> = [];
    for (const b of bookingsList) {
      for (const o of b.occupants || []) {
        list.push({
          key: `${b.id}_${o.occupantId}`,
          roomNumber: b.roomNumber,
          fullName: o.fullName,
          idNumber: o.idNumber,
          nationality: o.nationality,
        });
      }
    }
    return list;
  }, [bookingsList]);

  const effectiveDailyRates = showDailyRatesOverride ?? Boolean(vf.dailyRates);

  return (
    <div className="bg-white text-[#1C1B18] p-3 sm:p-8 border border-[#E5E2DC] rounded-xl w-full max-w-[740px] mx-auto space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E2DC]">
        <div className="flex items-center gap-3 min-w-0">
          {resolvedLogo && (
            <img
              src={resolvedLogo}
              alt="Logo khách sạn"
              data-testid="form-paper-logo"
              className="w-12 h-12 sm:w-14 sm:h-14 object-contain rounded-lg border border-[#E5E2DC] p-1 bg-white shrink-0"
            />
          )}
          <div>
            <div className="text-[16px] font-semibold text-[#1B5E4B]">
              {template.hotelNameOverride || hotelName}
            </div>
            <div className="text-[12px] text-[#57534E]">
              {template.hotelAddressOverride || hotelAddress}
            </div>
            <div className="text-[12px] text-[#57534E] font-mono-num">
              Tel: {template.hotelPhoneOverride || hotelPhone}
            </div>
          </div>
        </div>
        <div className="text-right">
          {showVi && (
            <div className="text-[15px] font-semibold text-[#1C1B18]">{template.headerTitleVi}</div>
          )}
          {showEn && (
            <div className="text-[12px] text-[#57534E] font-medium">{template.headerTitleEn}</div>
          )}
          {vf.bookingCode !== false && (
            <div
              data-testid="form-paper-booking-code"
              className="mt-1 text-[12px] font-mono-num text-[#1B5E4B] font-semibold"
            >
              #{displayCode}
            </div>
          )}
        </div>
      </div>

      {/* Guest & Stay Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px]">
        <div className="space-y-1">
          <div>
            <span className="text-[#57534E]">
              {showVi ? 'Khách hàng' : ''}
              {showVi && showEn ? ' / ' : ''}
              {showEn ? 'Guest' : ''}:
            </span>{' '}
            <strong className="font-semibold">{booking.primaryGuestName}</strong>
          </div>
          {vf.guestPhone !== false && (
            <div>
              <span className="text-[#57534E]">SĐT / Phone:</span>{' '}
              <span className="font-mono-num">{booking.primaryGuestPhone || '—'}</span>
            </div>
          )}
          {vf.guestIdNumber && (
            <div>
              <span className="text-[#57534E]">CCCD / Passport:</span>{' '}
              <span className="font-mono-num">{booking.primaryGuestIdNumber || '—'}</span>
            </div>
          )}
          {(groupName || booking.groupName) && (
            <div>
              <span className="text-[#57534E]">Đoàn / Group:</span>{' '}
              {groupName || booking.groupName}
            </div>
          )}
          <div>
            <span className="text-[#57534E]">Số lượng khách:</span>{' '}
            <span className="font-mono-num">
              {totalAdults} người lớn{totalChildren > 0 ? `, ${totalChildren} trẻ em` : ''}
            </span>
          </div>
        </div>

        <div className="space-y-1 sm:text-right">
          {(showRoom || vf.roomType !== false) && (
            <div data-testid="form-paper-room-line">
              <span className="text-[#57534E]">
                {showRoom ? 'Phòng / Room:' : 'Hạng phòng / Room type:'}
              </span>{' '}
              {isMultiRoom ? (
                <strong className="font-mono-num">
                  {bookingsList.length} phòng ({bookingsList.map((b) => `P.${b.roomNumber}`).join(', ')})
                </strong>
              ) : (
                <>
                  {showRoom && (
                    <strong className="font-mono-num">P.{bookingsList[0].roomNumber}</strong>
                  )}
                  {vf.roomType !== false &&
                    (showRoom
                      ? ` (${bookingsList[0].roomTypeName})`
                      : bookingsList[0].roomTypeName)}
                </>
              )}
            </div>
          )}
          <div>
            <span className="text-[#57534E]">Check-in:</span>{' '}
            <span className="font-mono-num font-medium">
              {formatDateVN(minCheckIn)}
              {!isMultiRoom && bookingsList[0].checkInTime ? ` ${bookingsList[0].checkInTime}` : ''}
            </span>
          </div>
          <div>
            <span className="text-[#57534E]">Check-out:</span>{' '}
            <span className="font-mono-num font-medium">
              {formatDateVN(maxCheckOut)}
              {!isMultiRoom && bookingsList[0].checkOutTime ? ` ${bookingsList[0].checkOutTime}` : ''}
              {!isMultiRoom ? ` (${bookingsList[0].nights} đêm)` : ''}
            </span>
          </div>
          {vf.wifiInfo && wifiText && (
            <div data-testid="form-paper-wifi">
              <span className="text-[#57534E]">Wi-Fi:</span>{' '}
              <span className="font-mono-num">{wifiText}</span>
            </div>
          )}
        </div>
      </div>

      {/* Occupants List */}
      {vf.occupantList && allOccupants.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-[#57534E]">
            Danh sách khách lưu trú / Registered Guests ({allOccupants.length})
          </div>
          <table className="w-full text-[12px] border border-[#E5E2DC]">
            <thead className="bg-[#FAF9F6] text-[#57534E]">
              <tr>
                {isMultiRoom && <th className="text-left px-3 py-1.5 font-medium">Phòng</th>}
                <th className="text-left px-3 py-1.5 font-medium">Họ tên / Name</th>
                <th className="text-left px-3 py-1.5 font-medium">Giấy tờ / ID</th>
                <th className="text-left px-3 py-1.5 font-medium">Quốc tịch</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E2DC]">
              {allOccupants.map((o) => (
                <tr key={o.key}>
                  {isMultiRoom && (
                    <td className="px-3 py-1.5 font-mono-num font-medium">P.{o.roomNumber}</td>
                  )}
                  <td className="px-3 py-1.5 font-medium">{o.fullName}</td>
                  <td className="px-3 py-1.5 font-mono-num">{o.idNumber || '—'}</td>
                  <td className="px-3 py-1.5">{o.nationality || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Daily Rates & Financial Breakdown (Per-Room Grouped) */}
      {(vf.dailyRates || vf.serviceBreakdown || vf.balanceDue !== false) && (
        <div className="border border-[#E5E2DC] rounded-lg overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead className="bg-[#FAF9F6] border-b border-[#E5E2DC] text-[#57534E]">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Phòng / Room</th>
                <th className="text-left px-3 py-2 font-medium">Mô tả / Description</th>
                <th className="text-right px-3 py-2 font-medium">Thành tiền / Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1EFEA]">
              {bookingsList.map((sb) => {
                const roomLabel = showRoom
                  ? `${sb.roomTypeName} (${sb.roomNumber})`
                  : sb.roomTypeName;
                const activeServices = (sb.services || []).filter((s) => s.status !== 'voided');

                return (
                  <React.Fragment key={sb.id}>
                    {sb.bookingMode === 'hourly' ? (
                      <tr>
                        <td className="px-3 py-1.5 font-medium text-[#1C1B18]">{roomLabel}</td>
                        <td className="px-3 py-1.5" data-testid="form-paper-room-charge-line">
                          Tiền phòng theo giờ ({formatDateVN(sb.checkIn)} • {sb.hourlyHours || 1} giờ)
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono-num">
                          {formatCurrency(sb.grossRoomTotal)}
                        </td>
                      </tr>
                    ) : effectiveDailyRates ? (
                      (sb.dailyRates || []).map((d, idx) => (
                        <tr key={`${sb.id}_${d.date}`}>
                          <td className="px-3 py-1.5 font-medium text-[#1C1B18]">
                            {idx === 0 ? roomLabel : ''}
                          </td>
                          <td className="px-3 py-1.5">Đêm {formatDateVN(d.date)}</td>
                          <td className="px-3 py-1.5 text-right font-mono-num">
                            {formatCurrency(d.rate)}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td className="px-3 py-1.5 font-medium text-[#1C1B18]">{roomLabel}</td>
                        <td className="px-3 py-1.5" data-testid="form-paper-room-charge-line">
                          {formatDateVN(sb.checkIn).slice(0, 5)} {sb.checkInTime || '14:00'} –{' '}
                          {formatDateVN(sb.checkOut).slice(0, 5)} {sb.checkOutTime || '12:00'} (
                          {sb.nights} đêm)
                        </td>
                        <td className="px-3 py-1.5 text-right font-mono-num">
                          {formatCurrency(sb.grossRoomTotal)}
                        </td>
                      </tr>
                    )}

                    {vf.serviceBreakdown &&
                      activeServices.map((s) => (
                        <tr key={`${sb.id}_${s.id}`} className="bg-[#FAF9F6]/50">
                          <td className="px-3 py-1 text-[11px] text-[#8A847C]">
                            {isMultiRoom ? `P.${sb.roomNumber}` : ''}
                          </td>
                          <td className="px-3 py-1 text-[#57534E]">
                            {stripRoomPrefix(s.name)} ({s.quantity})
                          </td>
                          <td className="px-3 py-1 text-right font-mono-num text-[#57534E]">
                            {formatCurrency(s.total)}
                          </td>
                        </tr>
                      ))}

                    {vf.hourlySurcharge && (sb.hourlySurcharge || 0) > 0 && (
                      <tr className="bg-[#FAF9F6]/50">
                        <td className="px-3 py-1 text-[11px] text-[#8A847C]">
                          {isMultiRoom ? `P.${sb.roomNumber}` : ''}
                        </td>
                        <td className="px-3 py-1 text-[#57534E]">
                          Phụ thu giờ ({sb.hourlySurchargeNote || 'Nhận sớm / Trả muộn'})
                        </td>
                        <td className="px-3 py-1 text-right font-mono-num text-[#57534E]">
                          {formatCurrency(sb.hourlySurcharge)}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
            <tfoot className="bg-[#FAF9F6] border-t border-[#E5E2DC] text-[13px]">
              <tr>
                <td colSpan={2} className="px-3 py-2 font-semibold">
                  Tổng cộng / Total
                </td>
                <td
                  data-testid="form-paper-grand-total"
                  className="px-3 py-2 text-right font-mono-num font-semibold"
                >
                  {formatCurrency(financials.grandTotal)}
                </td>
              </tr>
              {vf.depositPaid !== false && financials.totalPaid > 0 && (
                <tr>
                  <td colSpan={2} className="px-3 py-1.5 text-[#57534E]">
                    Đã thanh toán / Paid
                  </td>
                  <td
                    data-testid="form-paper-total-paid"
                    className="px-3 py-1.5 text-right font-mono-num text-[#15803D]"
                  >
                    -{formatCurrency(financials.totalPaid)}
                  </td>
                </tr>
              )}
              {financials.totalOtaDebt > 0 && (
                <tr>
                  <td colSpan={2} className="px-3 py-1.5 text-[#57534E]">
                    Công nợ OTA thu hộ / OTA Receivable
                  </td>
                  <td className="px-3 py-1.5 text-right font-mono-num text-[#B45309]">
                    {formatCurrency(financials.totalOtaDebt)}
                  </td>
                </tr>
              )}
              {vf.balanceDue !== false && (
                <tr>
                  <td colSpan={2} className="px-3 py-2 font-semibold text-[#1B5E4B]">
                    Chưa thanh toán (Còn lại) / Balance Due
                  </td>
                  <td
                    data-testid="form-paper-balance-due"
                    className="px-3 py-2 text-right font-mono-num font-semibold text-[#1B5E4B]"
                  >
                    {formatCurrency(financials.balance)}
                  </td>
                </tr>
              )}
            </tfoot>
          </table>
        </div>
      )}

      {scopeMode === 'custom' && financials.groupSharedPaid > 0 && (
        <div className="p-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E]">
          Lưu ý: Đoàn có khoản thanh toán chung toàn đoàn ({formatCurrency(financials.groupSharedPaid)})
          không tách theo từng phòng. Hãy chọn &ldquo;Tất cả phòng&rdquo; để đối trừ đầy đủ công nợ đoàn.
        </div>
      )}

      {/* Payment History Section */}
      {showPaymentHistory && relevantTransactions.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[#57534E] uppercase">
            Lịch sử thanh toán / Payment History
          </div>
          <div className="border border-[#E5E2DC] rounded-lg overflow-hidden">
            <table className="w-full text-[11px]">
              <thead className="bg-[#FAF9F6] text-[#57534E]">
                <tr>
                  <th className="text-left px-2.5 py-1.5 font-medium">Ngày</th>
                  <th className="text-left px-2.5 py-1.5 font-medium">PTTT</th>
                  <th className="text-left px-2.5 py-1.5 font-medium">Nội dung</th>
                  <th className="text-right px-2.5 py-1.5 font-medium">Số tiền</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1EFEA]">
                {relevantTransactions.map((t) => (
                  <tr key={t.id}>
                    <td className="px-2.5 py-1 font-mono-num">{formatDateVN(t.date)}</td>
                    <td className="px-2.5 py-1">{getPaymentMethodLabel(t.method)}</td>
                    <td className="px-2.5 py-1 text-[#57534E]">
                      {t.roomNumber ? `P.${t.roomNumber} · ` : ''}
                      {t.category}
                    </td>
                    <td
                      className={`px-2.5 py-1 text-right font-mono-num font-medium ${
                        t.direction === 'out' ? 'text-[#B91C1C]' : 'text-[#15803D]'
                      }`}
                    >
                      {t.direction === 'out' ? '-' : '+'}
                      {formatCurrency(t.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Asset Deposit Notice */}
      {showDepositHold && bookingsList.some((b) => (b.pendingDepositAmount || 0) > 0) && (
        <div className="p-2.5 rounded-lg bg-[#FAF9F6] border border-[#E5E2DC] text-[11px] text-[#57534E]">
          Cọc tài sản / Tiền giữ: chưa có phát sinh giữ tài sản đặc biệt.
        </div>
      )}

      {/* Custom Fields */}
      {(template.customFields || []).filter((c) => c.enabled).length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px] bg-[#FAF9F6] p-3 rounded-lg border border-[#E5E2DC]">
          {template.customFields
            .filter((c) => c.enabled)
            .map((cf) => (
              <div key={cf.id}>
                <span className="text-[#57534E]">
                  {showVi ? cf.labelVi : cf.labelEn}:
                </span>{' '}
                <span className="font-medium">{cf.value}</span>
              </div>
            ))}
        </div>
      )}

      {/* VietQR & Signature Section */}
      <div className="flex flex-wrap items-end justify-between gap-4 pt-2">
        <div className="flex-1 min-w-0 sm:min-w-[240px] space-y-1.5 text-[11px] text-[#57534E]">
          {showVi && <p>{template.footerPolicyVi}</p>}
          {showEn && <p className="text-[#8A847C]">{template.footerPolicyEn}</p>}
          {vf.staffName !== false && (
            <p className="pt-2 text-[11px] text-[#8A847C]">
              Nhân viên lập phiếu: {staffName} • {formatDateVN(todayISO())}
            </p>
          )}
        </div>

        {template.showVietQr && financials.balance > 0 && vietQrUrl && (
          <div className="text-center border border-[#E5E2DC] rounded-xl p-2.5 bg-white">
            <img src={vietQrUrl} alt="VietQR" className="w-36 h-auto mx-auto" />
            <div className="text-[12px] font-mono-num text-[#1C1B18] font-semibold mt-1">
              Quét mã VietQR • {formatCurrency(financials.balance)}
            </div>
            <div className="text-[12px] font-mono-num text-[#57534E]">
              ND: THANH TOAN {displayCode}
              {!isMultiRoom && showRoom ? ` P${bookingsList[0].roomNumber}` : ''}
            </div>
          </div>
        )}
      </div>

      {vf.signatureBox && (
        <div className="grid grid-cols-2 gap-4 sm:gap-8 pt-6 text-center text-[12px]">
          <div>
            <div className="font-medium">Chữ ký Khách hàng / Guest Signature</div>
            <div className="h-14 border-b border-dashed border-[#D0CBC2] mt-2" />
          </div>
          <div>
            <div className="font-medium">Đại diện Lễ tân / Receptionist</div>
            <div className="h-14 border-b border-dashed border-[#D0CBC2] mt-2" />
          </div>
        </div>
      )}
    </div>
  );
};

export const PrintableFormModal: React.FC<PrintableFormModalProps> = ({
  booking,
  initialType,
  onClose,
}) => {
  const {
    formTemplates,
    hotelConfig,
    bookings,
    groups,
    transactions,
    loadTransactionsForBookings,
    actor,
    notify,
  } = usePms();
  const [formType, setFormType] = useState<FormTemplateType>(initialType);
  const [exporting, setExporting] = useState(false);
  const paperRef = useRef<HTMLDivElement>(null);

  // Resolve all sibling rooms in the same group (sorted by roomNumber)
  const siblingBookings = useMemo(() => {
    if (!booking.groupId) return [booking];
    const list = bookings
      .filter((b) => b.groupId === booking.groupId)
      .sort((a, b) => a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true }));
    return list.length > 0 ? list : [booking];
  }, [bookings, booking]);

  const groupRecord = useMemo(
    () => (booking.groupId ? groups.find((g) => g.id === booking.groupId) : undefined),
    [groups, booking.groupId]
  );

  const isGroupMultiRoom = siblingBookings.length > 1;
  const siblingIdsKey = useMemo(
    () => siblingBookings.map((b) => b.id).sort().join(','),
    [siblingBookings]
  );

  useEffect(() => {
    if (!siblingIdsKey) return;
    void loadTransactionsForBookings(siblingIdsKey.split(','));
  }, [siblingIdsKey, loadTransactionsForBookings]);

  // Scope selector: 'all' (default for group) or 'custom' (pick 1+ rooms)
  const [scopeMode, setScopeMode] = useState<'all' | 'custom'>('all');
  const [selectedRoomIds, setSelectedRoomIds] = useState<string[]>([booking.id]);
  const [languageOverride, setLanguageOverride] = useState<FormTemplate['language'] | null>(null);
  const [showPaymentHistory, setShowPaymentHistory] = useState(true);
  const [showDepositHold, setShowDepositHold] = useState(true);
  const [showDailyRatesOverride, setShowDailyRatesOverride] = useState<boolean>(false);
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState<boolean>(false);

  const selectedBookings = useMemo(() => {
    if (!isGroupMultiRoom || scopeMode === 'all') return siblingBookings;
    return siblingBookings.filter((b) => selectedRoomIds.includes(b.id));
  }, [isGroupMultiRoom, scopeMode, siblingBookings, selectedRoomIds]);

  const baseTemplate = formTemplates[formType];
  const effectiveTemplate: FormTemplate = useMemo(
    () => ({
      ...baseTemplate,
      language: languageOverride || baseTemplate.language,
    }),
    [baseTemplate, languageOverride]
  );

  const balanceTotal = useMemo(() => {
    return selectedBookings.reduce((sum, b) => {
      const total = (b.grossRoomTotal || 0) + (b.serviceTotal || 0) + (b.hourlySurcharge || 0);
      const bTx = transactions.filter(
        (t) => t.status === 'active' && t.bookingId === b.id && t.method !== 'ota_debt'
      );
      let paid = 0;
      if (bTx.length > 0) {
        for (const t of bTx) {
          if (
            t.type === 'deposit' ||
            t.type === 'payment' ||
            t.type === 'reclassification_in' ||
            t.type === 'internal_transfer_in'
          ) {
            paid += t.amount || 0;
          } else if (
            t.type === 'refund' ||
            t.type === 'reclassification_out' ||
            t.type === 'internal_transfer_out'
          ) {
            paid -= t.amount || 0;
          }
        }
      } else {
        paid = (b.depositPaid || 0) + (b.guestPaid || 0);
      }
      const ota = getBookingFinancialSummary(b).otaPendingDebt || 0;
      return sum + Math.max(0, total - Math.max(0, paid) - ota);
    }, 0);
  }, [selectedBookings, transactions]);

  const displayCode =
    selectedBookings.length > 1
      ? groupRecord?.groupCode || booking.bookingCode.replace(/-\d+$/, '')
      : selectedBookings[0]?.bookingCode || booking.bookingCode;

  const vietQrUrl = buildVietQrUrl({
    bankAccount: hotelConfig.bankAccount,
    amount: Math.max(0, balanceTotal),
    addInfo: `THANH TOAN ${displayCode}`,
  });

  const canExportOrPrint = selectedBookings.length > 0;

  const handleDownloadPng = async () => {
    if (!paperRef.current || !canExportOrPrint) return;
    setExporting(true);
    try {
      const dataUrl = await toPng(paperRef.current, {
        cacheBust: true,
        pixelRatio: 2,
        backgroundColor: '#FFFFFF',
      });
      const a = document.createElement('a');
      a.download = `${formType}_${displayCode}.png`;
      a.href = dataUrl;
      a.click();
      notify('Đã xuất ảnh PNG chất lượng cao để gửi Zalo / WhatsApp cho khách');
    } catch {
      notify('Không thể xuất PNG tự động (CORS ảnh QR). Hãy dùng nút In / Lưu PDF.', 'warning');
    } finally {
      setExporting(false);
    }
  };

  const languageLabel =
    effectiveTemplate.language === 'vi'
      ? 'Việt'
      : effectiveTemplate.language === 'en'
      ? 'Anh'
      : 'Song ngữ';

  const mobileOptionsSummary = isGroupMultiRoom
    ? scopeMode === 'all'
      ? `Tùy chọn phiếu · ${languageLabel} · Tất cả phòng (${siblingBookings.length})`
      : `Tùy chọn phiếu · ${languageLabel} · Phòng lẻ (${selectedBookings.length}/${siblingBookings.length})`
    : `Tùy chọn phiếu · ${languageLabel}`;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-1.5 sm:p-4 overflow-hidden">
      <div className="bg-[#F7F6F3] border border-[#E5E2DC] rounded-xl sm:rounded-2xl w-full max-w-6xl h-[96vh] md:h-auto md:max-h-[94vh] flex flex-col overflow-hidden shadow-xl">
        {/* Top Bar */}
        <div className="no-print px-2.5 py-2 md:px-5 md:py-3 bg-white border-b border-[#E5E2DC] flex flex-col md:flex-row md:items-center md:justify-between gap-1.5 md:gap-3 shrink-0">
          <div className="flex items-center justify-end gap-1.5 w-full md:w-auto md:order-2">
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={exporting || !canExportOrPrint}
              className="h-8 px-2.5 sm:px-3 rounded-lg bg-[#1B5E4B] hover:bg-[#144839] text-white text-[11.5px] sm:text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
              {exporting ? 'Đang xuất...' : 'Tải ảnh PNG'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!canExportOrPrint}
              className="h-8 px-2.5 sm:px-3 rounded-lg border border-[#E5E2DC] bg-white hover:bg-[#F7F6F3] text-[#1C1B18] text-[11.5px] sm:text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40"
            >
              <Printer className="w-3.5 h-3.5" strokeWidth={1.5} />
              In / Lưu PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="w-8 h-8 rounded-lg hover:bg-[#F1EFEA] flex items-center justify-center text-[#57534E] shrink-0"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          <div
            data-testid="printable-form-tabs"
            className="flex flex-nowrap items-center gap-1.5 overflow-x-auto w-full md:w-auto md:order-1 pb-0.5 md:pb-0"
          >
            {(
              [
                ['booking_confirmation', 'Xác nhận đặt phòng'],
                ['payment_receipt', 'Phiếu thanh toán'],
                ['registration_card', 'Đăng ký nhận phòng'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFormType(id)}
                className={`h-7 md:h-8 px-2.5 md:px-3 rounded-lg text-[11.5px] md:text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  formType === id
                    ? 'bg-[#1B5E4B] text-white'
                    : 'bg-[#F1EFEA] text-[#57534E] hover:text-[#1C1B18]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Body: Left Preview + Right/Bottom Options Sidebar */}
        <div className="relative flex-1 flex flex-col md:flex-row overflow-hidden min-h-0">
          <div
            data-testid="printable-preview-pane"
            className="p-2.5 sm:p-5 md:p-6 overflow-y-auto overflow-x-hidden flex-1 min-h-0"
          >
            {selectedBookings.length === 0 ? (
              <div className="max-w-[520px] mx-auto mt-12 p-6 bg-white border border-[#E5E2DC] rounded-xl text-center text-[13px] text-[#B45309]">
                Chọn ít nhất một phòng để in hoặc tải phiếu.
              </div>
            ) : (
              <div ref={paperRef} className="print-sheet-root">
                <FormPaperPreview
                  template={effectiveTemplate}
                  booking={booking}
                  selectedBookings={selectedBookings}
                  transactions={transactions}
                  groupCode={groupRecord?.groupCode || null}
                  groupName={groupRecord?.groupName || booking.groupName || null}
                  scopeMode={scopeMode}
                  showPaymentHistory={showPaymentHistory}
                  showDepositHold={showDepositHold}
                  showDailyRatesOverride={showDailyRatesOverride}
                  hotelName={hotelConfig.hotelName}
                  hotelAddress={hotelConfig.address}
                  hotelPhone={hotelConfig.phone}
                  hotelLogoBase64={hotelConfig.hotelLogoBase64 || hotelConfig.logoBase64 || null}
                  wifiText={resolveWifiText(hotelConfig)}
                  vietQrUrl={vietQrUrl}
                  staffName={actor.name}
                />
              </div>
            )}
          </div>

          {/* Mobile Backdrop when options drawer is open */}
          {mobileOptionsOpen && (
            <div
              data-testid="mobile-options-backdrop"
              onClick={() => setMobileOptionsOpen(false)}
              className="no-print md:hidden absolute inset-0 z-10 bg-black/25"
            />
          )}

          {/* Right/Bottom Options Column: Tùy chọn phiếu */}
          <aside
            data-testid="printable-options-panel"
            className="no-print relative z-20 w-full md:w-[280px] lg:w-[300px] shrink-0 bg-white border-t md:border-t-0 md:border-l border-[#E5E2DC] flex flex-col"
          >
            {/* Mobile Collapsible Summary Header (< 768px) */}
            <div
              className={`md:hidden h-[46px] px-3 flex items-center justify-between gap-2 shrink-0 bg-white ${
                mobileOptionsOpen ? 'border-b border-[#F1EFEA]' : ''
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#1B5E4B] shrink-0" />
                <span className="text-[12px] font-medium text-[#1C1B18] truncate">
                  {mobileOptionsSummary}
                </span>
              </div>
              <button
                type="button"
                data-testid="mobile-options-toggle"
                onClick={() => setMobileOptionsOpen((prev) => !prev)}
                className="h-7 px-2.5 rounded-lg bg-[#E8F2EE] text-[#0F5132] text-[11.5px] font-semibold inline-flex items-center gap-1 shrink-0"
              >
                <span>{mobileOptionsOpen ? 'Ẩn tùy chọn' : 'Hiện tùy chọn'}</span>
                {mobileOptionsOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {/* Options Content (collapsible on mobile, always visible on >= 768px) */}
            <div
              data-testid="printable-options-content"
              className={`${
                mobileOptionsOpen ? 'block max-h-[55vh]' : 'hidden'
              } md:block md:max-h-none p-3.5 md:p-4 space-y-4 overflow-y-auto`}
            >
              <div className="hidden md:block text-[13px] font-semibold text-[#1C1B18]">
                Tùy chọn phiếu
              </div>

            {/* Ngôn ngữ */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-[#57534E] uppercase">
                Ngôn ngữ
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    ['vi', 'Việt'],
                    ['en', 'Anh'],
                    ['bilingual', 'Song ngữ'],
                  ] as const
                ).map(([lang, label]) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setLanguageOverride(lang)}
                    className={`h-8 rounded-lg border text-[12px] font-medium ${
                      effectiveTemplate.language === lang
                        ? 'border-[#1B5E4B] bg-[#E8F2EE] text-[#0F5132]'
                        : 'border-[#E5E2DC] bg-white text-[#57534E]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Phạm vi (chỉ hiển thị khi đoàn > 1 phòng) */}
            {isGroupMultiRoom && (
              <div className="space-y-2.5 pt-2 border-t border-[#F1EFEA]">
                <label className="block text-[11px] font-medium text-[#57534E] uppercase">
                  Phạm vi ({siblingBookings.length} phòng trong đoàn)
                </label>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setScopeMode('all')}
                    className={`w-full p-2.5 rounded-xl border text-left transition-colors ${
                      scopeMode === 'all'
                        ? 'border-[#1B5E4B] bg-[#E8F2EE]/60'
                        : 'border-[#E5E2DC] bg-white hover:bg-[#FAF9F6]'
                    }`}
                  >
                    <div className="text-[12px] font-semibold text-[#1C1B18]">Tất cả phòng</div>
                    <div className="text-[11px] text-[#57534E]">
                      Một phiếu cho toàn bộ phòng trong đoàn
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setScopeMode('custom')}
                    className={`w-full p-2.5 rounded-xl border text-left transition-colors ${
                      scopeMode === 'custom'
                        ? 'border-[#1B5E4B] bg-[#E8F2EE]/60'
                        : 'border-[#E5E2DC] bg-white hover:bg-[#FAF9F6]'
                    }`}
                  >
                    <div className="text-[12px] font-semibold text-[#1C1B18]">Phòng lẻ</div>
                    <div className="text-[11px] text-[#57534E]">Chọn phòng cần in phiếu riêng</div>
                  </button>
                </div>

                {scopeMode === 'custom' && (
                  <div className="p-2.5 rounded-xl bg-[#FAF9F6] border border-[#E5E2DC] space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <button
                        type="button"
                        onClick={() => setSelectedRoomIds(siblingBookings.map((b) => b.id))}
                        className="text-[#1B5E4B] font-medium hover:underline"
                      >
                        Chọn tất cả
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedRoomIds([])}
                        className="text-[#57534E] hover:underline"
                      >
                        Bỏ chọn
                      </button>
                    </div>
                    <div className="space-y-1 max-h-48 overflow-y-auto">
                      {siblingBookings.map((sb) => {
                        const checked = selectedRoomIds.includes(sb.id);
                        return (
                          <button
                            key={sb.id}
                            type="button"
                            onClick={() =>
                              setSelectedRoomIds((prev) =>
                                checked ? prev.filter((id) => id !== sb.id) : [...prev, sb.id]
                              )
                            }
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-[12px] ${
                              checked
                                ? 'bg-white border border-[#1B5E4B]/40 text-[#1C1B18] font-medium'
                                : 'text-[#57534E] hover:bg-white/60'
                            }`}
                          >
                            {checked ? (
                              <CheckSquare className="w-3.5 h-3.5 text-[#1B5E4B] shrink-0" />
                            ) : (
                              <Square className="w-3.5 h-3.5 text-[#8A847C] shrink-0" />
                            )}
                            <span className="truncate">
                              P.{sb.roomNumber} - {sb.roomTypeName}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {selectedRoomIds.length === 0 && (
                      <div className="text-[11px] text-[#B45309]">
                        Chọn ít nhất một phòng để in hoặc tải phiếu
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Display options */}
            <div className="space-y-2 pt-2 border-t border-[#F1EFEA] text-[12px]">
              <label className="block text-[11px] font-medium text-[#57534E] uppercase">
                Hiển thị
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-[#1C1B18]">
                <input
                  type="checkbox"
                  checked={showDailyRatesOverride}
                  onChange={(e) => setShowDailyRatesOverride(e.target.checked)}
                  className="accent-[#1B5E4B]"
                />
                <span>Chi tiết đơn giá từng đêm</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-[#1C1B18]">
                <input
                  type="checkbox"
                  checked={showPaymentHistory}
                  onChange={(e) => setShowPaymentHistory(e.target.checked)}
                  className="accent-[#1B5E4B]"
                />
                <span>Hiển thị lịch sử thanh toán</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-[#1C1B18]">
                <input
                  type="checkbox"
                  checked={showDepositHold}
                  onChange={(e) => setShowDepositHold(e.target.checked)}
                  className="accent-[#1B5E4B]"
                />
                <span>Hiển thị cọc tài sản</span>
              </label>
            </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};
