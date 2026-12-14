const DB_NAME = 'SolidSquareEditorDB';
const STORE_NAME = 'kv';

const IDB_KEYS = [
  'solid-square-editor-state-v3',
  'solid-square-print-settings-v1',
  'solid-square-ui-lang',
  'solid-square-doc-font-size',
  'solid_doc_manager_view_mode',
  'solid_doc_manager_col_widths',
  'solid_square_merge_split_ratio',
  'solid_square_merge_font_size',
  'solid_square_merge_import_on_left',
  'solid_quick_list_size',
  'solid_quick_list_font_size',
  'solid_sidebar_control_order',
];
const IDB_KEY_SET = new Set(IDB_KEYS);

const memCache = new Map();
let idbAvailable = typeof indexedDB !== 'undefined';
let cachedDb = null;
let dbPromise = null;
let writeQueue = Promise.resolve();

const storageProto = Storage.prototype;
const origGetItem = storageProto.getItem;
const origSetItem = storageProto.setItem;
const origRemoveItem = storageProto.removeItem;

function tryOrigGet(key) {
  try {
    return origGetItem.call(window.localStorage, key);
  } catch {
    return null;
  }
}

function tryOrigSet(key, val) {
  try {
    origSetItem.call(window.localStorage, key, val);
  } catch {
    // Ignore QuotaExceededError so the UI never crashes
  }
}

function tryOrigRemove(key) {
  try {
    origRemoveItem.call(window.localStorage, key);
  } catch {
    // Ignore storage errors
  }
}

function openEditorDb() {
  if (!idbAvailable) return Promise.resolve(null);
  if (cachedDb) return Promise.resolve(cachedDb);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        cachedDb = req.result;
        resolve(cachedDb);
      };
      req.onerror = () => {
        idbAvailable = false;
        resolve(null);
      };
    } catch {
      idbAvailable = false;
      resolve(null);
    }
  });
  return dbPromise;
}

function enqueueIdbWrite(op) {
  const run = writeQueue.then(async () => {
    const db = cachedDb || (await openEditorDb());
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        op(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  });
  writeQueue = run.then(() => undefined);
  return run;
}

async function hydrateEditorStorage() {
  const db = await openEditorDb();
  if (!db) return;

  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          if (typeof cursor.key === 'string' && typeof cursor.value === 'string') {
            memCache.set(cursor.key, cursor.value);
          }
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });

  const toPersist = [];
  const toRemoveFromLocal = [];

  for (const key of IDB_KEYS) {
    const localVal = tryOrigGet(key);
    if (localVal !== null) {
      if (!memCache.has(key)) {
        memCache.set(key, localVal);
        toPersist.push([key, localVal]);
      }
      toRemoveFromLocal.push(key);
    }
  }

  if (toPersist.length > 0) {
    const ok = await enqueueIdbWrite((store) => {
      for (const [k, v] of toPersist) {
        store.put(v, k);
      }
    });
    if (ok) {
      for (const k of toRemoveFromLocal) {
        tryOrigRemove(k);
      }
    }
  } else if (toRemoveFromLocal.length > 0) {
    for (const k of toRemoveFromLocal) {
      tryOrigRemove(k);
    }
  }
}

function installSafeStorageBridge() {
  storageProto.getItem = function (key) {
    const k = String(key);
    if (this === window.localStorage && IDB_KEY_SET.has(k)) {
      if (memCache.has(k)) return memCache.get(k);
      const localVal = tryOrigGet(k);
      if (localVal !== null) {
        memCache.set(k, localVal);
      }
      return localVal;
    }
    try {
      return origGetItem.call(this, k);
    } catch {
      return null;
    }
  };

  storageProto.setItem = function (key, value) {
    const k = String(key);
    const v = String(value);
    if (this === window.localStorage && IDB_KEY_SET.has(k)) {
      memCache.set(k, v);
      if (idbAvailable) {
        void enqueueIdbWrite((store) => {
          store.put(v, k);
        }).then((ok) => {
          if (!ok) {
            tryOrigSet(k, v);
          }
        });
      } else {
        tryOrigSet(k, v);
      }
      return;
    }
    try {
      origSetItem.call(this, k, v);
    } catch {
      // Never throw QuotaExceededError to crash the React tree
    }
  };

  storageProto.removeItem = function (key) {
    const k = String(key);
    if (this === window.localStorage && IDB_KEY_SET.has(k)) {
      memCache.delete(k);
      tryOrigRemove(k);
      if (idbAvailable) {
        void enqueueIdbWrite((store) => {
          store.delete(k);
        });
      }
      return;
    }
    try {
      origRemoveItem.call(this, k);
    } catch {
      // Ignore storage errors
    }
  };
}

(async () => {
  try {
    await hydrateEditorStorage();
  } catch {
    // Continue booting with fallback storage if IDB fails
  }
  installSafeStorageBridge();
  await import('./assets/index-Cc7DWjwQ.js');
})();
