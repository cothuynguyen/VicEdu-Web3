// Kho ảnh/video của màn chiếu sự kiện (lưu trong IndexedDB của trình duyệt trên máy này)
// và kênh liên lạc giữa cửa sổ điều khiển với cửa sổ màn chiếu.

export const CHANNEL_NAME = 'vicedu-sukien-screen-v1';

export type MediaRef = {
  id: string;
  name: string;
  kind: 'image' | 'video';
  // Với video: lấy tiếng từ chính video hay từ nhạc nền
  audio: 'video' | 'music';
  // Cách đặt hình lên màn: vừa khung (thấy đủ, có thể có viền đen) hoặc phủ kín (lấp đầy, có thể bị cắt)
  fit?: 'contain' | 'cover';
};

export type ScreenMsg =
  | { t: 'show'; media: MediaRef; fade: boolean; seq: number }
  | { t: 'black'; fade: boolean; seq: number }
  | { t: 'logo'; fade: boolean; seq: number; bg?: MediaRef | null } // bg: ảnh nền riêng của sự kiện (nếu có)
  | { t: 'vctl'; a: 'play' | 'pause' | 'restart' }
  | { t: 'hello' } // màn chiếu vừa mở
  | { t: 'ping' } // điều khiển hỏi "màn chiếu còn đó không"
  | { t: 'alive' } // màn chiếu trả lời "còn"
  | { t: 'vstate'; playing: boolean }; // màn chiếu báo video đang chạy hay đang dừng

const DB_NAME = 'vicedu-sukien-media';
const STORE = 'files';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putFile(id: string, blob: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

export async function getFile(id: string): Promise<Blob | undefined> {
  const db = await openDb();
  const blob = await new Promise<Blob | undefined>((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
    req.onsuccess = () => resolve(req.result as Blob | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return blob;
}

export async function delFiles(ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      ids.forEach((id) => tx.objectStore(STORE).delete(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
    db.close();
  } catch {}
}
