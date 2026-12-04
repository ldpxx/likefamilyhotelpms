import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, usernameToInternalEmail } from '../lib/firebase';
import {
  DEFAULT_FORM_TEMPLATES,
  DEFAULT_HOTEL_CONFIG,
  DEFAULT_SERVICE_CATALOG,
} from '../lib/seedData';
import { addDays, getBookingFinancialSummary, getDefaultPermissionsForRole, todayISO } from '../lib/utils';
import type {
  AuditLog,
  Booking,
  BookingGroup,
  BookingSourceConfig,
  CustomerGroup,
  FormTemplate,
  FormTemplateType,
  Guest,
  HotelConfig,
  OtaAdjustment,
  OtaPayoutBatch,
  PostCheckoutAdjustment,
  Room,
  RoomMaintenance,
  RoomType,
  ShiftHandover,
  StaffUser,
  Transaction,
  UndoBannerState,
} from '../types/pms';
import {
  ensureBookingSourcesConfig,
  ensureDefaultCustomerGroups,
  type ActorInfo,
} from '../lib/pmsActions';

const LS_STAFF_SESSION = 'lfpms_staff_session_v11';

export interface ToastNotice {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
}

export interface HydrationStep {
  key: 'config' | 'roomTypes' | 'rooms' | 'bookings' | 'finance';
  label: string;
  done: boolean;
}

interface PmsContextValue {
  firebaseUser: FirebaseUser | null;
  authLoading: boolean;
  bootstrapInitialized: boolean;
  staffProfile: StaffUser | null;
  authBlockReason: string | null;
  actor: ActorInfo;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  canManageStaff: boolean;
  loginWithStaffCredentials: (username: string, password: string) => Promise<void>;
  completeFirstLoginPasswordChange: (newPassword: string) => Promise<void>;
  logout: () => Promise<void>;

  hotelConfig: HotelConfig;
  formTemplates: Record<FormTemplateType, FormTemplate>;
  roomTypes: RoomType[];
  activeRoomTypes: RoomType[];
  rooms: Room[];
  activeRooms: Room[];
  activeBookingSources: BookingSourceConfig[];
  bookings: Booking[];
  groups: BookingGroup[];
  guests: Guest[];
  customerGroups: CustomerGroup[];
  transactions: Transaction[];
  otaBatches: OtaPayoutBatch[];
  otaAdjustments: OtaAdjustment[];
  postCheckoutAdjustments: PostCheckoutAdjustment[];
  maintenances: RoomMaintenance[];
  shiftHandovers: ShiftHandover[];
  staffUsers: StaffUser[];
  auditLogs: AuditLog[];
  dataLoaded: boolean;
  dataHydrating: boolean;
  hydrationSteps: HydrationStep[];
  hydrationProgressPct: number;
  hydrationElapsedSec: number;
  hydrationTimedOut: boolean;
  hydrationError: string | null;
  retryHydration: () => void;

  seedSampleHotel: () => Promise<void>;
  notify: (message: string, type?: ToastNotice['type']) => void;
  toasts: ToastNotice[];
  dismissToast: (id: string) => void;

  // M1 On-Demand Loaders & Calendar Sliding Window Cache
  loadBookingsWindow: (startIso: string, endIso: string) => Promise<void>;
  invalidateCalendarCache: () => void;
  patchBookingsInCalendarCache: (updatedBookings: Booking[]) => void;
  refreshBookingsByIds: (bookingIds: string[]) => Promise<Booking[]>;
  ensureGuestsLoaded: (force?: boolean, maxLimit?: number) => Promise<void>;
  ensureGroupsLoaded: (force?: boolean) => Promise<void>;
  ensureOtaDataLoaded: (force?: boolean) => Promise<void>;
  ensureFinanceHistoryLoaded: (force?: boolean, maxLimit?: number) => Promise<void>;
  ensureBookingsHistoryLoaded: (force?: boolean, maxLimit?: number) => Promise<void>;
  ensureAuditLogsLoaded: (force?: boolean) => Promise<void>;
  loadTransactionsForBookings: (bookingIds: string[]) => Promise<void>;
  upsertLocalTransaction: (tx: Transaction) => void;
  removeLocalTransaction: (txId: string) => void;
  secondaryLoadingMap: {
    guests: boolean;
    groups: boolean;
    ota: boolean;
    financeHistory: boolean;
    bookingsHistory: boolean;
    auditLogs: boolean;
    calendarWindow: boolean;
  };

  undoBanner: UndoBannerState | null;
  triggerUndoBanner: (banner: Omit<UndoBannerState, 'id' | 'expiresAt'>) => void;
  clearUndoBanner: () => void;
}

const PmsContext = createContext<PmsContextValue | null>(null);

export const PmsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [bootstrapInitialized, setBootstrapInitialized] = useState(true);
  const [staffProfile, setStaffProfile] = useState<StaffUser | null>(null);
  const [authBlockReason, setAuthBlockReason] = useState<string | null>(null);

  const [hotelConfig, setHotelConfig] = useState<HotelConfig>(DEFAULT_HOTEL_CONFIG);
  const [formTemplates, setFormTemplates] = useState<Record<FormTemplateType, FormTemplate>>(
    DEFAULT_FORM_TEMPLATES
  );
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [hotWindowBookings, setHotWindowBookings] = useState<Booking[]>([]);
  const [activeStatusBookings, setActiveStatusBookings] = useState<Booking[]>([]);
  const [calendarWindowBookings, setCalendarWindowBookings] = useState<Booking[]>([]);
  const [historicalBookings, setHistoricalBookings] = useState<Booking[]>([]);
  const [groups, setGroups] = useState<BookingGroup[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [customerGroups, setCustomerGroups] = useState<CustomerGroup[]>([]);
  const [hotTransactions, setHotTransactions] = useState<Transaction[]>([]);
  const [historicalTransactions, setHistoricalTransactions] = useState<Transaction[]>([]);
  const [otaBatches, setOtaBatches] = useState<OtaPayoutBatch[]>([]);
  const [otaAdjustments, setOtaAdjustments] = useState<OtaAdjustment[]>([]);
  const [postCheckoutAdjustments, setPostCheckoutAdjustments] = useState<PostCheckoutAdjustment[]>(
    []
  );
  const [maintenances, setMaintenances] = useState<RoomMaintenance[]>([]);
  const [shiftHandovers, setShiftHandovers] = useState<ShiftHandover[]>([]);
  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [secondaryLoadingMap, setSecondaryLoadingMap] = useState({
    guests: false,
    groups: false,
    ota: false,
    financeHistory: false,
    bookingsHistory: false,
    auditLogs: false,
    calendarWindow: false,
  });
  const loadedFlagsRef = React.useRef({
    guests: false,
    groups: false,
    ota: false,
    financeHistory: false,
    bookingsHistory: false,
    auditLogs: false,
  });
  const calendarMonthCacheRef = React.useRef<Map<string, Booking[]>>(new Map());
  const [dataLoaded, setDataLoaded] = useState(false);
  const [hydrationMap, setHydrationMap] = useState<{
    config: boolean;
    roomTypes: boolean;
    rooms: boolean;
    bookings: boolean;
    finance: boolean;
  }>({
    config: false,
    roomTypes: false,
    rooms: false,
    bookings: false,
    finance: false,
  });
  const [hydrationElapsedSec, setHydrationElapsedSec] = useState(0);
  const [hydrationTimedOut, setHydrationTimedOut] = useState(false);
  const [hydrationError, setHydrationError] = useState<string | null>(null);
  const [hydrationAttempt, setHydrationAttempt] = useState(0);
  const configMigrationCheckedRef = React.useRef(false);
  const customerGroupsSeededRef = React.useRef(false);
  const paymentSyncCheckedRef = React.useRef(false);

  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [undoBanner, setUndoBanner] = useState<UndoBannerState | null>(null);

  const notify = useCallback((message: string, type: ToastNotice['type'] = 'success') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const triggerUndoBanner = useCallback((banner: Omit<UndoBannerState, 'id' | 'expiresAt'>) => {
    const id = `undo_${Date.now()}`;
    setUndoBanner({ ...banner, id, expiresAt: Date.now() + 15000 });
  }, []);

  const clearUndoBanner = useCallback(() => setUndoBanner(null), []);

  useEffect(() => {
    if (!undoBanner) return;
    const msLeft = Math.max(0, undoBanner.expiresAt - Date.now());
    const timer = setTimeout(() => setUndoBanner(null), msLeft);
    return () => clearTimeout(timer);
  }, [undoBanner]);

  // Check bootstrap status once on mount
  useEffect(() => {
    getDoc(doc(db, 'system_meta', 'bootstrap'))
      .then((snap) => setBootstrapInitialized(snap.exists()))
      .catch(() => setBootstrapInitialized(true));
  }, []);

  // Dual Authentication Resolver:
  // 1. Single Root SuperAdmin via Firebase Auth (Email/Password)
  // 2. Hotel Owner & Staff via Firestore `staff_users` (`username` + SHA-256 `passwordHash`)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthBlockReason(null);

      if (user) {
        setAuthLoading(true);
        try {
          const bootstrapRef = doc(db, 'system_meta', 'bootstrap');
          const bootstrapSnap = await getDoc(bootstrapRef);
          const now = new Date().toISOString();

          if (!bootstrapSnap.exists()) {
            const superProfile: StaffUser = {
              uid: user.uid,
              username: (user.email || 'superadmin').split('@')[0].toLowerCase(),
              fullName: user.displayName || user.email?.split('@')[0] || 'SuperAdmin',
              phone: user.phoneNumber || '',
              email: user.email || '',
              role: 'superadmin',
              authSource: 'firebase_superadmin',
              permissions: getDefaultPermissionsForRole('superadmin'),
              isActive: true,
              createdAt: now,
            };
            await setDoc(bootstrapRef, {
              adminInitialized: true,
              superAdminUid: user.uid,
              ownerUid: user.uid,
              superAdminEmail: user.email || '',
              initializedAt: now,
            });
            await setDoc(doc(db, 'staff_users', user.uid), superProfile, { merge: true });
            setBootstrapInitialized(true);
            setStaffProfile(superProfile);
            setAuthLoading(false);
            return;
          }

          const bootData = bootstrapSnap.data() as {
            superAdminUid?: string;
            ownerUid?: string;
            superAdminEmail?: string;
            ownerEmail?: string;
          };
          const rootUid = bootData.superAdminUid || bootData.ownerUid;
          const rootEmail = (bootData.superAdminEmail || bootData.ownerEmail || '').toLowerCase();
          const currentEmail = (user.email || '').toLowerCase();
          const uidMatches = Boolean(rootUid && rootUid === user.uid);
          const emailMatches = Boolean(rootEmail && currentEmail && rootEmail === currentEmail);

          if (!uidMatches && !emailMatches) {
            // Bug #8: Authenticated Owner / Manager / Staff via Firebase Auth Email/Password (`<username>@likefamilyhotel.com`)
            const staffSnap = await getDoc(doc(db, 'staff_users', user.uid));
            if (!staffSnap.exists()) {
              await signOut(auth);
              setStaffProfile(null);
              setAuthBlockReason(
                'Tài khoản này chưa được cấp hồ sơ nhân viên trong hệ thống. Vui lòng liên hệ Chủ khách sạn hoặc SuperAdmin.'
              );
              setAuthLoading(false);
              return;
            }
            const staffData = staffSnap.data() as StaffUser;
            if (!staffData.isActive) {
              await signOut(auth);
              setStaffProfile(null);
              setAuthBlockReason(
                'Tài khoản này đang bị tạm khóa. Vui lòng liên hệ Chủ khách sạn hoặc SuperAdmin.'
              );
              setAuthLoading(false);
              return;
            }
            setStaffProfile(staffData);
            setAuthLoading(false);
            return;
          }

          // Auto re-bind bootstrap UID & migrate SuperAdmin profile if SuperAdmin recreated Email/Password account with same email
          let migratedFromOld: Partial<StaffUser> = {};
          if (emailMatches && !uidMatches) {
            await setDoc(
              bootstrapRef,
              {
                adminInitialized: true,
                superAdminUid: user.uid,
                ownerUid: user.uid,
                superAdminEmail: user.email || rootEmail,
                ownerEmail: user.email || rootEmail,
                reboundAt: now,
              },
              { merge: true }
            );
            if (rootUid) {
              const oldSnap = await getDoc(doc(db, 'staff_users', rootUid)).catch(() => null);
              if (oldSnap && oldSnap.exists()) {
                migratedFromOld = oldSnap.data() as Partial<StaffUser>;
                await deleteDoc(doc(db, 'staff_users', rootUid)).catch(() => { });
              }
            }
          }

          const staffRef = doc(db, 'staff_users', user.uid);
          const staffSnap = await getDoc(staffRef);
          const existing = staffSnap.exists()
            ? (staffSnap.data() as Partial<StaffUser>)
            : migratedFromOld;
          const superProfile: StaffUser = {
            uid: user.uid,
            username: existing.username || (user.email || 'superadmin').split('@')[0].toLowerCase(),
            fullName:
              existing.fullName || user.displayName || user.email?.split('@')[0] || 'SuperAdmin',
            phone: existing.phone || user.phoneNumber || '',
            email: user.email || existing.email || '',
            role: 'superadmin',
            authSource: 'firebase_superadmin',
            permissions: getDefaultPermissionsForRole('superadmin'),
            isActive: true,
            createdAt: existing.createdAt || now,
          };
          await setDoc(staffRef, superProfile, { merge: true });
          setBootstrapInitialized(true);
          setStaffProfile(superProfile);
          setAuthLoading(false);
          return;
        } catch (err) {
          setStaffProfile(null);
          setAuthBlockReason(
            err instanceof Error ? err.message : 'Lỗi xác thực tài khoản SuperAdmin'
          );
          setAuthLoading(false);
          return;
        }
      }

      // No Firebase Auth user -> clear session cleanly (Bug #8: zero unauthenticated staff_users access)
      localStorage.removeItem(LS_STAFF_SESSION);
      setStaffProfile(null);
      setAuthLoading(false);
    });

    return () => unsub();
  }, []);

  // Bug #8: Authenticate Owner & Staff via Firebase Auth Email/Password (`<username>@likefamilyhotel.com`)
  const loginWithStaffCredentials = useCallback(async (username: string, password: string) => {
    const cleanUser = username.trim().toLowerCase();
    if (!cleanUser || !password) {
      throw new Error('Vui lòng nhập đầy đủ Tên đăng nhập và Mật khẩu.');
    }

    const internalEmail = usernameToInternalEmail(cleanUser);
    try {
      const cred = await signInWithEmailAndPassword(auth, internalEmail, password);
      // Ensure Firebase Auth ID token is propagated before Firestore reads on cold/mobile devices
      await cred.user.getIdToken();
      let staffSnap;
      try {
        staffSnap = await getDoc(doc(db, 'staff_users', cred.user.uid));
      } catch (firstReadErr: unknown) {
        if ((firstReadErr as { code?: string })?.code === 'permission-denied') {
          await new Promise((r) => setTimeout(r, 350));
          await cred.user.getIdToken(true);
          staffSnap = await getDoc(doc(db, 'staff_users', cred.user.uid));
        } else {
          throw firstReadErr;
        }
      }
      if (!staffSnap.exists()) {
        await signOut(auth);
        throw new Error('Tài khoản chưa được phân quyền trong hồ sơ nhân viên.');
      }
      const matched = staffSnap.data() as StaffUser;
      if (matched.authSource === 'firebase_superadmin' || matched.role === 'superadmin') {
        await signOut(auth);
        throw new Error('Tài khoản SuperAdmin gốc vui lòng đăng nhập tại trang /superadmin.');
      }
      if (!matched.isActive) {
        await signOut(auth);
        throw new Error('Tài khoản này đang bị tạm khóa. Vui lòng liên hệ Quản lý / SuperAdmin.');
      }
      setAuthBlockReason(null);
      setStaffProfile(matched);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found' ||
        code === 'auth/invalid-email'
      ) {
        throw new Error('Tên đăng nhập hoặc mật khẩu không đúng.');
      }
      if (code === 'auth/too-many-requests') {
        throw new Error('Đăng nhập sai quá nhiều lần. Vui lòng đợi vài phút rồi thử lại.');
      }
      if (err instanceof Error) throw err;
      throw new Error('Đăng nhập thất bại. Vui lòng thử lại.');
    }
  }, []);

  const completeFirstLoginPasswordChange = useCallback(
    async (newPassword: string) => {
      if (newPassword.length < 6) {
        throw new Error('Mật khẩu mới cần tối thiểu 6 ký tự.');
      }
      if (!auth.currentUser || !staffProfile) {
        throw new Error('Phiên đăng nhập không hợp lệ.');
      }
      await updatePassword(auth.currentUser, newPassword);
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'staff_users', staffProfile.uid), {
        mustChangePassword: false,
        updatedAt: now,
      });
      setStaffProfile((prev) => (prev ? { ...prev, mustChangePassword: false, updatedAt: now } : prev));
    },
    [staffProfile]
  );

  const retryHydration = useCallback(() => {
    setHydrationTimedOut(false);
    setHydrationError(null);
    setHydrationElapsedSec(0);
    setHydrationMap({
      config: false,
      roomTypes: false,
      rooms: false,
      bookings: false,
      finance: false,
    });
    setDataLoaded(false);
    setHydrationAttempt((n) => n + 1);
  }, []);

  // Real-time Firestore Subscriptions with Initial Hydration Gate
  useEffect(() => {
    if (!staffProfile || !staffProfile.isActive) {
      setDataLoaded(false);
      setHydrationMap({
        config: false,
        roomTypes: false,
        rooms: false,
        bookings: false,
        finance: false,
      });
      setHydrationElapsedSec(0);
      setHydrationTimedOut(false);
      setHydrationError(null);
      return;
    }

    setDataLoaded(false);
    setHydrationMap({
      config: false,
      roomTypes: false,
      rooms: false,
      bookings: false,
      finance: false,
    });
    setHydrationElapsedSec(0);
    setHydrationTimedOut(false);
    setHydrationError(null);

    const markHydrated = (key: 'config' | 'roomTypes' | 'rooms' | 'bookings' | 'finance') => {
      setHydrationMap((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
    };

    const handleSnapshotErr = (err: Error) => {
      setHydrationError(err.message || 'Kết nối đồng bộ dữ liệu bị gián đoạn.');
    };

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'hotel_config', 'main'),
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as Partial<HotelConfig> & {
              otaChannels?: Array<{ id: string; name: string; color?: string; isActive?: boolean }>;
            };
            let sources: BookingSourceConfig[] = data.bookingSources || [];
            if (sources.length === 0) {
              sources = [...DEFAULT_HOTEL_CONFIG.bookingSources];
              if (Array.isArray(data.otaChannels) && data.otaChannels.length > 0) {
                const directs = DEFAULT_HOTEL_CONFIG.bookingSources.filter((s) => s.kind === 'direct');
                const otas: BookingSourceConfig[] = data.otaChannels.map((c) => ({
                  id: c.id,
                  name: c.name,
                  kind: 'ota',
                  color: c.color,
                  isActive: c.isActive !== false,
                }));
                sources = [...directs, ...otas];
              }
            }
            setHotelConfig({
              ...DEFAULT_HOTEL_CONFIG,
              ...data,
              bookingSources: sources,
              serviceCatalog: Array.isArray(data.serviceCatalog)
                ? data.serviceCatalog
                : DEFAULT_SERVICE_CATALOG,
            });
          }
          markHydrated('config');
        },
        handleSnapshotErr
      )
    );

    unsubs.push(
      onSnapshot(collection(db, 'form_templates'), (snap) => {
        const next = { ...DEFAULT_FORM_TEMPLATES };
        snap.forEach((d) => {
          const id = d.id as FormTemplateType;
          if (id in next) {
            next[id] = { ...next[id], ...(d.data() as Partial<FormTemplate>) };
          }
        });
        setFormTemplates(next);
      })
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'room_types'),
        (snap) => {
          const list = snap.docs.map((d) => {
            const raw = d.data() as Partial<RoomType>;
            return {
              ...raw,
              isActive: raw.isActive !== false,
              hourlyPricing: raw.hourlyPricing || {
                firstHourPrice: 150000,
                secondHourPrice: 50000,
                additionalHourPrice: 30000,
              },
            } as RoomType;
          });
          list.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
          setRoomTypes(list);
          markHydrated('roomTypes');
        },
        handleSnapshotErr
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'rooms'),
        (snap) => {
          const list = snap.docs.map((d) => {
            const raw = d.data() as Partial<Room>;
            return { ...raw, isActive: raw.isActive !== false } as Room;
          });
          list.sort(
            (a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.roomNumber.localeCompare(b.roomNumber)
          );
          setRooms(list);
          markHydrated('rooms');
        },
        handleSnapshotErr
      )
    );

    const sevenDaysAgoIso = addDays(todayISO(), -7);
    const fourteenDaysAgoIso = addDays(todayISO(), -14);
    const thirtyDaysAgoIso = addDays(todayISO(), -30);

    // M1 OPT-1.1: Hot State Bookings = active (in_house / reserved) + recent 7-day checkOuts
    let hotWinDone = false;
    let hotActDone = false;
    const checkBookingsHydrated = () => {
      if (hotWinDone && hotActDone) markHydrated('bookings');
    };

    unsubs.push(
      onSnapshot(
        query(collection(db, 'bookings'), where('checkOut', '>=', sevenDaysAgoIso)),
        (snap) => {
          const list = snap.docs.map((d) => {
            const raw = d.data() as Partial<Booking>;
            return { ...raw, bookingMode: raw.bookingMode || 'daily' } as Booking;
          });
          setHotWindowBookings(list);
          hotWinDone = true;
          checkBookingsHydrated();
        },
        handleSnapshotErr
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'bookings'), where('status', 'in', ['in_house', 'reserved'])),
        (snap) => {
          const list = snap.docs.map((d) => {
            const raw = d.data() as Partial<Booking>;
            return { ...raw, bookingMode: raw.bookingMode || 'daily' } as Booking;
          });
          setActiveStatusBookings(list);
          hotActDone = true;
          checkBookingsHydrated();
        },
        handleSnapshotErr
      )
    );

    unsubs.push(
      onSnapshot(collection(db, 'customer_groups'), (snap) => {
        const list = snap.docs.map((d) => d.data() as CustomerGroup);
        list.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0) || a.name.localeCompare(b.name, 'vi'));
        setCustomerGroups(list);
        if (list.length === 0 && !snap.metadata.fromCache && !customerGroupsSeededRef.current) {
          customerGroupsSeededRef.current = true;
          ensureDefaultCustomerGroups().catch(() => { });
        }
      })
    );

    // M1 OPT-1.1: Hot State Transactions = last 14 days (full history loads on-demand in Finance/Detail)
    unsubs.push(
      onSnapshot(
        query(collection(db, 'transactions'), where('date', '>=', fourteenDaysAgoIso)),
        (snap) => {
          const list = snap.docs.map((d) => d.data() as Transaction);
          list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
          setHotTransactions(list);
          markHydrated('finance');
        },
        handleSnapshotErr
      )
    );

    // M1 OPT-1.1: Only open/active maintenances & latest 15 shift handovers
    unsubs.push(
      onSnapshot(
        query(collection(db, 'room_maintenances'), where('status', '!=', 'completed')),
        (snap) => {
          const list = snap.docs.map((d) => d.data() as RoomMaintenance);
          list.sort((a, b) => b.reportedAt.localeCompare(a.reportedAt));
          setMaintenances(list);
        }
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'shift_handovers'), orderBy('createdAt', 'desc'), limit(15)),
        (snap) => {
          const list = snap.docs.map((d) => d.data() as ShiftHandover);
          setShiftHandovers(list);
        }
      )
    );

    // Privacy isolation: only managers/SuperAdmin subscribe to full staff_users list;
    // normal staff ONLY subscribe to their own profile document.
    const canSeeAllStaff =
      staffProfile.role === 'superadmin' ||
      staffProfile.role === 'owner' ||
      Boolean(staffProfile.permissions?.canManageStaff);

    if (canSeeAllStaff) {
      unsubs.push(
        onSnapshot(collection(db, 'staff_users'), (snap) => {
          const list = snap.docs.map((d) => d.data() as StaffUser);
          setStaffUsers(list);
          const me = list.find((u) => u.uid === staffProfile.uid);
          if (me) {
            if (!me.isActive) {
              localStorage.removeItem(LS_STAFF_SESSION);
              setStaffProfile(null);
              setAuthBlockReason('Tài khoản của bạn vừa bị khóa bởi quản trị viên.');
            } else {
              setStaffProfile(me);
            }
          }
        })
      );
    } else {
      unsubs.push(
        onSnapshot(doc(db, 'staff_users', staffProfile.uid), (snap) => {
          if (!snap.exists()) {
            localStorage.removeItem(LS_STAFF_SESSION);
            setStaffProfile(null);
            setAuthBlockReason('Tài khoản của bạn đã bị xóa bởi quản trị viên.');
            return;
          }
          const me = snap.data() as StaffUser;
          if (!me.isActive) {
            localStorage.removeItem(LS_STAFF_SESSION);
            setStaffProfile(null);
            setAuthBlockReason('Tài khoản của bạn vừa bị khóa bởi quản trị viên.');
            return;
          }
          setStaffProfile(me);
          setStaffUsers([me]);
        })
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [
    staffProfile?.uid,
    staffProfile?.isActive,
    staffProfile?.role,
    staffProfile?.permissions?.canManageStaff,
    hydrationAttempt,
  ]);

  // Mark dataLoaded ONLY when all 5 core operational snapshots have resolved
  useEffect(() => {
    const allCoreDone =
      hydrationMap.config &&
      hydrationMap.roomTypes &&
      hydrationMap.rooms &&
      hydrationMap.bookings &&
      hydrationMap.finance;
    if (allCoreDone && !dataLoaded) {
      setDataLoaded(true);
      setHydrationTimedOut(false);
    }
  }, [hydrationMap, dataLoaded]);

  // Elapsed timer & 14-second slow network detector while hydrating
  useEffect(() => {
    if (!staffProfile || !staffProfile.isActive || dataLoaded) return;
    const startedAt = Date.now();
    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setHydrationElapsedSec(elapsed);
      if (elapsed >= 14) {
        setHydrationTimedOut(true);
      }
    }, 500);
    return () => clearInterval(interval);
  }, [staffProfile, dataLoaded, hydrationAttempt]);

  const hydrationSteps: HydrationStep[] = useMemo(
    () => [
      { key: 'config', label: 'Cấu hình khách sạn', done: hydrationMap.config },
      { key: 'roomTypes', label: 'Hạng phòng & Bảng giá', done: hydrationMap.roomTypes },
      { key: 'rooms', label: 'Danh sách 15 phòng khách sạn', done: hydrationMap.rooms },
      { key: 'bookings', label: 'Lịch đặt phòng & Lưu trú', done: hydrationMap.bookings },
      { key: 'finance', label: 'Sổ quỹ & Giao dịch', done: hydrationMap.finance },
    ],
    [hydrationMap]
  );

  const hydrationProgressPct = useMemo(() => {
    if (dataLoaded) return 100;
    const doneCount = hydrationSteps.filter((s) => s.done).length;
    return Math.min(100, Math.round((doneCount / hydrationSteps.length) * 100));
  }, [dataLoaded, hydrationSteps]);

  const dataHydrating = Boolean(staffProfile && staffProfile.isActive && !dataLoaded);

  const actor: ActorInfo = useMemo(
    () => ({
      uid: staffProfile?.uid || firebaseUser?.uid || 'system',
      name: staffProfile?.fullName || staffProfile?.username || firebaseUser?.email || 'Nhân viên',
    }),
    [staffProfile, firebaseUser]
  );

  const isSuperAdmin = staffProfile?.role === 'superadmin' && Boolean(firebaseUser);
  const isAdmin = isSuperAdmin || staffProfile?.role === 'owner';
  const canManageStaff =
    isSuperAdmin ||
    staffProfile?.role === 'owner' ||
    Boolean(staffProfile?.permissions?.canManageStaff);

  const activeRoomTypes = useMemo(
    () => roomTypes.filter((rt) => rt.isActive !== false),
    [roomTypes]
  );
  const activeRooms = useMemo(
    () =>
      rooms.filter((r) => {
        if (r.isActive === false) return false;
        const rt = roomTypes.find((t) => t.id === r.roomTypeId);
        return !rt || rt.isActive !== false;
      }),
    [rooms, roomTypes]
  );
  const activeBookingSources = useMemo(
    () => (hotelConfig.bookingSources || []).filter((s) => s.isActive !== false),
    [hotelConfig.bookingSources]
  );

  const logout = useCallback(async () => {
    // Intentionally preserves Gemini AI config & last-working-model cache across logout
    localStorage.removeItem(LS_STAFF_SESSION);
    if (auth.currentUser) {
      await signOut(auth);
    }
    setStaffProfile(null);
  }, []);

  // Production safeguard: sample data seeding is permanently disabled on operational UI
  const seedSampleHotel = useCallback(async () => {
    notify('Chức năng tạo dữ liệu mẫu đã được khóa vĩnh viễn trên hệ thống vận hành chính thức.', 'warning');
  }, [notify]);

  // M1 OPT-1.1 & 1.2: Merge Hot Bookings + Calendar Window Bookings + Historical Bookings (Hot State always takes precedence)
  const hotBookings = useMemo(() => {
    const map = new Map<string, Booking>();
    for (const b of hotWindowBookings) map.set(b.id, b);
    for (const b of activeStatusBookings) map.set(b.id, b);
    return Array.from(map.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
  }, [hotWindowBookings, activeStatusBookings]);

  const bookings = useMemo(() => {
    const map = new Map<string, Booking>();
    for (const b of historicalBookings) map.set(b.id, b);
    for (const b of calendarWindowBookings) map.set(b.id, b);
    for (const b of hotBookings) map.set(b.id, b);
    return Array.from(map.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
  }, [historicalBookings, calendarWindowBookings, hotBookings]);

  const transactions = useMemo(() => {
    const map = new Map<string, Transaction>();
    for (const t of historicalTransactions) map.set(t.id, t);
    for (const t of hotTransactions) map.set(t.id, t);
    return Array.from(map.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
  }, [historicalTransactions, hotTransactions]);

  // Auto-invalidate monthly RAM cache entries when Hot State updates (new/edited/cancelled bookings)
  const invalidateCalendarCache = useCallback(() => {
    calendarMonthCacheRef.current.clear();
  }, []);

  const patchBookingsInCalendarCache = useCallback((updatedBookings: Booking[]) => {
    if (updatedBookings.length === 0) return;
    const byId = new Map<string, Booking>();
    for (const raw of updatedBookings) {
      byId.set(raw.id, { ...raw, bookingMode: raw.bookingMode || 'daily' });
    }

    // Update all cached YYYY-MM entries in calendarMonthCacheRef
    calendarMonthCacheRef.current.forEach((mList, m) => {
      const mStart = `${m}-01`;
      const mEnd = `${m}-31`;
      const nextMap = new Map<string, Booking>();
      for (const existing of mList) {
        if (!byId.has(existing.id)) {
          nextMap.set(existing.id, existing);
        }
      }
      for (const updated of byId.values()) {
        const ci = updated.checkIn || '';
        const co = updated.bookingMode === 'hourly' ? ci : updated.checkOut || ci;
        if (ci <= mEnd && co >= mStart) {
          nextMap.set(updated.id, updated);
        }
      }
      calendarMonthCacheRef.current.set(m, Array.from(nextMap.values()));
    });

    const mergeList = (prev: Booking[]): Booking[] => {
      const map = new Map<string, Booking>();
      for (const item of prev) map.set(item.id, item);
      for (const item of byId.values()) map.set(item.id, item);
      return Array.from(map.values());
    };

    setCalendarWindowBookings((prev) => mergeList(prev));
    setHistoricalBookings((prev) => (prev.length > 0 ? mergeList(prev) : prev));
  }, []);

  const refreshBookingsByIds = useCallback(
    async (bookingIds: string[]): Promise<Booking[]> => {
      const uniqueIds = Array.from(new Set(bookingIds.filter(Boolean)));
      if (uniqueIds.length === 0) return [];
      const fresh: Booking[] = [];
      for (let i = 0; i < uniqueIds.length; i += 30) {
        const chunk = uniqueIds.slice(i, i + 30);
        const snap = await getDocs(
          query(collection(db, 'bookings'), where(documentId(), 'in', chunk))
        );
        snap.forEach((d) => {
          const raw = d.data() as Partial<Booking>;
          fresh.push({ ...raw, bookingMode: raw.bookingMode || 'daily' } as Booking);
        });
      }
      if (fresh.length > 0) {
        patchBookingsInCalendarCache(fresh);
      }
      return fresh;
    },
    [patchBookingsInCalendarCache]
  );

  const loadBookingsWindow = useCallback(async (startIso: string, endIso: string) => {
    if (!startIso || !endIso || endIso < startIso) return;
    // Compute YYYY-MM month keys covered by [startIso, endIso]
    const months: string[] = [];
    let cursor = startIso.slice(0, 7);
    const endMonth = endIso.slice(0, 7);
    let guard = 0;
    while (cursor <= endMonth && guard < 36) {
      months.push(cursor);
      const [y, m] = cursor.split('-').map(Number);
      const nextY = m === 12 ? y + 1 : y;
      const nextM = m === 12 ? 1 : m + 1;
      cursor = `${nextY}-${String(nextM).padStart(2, '0')}`;
      guard++;
    }

    const allCached = months.every((m) => calendarMonthCacheRef.current.has(m));
    if (allCached) {
      const merged = new Map<string, Booking>();
      for (const m of months) {
        for (const b of calendarMonthCacheRef.current.get(m) || []) {
          merged.set(b.id, b);
        }
      }
      setCalendarWindowBookings(Array.from(merged.values()));
      return;
    }

    setSecondaryLoadingMap((prev) => ({ ...prev, calendarWindow: true }));
    try {
      // Bounded single-field range query on checkOut guarantees 0 missed cross-month stays (up to 95-night stays) without scanning future years
      const upperCheckOut = addDays(endIso, 95);
      const snap = await getDocs(
        query(
          collection(db, 'bookings'),
          where('checkOut', '>=', startIso),
          where('checkOut', '<=', upperCheckOut)
        )
      );
      const inRange: Booking[] = [];
      snap.forEach((d) => {
        const raw = d.data() as Partial<Booking>;
        const b = { ...raw, bookingMode: raw.bookingMode || 'daily' } as Booking;
        if ((b.checkIn || '') <= endIso) {
          inRange.push(b);
        }
      });

      // Partition into YYYY-MM RAM cache
      for (const m of months) {
        const mStart = `${m}-01`;
        const mEnd = `${m}-31`;
        const mList = inRange.filter((b) => {
          const ci = b.checkIn || '';
          const co = b.bookingMode === 'hourly' ? ci : b.checkOut || ci;
          return ci <= mEnd && co >= mStart;
        });
        calendarMonthCacheRef.current.set(m, mList);
      }
      setCalendarWindowBookings(inRange);
    } finally {
      setSecondaryLoadingMap((prev) => ({ ...prev, calendarWindow: false }));
    }
  }, []);

  const ensureGuestsLoaded = useCallback(async (force = false, maxLimit = 500) => {
    if (loadedFlagsRef.current.guests && !force) return;
    setSecondaryLoadingMap((prev) => ({ ...prev, guests: true }));
    try {
      const q =
        maxLimit > 0
          ? query(collection(db, 'guests'), orderBy('updatedAt', 'desc'), limit(maxLimit))
          : collection(db, 'guests');
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => d.data() as Guest);
      list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      setGuests(list);
      loadedFlagsRef.current.guests = true;
    } finally {
      setSecondaryLoadingMap((prev) => ({ ...prev, guests: false }));
    }
  }, []);

  const ensureGroupsLoaded = useCallback(async (force = false) => {
    if (loadedFlagsRef.current.groups && !force) return;
    setSecondaryLoadingMap((prev) => ({ ...prev, groups: true }));
    try {
      const snap = await getDocs(collection(db, 'booking_groups'));
      const list = snap.docs.map((d) => d.data() as BookingGroup);
      list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      setGroups(list);
      loadedFlagsRef.current.groups = true;
    } finally {
      setSecondaryLoadingMap((prev) => ({ ...prev, groups: false }));
    }
  }, []);

  const ensureOtaDataLoaded = useCallback(async (force = false) => {
    if (loadedFlagsRef.current.ota && !force) return;
    setSecondaryLoadingMap((prev) => ({ ...prev, ota: true }));
    try {
      const [batchesSnap, adjSnap, unsettledSnap] = await Promise.all([
        getDocs(collection(db, 'ota_payout_batches')),
        getDocs(collection(db, 'ota_adjustments')),
        getDocs(
          query(
            collection(db, 'bookings'),
            where('otaSettlementStatus', 'in', ['unsettled', 'pending_ota'])
          )
        ),
      ]);
      const batches = batchesSnap.docs.map((d) => d.data() as OtaPayoutBatch);
      batches.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setOtaBatches(batches);

      const adjs = adjSnap.docs.map((d) => d.data() as OtaAdjustment);
      adjs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setOtaAdjustments(adjs);

      const unsettled = unsettledSnap.docs.map((d) => {
        const raw = d.data() as Partial<Booking>;
        return { ...raw, bookingMode: raw.bookingMode || 'daily' } as Booking;
      });
      if (unsettled.length > 0) {
        setHistoricalBookings((prev) => {
          const map = new Map(prev.map((b) => [b.id, b]));
          for (const u of unsettled) map.set(u.id, u);
          return Array.from(map.values());
        });
      }
      loadedFlagsRef.current.ota = true;
    } finally {
      setSecondaryLoadingMap((prev) => ({ ...prev, ota: false }));
    }
  }, []);

  const ensureBookingsHistoryLoaded = useCallback(async (force = false, maxLimit = 500) => {
    if (loadedFlagsRef.current.bookingsHistory && !force) return;
    setSecondaryLoadingMap((prev) => ({ ...prev, bookingsHistory: true }));
    try {
      const q =
        maxLimit > 0
          ? query(collection(db, 'bookings'), orderBy('createdAt', 'desc'), limit(maxLimit))
          : collection(db, 'bookings');
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => {
        const raw = d.data() as Partial<Booking>;
        return { ...raw, bookingMode: raw.bookingMode || 'daily' } as Booking;
      });
      setHistoricalBookings(list);
      loadedFlagsRef.current.bookingsHistory = true;
    } finally {
      setSecondaryLoadingMap((prev) => ({ ...prev, bookingsHistory: false }));
    }
  }, []);

  const ensureFinanceHistoryLoaded = useCallback(async (force = false, maxLimit = 500) => {
    if (loadedFlagsRef.current.financeHistory && !force) return;
    setSecondaryLoadingMap((prev) => ({ ...prev, financeHistory: true }));
    try {
      const txQ =
        maxLimit > 0
          ? query(collection(db, 'transactions'), orderBy('date', 'desc'), limit(maxLimit))
          : collection(db, 'transactions');
      const [txSnap, postAdjSnap] = await Promise.all([
        getDocs(txQ),
        getDocs(collection(db, 'post_checkout_adjustments')),
      ]);
      setHistoricalTransactions(txSnap.docs.map((d) => d.data() as Transaction));
      const pAdj = postAdjSnap.docs.map((d) => d.data() as PostCheckoutAdjustment);
      pAdj.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      setPostCheckoutAdjustments(pAdj);
      loadedFlagsRef.current.financeHistory = true;
    } finally {
      setSecondaryLoadingMap((prev) => ({ ...prev, financeHistory: false }));
    }
  }, []);

  const ensureAuditLogsLoaded = useCallback(async (force = false) => {
    if (loadedFlagsRef.current.auditLogs && !force) return;
    setSecondaryLoadingMap((prev) => ({ ...prev, auditLogs: true }));
    try {
      const snap = await getDocs(
        query(collection(db, 'audit_logs'), orderBy('timestamp', 'desc'), limit(250))
      );
      setAuditLogs(snap.docs.map((d) => d.data() as AuditLog));
      loadedFlagsRef.current.auditLogs = true;
    } finally {
      setSecondaryLoadingMap((prev) => ({ ...prev, auditLogs: false }));
    }
  }, []);

  const loadTransactionsForBookings = useCallback(async (bookingIds: string[]) => {
    const cleanIds = Array.from(new Set(bookingIds.filter(Boolean)));
    if (cleanIds.length === 0) return;
    const fetched: Transaction[] = [];
    for (let i = 0; i < cleanIds.length; i += 10) {
      const chunk = cleanIds.slice(i, i + 10);
      const snap = await getDocs(
        query(collection(db, 'transactions'), where('bookingId', 'in', chunk))
      );
      snap.forEach((d) => fetched.push(d.data() as Transaction));
    }
    if (fetched.length > 0) {
      setHistoricalTransactions((prev) => {
        const map = new Map(prev.map((t) => [t.id, t]));
        for (const t of fetched) map.set(t.id, t);
        return Array.from(map.values());
      });
    }
  }, []);

  // Real-time financial enrichment: synchronize every booking's paidAmount, guestPaid, depositPaid, otaReceivableAmount, and balanceDue with active transactions
  const enrichedBookings = useMemo(() => {
    const txsByBookingId = new Map<string, Transaction[]>();
    for (const tx of transactions) {
      if (!tx.bookingId) continue;
      const arr = txsByBookingId.get(tx.bookingId);
      if (arr) arr.push(tx);
      else txsByBookingId.set(tx.bookingId, [tx]);
    }
    return bookings.map((b) => {
      const bTxs = txsByBookingId.get(b.id) || [];
      const fin = getBookingFinancialSummary(b, bTxs);
      return {
        ...b,
        depositPaid: fin.depositPaid,
        guestPaid: fin.guestPaid,
        paidAmount: fin.guestPaidAtHotel,
        balanceDue: fin.guestBalanceAtHotel,
        otaReceivableAmount: fin.otaReceivableAmount,
      };
    });
  }, [bookings, transactions]);

  // M1 OPT-1.1: Restrict one-time Firestore payment sync strictly to Hot State bookings within the 30-day transaction window
  useEffect(() => {
    if (!dataLoaded || !staffProfile || paymentSyncCheckedRef.current) return;
    const thirtyDaysAgoIso = addDays(todayISO(), -30);
    const txsByBookingId = new Map<string, Transaction[]>();
    for (const tx of hotTransactions) {
      if (!tx.bookingId) continue;
      const arr = txsByBookingId.get(tx.bookingId);
      if (arr) arr.push(tx);
      else txsByBookingId.set(tx.bookingId, [tx]);
    }

    const toFix: Array<{
      id: string;
      depositPaid: number;
      guestPaid: number;
      paidAmount: number;
      balanceDue: number;
      otaReceivableAmount: number;
    }> = [];

    for (const b of hotBookings) {
      if ((b.checkIn || '') < thirtyDaysAgoIso) continue;
      const bTxs = txsByBookingId.get(b.id) || [];
      const fin = getBookingFinancialSummary(b, bTxs);
      const needsUpdate =
        (b.depositPaid || 0) !== fin.depositPaid ||
        (b.guestPaid || 0) !== fin.guestPaid ||
        b.paidAmount !== fin.guestPaidAtHotel ||
        b.balanceDue !== fin.guestBalanceAtHotel ||
        (fin.isOtaCollect && b.otaReceivableAmount !== fin.otaReceivableAmount);
      if (needsUpdate) {
        toFix.push({
          id: b.id,
          depositPaid: fin.depositPaid,
          guestPaid: fin.guestPaid,
          paidAmount: fin.guestPaidAtHotel,
          balanceDue: fin.guestBalanceAtHotel,
          otaReceivableAmount: fin.otaReceivableAmount,
        });
      }
    }

    paymentSyncCheckedRef.current = true;
    if (toFix.length === 0) return;

    (async () => {
      for (let i = 0; i < toFix.length; i += 350) {
        const chunk = toFix.slice(i, i + 350);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.update(doc(db, 'bookings', item.id), {
            depositPaid: item.depositPaid,
            guestPaid: item.guestPaid,
            paidAmount: item.paidAmount,
            balanceDue: item.balanceDue,
            otaReceivableAmount: item.otaReceivableAmount,
          });
        }
        await batch.commit().catch(() => {});
      }
    })();
  }, [dataLoaded, staffProfile, hotBookings, hotTransactions]);

  // v2.2.2 BUG-03: Idempotent auto-migration of `hotel_config/main.bookingSources` (Owner / SuperAdmin only, runs max once/session)
  useEffect(() => {
    if (!dataLoaded || !staffProfile || configMigrationCheckedRef.current) return;
    if (staffProfile.role !== 'owner' && staffProfile.role !== 'superadmin') return;
    configMigrationCheckedRef.current = true;
    ensureBookingSourcesConfig(actor).catch(() => {
      // Non-fatal if offline or read-only
    });
  }, [dataLoaded, staffProfile, actor]);

  const upsertLocalTransaction = useCallback((tx: Transaction) => {
    setHistoricalTransactions((prev) => {
      const idx = prev.findIndex((item) => item.id === tx.id);
      if (idx === -1) return [tx, ...prev];
      const next = [...prev];
      next[idx] = tx;
      return next;
    });
  }, []);

  const removeLocalTransaction = useCallback((txId: string) => {
    setHistoricalTransactions((prev) => prev.filter((item) => item.id !== txId));
  }, []);

  const value: PmsContextValue = {
    firebaseUser,
    authLoading,
    bootstrapInitialized,
    staffProfile,
    authBlockReason,
    actor,
    isSuperAdmin,
    isAdmin,
    canManageStaff,
    loginWithStaffCredentials,
    completeFirstLoginPasswordChange,
    logout,
    hotelConfig,
    formTemplates,
    roomTypes,
    activeRoomTypes,
    rooms,
    activeRooms,
    activeBookingSources,
    bookings: enrichedBookings,
    groups,
    guests,
    customerGroups,
    transactions,
    otaBatches,
    otaAdjustments,
    postCheckoutAdjustments,
    maintenances,
    shiftHandovers,
    staffUsers,
    auditLogs,
    dataLoaded,
    dataHydrating,
    hydrationSteps,
    hydrationProgressPct,
    hydrationElapsedSec,
    hydrationTimedOut,
    hydrationError,
    retryHydration,
    seedSampleHotel,
    notify,
    toasts,
    dismissToast,
    loadBookingsWindow,
    invalidateCalendarCache,
    patchBookingsInCalendarCache,
    refreshBookingsByIds,
    ensureGuestsLoaded,
    ensureGroupsLoaded,
    ensureOtaDataLoaded,
    ensureFinanceHistoryLoaded,
    ensureBookingsHistoryLoaded,
    ensureAuditLogsLoaded,
    loadTransactionsForBookings,
    upsertLocalTransaction,
    removeLocalTransaction,
    secondaryLoadingMap,
    undoBanner,
    triggerUndoBanner,
    clearUndoBanner,
  };

  return <PmsContext.Provider value={value}>{children}</PmsContext.Provider>;
};

export function usePms(): PmsContextValue {
  const ctx = useContext(PmsContext);
  if (!ctx) throw new Error('usePms must be used inside PmsProvider');
  return ctx;
}
