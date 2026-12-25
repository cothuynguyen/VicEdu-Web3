// Đóng gói / mở gói một sự kiện (Timeline + ảnh nền + mọi ảnh, video, slide đã gắn) thành MỘT file .vicevent
// để sao lưu hoặc chuyển sang máy khác.
//
// Cấu trúc file: "VICEVT1\n" | 4 byte (độ dài phần đầu, little-endian) | phần đầu JSON | các file nối tiếp nhau.
// Phần đầu ghi danh sách file (id, loại, kích thước) theo đúng thứ tự nối.

const MAGIC = 'VICEVT1\n';

export type PackFile = { id: string; type: string; size: number };
export type PackHeader = {
  v: 1;
  app: 'vicedu-sukien';
  created: string;
  data: unknown; // Timeline (hàng, dòng đang chọn)
  bg: unknown; // ảnh nền riêng của sự kiện
  wheel: { text: string; settings: unknown } | null; // danh sách tên và cài đặt vòng quay
  files: PackFile[];
};

export async function buildPack(
  head: Omit<PackHeader, 'v' | 'app' | 'created' | 'files'>,
  ids: string[],
  getFile: (id: string) => Promise<Blob | undefined>
): Promise<{ blob: Blob; missing: number; count: number }> {
  const parts: Blob[] = [];
  const files: PackFile[] = [];
  let missing = 0;
  for (const id of ids) {
    const b = await getFile(id);
    if (!b) {
      missing += 1;
      continue;
    }
    files.push({ id, type: b.type, size: b.size });
    parts.push(b);
  }
  const header: PackHeader = { v: 1, app: 'vicedu-sukien', created: new Date().toISOString(), ...head, files };
  const headBytes = new TextEncoder().encode(JSON.stringify(header));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, headBytes.length, true);
  const blob = new Blob([MAGIC, len, headBytes, ...parts], { type: 'application/octet-stream' });
  return { blob, missing, count: files.length };
}

export async function readPackHeader(file: File): Promise<{ header: PackHeader; bodyStart: number }> {
  const magic = await file.slice(0, MAGIC.length).text();
  if (magic !== MAGIC) throw new Error('Không phải file sự kiện của VicEdu.');
  const lenBuf = await file.slice(MAGIC.length, MAGIC.length + 4).arrayBuffer();
  const headLen = new DataView(lenBuf).getUint32(0, true);
  if (headLen <= 0 || headLen > 20 * 1024 * 1024) throw new Error('File sự kiện bị hỏng.');
  const start = MAGIC.length + 4;
  const header = JSON.parse(await file.slice(start, start + headLen).text()) as PackHeader;
  if (header?.v !== 1 || header.app !== 'vicedu-sukien' || !Array.isArray(header.files)) throw new Error('File sự kiện không đúng định dạng.');
  return { header, bodyStart: start + headLen };
}

/** Cắt từng file ra khỏi gói, theo đúng thứ tự đã nối */
export function packSlices(file: File, header: PackHeader, bodyStart: number): { id: string; blob: Blob }[] {
  const out: { id: string; blob: Blob }[] = [];
  let off = bodyStart;
  for (const f of header.files) {
    if (typeof f.id !== 'string' || !/^[\w~-]+$/.test(f.id) || !Number.isFinite(f.size) || f.size < 0) throw new Error('File sự kiện bị hỏng.');
    out.push({ id: f.id, blob: file.slice(off, off + f.size, f.type || 'application/octet-stream') });
    off += f.size;
  }
  if (off > file.size) throw new Error('File sự kiện bị cắt cụt (tải chưa xong?).');
  return out;
}
