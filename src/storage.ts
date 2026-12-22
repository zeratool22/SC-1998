import type { Take } from './recorder';

/**
 * 브라우저 저장소.
 * - 설정: localStorage (작고, 앱을 열 때 바로 필요함)
 * - 녹음 테이크: IndexedDB (긴 녹음도 넉넉히 담고, 저장에 실패하면 실패했다고 알려 줌)
 */

const PREFS_KEY = 'sc-1998:prefs';
/** 예전에 테이크를 담던 localStorage 자리. 남아 있으면 IndexedDB 로 옮깁니다 */
const OLD_TAKES_KEY = 'sc-1998:takes';

const DB_NAME = 'sc-1998';
const TAKES = 'takes';

export function loadPrefs<T>(fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function savePrefs(value: unknown): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(value));
  } catch {
    /* 설정은 저장하지 못해도 이번 연주에는 지장이 없음 */
  }
}

let db: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(TAKES, { keyPath: 'id' });
    req.onsuccess = () => {
      const d = req.result;
      // 브라우저가 연결을 끊으면(사이트 데이터 삭제 등) 다음 저장 때 새로 엽니다
      d.onclose = () => (db = null);
      d.onversionchange = () => {
        d.close();
        db = null;
      };
      resolve(d);
    };
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    db = null; // 다음에 다시 시도할 수 있게
    throw err;
  });
  return db;
}

/** 쓰기가 디스크까지 끝나야(complete) 성공으로 봅니다. 공간이 모자라면 여기서 실패합니다 */
async function write(job: (store: IDBObjectStore) => void): Promise<void> {
  const d = await openDb();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(TAKES, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
    job(tx.objectStore(TAKES));
  });
}

export const saveTake = (take: Take): Promise<void> => write((s) => s.put(take));
export const deleteTake = (id: string): Promise<void> => write((s) => s.delete(id));

function oldTakes(): Take[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(OLD_TAKES_KEY) ?? '[]');
    return Array.isArray(list) ? (list as Take[]) : [];
  } catch {
    return [];
  }
}

/** 저장된 테이크 (최근 것부터). 예전 자리에 남은 테이크는 옮긴 뒤에만 지웁니다 */
export async function loadTakes(): Promise<Take[]> {
  let old = oldTakes();
  if (old.length) {
    try {
      await write((s) => old.forEach((t) => s.put(t)));
      localStorage.removeItem(OLD_TAKES_KEY);
      old = [];
    } catch {
      /* 옮기지 못하면 예전 자리에 그대로 두고, 아래에서 함께 보여 줌 */
    }
  }
  try {
    const d = await openDb();
    const all = await new Promise<Take[]>((resolve, reject) => {
      const req = d.transaction(TAKES).objectStore(TAKES).getAll();
      req.onsuccess = () => resolve(req.result as Take[]);
      req.onerror = () => reject(req.error);
    });
    return [...all, ...old].sort((a, b) => b.createdAt - a.createdAt);
  } catch (err) {
    if (old.length) return old;
    throw err;
  }
}
