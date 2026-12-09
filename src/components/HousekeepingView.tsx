import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Brush,
  CheckCircle2,
  Clock,
  Layers,
  ListOrdered,
  MessageSquarePlus,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { usePms } from '../context/PmsContext';
import type { Booking, HousekeepingStatus, Room } from '../types/pms';
import { getRoomHkStatus, todayISO } from '../lib/utils';
import { markRoomDailyCleaned, updateRoomHkStatus } from '../lib/pmsActions';

type HkFilterKey =
  | 'all'
  | 'urgent_arrival'
  | 'dirty'
  | 'cleaning'
  | 'stayover'
  | 'clean'
  | 'maintenance';

type PriorityTier = 1 | 2 | 3 | 4;

interface PrioritizedRoomItem {
  room: Room;
  hk: HousekeepingStatus;
  tier: PriorityTier;
  tierKey: 'urgent_arrival' | 'dirty_vacant' | 'stayover' | 'clean_or_maint';
  sortTime: string;
  arrivalBooking?: Booking;
  checkedOutBooking?: Booking;
  inHouseBooking?: Booking;
  contextLabel: string;
  isDailyCleanedToday: boolean;
}

function getRelativeArrivalText(checkInTime: string): string {
  const [h, m] = (checkInTime || '14:00').split(':').map(Number);
  const now = new Date();
  const target = new Date();
  target.setHours(h || 14, m || 0, 0, 0);
  const diffMin = Math.round((target.getTime() - now.getTime()) / 60000);
  if (diffMin <= 0) return 'Đã tới giờ nhận phòng';
  if (diffMin < 60) return `Còn ${diffMin} phút`;
  const hrs = Math.floor(diffMin / 60);
  const rem = diffMin % 60;
  return rem > 0 ? `Còn ${hrs}g${rem}p` : `Còn ${hrs} giờ`;
}

export const HousekeepingView: React.FC = () => {
  const { rooms, bookings, actor, notify } = usePms();
  const [filter, setFilter] = useState<HkFilterKey>('all');
  const [viewMode, setViewMode] = useState<'priority' | 'floor'>('priority');
  const [busyRoomId, setBusyRoomId] = useState<string | null>(null);
  const [editingNoteRoomId, setEditingNoteRoomId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');

  const today = todayISO();

  const prioritizedRooms = useMemo<PrioritizedRoomItem[]>(() => {
    const activeRooms = rooms
      .filter((r) => r.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const items: PrioritizedRoomItem[] = activeRooms.map((room) => {
      const hk = getRoomHkStatus(room);
      const roomBookings = bookings.filter((b) => b.roomId === room.id);

      const arrivalBooking = roomBookings
        .filter((b) => b.status === 'reserved' && b.checkIn <= today)
        .sort((a, b) => (a.checkInTime || '14:00').localeCompare(b.checkInTime || '14:00'))[0];

      const inHouseBooking = roomBookings.find((b) => b.status === 'in_house');

      const checkedOutBooking = roomBookings
        .filter((b) => b.status === 'checked_out' && b.checkOut === today)
        .sort((a, b) => (a.checkOutTime || '12:00').localeCompare(b.checkOutTime || '12:00'))[0];

      const isDailyCleanedToday = room.dailyCleanedDate === today;

      // Priority 1: Dirty/Cleaning + Reserved arrival today
      if ((hk === 'dirty' || hk === 'cleaning') && arrivalBooking) {
        const ciTime = arrivalBooking.checkInTime || '14:00';
        return {
          room,
          hk,
          tier: 1,
          tierKey: 'urgent_arrival',
          sortTime: ciTime,
          arrivalBooking,
          inHouseBooking,
          checkedOutBooking,
          contextLabel: `Khách sắp đến: ${arrivalBooking.primaryGuestName} · ${ciTime} (${getRelativeArrivalText(ciTime)})`,
          isDailyCleanedToday,
        };
      }

      // Priority 2: Dirty/Cleaning vacant (no arrival today)
      if (hk === 'dirty' || hk === 'cleaning') {
        const coTime = checkedOutBooking?.checkOutTime || '12:00';
        return {
          room,
          hk,
          tier: 2,
          tierKey: 'dirty_vacant',
          sortTime: checkedOutBooking ? coTime : '99:99',
          arrivalBooking,
          inHouseBooking,
          checkedOutBooking,
          contextLabel: checkedOutBooking
            ? `Khách vừa trả lúc ${coTime} — Chờ dọn`
            : 'Phòng bẩn — Sẵn sàng dọn',
          isDailyCleanedToday,
        };
      }

      // Priority 3: Stayover (in_house multi-night guest)
      if (inHouseBooking && inHouseBooking.checkIn < today && inHouseBooking.checkOut > today) {
        return {
          room,
          hk,
          tier: 3,
          tierKey: 'stayover',
          sortTime: room.roomNumber,
          arrivalBooking,
          inHouseBooking,
          checkedOutBooking,
          contextLabel: `Khách lưu trú: ${inHouseBooking.primaryGuestName} (trả ${inHouseBooking.checkOut.slice(8, 10)}/${inHouseBooking.checkOut.slice(5, 7)})`,
          isDailyCleanedToday,
        };
      }

      // Priority 4: Clean or Maintenance
      return {
        room,
        hk,
        tier: 4,
        tierKey: 'clean_or_maint',
        sortTime: room.roomNumber,
        arrivalBooking,
        inHouseBooking,
        checkedOutBooking,
        contextLabel: inHouseBooking
          ? `Đang có khách: ${inHouseBooking.primaryGuestName}`
          : arrivalBooking
            ? `Sắp nhận phòng: ${arrivalBooking.primaryGuestName} · ${arrivalBooking.checkInTime || '14:00'}`
            : hk === 'maintenance'
              ? 'Đang bảo trì kỹ thuật'
              : 'Phòng sạch — Sẵn sàng đón khách',
        isDailyCleanedToday,
      };
    });

    items.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.tier === 1 || a.tier === 2) {
        const cmp = a.sortTime.localeCompare(b.sortTime);
        if (cmp !== 0) return cmp;
      }
      return a.room.sortOrder - b.room.sortOrder;
    });

    return items;
  }, [rooms, bookings, today]);

  const counts = useMemo(() => {
    let urgent = 0;
    let dirty = 0;
    let cleaning = 0;
    let stayover = 0;
    let clean = 0;
    let maintenance = 0;
    for (const item of prioritizedRooms) {
      if (item.tierKey === 'urgent_arrival') urgent++;
      if (item.hk === 'dirty') dirty++;
      if (item.hk === 'cleaning') cleaning++;
      if (item.tierKey === 'stayover') stayover++;
      if (item.hk === 'clean') clean++;
      if (item.hk === 'maintenance') maintenance++;
    }
    return {
      all: prioritizedRooms.length,
      urgent,
      dirty,
      cleaning,
      stayover,
      clean,
      maintenance,
    };
  }, [prioritizedRooms]);

  const filteredItems = useMemo(() => {
    return prioritizedRooms.filter((item) => {
      if (filter === 'urgent_arrival') return item.tierKey === 'urgent_arrival';
      if (filter === 'dirty') return item.hk === 'dirty';
      if (filter === 'cleaning') return item.hk === 'cleaning';
      if (filter === 'stayover') return item.tierKey === 'stayover';
      if (filter === 'clean') return item.hk === 'clean';
      if (filter === 'maintenance') return item.hk === 'maintenance';
      return true;
    });
  }, [prioritizedRooms, filter]);

  const groupedByFloor = useMemo(() => {
    const map = new Map<string, PrioritizedRoomItem[]>();
    for (const item of filteredItems) {
      const fl = item.room.floor || 'Khác';
      const arr = map.get(fl) || [];
      arr.push(item);
      map.set(fl, arr);
    }
    return Array.from(map.entries());
  }, [filteredItems]);

  const handleStatusChange = async (room: Room, nextStatus: HousekeepingStatus, noteOverride?: string) => {
    setBusyRoomId(room.id);
    try {
      await updateRoomHkStatus(room, nextStatus, actor, noteOverride);
      const label =
        nextStatus === 'clean'
          ? 'Sạch'
          : nextStatus === 'dirty'
            ? 'Phòng bẩn'
            : nextStatus === 'cleaning'
              ? 'Đang dọn'
              : 'Bảo trì';
      notify(`P.${room.roomNumber} → ${label}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái phòng', 'error');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleSaveNote = async (item: PrioritizedRoomItem) => {
    setBusyRoomId(item.room.id);
    try {
      await updateRoomHkStatus(item.room, item.hk, actor, noteDraft.trim());
      notify(`Đã lưu ghi chú cho P.${item.room.roomNumber}`);
      setEditingNoteRoomId(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi lưu ghi chú buồng phòng', 'error');
    } finally {
      setBusyRoomId(null);
    }
  };

  const handleDailyClean = async (room: Room) => {
    setBusyRoomId(room.id);
    try {
      await markRoomDailyCleaned(room, today, actor);
      notify(`Đã đánh dấu P.${room.roomNumber} dọn lưu trú hôm nay`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi cập nhật dọn lưu trú', 'error');
    } finally {
      setBusyRoomId(null);
    }
  };

  const renderCard = (item: PrioritizedRoomItem) => {
    const { room, hk, tierKey, contextLabel, isDailyCleanedToday } = item;
    const isBusy = busyRoomId === room.id;
    const roomNote = room.housekeepingNote ?? room.note ?? '';
    const isEditingNote = editingNoteRoomId === room.id;

    const borderClass =
      tierKey === 'urgent_arrival'
        ? 'border-[#DC2626] ring-1 ring-[#DC2626]/20 bg-[#FEF2F2]/40'
        : tierKey === 'dirty_vacant'
          ? 'border-[#F59E0B] bg-[#FFFBEB]/40'
          : tierKey === 'stayover'
            ? 'border-[#3B82F6]/60 bg-[#EFF6FF]/40'
            : hk === 'maintenance'
              ? 'border-[#A8A29E] bg-[#F5F5F4]'
              : 'border-[#E7E3DA] bg-white';

    const statusBadge =
      hk === 'clean'
        ? { text: 'Sạch', cls: 'bg-[#E8F3EC] text-[#0F5132] border-[#BBF7D0]' }
        : hk === 'dirty'
          ? { text: 'Phòng bẩn', cls: 'bg-[#FEF3C7] text-[#B45309] border-[#FDE68A]' }
          : hk === 'cleaning'
            ? { text: 'Đang dọn', cls: 'bg-[#E0F2FE] text-[#0369A1] border-[#BAE6FD]' }
            : { text: 'Bảo trì', cls: 'bg-[#F3F4F6] text-[#4B5563] border-[#D1D5DB]' };

    const tierBadge =
      tierKey === 'urgent_arrival'
        ? { text: 'Ưu tiên khách sắp đến', cls: 'bg-[#DC2626] text-white' }
        : tierKey === 'dirty_vacant'
          ? { text: 'Phòng bẩn — Sẵn sàng dọn', cls: 'bg-[#D97706] text-white' }
          : tierKey === 'stayover'
            ? { text: 'Khách lưu trú', cls: 'bg-[#2563EB] text-white' }
            : null;

    return (
      <div
        key={room.id}
        data-testid={`hk-card-${room.roomNumber}`}
        className={`rounded-2xl border p-4 space-y-3 transition-shadow ${borderClass}`}
      >
        {/* Header Row */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[20px] font-bold font-mono-num text-[#1C1B18]">
                P.{room.roomNumber}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${statusBadge.cls}`}
              >
                {statusBadge.text}
              </span>
              {tierBadge && (
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${tierBadge.cls}`}>
                  {tierBadge.text}
                </span>
              )}
            </div>
            <div className="text-[12px] text-[#57534E] mt-0.5">
              {room.roomTypeName} · {room.floor}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (isEditingNote) {
                setEditingNoteRoomId(null);
              } else {
                setEditingNoteRoomId(room.id);
                setNoteDraft(roomNote);
              }
            }}
            className="min-h-[36px] px-2.5 rounded-lg border border-[#E7E3DA] bg-white text-[11px] font-medium text-[#57534E] inline-flex items-center gap-1 shrink-0"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            Ghi chú
          </button>
        </div>

        {/* Guest Context */}
        <div
          className={`px-3 py-2 rounded-xl text-[12px] flex items-center gap-2 ${
            tierKey === 'urgent_arrival'
              ? 'bg-[#FEE2E2] text-[#991B1B] font-semibold'
              : 'bg-white/80 border border-[#E7E3DA]/80 text-[#3F3D37]'
          }`}
        >
          {tierKey === 'urgent_arrival' ? (
            <AlertTriangle className="w-4 h-4 shrink-0 text-[#DC2626]" />
          ) : (
            <Clock className="w-4 h-4 shrink-0 text-[#8A847C]" />
          )}
          <span className="min-w-0 break-words">{contextLabel}</span>
        </div>

        {/* Existing Note */}
        {roomNote && !isEditingNote && (
          <div className="px-3 py-1.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[12px] text-[#92400E]">
            <strong>Ghi chú:</strong> {roomNote}
          </div>
        )}

        {/* Inline Note Editor */}
        {isEditingNote && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="VD: Thay ga giường, hỏng vòi sen..."
              className="flex-1 min-h-[40px] px-3 rounded-xl border border-[#E7E3DA] bg-white text-[16px] sm:text-[13px] focus:outline-none focus:border-[#0F5132]"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleSaveNote(item)}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#0F5132] text-white text-[12px] font-semibold"
              >
                Lưu ghi chú
              </button>
              <button
                type="button"
                onClick={() => setEditingNoteRoomId(null)}
                className="min-h-[40px] px-3 rounded-xl border border-[#E7E3DA] bg-white text-[12px]"
              >
                Hủy
              </button>
            </div>
          </div>
        )}

        {/* 1-Tap Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {hk === 'dirty' && (
            <>
              <button
                type="button"
                disabled={isBusy}
                data-testid={`hk-start-clean-${room.roomNumber}`}
                onClick={() => void handleStatusChange(room, 'cleaning')}
                className="min-h-[42px] px-3.5 rounded-xl bg-[#0369A1] hover:bg-[#075985] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
              >
                <Brush className="w-4 h-4" />
                Bắt đầu dọn
              </button>
              <button
                type="button"
                disabled={isBusy}
                data-testid={`hk-mark-clean-${room.roomNumber}`}
                onClick={() => void handleStatusChange(room, 'clean', '')}
                className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
              >
                <CheckCircle2 className="w-4 h-4" />
                Đã dọn xong (Sạch)
              </button>
            </>
          )}

          {hk === 'cleaning' && (
            <button
              type="button"
              disabled={isBusy}
              data-testid={`hk-mark-clean-${room.roomNumber}`}
              onClick={() => void handleStatusChange(room, 'clean', '')}
              className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
            >
              <Sparkles className="w-4 h-4" />
              Hoàn tất dọn (Sạch)
            </button>
          )}

          {hk === 'clean' && (
            <>
              {tierKey === 'stayover' && (
                <button
                  type="button"
                  disabled={isBusy || isDailyCleanedToday}
                  data-testid={`hk-daily-clean-${room.roomNumber}`}
                  onClick={() => void handleDailyClean(room)}
                  className={`min-h-[40px] px-3 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1.5 ${
                    isDailyCleanedToday
                      ? 'bg-[#E8F3EC] text-[#0F5132] border border-[#BBF7D0]'
                      : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {isDailyCleanedToday ? 'Đã dọn lưu trú hôm nay ✓' : 'Đã dọn lưu trú hôm nay'}
                </button>
              )}
              <button
                type="button"
                disabled={isBusy}
                data-testid={`hk-mark-dirty-${room.roomNumber}`}
                onClick={() => void handleStatusChange(room, 'dirty')}
                className="min-h-[40px] px-3 rounded-xl border border-[#F59E0B] bg-white hover:bg-[#FFFBEB] text-[#B45309] text-[12px] font-medium inline-flex items-center gap-1"
              >
                <Brush className="w-3.5 h-3.5" />
                Báo bẩn
              </button>
              <button
                type="button"
                disabled={isBusy}
                data-testid={`hk-mark-maint-${room.roomNumber}`}
                onClick={() => void handleStatusChange(room, 'maintenance')}
                className="min-h-[40px] px-3 rounded-xl border border-[#D6D3CD] bg-white hover:bg-[#F5F5F4] text-[#57534E] text-[12px] font-medium inline-flex items-center gap-1"
              >
                <Wrench className="w-3.5 h-3.5" />
                Bảo trì
              </button>
            </>
          )}

          {hk === 'maintenance' && (
            <button
              type="button"
              disabled={isBusy}
              data-testid={`hk-mark-clean-${room.roomNumber}`}
              onClick={() => void handleStatusChange(room, 'clean', '')}
              className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#0F5132] text-white text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-45"
            >
              <CheckCircle2 className="w-4 h-4" />
              Hoàn tất bảo trì (Sạch)
            </button>
          )}
        </div>
      </div>
    );
  };

  const filterPills: Array<{ id: HkFilterKey; label: string; count: number }> = [
    { id: 'all', label: 'Tất cả', count: counts.all },
    { id: 'urgent_arrival', label: 'Cần dọn gấp', count: counts.urgent },
    { id: 'dirty', label: 'Phòng bẩn', count: counts.dirty },
    { id: 'cleaning', label: 'Đang dọn', count: counts.cleaning },
    { id: 'stayover', label: 'Khách đang ở', count: counts.stayover },
    { id: 'clean', label: 'Đã sạch', count: counts.clean },
    { id: 'maintenance', label: 'Bảo trì', count: counts.maintenance },
  ];

  return (
    <div className="space-y-4" data-testid="housekeeping-view">
      {/* Top Bar: Filter Pills & View Mode Toggle */}
      <div className="bg-white border border-[#E7E3DA] rounded-2xl p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-semibold text-[#1C1B18]">
              Quản lý Buồng phòng &amp; Ưu tiên dọn phòng
            </h2>
            <p className="text-[12px] text-[#57534E]">
              Tự động xếp ưu tiên theo khách sắp nhận phòng hôm nay ({counts.urgent} cần dọn gấp ·{' '}
              {counts.dirty + counts.cleaning} cần xử lý)
            </p>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-[#F3F0E9] border border-[#E7E3DA]">
            <button
              type="button"
              onClick={() => setViewMode('priority')}
              className={`min-h-[34px] px-3 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 ${
                viewMode === 'priority' ? 'bg-[#0F5132] text-white' : 'text-[#57534E]'
              }`}
            >
              <ListOrdered className="w-3.5 h-3.5" />
              Theo thứ tự Ưu tiên
            </button>
            <button
              type="button"
              onClick={() => setViewMode('floor')}
              className={`min-h-[34px] px-3 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 ${
                viewMode === 'floor' ? 'bg-[#0F5132] text-white' : 'text-[#57534E]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Theo Tầng
            </button>
          </div>
        </div>

        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5">
          {filterPills.map((p) => (
            <button
              key={p.id}
              type="button"
              data-testid={`hk-filter-${p.id}`}
              onClick={() => setFilter(p.id)}
              className={`min-h-[34px] px-3 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 border transition-colors ${
                filter === p.id
                  ? 'bg-[#0F5132] text-white border-[#0F5132]'
                  : 'bg-[#FAF9F6] text-[#57534E] border-[#E7E3DA] hover:border-[#0F5132]'
              }`}
            >
              {p.label} ({p.count})
            </button>
          ))}
        </div>
      </div>

      {/* Room Cards List */}
      {filteredItems.length === 0 ? (
        <div className="bg-white border border-[#E7E3DA] rounded-2xl p-8 text-center text-[13px] text-[#8A847C]">
          Không có phòng nào trong mục lọc này.
        </div>
      ) : viewMode === 'priority' ? (
        <div
          data-testid="hk-priority-list"
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3"
        >
          {filteredItems.map(renderCard)}
        </div>
      ) : (
        <div className="space-y-4">
          {groupedByFloor.map(([floor, list]) => (
            <div key={floor} className="space-y-2.5">
              <div className="text-[13px] font-semibold text-[#57534E] px-1">
                {floor} ({list.length} phòng)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {list.map(renderCard)}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
