/**
 * Local-First IndexedDB Read Cache + Optimistic Offline Note Outbox for Principia Desktop & Web.
 *
 * Guarantees that when your MacBook is offline (airplane mode / away from Tailscale),
 * all previously opened AI Deep-Read monographs, Research Notes, Bookmarks, Lineage, and
 * Knowledge Ontology views load instantaneously from local IndexedDB, and any newly written
 * notes queue in an offline outbox that auto-flushes when Mac mini connectivity returns!
 */

const DB_NAME = "principia_offline_replica_v1";
const STORE_RESPONSES = "http_get_cache";
const STORE_OUTBOX = "mutation_outbox";

function openReplicaDb(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_RESPONSES)) {
          db.createObjectStore(STORE_RESPONSES, { keyPath: "cacheKey" });
        }
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
          db.createObjectStore(STORE_OUTBOX, { keyPath: "id", autoIncrement: true });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function isCacheableReadPath(path: string): boolean {
  return (
    path.startsWith("/api/artifacts/") ||
    path.startsWith("/api/notes") ||
    path.startsWith("/api/papers") ||
    path.startsWith("/api/ontology") ||
    path.startsWith("/api/lineage") ||
    path.startsWith("/api/pulse") ||
    path.startsWith("/api/radar/stats")
  );
}

export async function putCachedGetResponse(cacheKey: string, data: unknown): Promise<void> {
  const db = await openReplicaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_RESPONSES, "readwrite");
    tx.objectStore(STORE_RESPONSES).put({
      cacheKey,
      data,
      savedAt: Date.now(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function getCachedGetResponse<T>(cacheKey: string): Promise<T | null> {
  const db = await openReplicaDb();
  if (!db) return null;
  return new Promise<T | null>((resolve) => {
    const tx = db.transaction(STORE_RESPONSES, "readonly");
    const req = tx.objectStore(STORE_RESPONSES).get(cacheKey);
    req.onsuccess = () => {
      const rec = req.result as { data: T } | undefined;
      resolve(rec ? rec.data : null);
    };
    req.onerror = () => resolve(null);
  });
}

export async function enqueueOfflineNoteMutation(
  path: string,
  method: string,
  body: string
): Promise<void> {
  const db = await openReplicaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_OUTBOX, "readwrite");
    tx.objectStore(STORE_OUTBOX).add({
      path,
      method,
      body,
      queuedAt: Date.now(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

let _flushing = false;

export async function flushOfflineOutbox(
  sendFn: (path: string, init: RequestInit) => Promise<void>
): Promise<number> {
  if (_flushing) return 0;
  const db = await openReplicaDb();
  if (!db) return 0;

  _flushing = true;
  let flushed = 0;
  try {
    const items = await new Promise<
      Array<{ id: number; path: string; method: string; body: string }>
    >((resolve) => {
      const tx = db.transaction(STORE_OUTBOX, "readonly");
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => resolve((req.result as Array<{ id: number; path: string; method: string; body: string }>) || []);
      req.onerror = () => resolve([]);
    });

    for (const item of items) {
      try {
        await sendFn(item.path, { method: item.method, body: item.body });
        await new Promise<void>((resolve) => {
          const tx = db.transaction(STORE_OUTBOX, "readwrite");
          tx.objectStore(STORE_OUTBOX).delete(item.id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
        flushed += 1;
      } catch {
        break; // Still offline; preserve remaining items in order
      }
    }
  } finally {
    _flushing = false;
  }
  return flushed;
}

export async function getPendingOutboxCount(): Promise<number> {
  const db = await openReplicaDb();
  if (!db) return 0;
  return new Promise<number>((resolve) => {
    const tx = db.transaction(STORE_OUTBOX, "readonly");
    const req = tx.objectStore(STORE_OUTBOX).count();
    req.onsuccess = () => resolve(Number(req.result || 0));
    req.onerror = () => resolve(0);
  });
}
