import type { Booking, Guest, Occupant } from '../types/pms';
import { normalizePhone, normalizeVietnamese } from './utils';

function addWordTokens(set: Set<string>, raw?: string | null, includeFull = true): void {
  const norm = normalizeVietnamese(raw || '');
  if (!norm) return;
  if (includeFull && norm.length >= 2) {
    set.add(norm);
  }
  const parts = norm.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  for (const p of parts) {
    set.add(p);
  }
}

function addPhoneTokens(set: Set<string>, rawPhone?: string | null): void {
  const digits = normalizePhone(rawPhone || '');
  if (!digits) return;
  set.add(digits);
  if (digits.length >= 4) {
    set.add(digits.slice(-4));
  }
}

/**
 * Generates ~8–20 compact exact-match tokens for Firestore `array-contains` search on `bookings`.
 * Never generates n-gram / substring combinations to keep document & index sizes minimal.
 */
export function buildBookingSearchTokens(params: {
  bookingCode?: string | null;
  gohostBookingCode?: string | null;
  roomNumber?: string | null;
  primaryGuestName?: string | null;
  primaryGuestPhone?: string | null;
  primaryGuestIdNumber?: string | null;
  otaBookingRef?: string | null;
  groupName?: string | null;
  occupants?: Pick<Occupant, 'fullName' | 'phone' | 'idNumber'>[];
}): string[] {
  const tokens = new Set<string>();

  const code = (params.bookingCode || '').trim().toLowerCase();
  if (code) {
    tokens.add(code);
    const numMatch = code.match(/(\d{3,})$/);
    if (numMatch) tokens.add(numMatch[1]);
  }
  const ghCode = (params.gohostBookingCode || '').trim().toLowerCase();
  if (ghCode) tokens.add(ghCode);

  const rn = (params.roomNumber || '').trim().toLowerCase();
  if (rn) {
    tokens.add(rn);
    tokens.add(`p${rn}`);
    tokens.add(`p.${rn}`);
  }

  addWordTokens(tokens, params.primaryGuestName, true);
  addPhoneTokens(tokens, params.primaryGuestPhone);

  const idNum = (params.primaryGuestIdNumber || '').trim().toLowerCase();
  if (idNum.length >= 4) tokens.add(idNum);

  const otaRef = (params.otaBookingRef || '').trim().toLowerCase();
  if (otaRef.length >= 3) tokens.add(otaRef);

  addWordTokens(tokens, params.groupName, false);

  for (const occ of (params.occupants || []).slice(0, 4)) {
    addWordTokens(tokens, occ.fullName, false);
    addPhoneTokens(tokens, occ.phone);
    const occId = (occ.idNumber || '').trim().toLowerCase();
    if (occId.length >= 4) tokens.add(occId);
  }

  return Array.from(tokens).slice(0, 24);
}

/**
 * Generates ~6–16 compact exact-match tokens for Firestore `array-contains` search on `guests`.
 */
export function buildGuestSearchTokens(
  g: Pick<Guest, 'fullName' | 'phone' | 'idNumber'>
): string[] {
  const tokens = new Set<string>();
  addWordTokens(tokens, g.fullName, true);
  addPhoneTokens(tokens, g.phone);
  const idNum = (g.idNumber || '').trim().toLowerCase();
  if (idNum.length >= 4) tokens.add(idNum);
  return Array.from(tokens).slice(0, 20);
}

/**
 * Picks the highest-signal token from a user search query for Firestore `array-contains`.
 */
export function extractPrimarySearchToken(rawQuery: string): string | null {
  const trimmed = rawQuery.trim();
  if (!trimmed) return null;

  // Prefer exact booking code or alphanumeric ID token (e.g. LIK00842, P.202, 0908889999)
  const lower = trimmed.toLowerCase();
  if (/^(lik|gh|load|p\.?)\w*\d+$/i.test(lower)) {
    return lower.replace(/^p\./, 'p');
  }
  const digits = normalizePhone(trimmed);
  if (digits.length >= 4 && digits.length === trimmed.replace(/[\s.-]/g, '').length) {
    return digits;
  }

  const norm = normalizeVietnamese(trimmed);
  const words = norm.split(/[^a-z0-9]+/).filter((w) => w.length >= 2);
  if (words.length === 0) return norm.length >= 1 ? norm : null;

  // Pick the longest token (highest selectivity on Firestore)
  return words.reduce((best, cur) => (cur.length > best.length ? cur : best), words[0]);
}

export function buildBookingTokensFromDoc(b: Partial<Booking>): string[] {
  return buildBookingSearchTokens({
    bookingCode: b.bookingCode,
    gohostBookingCode: (b as { gohostBookingCode?: string }).gohostBookingCode,
    roomNumber: b.roomNumber,
    primaryGuestName: b.primaryGuestName,
    primaryGuestPhone: b.primaryGuestPhone,
    primaryGuestIdNumber: b.primaryGuestIdNumber,
    otaBookingRef: b.otaBookingRef,
    groupName: b.groupName,
    occupants: b.occupants,
  });
}
