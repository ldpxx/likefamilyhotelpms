import React, { useEffect, useState } from 'react';
import type { Booking, PaymentMethod, Transaction } from '../types/pms';
import { formatCurrency } from '../lib/utils';
import {
  APP_INPUT_CLASS,
  APP_SELECT_CLASS,
  AppModal,
  CurrencyInput,
} from './AppDialogs';

interface EditPaymentTransactionModalProps {
  tx: Transaction | null;
  scopeBookings: Booking[];
  isPeriodLocked: (dateStr: string) => boolean;
  isAdmin: boolean;
  saving: boolean;
  onClose: () => void;
  onSave: (payload: {
    tx: Transaction;
    amount: number;
    date: string;
    method: PaymentMethod;
    targetBookingId: string;
    note: string;
  }) => Promise<void>;
}

const formatShortDate = (iso?: string | null) => {
  if (!iso || iso.length < 10) return '';
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
};

const formatMonthVN = (dateStr?: string | null) => {
  if (!dateStr || dateStr.length < 7) return '';
  return `${dateStr.slice(5, 7)}/${dateStr.slice(0, 4)}`;
};

export const EditPaymentTransactionModal: React.FC<EditPaymentTransactionModalProps> = ({
  tx,
  scopeBookings,
  isPeriodLocked,
  isAdmin,
  saving,
  onClose,
  onSave,
}) => {
  const [amount, setAmount] = useState<number>(0);
  const [date, setDate] = useState<string>('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [targetBookingId, setTargetBookingId] = useState<string>('');
  const [note, setNote] = useState<string>('');

  useEffect(() => {
    if (!tx) return;
    setAmount(Math.round(tx.amount || 0));
    setDate(tx.date || new Date().toISOString().slice(0, 10));
    setMethod(tx.method || 'cash');
    setTargetBookingId(tx.bookingId || scopeBookings[0]?.id || '');
    setNote(tx.note || '');
  }, [tx, scopeBookings]);

  if (!tx) return null;

  const activeBookings = scopeBookings.filter(
    (b) => b.status !== 'cancelled' && b.status !== 'no_show'
  );
  const roomOptions = activeBookings.length > 0 ? activeBookings : scopeBookings;

  const oldMonthLocked = Boolean(tx.date && isPeriodLocked(tx.date));
  const newMonthLocked = Boolean(date && isPeriodLocked(date));
  const lockedPeriodMessage = oldMonthLocked
    ? `Phiếu thanh toán thuộc kỳ ${formatMonthVN(tx.date)} đã khóa sổ. Vui lòng mở khóa sổ kỳ này tại Báo cáo → Báo cáo tháng trước khi chỉnh sửa.`
    : newMonthLocked
      ? `Ngày thanh toán mới thuộc kỳ ${formatMonthVN(date)} đã khóa sổ. Vui lòng mở khóa sổ kỳ này tại Báo cáo → Báo cáo tháng trước khi lưu.`
      : '';

  const sourceBooking = tx.bookingId
    ? scopeBookings.find((b) => b.id === tx.bookingId)
    : undefined;
  const targetBooking = scopeBookings.find((b) => b.id === targetBookingId);
  const checkedOutBlocked = Boolean(
    !isAdmin &&
      ((sourceBooking?.status === 'checked_out' && !sourceBooking.isBillingReopened) ||
        (targetBooking?.status === 'checked_out' && !targetBooking.isBillingReopened))
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || amount <= 0 || !date || !targetBookingId || oldMonthLocked || newMonthLocked || checkedOutBlocked) {
      return;
    }
    await onSave({
      tx,
      amount,
      date,
      method,
      targetBookingId,
      note,
    });
  };

  return (
    <AppModal
      open={Boolean(tx)}
      title="Chỉnh sửa phiếu thanh toán"
      description={`${tx.category} • Số tiền cũ: ${formatCurrency(tx.amount)}`}
      onClose={onClose}
      onSubmit={handleSubmit}
      submitLabel="Lưu chỉnh sửa"
      saving={saving}
      submitDisabled={
        saving ||
        amount <= 0 ||
        !date ||
        !targetBookingId ||
        oldMonthLocked ||
        newMonthLocked ||
        checkedOutBlocked
      }
      testId="edit-payment-tx-modal"
    >
      <div className="space-y-3">
        {lockedPeriodMessage && (
          <div
            data-testid="edit-tx-lock-warning"
            className="rounded-xl border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2.5 text-[12px] text-[#B91C1C]"
          >
            {lockedPeriodMessage}
          </div>
        )}

        {checkedOutBlocked && (
          <div
            data-testid="edit-tx-checkout-warning"
            className="rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-3 py-2.5 text-[12px] text-[#92400E]"
          >
            Đơn đã trả phòng — vui lòng bấm <strong>Mở lại đơn đã trả phòng</strong> hoặc dùng tài khoản Chủ khách sạn để chỉnh sửa phiếu thanh toán.
          </div>
        )}

        <div>
          <label className="block text-[11px] font-medium text-[#57534E] mb-1">
            Số tiền thanh toán (VND) *
          </label>
          <CurrencyInput
            value={amount}
            onChange={setAmount}
            placeholder="0"
            testId="edit-tx-amount-input"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-[#57534E] mb-1">
              Ngày thanh toán *
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              data-testid="edit-tx-date-input"
              className={`${APP_INPUT_CLASS} text-[16px] sm:text-[13px] font-mono-num`}
              required
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#57534E] mb-1">
              Phương thức thanh toán *
            </label>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              data-testid="edit-tx-method-select"
              className={`${APP_SELECT_CLASS} text-[16px] sm:text-[13px]`}
            >
              <option value="bank_transfer">Chuyển khoản (VietQR)</option>
              <option value="cash">Tiền mặt</option>
              <option value="card">Thẻ / POS</option>
              <option value="ota_debt">Công nợ OTA</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#57534E] mb-1">
            Phòng áp dụng *
          </label>
          <select
            value={targetBookingId}
            onChange={(e) => setTargetBookingId(e.target.value)}
            data-testid="edit-tx-room-select"
            className={`${APP_SELECT_CLASS} text-[16px] sm:text-[13px]`}
          >
            {roomOptions.map((rb) => {
              const dupCount = roomOptions.filter((x) => x.roomNumber === rb.roomNumber).length;
              const dateTag = dupCount > 1 ? ` · ${formatShortDate(rb.checkIn)}–${formatShortDate(rb.checkOut)}` : '';
              return (
                <option key={rb.id} value={rb.id}>
                  P.{rb.roomNumber}
                  {dateTag} ({rb.bookingCode})
                </option>
              );
            })}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#57534E] mb-1">
            Ghi chú
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            data-testid="edit-tx-note-input"
            placeholder="Diễn giải hoặc lý do chỉnh sửa..."
            className={`${APP_INPUT_CLASS} text-[16px] sm:text-[13px]`}
          />
        </div>
      </div>
    </AppModal>
  );
};
