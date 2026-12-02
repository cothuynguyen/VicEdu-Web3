// Phần "luật chơi" tách khỏi giao diện: sau này làm quay quà tặng thì chuyển pickIndex lên máy chủ.

export type Settings = {
  title: string;
  seconds: number;
  slow: boolean;
  volume: number;
  autoRemove: boolean;
  message: string;
  palette: keyof typeof PALETTES;
};

export const PALETTES = {
  vicedu: { name: 'VicEdu', colors: ['#155eef', '#ff8c00', '#0040c1', '#ffd166', '#528bff', '#ffac4d'] },
  rainbow: { name: 'Cầu vồng', colors: ['#e63946', '#f4a261', '#ffd166', '#2a9d8f', '#457b9d', '#8e5fbf'] },
  pastel: { name: 'Dịu mắt', colors: ['#a8d8ff', '#ffd6a5', '#caffbf', '#ffc6ff', '#fdffb6', '#bdb2ff'] },
};

export const DEFAULT_SETTINGS: Settings = {
  title: 'Vòng quay may mắn',
  seconds: 10,
  slow: false,
  volume: 60,
  autoRemove: false,
  message: 'Chúc mừng bạn may mắn!',
  palette: 'vicedu',
};

export const SAMPLE_TEXT = ['An', 'Bình', 'Chi', 'Dũng', 'Giang', 'Hà', 'Khôi', 'Linh'].join('\n');

/** Số ngẫu nhiên nguyên 0..n-1, chia đều (loại phần dư gây lệch). */
export function randomInt(n: number): number {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

export const pickIndex = (entries: string[]) => randomInt(entries.length);

export const toEntries = (text: string) =>
  text.split('\n').map((s) => s.trim()).filter(Boolean);

const titleCase = (s: string) =>
  s.toLocaleLowerCase('vi').replace(/(^|\s)(\S)/g, (_, a, b) => a + b.toLocaleUpperCase('vi'));

/**
 * Lấy 2 chữ cuối của họ tên. Riêng khi chữ đứng trước tên là "Thị" hoặc "Văn"
 * thì lấy 3 chữ, vì gọi "Thị Hà", "Văn Hùng" nghe cụt.
 */
export function shortName(fullName: string): string {
  const words = fullName.normalize('NFC').trim().split(/\s+/);
  const middle = words[words.length - 2]?.toLocaleLowerCase('vi');
  const keep = middle === 'thị' || middle === 'văn' ? 3 : 2;
  return titleCase(words.slice(-keep).join(' '));
}

/**
 * Dán thẳng từ Google Sheet (các cột ngăn nhau bằng Tab):
 * "Họ tên | Số điện thoại"       -> "Ngọc Diệp - 2243"
 * "Họ tên | Lớp | Số điện thoại" -> "Ngọc Diệp - 8A2 - 2243"
 * Dòng khác giữ nguyên.
 */
export function formatPastedLine(line: string): string {
  const cells = line.split('\t').map((c) => c.trim());
  const plain = line.replace(/\t+/g, ' ');
  if (cells.length !== 2 && cells.length !== 3) return plain;
  const name = cells[0];
  const phone = cells[cells.length - 1];
  const digits = phone.replace(/\D/g, '');
  if (!name || !/^[\d\s.+()'-]+$/.test(phone) || digits.length < 8) return plain;
  const lop = cells.length === 3 ? cells[1].replace(/^\s*lớp\s*/i, '').replace(/\s+/g, '').toUpperCase() : '';
  return [shortName(name), lop, digits.slice(-4)].filter(Boolean).join(' - ');
}

const dupKey = (s: string) => s.normalize('NFC').toLocaleLowerCase('vi').replace(/\s+/g, ' ');

export function uniqueEntries(entries: string[]): string[] {
  const seen = new Set<string>();
  return entries.filter((e) => {
    const k = dupKey(e);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---- Link chia sẻ: dữ liệu nằm sau dấu # nên trình duyệt không gửi lên máy chủ ----

export type Shared = { text: string; settings: Settings };

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function encodeShare(data: Shared): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(data));
  const zipped = await pipe(raw, new CompressionStream('deflate-raw'));
  let bin = '';
  zipped.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeShare(code: string): Promise<Shared> {
  const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const raw = await pipe(bytes, new DecompressionStream('deflate-raw'));
  const data = JSON.parse(new TextDecoder().decode(raw));
  if (typeof data?.text !== 'string') throw new Error('Link không hợp lệ');
  return { text: data.text, settings: cleanSettings(data.settings) };
}

/** Dữ liệu từ link hoặc bộ nhớ máy có thể bị sửa tay: chỉ nhận giá trị đúng kiểu. */
export function cleanSettings(input: unknown): Settings {
  const s = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_SETTINGS };
  if (typeof s.title === 'string') out.title = s.title.slice(0, 120);
  if (typeof s.message === 'string') out.message = s.message.slice(0, 120);
  if (typeof s.seconds === 'number') out.seconds = Math.min(30, Math.max(3, s.seconds));
  if (typeof s.volume === 'number') out.volume = Math.min(100, Math.max(0, s.volume));
  if (typeof s.slow === 'boolean') out.slow = s.slow;
  if (typeof s.autoRemove === 'boolean') out.autoRemove = s.autoRemove;
  if (typeof s.palette === 'string' && Object.hasOwn(PALETTES, s.palette)) {
    out.palette = s.palette as Settings['palette'];
  }
  return out;
}
