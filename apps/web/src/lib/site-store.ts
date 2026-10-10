import type { OutboxItem, Queued, SitePack } from "@/lib/site-outbox";

/**
 * The phone's own store for the site page (IndexedDB, written by hand: three small stores do not need a
 * library). `packs` holds what the server last said; `outbox` what was entered and waits to be sent, in the order it
 * was entered; `blobs` the photos that wait, by their id. Packs and entries belong to an owner, a workspace and
 * a person in it: on a phone two people use, nobody sees or sends what the other entered. Only the browser
 * runs this.
 */
const NAME = "designos-site";
const VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("packs")) db.createObjectStore("packs");
      if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { autoIncrement: true });
      if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs");
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error("The phone's store cannot be opened"));
    };
  });
}

/** Runs one read or write, and closes the store again. */
async function run<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest<T> | null,
): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const request = work(tx);
      tx.oncomplete = () => {
        resolve(request ? request.result : undefined);
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error("The phone's store refused"));
      };
      tx.onabort = () => {
        reject(tx.error ?? new Error("The phone's store gave up"));
      };
    });
  } finally {
    db.close();
  }
}

interface Stored {
  owner: string;
  item: OutboxItem;
  failed?: string;
}

export const loadPack = (owner: string): Promise<SitePack | undefined> =>
  run<SitePack>(["packs"], "readonly", (tx) => tx.objectStore("packs").get(owner) as IDBRequest<SitePack>);

export async function savePack(owner: string, pack: SitePack): Promise<void> {
  await run(["packs"], "readwrite", (tx) => tx.objectStore("packs").put(pack, owner));
}

/** What waits for this owner, in the order it was entered. */
export async function listQueue(owner: string): Promise<Queued[]> {
  const db = await open();
  try {
    return await new Promise<Queued[]>((resolve, reject) => {
      const out: Queued[] = [];
      const cursor = db.transaction(["outbox"], "readonly").objectStore("outbox").openCursor();
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) {
          resolve(out);
          return;
        }
        const stored = at.value as Stored;
        if (stored.owner === owner)
          out.push({
            key: at.key as number,
            item: stored.item,
            ...(stored.failed ? { failed: stored.failed } : {}),
          });
        at.continue();
      };
      cursor.onerror = () => {
        reject(cursor.error ?? new Error("The phone's store cannot be read"));
      };
    });
  } finally {
    db.close();
  }
}

/**
 * Adds an entry to the outbox (with its picture, for a photo). An entry that takes the place of waiting ones
 * takes the place of the oldest in the order too: a day's log written again still goes before its photos.
 */
export async function enqueue(
  owner: string,
  item: OutboxItem,
  o: { replaces?: readonly number[]; blob?: Blob } = {},
): Promise<void> {
  await run(["outbox", "blobs"], "readwrite", (tx) => {
    const outbox = tx.objectStore("outbox");
    const [place, ...others] = [...(o.replaces ?? [])].sort((a, b) => a - b);
    for (const key of others) outbox.delete(key);
    if (item.kind === "photo" && o.blob) tx.objectStore("blobs").put(o.blob, item.photoId);
    const stored: Stored = { owner, item };
    return place === undefined ? outbox.add(stored) : outbox.put(stored, place);
  });
}

/**
 * Does something with an entry, but only if it is still what it was: an entry written over while it was on its
 * way stays as it is now, to be sent in its turn.
 */
async function ifUnchanged(
  entry: Queued,
  then: (outbox: IDBObjectStore, tx: IDBTransaction, stored: Stored) => void,
): Promise<void> {
  await run(["outbox", "blobs"], "readwrite", (tx) => {
    const outbox = tx.objectStore("outbox");
    const now = outbox.get(entry.key) as IDBRequest<Stored | undefined>;
    now.onsuccess = () => {
      const stored = now.result;
      if (stored && JSON.stringify(stored.item) === JSON.stringify(entry.item)) then(outbox, tx, stored);
    };
    return null;
  });
}

/** Takes an entry that has arrived (or that its owner gives up) out of the outbox, with its picture. */
export async function dequeue(entry: Queued): Promise<void> {
  await ifUnchanged(entry, (outbox, tx) => {
    outbox.delete(entry.key);
    if (entry.item.kind === "photo") tx.objectStore("blobs").delete(entry.item.photoId);
  });
}

/** Marks an entry the server refused for good: it stays to be seen, and is not sent again. */
export async function markFailed(entry: Queued, code: string): Promise<void> {
  await ifUnchanged(entry, (outbox, _tx, stored) => {
    outbox.put({ ...stored, failed: code } satisfies Stored, entry.key);
  });
}

export const blobOf = (photoId: string): Promise<Blob | undefined> =>
  run<Blob>(["blobs"], "readonly", (tx) => tx.objectStore("blobs").get(photoId) as IDBRequest<Blob>);
