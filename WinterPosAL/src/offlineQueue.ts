import type { Sale } from './types';

export const PENDING_SALES_STORAGE_KEY = 'winterpos_pending_sales';

export interface PendingSaleEntry {
  client_uuid: string;
  enqueuedAt: string;
  attempts: number;
  lastError?: string;
  sale: Sale & { client_uuid: string };
}

/**
 * Genera un UUID v4 único para garantizar idempotencia end-to-end (Cliente -> Node -> PostgreSQL)
 */
export function generateClientUuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch (_) {}
  // Fallback RFC4122 v4 seguro
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getPendingSalesQueue(): PendingSaleEntry[] {
  try {
    const raw = localStorage.getItem(PENDING_SALES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function savePendingSalesQueue(entries: PendingSaleEntry[]): void {
  try {
    localStorage.setItem(PENDING_SALES_STORAGE_KEY, JSON.stringify(entries));
  } catch (err) {
    console.error('[OfflineQueue] Error guardando cola en localStorage:', err);
  }
}

export function enqueuePendingSale(sale: Sale & { client_uuid: string }): PendingSaleEntry {
  const queue = getPendingSalesQueue();
  const existing = queue.find((item) => item.client_uuid === sale.client_uuid);
  if (existing) {
    return existing;
  }

  const entry: PendingSaleEntry = {
    client_uuid: sale.client_uuid,
    enqueuedAt: new Date().toISOString(),
    attempts: 0,
    sale
  };
  queue.push(entry);
  savePendingSalesQueue(queue);
  return entry;
}

export function removePendingSale(clientUuid: string): PendingSaleEntry[] {
  const queue = getPendingSalesQueue();
  const next = queue.filter((item) => item.client_uuid !== clientUuid);
  savePendingSalesQueue(next);
  return next;
}

export function markPendingSaleAttempt(clientUuid: string, errorMsg?: string): PendingSaleEntry[] {
  const queue = getPendingSalesQueue();
  const next = queue.map((item) =>
    item.client_uuid === clientUuid
      ? { ...item, attempts: (item.attempts || 0) + 1, lastError: errorMsg || item.lastError }
      : item
  );
  savePendingSalesQueue(next);
  return next;
}

export function getPendingSalesCount(): number {
  return getPendingSalesQueue().length;
}

