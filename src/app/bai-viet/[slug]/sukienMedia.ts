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
  // Bộ slide từ PDF: số trang. Mỗi trang là một ảnh lưu riêng, id dạng `${id}~${số trang}`
  pages?: number;
};

/** Id file trong kho cho một trang (bộ slide) hoặc cho cả ảnh/video */
export const fileIdOf = (m: MediaRef, page = 0) => (m.pages ? `${m.id}~${Math.min(Math.max(page, 0), m.pages - 1)}` : m.id);
/** Mọi id file của một mục (để xóa) */
export const allFileIds = (m: MediaRef) => (m.pages ? Array.from({ length: m.pages }, (_, i) => `${m.id}~${i}`) : [m.id]);

// Loại hình không phải file: đồng hồ đếm ngược, vòng quay may mắn
export type Scene =
  | { kind: 'countdown'; seconds: number; label: string; doneText: string }
  | { kind: 'wheel' }
  | { kind: 'canva'; url: string }; // url đã đổi sang dạng nhúng, chỉ tên miền canva.com

/** Đổi link Canva (chỉnh sửa/xem) thành link nhúng chỉ-xem. Trả null nếu không phải link thiết kế Canva. */
export function toCanvaEmbed(input: string): { url: string; wasEdit: boolean } | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !/^(www\.)?canva\.com$/i.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/design\/([A-Za-z0-9_-]+)(?:\/([A-Za-z0-9_-]+))?\/(edit|view|watch)\/?$/);
  if (!m) return null;
  const token = m[2] ? `/${m[2]}` : '';
  return { url: `https://www.canva.com/design/${m[1]}${token}/view?embed`, wasEdit: m[3] === 'edit' };
}

// Kênh riêng giữa bảng điều khiển và trang vòng quay nhúng trong màn chiếu
export const WHEEL_CHANNEL = 'vicedu-sukien-wheel-v1';
export const WHEEL_STORE = 'vicedu-vong-quay-v1'; // khóa lưu danh sách của trang /vong-quay-may-man
export type WheelMsg = { a: 'spin' } | { a: 'close'; remove: boolean } | { a: 'ping' };
export type WheelState = { t: 'wstate'; spinning: boolean; winner: string | null };

export type ScreenMsg =
  | { t: 'scene'; scene: Scene; fade: boolean; seq: number }
  | { t: 'cd'; a: 'pause' | 'play' | 'reset' | 'add'; sec?: number }
  | { t: 'cdstate'; remaining: number; running: boolean; done: boolean }
  | { t: 'lt'; show: boolean; l1: string; l2: string }
  | { t: 'show'; media: MediaRef; fade: boolean; seq: number; page?: number }
  | { t: 'black'; fade: boolean; seq: number }
  | { t: 'logo'; fade: boolean; seq: number; bg?: MediaRef | null } // bg: ảnh nền riêng của sự kiện (nếu có)
  | { t: 'vctl'; a: 'play' | 'pause' | 'restart' }
  | { t: 'hello' } // màn chiếu vừa mở
  | { t: 'ping' } // điều khiển hỏi "màn chiếu còn đó không"
  | { t: 'alive' } // màn chiếu trả lời "còn"
  | { t: 'vstate'; playing: boolean } // màn chiếu báo video đang chạy hay đang dừng
  | { t: 'yt'; id: string; fade: boolean; seq: number } // chiếu video YouTube (id 11 ký tự) lên màn chiếu, tiếng cũng ra màn chiếu
  | { t: 'yctl'; a: 'play' | 'pause' } // tạm dừng / phát tiếp video YouTube trên màn chiếu
  | { t: 'yack'; seq: number } // màn chiếu xác nhận đã nhận lệnh chiếu video YouTube (để biết cửa sổ màn chiếu không phải bản cũ)
  | { t: 'ystate'; playing: boolean; err?: boolean }; // màn chiếu báo video YouTube đang chạy / dừng / bị chặn nhúng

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

/** Tổng dung lượng các file ảnh/video/slide đang lưu trên máy (byte) */
export async function totalFileSize(): Promise<number> {
  try {
    const db = await openDb();
    const total = await new Promise<number>((resolve) => {
      let sum = 0;
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return resolve(sum);
        const v = cur.value as Blob;
        if (v && typeof v.size === 'number') sum += v.size;
        cur.continue();
      };
      req.onerror = () => resolve(sum);
    });
    db.close();
    return total;
  } catch {
    return 0;
  }
}

/** Xóa sạch kho file (kể cả file mồ côi còn sót lại) */
export async function clearAllFiles(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
    db.close();
  } catch {}
}
