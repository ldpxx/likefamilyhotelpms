/**
 * Client-side session Firestore reads counter (honest single-tab scope).
 */
let sessionReads = 0;
let lastMeasuredAt = new Date().toISOString();

export function recordSessionReads(count: number): void {
  if (count > 0) {
    sessionReads += count;
    lastMeasuredAt = new Date().toISOString();
  }
}

export function getSessionReadsSnapshot(): {
  sessionReads: number;
  lastMeasuredAt: string;
  source: string;
  scope: string;
} {
  return {
    sessionReads,
    lastMeasuredAt,
    source: 'Bộ đếm truy vấn phiên hiện tại của ứng dụng',
    scope: 'Chỉ tính reads phát sinh trong tab trình duyệt này',
  };
}
