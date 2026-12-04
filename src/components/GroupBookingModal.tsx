import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Plus,
  Search,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { usePms } from '../context/PmsContext';
import type { Booking, DailyRate, PaymentMethod, Room } from '../types/pms';
import {
  addDays,
  buildDailyRates,
  diffDays,
  formatCurrency,
  formatDateVN,
  getWeekdayLabelVN,
  isBookingBlockingCalendar,
  splitTotalToDailyRates,
  sumDailyRates,
  todayISO,
} from '../lib/utils';
import { doBookingIntervalsOverlap, isRoomBlockedByMaintenance } from '../lib/revenueMetrics';
import { createGroupBooking } from '../lib/pmsActions';
import { DateInputVN } from './DateInputVN';

interface GroupRoomDraft {
  id: string;
  roomId: string;
  checkIn: string;
  checkOut: string;
  dailyRates: DailyRate[];
  expandedNights?: boolean;
  roomTotalDraft?: string;
}

interface GroupBookingModalProps {
  initialRooms?: Room[];
  initialCheckIn?: string;
  initialCheckOut?: string;
  onClose: () => void;
}

type ConflictInfo =
  | { kind: 'booking'; booking: Booking }
  | { kind: 'maintenance' }
  | { kind: 'group_duplicate'; otherIdx: number };

export const GroupBookingModal: React.FC<GroupBookingModalProps> = ({
  initialRooms = [],
  initialCheckIn,
  initialCheckOut,
  onClose,
}) => {
  const {
    activeRooms,
    roomTypes,
    activeBookingSources,
    bookings,
    maintenances,
    hotelConfig,
    guests,
    actor,
    notify,
    loadBookingsWindow,
  } = usePms();

  const startIn = initialCheckIn || todayISO();
  const startOut = initialCheckOut || addDays(startIn, 2);

  const getDefaultRateForRoom = (roomId: string) => {
    const r = activeRooms.find((rm) => rm.id === roomId);
    const rt = roomTypes.find((t) => t.id === r?.roomTypeId);
    return rt?.priceTiers.find((p) => p.isDefault)?.price || rt?.priceTiers[0]?.price || 350000;
  };

  const [groupName, setGroupName] = useState('');
  const [leaderName, setLeaderName] = useState('');
  const [leaderPhone, setLeaderPhone] = useState('');
  const [selectedSourceId, setSelectedSourceId] = useState<string>(
    activeBookingSources.find((s) => s.id === 'src_corporate')?.id ||
      activeBookingSources[0]?.id ||
      'src_walk_in'
  );
  const [guestCategory, setGuestCategory] = useState<'vietnamese' | 'foreigner'>('vietnamese');
  const [billingMode, setBillingMode] = useState<'master' | 'split'>('master');
  const [depositAmount, setDepositAmount] = useState(0);
  const [depositMethod, setDepositMethod] = useState<PaymentMethod>('bank_transfer');
  const [note, setNote] = useState('');

  // Shared group dates & Quick Available Room Picker
  const [groupCheckIn, setGroupCheckIn] = useState(startIn);
  const [groupCheckOut, setGroupCheckOut] = useState(startOut);
  const [showAvailablePicker, setShowAvailablePicker] = useState(false);
  const [pickerRoomIds, setPickerRoomIds] = useState<string[]>([]);

  // Group-level negotiated total
  const [groupTotalTargetInput, setGroupTotalTargetInput] = useState('');

  const selectedSourceCfg = activeBookingSources.find((s) => s.id === selectedSourceId);
  const isOtaSource = selectedSourceCfg?.kind === 'ota';

  const checkRoomExternalConflict = (
    roomId: string,
    checkIn: string,
    checkOut: string
  ): Exclude<ConflictInfo, { kind: 'group_duplicate' }> | null => {
    const room = activeRooms.find((r) => r.id === roomId);
    if (!room) return null;
    if (
      isRoomBlockedByMaintenance(room.id, maintenances, checkIn, checkOut) ||
      (room.hkStatus === 'maintenance' && checkIn <= todayISO())
    ) {
      return { kind: 'maintenance' };
    }
    const conflict = bookings.find(
      (b) =>
        b.roomId === room.id &&
        isBookingBlockingCalendar(b.status) &&
        doBookingIntervalsOverlap(
          b,
          { bookingMode: 'daily', checkIn, checkOut },
          hotelConfig.checkInTime || '14:00',
          hotelConfig.checkOutTime || '12:00',
          hotelConfig.hourlyCleaningBufferMinutes ?? 5
        )
    );
    if (conflict) return { kind: 'booking', booking: conflict };
    return null;
  };

  const [drafts, setDrafts] = useState<GroupRoomDraft[]>(() => {
    const seed =
      initialRooms.length > 0
        ? initialRooms
        : activeRooms.filter((r) => !checkRoomExternalConflict(r.id, startIn, startOut)).slice(0, 2);
    const fallbackSeed = seed.length > 0 ? seed : activeRooms.slice(0, 2);
    return fallbackSeed.map((r, i) => ({
      id: `draft_${r.id}_${i}`,
      roomId: r.id,
      checkIn: startIn,
      checkOut: startOut,
      dailyRates: buildDailyRates(startIn, startOut, getDefaultRateForRoom(r.id)),
      expandedNights: diffDays(startIn, startOut) < 7,
    }));
  });

  const [submitting, setSubmitting] = useState(false);

  // One-time bounded window fetch only when dates extend beyond loaded ranges (0 repeated queries)
  const fetchedRangesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const allIns = [groupCheckIn, ...drafts.map((d) => d.checkIn)].filter(Boolean).sort();
    const allOuts = [groupCheckOut, ...drafts.map((d) => d.checkOut)].filter(Boolean).sort();
    const minIn = allIns[0];
    const maxOut = allOuts[allOuts.length - 1];
    if (!minIn || !maxOut || maxOut <= minIn) return;
    const key = `${minIn}|${maxOut}`;
    if (fetchedRangesRef.current.has(key)) return;
    fetchedRangesRef.current.add(key);
    void loadBookingsWindow(minIn, maxOut);
  }, [groupCheckIn, groupCheckOut, drafts, loadBookingsWindow]);

  // Conflict check per draft row (external booking/maintenance OR internal group duplicate)
  const draftConflicts = useMemo(() => {
    return drafts.map((d, idx) => {
      if (d.checkOut <= d.checkIn) return null;
      const dupIdx = drafts.findIndex(
        (other, j) =>
          j !== idx &&
          other.roomId === d.roomId &&
          !(other.checkOut <= d.checkIn || other.checkIn >= d.checkOut)
      );
      if (dupIdx !== -1) {
        return { kind: 'group_duplicate', otherIdx: dupIdx } as ConflictInfo;
      }
      return checkRoomExternalConflict(d.roomId, d.checkIn, d.checkOut);
    });
  }, [drafts, bookings, maintenances, activeRooms, hotelConfig]);

  const hasAnyConflict =
    drafts.length === 0 ||
    drafts.some((d) => d.checkOut <= d.checkIn) ||
    draftConflicts.some((c) => c !== null);

  // Available rooms for [groupCheckIn, groupCheckOut]
  const availableGroupRooms = useMemo(() => {
    return activeRooms.filter(
      (r) => !checkRoomExternalConflict(r.id, groupCheckIn, groupCheckOut)
    );
  }, [activeRooms, bookings, maintenances, groupCheckIn, groupCheckOut, hotelConfig]);

  const availableRoomsByType = useMemo(() => {
    const map = new Map<string, { typeName: string; rooms: Room[] }>();
    for (const r of availableGroupRooms) {
      const cur = map.get(r.roomTypeId) || { typeName: r.roomTypeName, rooms: [] };
      cur.rooms.push(r);
      map.set(r.roomTypeId, cur);
    }
    return Array.from(map.values());
  }, [availableGroupRooms]);

  const getSwapSuggestions = (draftIdx: number): Room[] => {
    const d = drafts[draftIdx];
    const currentRoom = activeRooms.find((r) => r.id === d.roomId);
    const usedElsewhere = new Set(
      drafts
        .filter((other, j) => j !== draftIdx && !(other.checkOut <= d.checkIn || other.checkIn >= d.checkOut))
        .map((other) => other.roomId)
    );
    const free = activeRooms.filter(
      (r) =>
        r.id !== d.roomId &&
        !usedElsewhere.has(r.id) &&
        !checkRoomExternalConflict(r.id, d.checkIn, d.checkOut)
    );
    const sameType = free.filter((r) => r.roomTypeId === currentRoom?.roomTypeId);
    const otherType = free.filter((r) => r.roomTypeId !== currentRoom?.roomTypeId);
    return [...sameType, ...otherType].slice(0, 3);
  };

  const applySharedDatesToGroup = (nextIn: string, nextOut: string) => {
    const safeOut = nextOut > nextIn ? nextOut : addDays(nextIn, 1);
    setGroupCheckIn(nextIn);
    setGroupCheckOut(safeOut);
    setDrafts((prev) =>
      prev.map((item) => {
        const rate = item.dailyRates[0]?.rate || getDefaultRateForRoom(item.roomId);
        const nextRates = buildDailyRates(nextIn, safeOut, rate);
        return {
          ...item,
          checkIn: nextIn,
          checkOut: safeOut,
          dailyRates: nextRates,
          expandedNights: nextRates.length < 7,
        };
      })
    );
  };

  const addDraftRoom = () => {
    const usedIds = new Set(drafts.map((d) => d.roomId));
    const nextRoom =
      availableGroupRooms.find((r) => !usedIds.has(r.id)) ||
      activeRooms.find((r) => !usedIds.has(r.id)) ||
      activeRooms[0];
    if (!nextRoom) return;
    const nextRates = buildDailyRates(
      groupCheckIn,
      groupCheckOut,
      getDefaultRateForRoom(nextRoom.id)
    );
    setDrafts((prev) => [
      ...prev,
      {
        id: `draft_${nextRoom.id}_${Date.now()}`,
        roomId: nextRoom.id,
        checkIn: groupCheckIn,
        checkOut: groupCheckOut,
        dailyRates: nextRates,
        expandedNights: nextRates.length < 7,
      },
    ]);
  };

  const handleAddPickedRooms = () => {
    if (pickerRoomIds.length === 0) return;
    const existingSet = new Set(drafts.map((d) => d.roomId));
    const toAdd = pickerRoomIds
      .filter((rid) => !existingSet.has(rid))
      .map((rid) => {
        const nextRates = buildDailyRates(
          groupCheckIn,
          groupCheckOut,
          getDefaultRateForRoom(rid)
        );
        return {
          id: `draft_${rid}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          roomId: rid,
          checkIn: groupCheckIn,
          checkOut: groupCheckOut,
          dailyRates: nextRates,
          expandedNights: nextRates.length < 7,
        } satisfies GroupRoomDraft;
      });
    if (toAdd.length > 0) {
      setDrafts((prev) => [...prev, ...toAdd]);
      notify(`Đã thêm ${toAdd.length} phòng trống vào đoàn`);
    }
    setPickerRoomIds([]);
    setShowAvailablePicker(false);
  };

  const updateDraft = (idx: number, patch: Partial<GroupRoomDraft>) => {
    setDrafts((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const merged = { ...item, ...patch };
        if (patch.roomId || patch.checkIn || patch.checkOut) {
          const rate = patch.roomId
            ? getDefaultRateForRoom(patch.roomId)
            : item.dailyRates[0]?.rate || getDefaultRateForRoom(merged.roomId);
          merged.dailyRates = buildDailyRates(merged.checkIn, merged.checkOut, rate);
          merged.expandedNights = merged.dailyRates.length < 7;
        }
        return merged;
      })
    );
  };

  const updateDraftRatePerNight = (idx: number, ratePerNight: number) => {
    setDrafts((prev) =>
      prev.map((item, i) =>
        i === idx
          ? {
              ...item,
              dailyRates: item.dailyRates.map((d) => ({ ...d, rate: Math.max(0, ratePerNight) })),
            }
          : item
      )
    );
  };

  const updateDraftSingleNight = (draftIdx: number, nightIdx: number, val: number) => {
    setDrafts((prev) =>
      prev.map((item, i) =>
        i === draftIdx
          ? {
              ...item,
              dailyRates: item.dailyRates.map((d, n) =>
                n === nightIdx ? { ...d, rate: Math.max(0, Math.round(val)) } : d
              ),
            }
          : item
      )
    );
  };

  const handleProrateSingleRoom = (idx: number) => {
    const raw = drafts[idx]?.roomTotalDraft || '';
    const target = Math.max(0, Math.round(Number(raw.replace(/[^\d]/g, '')) || 0));
    if (!raw || target < 0) return;
    setDrafts((prev) =>
      prev.map((item, i) =>
        i === idx
          ? {
              ...item,
              dailyRates: splitTotalToDailyRates(item.dailyRates, target),
              roomTotalDraft: '',
            }
          : item
      )
    );
  };

  // Two-tier exact group proration (0đ discrepancy)
  const handleProrateGroupTotal = () => {
    const groupTotal = Math.max(
      0,
      Math.round(Number(groupTotalTargetInput.replace(/[^\d]/g, '')) || 0)
    );
    if (!groupTotalTargetInput || groupTotal <= 0) {
      notify('Vui lòng nhập tổng tiền phòng thỏa thuận cả đoàn > 0', 'warning');
      return;
    }
    const outerTotalNights = drafts.reduce((s, d) => s + d.dailyRates.length, 0);
    if (outerTotalNights <= 0) return;

    setDrafts((prev) => {
      const totalNights = prev.reduce((s, d) => s + d.dailyRates.length, 0);
      if (totalNights <= 0) return prev;
      const baseRate = Math.floor(groupTotal / totalNights);
      const lastNightRate = groupTotal - baseRate * (totalNights - 1);
      let remainingCounter = totalNights;
      return prev.map((item) => ({
        ...item,
        dailyRates: item.dailyRates.map((d) => {
          remainingCounter--;
          return {
            ...d,
            rate: remainingCounter === 0 ? lastNightRate : baseRate,
          };
        }),
      }));
    });
    notify(`Đã chia đều ${formatCurrency(groupTotal)} cho ${outerTotalNights} đêm toàn đoàn (lệch 0đ)`);
  };

  const removeDraft = (idx: number) => {
    if (drafts.length <= 1) return;
    setDrafts((prev) => prev.filter((_, i) => i !== idx));
  };

  const grandTotal = drafts.reduce((sum, d) => sum + sumDailyRates(d.dailyRates), 0);
  const totalGroupNights = drafts.reduce((sum, d) => sum + d.dailyRates.length, 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaderName.trim()) {
      notify('Vui lòng nhập Họ tên Trưởng đoàn', 'warning');
      return;
    }
    if (hasAnyConflict) {
      notify('Vui lòng xử lý hết cảnh báo trùng lịch hoặc bảo trì trước khi tạo đoàn', 'error');
      return;
    }

    const resolvedItems: Array<{
      room: Room;
      checkIn: string;
      checkOut: string;
      dailyRates: DailyRate[];
    }> = [];

    for (const d of drafts) {
      const room = activeRooms.find((r) => r.id === d.roomId);
      if (!room) continue;
      resolvedItems.push({
        room,
        checkIn: d.checkIn,
        checkOut: d.checkOut,
        dailyRates: d.dailyRates,
      });
    }

    const mappedSource: Booking['source'] = isOtaSource
      ? 'ota'
      : selectedSourceId === 'src_loyal'
      ? 'loyal_guest'
      : selectedSourceId === 'src_phone'
      ? 'phone'
      : selectedSourceId === 'src_zalo'
      ? 'zalo'
      : selectedSourceId === 'src_facebook'
      ? 'facebook'
      : selectedSourceId === 'src_corporate'
      ? 'corporate'
      : 'group';

    setSubmitting(true);
    try {
      const res = await createGroupBooking(
        {
          groupName: groupName.trim() || `Đoàn ${leaderName.trim()}`,
          leaderName,
          leaderPhone,
          guestCategory,
          source: mappedSource,
          sourceLabel: selectedSourceCfg?.name || 'Khách đoàn',
          otaChannel: isOtaSource ? selectedSourceCfg?.name || 'OTA' : null,
          billingMode,
          depositAmount,
          depositMethod,
          accountingLockDate: hotelConfig.accountingLockDate,
          note,
          roomItems: resolvedItems,
        },
        guests,
        actor
      );
      notify(`Đã tạo đoàn ${res.group.groupCode} gồm ${res.bookings.length} phòng`);
      onClose();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi tạo khách đoàn', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white border border-[#E5E2DC] rounded-2xl w-full max-w-5xl max-h-[94vh] overflow-y-auto shadow-xl">
        <div className="sticky top-0 z-10 bg-white border-b border-[#E5E2DC] px-4 sm:px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-[#0F5132]" strokeWidth={1.5} />
            <div>
              <h2 className="text-[16px] font-semibold text-[#1C1B18]">
                Đặt phòng Khách đoàn / Nhóm nhiều phòng
              </h2>
              <p className="text-[12px] text-[#57534E]">
                Kiểm tra phòng trống tức thì • Hỗ trợ giá trọn gói cả đoàn & mỗi phòng khác ngày
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-lg hover:bg-[#F1EFEA] flex items-center justify-center text-[#57534E]"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-5">
          {/* Leader & Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Tên đoàn / Nhóm
              </label>
              <input
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Đoàn Gia đình Anh Minh"
                className="w-full h-9 px-3 rounded-lg border border-[#E5E2DC] text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Họ tên Trưởng đoàn *
              </label>
              <input
                type="text"
                required
                value={leaderName}
                onChange={(e) => setLeaderName(e.target.value)}
                placeholder="Trần Quang Minh"
                className="w-full h-9 px-3 rounded-lg border border-[#E5E2DC] text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                SĐT Trưởng đoàn
              </label>
              <input
                type="tel"
                value={leaderPhone}
                onChange={(e) => setLeaderPhone(e.target.value)}
                placeholder="0912 345 678"
                className="w-full h-9 px-3 rounded-lg border border-[#E5E2DC] text-[13px] font-mono-num"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Nguồn đặt phòng
              </label>
              <select
                value={selectedSourceId}
                onChange={(e) => setSelectedSourceId(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-[#E7E3DA] bg-white text-[13px] focus:outline-none focus:border-[#0F5132]"
              >
                {activeBookingSources.map((src) => (
                  <option key={src.id} value={src.id}>
                    {src.name}
                    {src.kind === 'ota' ? ' (OTA)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Phân loại khách
              </label>
              <select
                value={guestCategory}
                onChange={(e) => setGuestCategory(e.target.value as 'vietnamese' | 'foreigner')}
                className="w-full h-9 px-3 rounded-lg border border-[#E5E2DC] bg-white text-[13px]"
              >
                <option value="vietnamese">Khách Việt Nam</option>
                <option value="foreigner">Khách nước ngoài</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Chế độ hóa đơn
              </label>
              <select
                value={billingMode}
                onChange={(e) => setBillingMode(e.target.value as 'master' | 'split')}
                className="w-full h-9 px-3 rounded-lg border border-[#E5E2DC] bg-white text-[13px]"
              >
                <option value="master">Thanh toán gộp (Trưởng đoàn)</option>
                <option value="split">Tách riêng từng phòng</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Tiền cọc đoàn
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={depositAmount}
                onChange={(e) => setDepositAmount(Math.max(0, Number(e.target.value) || 0))}
                className="w-full h-9 px-3 rounded-lg border border-[#E5E2DC] text-[13px] font-mono-num"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[#57534E] mb-1">
                Hình thức thanh toán
              </label>
              <select
                value={depositMethod}
                onChange={(e) => setDepositMethod(e.target.value as PaymentMethod)}
                className="w-full h-9 px-3 rounded-lg border border-[#E5E2DC] bg-white text-[13px]"
              >
                <option value="bank_transfer">Chuyển khoản (VietQR)</option>
                <option value="cash">Tiền mặt</option>
                <option value="card">Quẹt thẻ</option>
                <option value="ota_debt">Công nợ OTA</option>
              </select>
            </div>
          </div>

          {/* Group Date Toolbar + Find Available Rooms + Group Total Negotiation */}
          <div className="space-y-3 pt-3 border-t border-[#E5E2DC]">
            <div className="flex flex-wrap items-end justify-between gap-3 bg-[#FAF9F6] border border-[#E5E2DC] rounded-xl p-3">
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                    Ngày đến chung
                  </label>
                  <DateInputVN
                    value={groupCheckIn}
                    onChange={(v) => applySharedDatesToGroup(v, groupCheckOut)}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#57534E] mb-1">
                    Ngày đi chung
                  </label>
                  <DateInputVN
                    value={groupCheckOut}
                    min={addDays(groupCheckIn, 1)}
                    onChange={(v) => applySharedDatesToGroup(groupCheckIn, v)}
                  />
                </div>
                <button
                  type="button"
                  data-testid="group-find-available-btn"
                  onClick={() => setShowAvailablePicker((v) => !v)}
                  className="h-9 px-3 rounded-lg bg-[#E8F3EC] hover:bg-[#D5EBDD] text-[#0F5132] text-[12px] font-semibold inline-flex items-center gap-1.5"
                >
                  <Search className="w-3.5 h-3.5" strokeWidth={1.75} />
                  Tìm phòng trống ({availableGroupRooms.length} phòng)
                </button>
              </div>

              <button
                type="button"
                onClick={addDraftRoom}
                className="h-9 px-3 rounded-lg border border-[#E7E3DA] bg-white hover:bg-[#FAF9F6] text-[12px] font-medium text-[#0F5132] inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                Thêm phòng
              </button>
            </div>

            {/* Quick Multi-Select Available Rooms Picker */}
            {showAvailablePicker && (
              <div
                data-testid="group-available-picker"
                className="p-3.5 rounded-xl border border-[#1B5E4B]/40 bg-[#F4F9F6] space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12px] font-semibold text-[#0F5132]">
                    Phòng trống 100% từ {formatDateVN(groupCheckIn)} → {formatDateVN(groupCheckOut)} (
                    {availableGroupRooms.length} phòng)
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="group-picker-add-btn"
                      disabled={pickerRoomIds.length === 0}
                      onClick={handleAddPickedRooms}
                      className="h-7 px-3 rounded-lg bg-[#0F5132] disabled:opacity-40 text-white text-[11.5px] font-semibold"
                    >
                      Thêm {pickerRoomIds.length} phòng đã chọn
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAvailablePicker(false)}
                      className="h-7 px-2 rounded-lg border border-[#E5E2DC] bg-white text-[11.5px]"
                    >
                      Đóng
                    </button>
                  </div>
                </div>
                {availableRoomsByType.length === 0 ? (
                  <div className="text-[12px] text-[#B45309]">
                    Không còn phòng trống nào trong khoảng ngày đã chọn.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {availableRoomsByType.map((grp) => (
                      <div key={grp.typeName} className="bg-white border border-[#E5E2DC] rounded-lg p-2.5 space-y-1.5">
                        <div className="text-[11px] font-semibold text-[#57534E] uppercase">
                          {grp.typeName} ({grp.rooms.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {grp.rooms.map((r) => {
                            const alreadyInDrafts = drafts.some((d) => d.roomId === r.id);
                            const checked = pickerRoomIds.includes(r.id);
                            return (
                              <button
                                key={r.id}
                                type="button"
                                disabled={alreadyInDrafts}
                                data-testid={`picker-room-${r.roomNumber}`}
                                onClick={() =>
                                  setPickerRoomIds((prev) =>
                                    checked ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                                  )
                                }
                                className={`h-7 px-2 rounded-md border text-[11.5px] font-mono-num inline-flex items-center gap-1 ${
                                  alreadyInDrafts
                                    ? 'bg-[#F1EFEA] text-[#8A847C] border-[#E5E2DC] cursor-not-allowed'
                                    : checked
                                      ? 'bg-[#0F5132] text-white border-[#0F5132]'
                                      : 'bg-white text-[#1C1B18] border-[#E5E2DC] hover:border-[#0F5132]'
                                }`}
                              >
                                {checked ? (
                                  <CheckSquare className="w-3 h-3" />
                                ) : (
                                  <Square className="w-3 h-3" />
                                )}
                                P.{r.roomNumber}
                                {alreadyInDrafts ? ' (Đã có)' : ''}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Negotiated Group Total (0đ discrepancy) */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#FAF9F6] border border-[#E5E2DC] rounded-xl p-3">
              <div className="text-[12px] font-semibold text-[#1C1B18]">
                Chi tiết giá phòng ({drafts.length} phòng · {totalGroupNights} đêm)
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#57534E]">
                  Tổng tiền phòng thỏa thuận cả đoàn (VND):
                </span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  data-testid="group-total-target-input"
                  value={groupTotalTargetInput}
                  onChange={(e) => setGroupTotalTargetInput(e.target.value)}
                  placeholder="VD: 16480000"
                  className="w-36 h-8 px-2.5 rounded-lg border border-[#E5E2DC] bg-white text-[12px] font-mono-num"
                />
                <button
                  type="button"
                  data-testid="group-prorate-btn"
                  onClick={handleProrateGroupTotal}
                  className="h-8 px-3 rounded-lg bg-[#1B5E4B] hover:bg-[#144839] text-white text-[12px] font-semibold"
                >
                  Chia đều cả đoàn
                </button>
              </div>
            </div>

            {/* Room Draft Cards */}
            <div className="space-y-2.5">
              {drafts.map((d, idx) => {
                const subtotal = sumDailyRates(d.dailyRates);
                const nights = d.dailyRates.length;
                const avgNight = nights > 0 ? Math.round(subtotal / nights) : 0;
                const conflict = draftConflicts[idx];
                const swapSuggestions = conflict ? getSwapSuggestions(idx) : [];
                const selectedRoom = activeRooms.find((r) => r.id === d.roomId);

                return (
                  <div
                    key={d.id}
                    data-testid={`group-room-card-${idx}`}
                    className={`p-3 rounded-xl border space-y-2.5 ${
                      conflict
                        ? 'border-[#FCA5A5] bg-[#FEF2F2]/60'
                        : 'border-[#E5E2DC] bg-[#FAF9F6]'
                    }`}
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                      <div className="md:col-span-4">
                        <select
                          data-testid={`group-room-select-${idx}`}
                          value={d.roomId}
                          onChange={(e) => updateDraft(idx, { roomId: e.target.value })}
                          className="w-full h-9 px-2.5 rounded-lg border border-[#E5E2DC] bg-white text-[12px]"
                        >
                          {activeRooms.map((r) => {
                            const ext = checkRoomExternalConflict(r.id, d.checkIn, d.checkOut);
                            const label =
                              ext?.kind === 'booking'
                                ? `P.${r.roomNumber} — ${r.roomTypeName} (Bận / Trùng lịch: ${formatDateVN(
                                    ext.booking.checkIn
                                  ).slice(0, 5)} – ${formatDateVN(ext.booking.checkOut).slice(0, 5)})`
                                : ext?.kind === 'maintenance'
                                  ? `P.${r.roomNumber} — ${r.roomTypeName} (Đang bảo trì)`
                                  : `P.${r.roomNumber} — ${r.roomTypeName} · Trống`;
                            return (
                              <option key={r.id} value={r.id}>
                                {label}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                      <div className="md:col-span-2">
                        <DateInputVN
                          value={d.checkIn}
                          onChange={(v) =>
                            updateDraft(idx, {
                              checkIn: v,
                              checkOut: v >= d.checkOut ? addDays(v, 1) : d.checkOut,
                            })
                          }
                        />
                      </div>
                      <div className="md:col-span-2">
                        <DateInputVN
                          value={d.checkOut}
                          min={addDays(d.checkIn, 1)}
                          onChange={(v) => updateDraft(idx, { checkOut: v })}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={d.dailyRates[0]?.rate || 0}
                          onChange={(e) => updateDraftRatePerNight(idx, Number(e.target.value) || 0)}
                          className="w-full h-9 px-2 text-right rounded-lg border border-[#E7E3DA] bg-white text-[12px] font-mono-num"
                          title="Đơn giá mỗi đêm"
                        />
                      </div>
                      <div className="md:col-span-2 flex items-center justify-between gap-2">
                        <span className="text-[12px] font-mono-num font-semibold text-[#0F5132]">
                          {formatCurrency(subtotal)}
                        </span>
                        {drafts.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeDraft(idx)}
                            className="p-1.5 rounded-md text-[#8A847C] hover:text-[#B91C1C]"
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Conflict Banner + 1-Click Swap Suggestions */}
                    {conflict && (
                      <div
                        data-testid={`group-room-conflict-${idx}`}
                        className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[12px] text-[#991B1B] space-y-2"
                      >
                        <div className="flex items-start gap-1.5 font-medium">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                          <span>
                            {conflict.kind === 'group_duplicate'
                              ? `Phòng P.${selectedRoom?.roomNumber || ''} đang bị chọn trùng giữa 2 mục trong đoàn này.`
                              : conflict.kind === 'maintenance'
                                ? `P.${selectedRoom?.roomNumber || ''} đang bảo trì trong khoảng ngày đã chọn.`
                                : `P.${selectedRoom?.roomNumber || ''} bị trùng lịch với đơn ${
                                    conflict.booking.bookingCode
                                  } (${conflict.booking.primaryGuestName} • ${formatDateVN(
                                    conflict.booking.checkIn
                                  )} – ${formatDateVN(conflict.booking.checkOut)}).`}
                          </span>
                        </div>
                        {swapSuggestions.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-[#7F1D1D]">Gợi ý phòng trống:</span>
                            {swapSuggestions.map((alt) => (
                              <button
                                key={alt.id}
                                type="button"
                                data-testid={`swap-room-btn-${idx}-${alt.roomNumber}`}
                                onClick={() => updateDraft(idx, { roomId: alt.id })}
                                className="h-7 px-2.5 rounded-md bg-white border border-[#1B5E4B]/50 text-[#0F5132] hover:bg-[#E8F3EC] text-[11.5px] font-semibold font-mono-num"
                              >
                                Đổi sang P.{alt.roomNumber}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Per-room Quick Split + Collapsible >= 7 nights summary */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E5E2DC]/70 text-[11.5px]">
                      <div className="font-mono-num text-[#1C1B18]">
                        <strong>{nights} đêm</strong> · Bình quân ~
                        <strong>{formatCurrency(avgNight)}/đêm</strong> · Tổng phòng:{' '}
                        <strong className="text-[#0F5132]">{formatCurrency(subtotal)}</strong>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={d.roomTotalDraft || ''}
                          onChange={(e) =>
                            setDrafts((prev) =>
                              prev.map((it, i) =>
                                i === idx ? { ...it, roomTotalDraft: e.target.value } : it
                              )
                            )
                          }
                          placeholder="Tổng phòng này..."
                          className="w-28 h-7 px-2 rounded border border-[#E5E2DC] bg-white text-[11px] font-mono-num"
                        />
                        <button
                          type="button"
                          onClick={() => handleProrateSingleRoom(idx)}
                          className="h-7 px-2 rounded border border-[#E5E2DC] bg-white hover:bg-[#F1EFEA] text-[11px] font-medium"
                        >
                          Chia đều
                        </button>
                        {nights >= 7 && (
                          <button
                            type="button"
                            data-testid={`group-room-toggle-nights-${idx}`}
                            onClick={() =>
                              setDrafts((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, expandedNights: !it.expandedNights } : it
                                )
                              )
                            }
                            className="h-7 px-2 rounded bg-[#E8F3EC] text-[#0F5132] text-[11px] font-medium inline-flex items-center gap-1"
                          >
                            <span>
                              {d.expandedNights
                                ? 'Thu gọn'
                                : `Xem / chỉnh từng đêm (${nights})`}
                            </span>
                            {d.expandedNights ? (
                              <ChevronUp className="w-3 h-3" />
                            ) : (
                              <ChevronDown className="w-3 h-3" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {(nights < 7 || d.expandedNights) && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-1.5 max-h-36 overflow-y-auto pr-1">
                        {d.dailyRates.map((nr, nIdx) => (
                          <div
                            key={nr.date}
                            className="flex items-center justify-between gap-1 px-2 py-1 rounded bg-white border border-[#E5E2DC] text-[11px]"
                          >
                            <span className="font-mono-num text-[#57534E] shrink-0">
                              {formatDateVN(nr.date).slice(0, 5)} ({getWeekdayLabelVN(nr.date)})
                            </span>
                            <input
                              type="number"
                              min={0}
                              step={1}
                              value={nr.rate}
                              onChange={(e) =>
                                updateDraftSingleNight(idx, nIdx, Number(e.target.value) || 0)
                              }
                              className="w-16 text-right font-mono-num font-medium bg-transparent focus:outline-none focus:border-b focus:border-[#0F5132]"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[#57534E] mb-1">
              Ghi chú khách đoàn
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Yêu cầu sắp phòng gần nhau, hóa đơn công ty..."
              className="w-full h-9 px-3 rounded-lg border border-[#E5E2DC] text-[13px]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#E5E2DC]">
            <div>
              <div className="text-[13px]">
                Tổng tiền phòng dự kiến:{' '}
                <span
                  data-testid="group-grand-total"
                  className="text-[16px] font-semibold font-mono-num text-[#0F5132]"
                >
                  {formatCurrency(grandTotal)}
                </span>
              </div>
              {hasAnyConflict && (
                <div className="text-[11.5px] text-[#B91C1C] mt-0.5">
                  Đang có phòng bị trùng lịch hoặc bảo trì — vui lòng đổi phòng trước khi lưu.
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-lg border border-[#E7E3DA] text-[13px] font-medium text-[#57534E]"
              >
                Hủy
              </button>
              <button
                type="submit"
                data-testid="group-submit-btn"
                disabled={submitting || hasAnyConflict}
                className="h-9 px-5 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-45 disabled:cursor-not-allowed text-white text-[13px] font-medium"
              >
                {submitting ? 'Đang tạo đoàn...' : `Tạo đặt phòng đoàn (${drafts.length} phòng)`}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
