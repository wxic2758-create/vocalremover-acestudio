// Local on-device IndexedDB handoff for transferring an isolated or processed vocal stem
// seamlessly between TrackVocal tools (Vocal Remover -> Pitch Correction <-> Vocal Enhancer).
// Keeps only the single latest handoff entry locally in the user's browser; never uploads audio.

const DB_NAME = "trackvocal-handoff-v1";
const STORE_NAME = "stems";
const LATEST_KEY = "latest-vocal";

export type VocalHandoffRecord = {
  blob: Blob;
  filename: string;
  sourceLabel: string;
  duration: number;
  createdAt: number;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open handoff store"));
  });
}

export async function saveVocalHandoff(record: Omit<VocalHandoffRecord, "createdAt">): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({ ...record, createdAt: Date.now() }, LATEST_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to store vocal stem"));
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function loadVocalHandoff(): Promise<VocalHandoffRecord | null> {
  try {
    const db = await openDb();
    const record = await new Promise<VocalHandoffRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(LATEST_KEY);
      req.onsuccess = () => resolve((req.result as VocalHandoffRecord | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Failed to read handoff stem"));
    });
    db.close();
    if (!record || !(record.blob instanceof Blob) || record.blob.size === 0) return null;
    // Expire handoff payloads older than 6 hours so stale sessions never surprise returning visitors.
    if (Date.now() - record.createdAt > 6 * 60 * 60 * 1000) return null;
    return record;
  } catch {
    return null;
  }
}

export async function clearVocalHandoff(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(LATEST_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Optional cleanup.
  }
}
