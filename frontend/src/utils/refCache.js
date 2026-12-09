// Lightweight stale-while-revalidate in-memory cache for reference lists (students, courses, batches)
const store = new Map();
const DEFAULT_TTL_MS = 120000;

export function getCachedRef(key, ttlMs = DEFAULT_TTL_MS) {
  const entry = store.get(key);
  if (!entry) return null;
  const isFresh = Date.now() - entry.ts < ttlMs;
  return {
    data: entry.data,
    isFresh,
    ts: entry.ts
  };
}

export function setCachedRef(key, data) {
  store.set(key, { data, ts: Date.now() });
}

export function clearCachedRef(prefix = null) {
  if (!prefix) {
    store.clear();
    return;
  }
  for (const key of store.keys()) {
    if (String(key).startsWith(prefix)) {
      store.delete(key);
    }
  }
}
