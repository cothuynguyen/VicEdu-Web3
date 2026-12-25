'use client';

// Bảng điều khiển chạy nhạc sự kiện: nửa trái = kho nhạc + trình phát, nửa phải = Timeline.
// Timeline lưu trong localStorage của máy người chạy nhạc (không gửi lên máy chủ).

import { useCallback, useEffect, useRef, useState } from 'react';
import { CHANNEL_NAME, WHEEL_CHANNEL, clearAllFiles, toCanvaEmbed, totalFileSize, allFileIds, fileIdOf, WHEEL_STORE, delFiles, getFile, putFile, type MediaRef, type Scene, type ScreenMsg, type WheelMsg, type WheelState } from './sukienMedia';
import { buildPack, packSlices, readPackHeader } from './sukienPack';
import { formatPastedLine } from '../../vong-quay-may-man/wheel-core';

export type Song = { title: string; url: string };

type Row = { id: string; time: string; content: string; owner: string; note: string; music: string; src: string; audioName?: string; ytShow?: boolean; media?: MediaRef; scene?: Scene };
type SceneLive = { kind: 'scene'; scene: Scene };
type LiveState = 'logo' | 'black' | 'yt' | MediaRef | SceneLive | null;

// Nhạc lấy từ file trên máy: src có dạng `local:<id file>`; file nằm trong kho IndexedDB cùng ảnh/video
const LOCAL_PREFIX = 'local:';
const localIdOf = (src: string) => (src.startsWith(LOCAL_PREFIX) ? src.slice(LOCAL_PREFIX.length) : '');
const localUrls = new Map<string, string>(); // id file -> đường dẫn blob để phát
/** Mọi id file trong kho của một dòng: hình/video/slide và file nhạc */
const rowFileIds = (r: Row) => [...(r.media ? allFileIds(r.media) : []), ...(localIdOf(r.src) ? [localIdOf(r.src)] : [])];
const AUDIO_EXT = /\.(mp3|wav|m4a|ogg|aac|flac)$/i;

const mmss = (totalSec: number) => `${String(Math.floor(totalSec / 60)).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;
type Saved = { meta: string; rows: Row[]; active: number };
type Field = 'time' | 'content' | 'owner' | 'note' | 'music' | 'skip';

const STORE_KEY = 'vicedu-sukien-timeline-v1';
const SPLIT_KEY = 'vicedu-sukien-split-v1';
const BG_KEY = 'vicedu-sukien-bg-v1';

const FIELD_LABEL: Record<Field, string> = {
  skip: 'Bỏ qua',
  time: 'Thời gian',
  content: 'Nội dung',
  owner: 'Phụ trách',
  note: 'Lưu ý',
  music: 'Nhạc',
};
const COLS: { key: Exclude<Field, 'skip'>; label: string; width: string }[] = [
  { key: 'time', label: 'Timeline', width: '92px' },
  { key: 'content', label: 'Nội dung', width: '1.5fr' },
  { key: 'owner', label: 'Phụ trách', width: '1fr' },
  { key: 'note', label: 'Lưu ý', width: '1.2fr' },
  { key: 'music', label: 'Nhạc / Hình', width: '1.2fr' },
];

const uid = () => Math.random().toString(36).slice(2, 9);
const emptyRow = (): Row => ({ id: uid(), time: '', content: '', owner: '', note: '', music: '', src: '' });

// ---------- Nhận diện bảng dán vào ----------

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectField(cell: string): Exclude<Field, 'skip'> | null {
  const n = norm(cell);
  if (!n || n.length > 40) return null;
  if (/\bnhac\b|am thanh|music/.test(n)) return 'music';
  if (/luu y|ghi chu/.test(n)) return 'note';
  if (/nhan su|phu trach|thuc hien/.test(n)) return 'owner';
  if (/timeline|thoi gian|^gio$|thoi diem|^time$/.test(n)) return 'time';
  if (/noi dung|tiet muc|hoat dong|chuong trinh/.test(n)) return 'content';
  return null;
}

const cleanText = (s: string) =>
  s.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

// Google Sheet và Word đều đưa bảng vào clipboard dạng HTML <table>
function gridFromHtml(html: string): string[][] | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (!table) return null;
  table.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  const grid: string[][] = [];
  table.querySelectorAll('tr').forEach((tr) => {
    const out: string[] = [];
    Array.from(tr.children).forEach((td) => {
      if (td.tagName !== 'TD' && td.tagName !== 'TH') return;
      const span = Math.max(1, parseInt(td.getAttribute('colspan') || '1', 10) || 1);
      out.push(cleanText(td.textContent || ''));
      for (let i = 1; i < span; i++) out.push('');
    });
    if (out.length) grid.push(out);
  });
  return grid.length ? grid : null;
}

function gridFromText(text: string): string[][] | null {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (!lines.length) return null;
  const grid = lines.map((l) => l.split('\t').map((c) => cleanText(c.replace(/^"|"$/g, ''))));
  return grid.some((r) => r.length > 1) ? grid : null;
}

function guessHeader(grid: string[][]): { idx: number; map: Field[] } | null {
  for (let i = 0; i < Math.min(grid.length, 8); i++) {
    const map: Field[] = grid[i].map(() => 'skip');
    const seen = new Set<string>();
    grid[i].forEach((cell, c) => {
      const f = detectField(cell);
      if (f && !seen.has(f)) {
        seen.add(f);
        map[c] = f;
      }
    });
    // Dòng tiêu đề thật thì phần lớn ô có chữ đều là tên cột (TIMELINE, NỘI DUNG...).
    // Dòng dữ liệu chỉ tình cờ có 1-2 ô giống tên cột (vd "Tiết mục nhảy..." + "Nhạc") thì không tính.
    const filled = grid[i].filter((c) => c.trim() !== '').length;
    if (seen.size >= 2 && (seen.has('time') || seen.has('content')) && seen.size / Math.max(1, filled) >= 0.5) return { idx: i, map };
  }
  return null;
}

const URL_RE = /https?:\/\/[^\s<>"']+/i;

function buildRows(grid: string[][], map: Field[], firstData: number): Row[] {
  const rows: Row[] = [];
  for (let i = firstData; i < grid.length; i++) {
    const r = emptyRow();
    const parts: Record<string, string[]> = { time: [], content: [], owner: [], note: [], music: [] };
    grid[i].forEach((cell, c) => {
      if (!cell) return;
      const f = map[c];
      if (f && f !== 'skip') parts[f].push(cell);
      if (!r.src) {
        const m = cell.match(URL_RE);
        if (m) r.src = m[0];
      }
    });
    r.time = parts.time.join(' ');
    r.content = parts.content.join('\n');
    r.owner = parts.owner.join('\n');
    r.note = parts.note.join('\n');
    r.music = parts.music.join('\n');
    if (r.music.trim() === r.src) r.music = '';
    if (!(r.time || r.content || r.owner || r.note || r.music || r.src)) continue;
    rows.push(r);
  }
  return rows;
}

// ---------- Trình phát ----------

type Embed = { kind: 'iframe' | 'audio'; url: string };

function toEmbed(src: string): Embed | null {
  const yt = src.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/);
  if (yt) {
    const origin = typeof window !== 'undefined' ? `&origin=${encodeURIComponent(window.location.origin)}` : '';
    return { kind: 'iframe', url: `https://www.youtube.com/embed/${yt[1]}?autoplay=1&rel=0&enablejsapi=1${origin}` };
  }
  const dr = src.match(/drive\.google\.com\/file\/d\/([\w-]+)/) || src.match(/drive\.google\.com\/(?:open|uc)\?[^#]*id=([\w-]+)/);
  if (dr) return { kind: 'iframe', url: `https://drive.google.com/file/d/${dr[1]}/preview` };
  const lid = localIdOf(src);
  if (lid) {
    const u = localUrls.get(lid);
    return u ? { kind: 'audio', url: u } : null;
  }
  if (/\.(mp3|wav|m4a|ogg|aac)(?:[?#].*)?$/i.test(src)) return { kind: 'audio', url: src };
  if (/^https?:\/\//i.test(src)) return { kind: 'iframe', url: src };
  return null;
}

const isYoutube = (src: string) => /youtu\.be\/|youtube\.com\//.test(src);
const ytIdOf = (src: string) => src.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/)?.[1] ?? '';

function hostOf(u: string): string {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
}

// ---------- Thành phần chính ----------

export default function SuKienConsole({ title, songs }: { title: string; songs: Song[] }) {
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<Saved>({ meta: '', rows: [], active: -1 });
  const [split, setSplit] = useState(42); // % chiều rộng nửa trái
  const [dragging, setDragging] = useState(false);
  const [now, setNow] = useState<{ src: string; label: string } | null>(null);
  const [pick, setPick] = useState<string | null>(null); // id dòng đang chọn nhạc
  const [pickUrl, setPickUrl] = useState('');
  const [freeUrl, setFreeUrl] = useState('');
  const [msg, setMsg] = useState('');
  const [pending, setPending] = useState<{ grid: string[][]; map: Field[]; first: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // ----- Màn chiếu (cửa sổ thứ hai) -----
  const chRef = useRef<BroadcastChannel | null>(null);
  const winRef = useRef<Window | null>(null);
  const seqRef = useRef(Date.now()); // tăng dần kể cả khi tải lại trang điều khiển (màn chiếu dùng số này làm khóa lớp)
  const lastMsgRef = useRef<ScreenMsg | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const [screenOn, setScreenOn] = useState(false);
  const [ytScreen, setYtScreen] = useState(false); // bài YouTube đang phát ở màn chiếu (không phát ở cửa sổ này)
  const ytScreenRef = useRef(false);
  const aliveRef = useRef(0);
  const [vPlaying, setVPlaying] = useState(true); // video đang chiếu có đang chạy không
  const [helpOpen, setHelpOpen] = useState(false);
  const [packBusy, setPackBusy] = useState(false);
  const [usedBytes, setUsedBytes] = useState<number | null>(null); // dung lượng ảnh/video/slide đang lưu trên máy
  const [canvaEdit, setCanvaEdit] = useState<{ rowId: string; link: string; err: string } | null>(null);
  const [moreRow, setMoreRow] = useState<string | null>(null); // dòng đang mở menu ⋯ (đếm ngược, vòng quay)
  useEffect(() => {
    if (!moreRow) return;
    const close = () => setMoreRow(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [moreRow]);
  useEffect(() => {
    if (!helpOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHelpOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [helpOpen]);
  const [livePage, setLivePage] = useState(0); // trang đang chiếu của bộ slide
  const [busy, setBusy] = useState(''); // đang xử lý PDF
  const [cd, setCd] = useState({ remaining: 0, running: false, done: false }); // đồng hồ đếm ngược đang chiếu
  const [wheel, setWheel] = useState<{ spinning: boolean; winner: string | null }>({ spinning: false, winner: null });
  const [wheelText, setWheelText] = useState('');
  const [wheelResults, setWheelResults] = useState<{ name: string; time: string }[]>([]);
  const wchRef = useRef<BroadcastChannel | null>(null);
  const [lt, setLt] = useState({ l1: '', l2: '', show: false }); // chữ chèn
  const ltRef = useRef(lt);
  ltRef.current = lt;
  const [sceneEdit, setSceneEdit] = useState<{ rowId: string; min: number; sec: number; label: string; doneText: string } | null>(null);
  const [live, setLive] = useState<LiveState>('logo');
  const [fade, setFade] = useState(true);
  const [autoTake, setAutoTake] = useState(false);
  const autoTakeRef = useRef(false);
  autoTakeRef.current = autoTake;
  const [bg, setBg] = useState<MediaRef | null>(null); // ảnh nền riêng của sự kiện
  const bgRef = useRef<MediaRef | null>(null);
  bgRef.current = bg;

  // ----- Trình phát nhạc: tạm dừng / phát tiếp -----
  const [playing, setPlaying] = useState(false);
  const ifrRef = useRef<HTMLIFrameElement>(null);
  const audRef = useRef<HTMLAudioElement>(null);

  // Nạp dữ liệu đã lưu
  useEffect(() => {
    try {
      const b = localStorage.getItem(BG_KEY);
      if (b) setBg(JSON.parse(b) as MediaRef);
    } catch {}
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const d = JSON.parse(raw) as Saved;
        if (Array.isArray(d.rows)) setData({ meta: d.meta || '', rows: d.rows, active: typeof d.active === 'number' ? d.active : -1 });
      }
      const s = parseFloat(localStorage.getItem(SPLIT_KEY) || '');
      if (s >= 20 && s <= 80) setSplit(s);
    } catch {}
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(data));
    } catch {}
  }, [data, ready]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(SPLIT_KEY, String(Math.round(split * 10) / 10));
    } catch {}
  }, [split, ready]);

  useEffect(() => {
    if (!ready) return;
    try {
      if (bg) localStorage.setItem(BG_KEY, JSON.stringify(bg));
      else localStorage.removeItem(BG_KEY);
    } catch {}
  }, [bg, ready]);

  // Chỉ cuộn bên trong bảng Timeline, không kéo cả trang theo
  useEffect(() => {
    const box = scrollRef.current;
    const row = activeRef.current;
    if (!box || !row) return;
    const top = row.offsetTop - box.clientHeight / 2 + row.offsetHeight / 2;
    box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, [data.active]);

  // Cảnh báo nổi bật (đỏ, ở giữa phía trên, hiện lâu) cho việc quan trọng khi đang diễn
  const [alertMsg, setAlertMsg] = useState('');
  const alertTimer = useRef<number | undefined>(undefined);
  const warn = useCallback((t: string) => {
    setAlertMsg(t);
    window.clearTimeout(alertTimer.current);
    alertTimer.current = window.setTimeout(() => setAlertMsg(''), 20000);
  }, []);
  const ytAckRef = useRef(0);
  const prevScreenOn = useRef(false);
  const flash = useCallback((t: string) => {
    setMsg(t);
    window.setTimeout(() => setMsg(''), 4000);
  }, []);

  const labelOf = useCallback(
    (src: string) =>
      localIdOf(src) ? '🎵 ' + (dataRef.current.rows.find((r) => r.src === src)?.audioName || 'File nhạc') : songs.find((s) => s.url === src)?.title || hostOf(src),
    [songs]
  );

  const play = useCallback(
    (src: string, label?: string) => {
      if (!src) return;
      if (ytScreenRef.current) {
        // Đang chiếu video YouTube ở màn chiếu mà chuyển sang bài khác: màn chiếu về ảnh nền
        ytScreenRef.current = false;
        setYtScreen(false);
        const lg: ScreenMsg = { t: 'logo', fade: false, seq: ++seqRef.current, bg: bgRef.current };
        lastMsgRef.current = lg;
        chRef.current?.postMessage(lg);
        setLive('logo');
      }
      const lid = localIdOf(src);
      if (lid && !localUrls.has(lid)) {
        // Nạp file nhạc từ kho trên máy rồi phát
        void getFile(lid).then((b) => {
          if (!b) {
            flash('Không tìm thấy file nhạc này trên máy (có thể đã bị xóa). Hãy gắn lại file.');
            return;
          }
          localUrls.set(lid, URL.createObjectURL(b));
          setNow({ src, label: label || labelOf(src) });
          setPlaying(true);
        });
        return;
      }
      if (!toEmbed(src)) {
        flash('Link này không phát được trong trang. Hãy kiểm tra lại link.');
        return;
      }
      setNow({ src, label: label || labelOf(src) });
      setPlaying(true); // các trình phát đều tự chạy khi nạp
    },
    [labelOf, flash]
  );

  // Gửi lệnh cho trình phát YouTube đang nhúng (cần enablejsapi=1)
  const ytPost = (obj: Record<string, unknown>) => {
    ifrRef.current?.contentWindow?.postMessage(JSON.stringify(obj), 'https://www.youtube.com');
  };
  const embedNow = now ? toEmbed(now.src) : null;
  // YouTube và file mp3 tạm dừng được; Google Drive và link lạ thì không
  const canPause = !!now && ((!!embedNow && (embedNow.kind === 'audio' || isYoutube(now.src))) || ytScreen);
  const togglePause = () => {
    if (ytScreenRef.current) {
      chRef.current?.postMessage({ t: 'yctl', a: playing ? 'pause' : 'play' } satisfies ScreenMsg);
      setPlaying(!playing);
      return;
    }
    if (!now || !embedNow) return;
    if (embedNow.kind === 'audio') {
      const a = audRef.current;
      if (a) void (a.paused ? a.play() : a.pause());
    } else if (isYoutube(now.src)) {
      ytPost({ event: 'command', func: playing ? 'pauseVideo' : 'playVideo', args: '' });
      setPlaying(!playing); // cập nhật ngay; trạng thái thật sẽ được YouTube báo về
    } else {
      setNow(null);
    }
  };
  // Bài đang phát thì bấm lại = tạm dừng/phát tiếp; bài khác thì chuyển sang bài đó
  const playOrToggle = (src: string, label?: string) => {
    if (now?.src === src && canPause) togglePause();
    else play(src, label);
  };

  // Nghe trạng thái từ YouTube để nút luôn đúng kể cả khi bấm ngay trong khung YouTube
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== 'https://www.youtube.com') return;
      let d: unknown = e.data;
      if (typeof d === 'string') {
        try {
          d = JSON.parse(d);
        } catch {
          return;
        }
      }
      const o = d as { event?: string; info?: unknown };
      let state: number | undefined;
      if (o?.event === 'onStateChange' && typeof o.info === 'number') state = o.info;
      else if (o?.event === 'infoDelivery' && o.info && typeof (o.info as { playerState?: number }).playerState === 'number') state = (o.info as { playerState: number }).playerState;
      if (state === 1 || state === 3) setPlaying(true);
      else if (state === 2 || state === 0 || state === 5) setPlaying(false);
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // ----- Màn chiếu: kênh liên lạc -----
  useEffect(() => {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    chRef.current = ch;
    ch.onmessage = (e: MessageEvent<ScreenMsg>) => {
      const m = e.data;
      if (m?.t === 'hello') {
        aliveRef.current = Date.now();
        setScreenOn(true);
        // Màn chiếu vừa mở hoặc tải lại: gửi lại hình đang chiếu (chưa có gì thì hiện ảnh nền)
        if (!lastMsgRef.current) lastMsgRef.current = { t: 'logo', fade: false, seq: ++seqRef.current, bg: bgRef.current };
        ch.postMessage(lastMsgRef.current);
        if (ltRef.current.show) ch.postMessage({ t: 'lt', ...ltRef.current } satisfies ScreenMsg);
      } else if (m?.t === 'cdstate') {
        setCd({ remaining: m.remaining, running: m.running, done: m.done });
      } else if (m?.t === 'alive') {
        aliveRef.current = Date.now();
        setScreenOn(true);
      } else if (m?.t === 'vstate') {
        setVPlaying(m.playing);
      } else if (m?.t === 'yack') {
        ytAckRef.current = Math.max(ytAckRef.current, m.seq);
      } else if (m?.t === 'ystate') {
        if (!ytScreenRef.current) return;
        setPlaying(m.playing);
        if (m.err) warn('Video này không chiếu được trên màn chiếu (chủ kênh chặn nhúng hoặc link hỏng). Hãy đổi link khác, hoặc bấm "Chỉ phát tiếng ở laptop".');
      }
    };
    // Hỏi thăm màn chiếu mỗi 2 giây: có trả lời thì "Đã kết nối", im quá 5 giây thì coi như đã đóng
    const iv = window.setInterval(() => {
      ch.postMessage({ t: 'ping' } satisfies ScreenMsg);
      if (Date.now() - aliveRef.current > 5000) setScreenOn(false);
    }, 2000);
    ch.postMessage({ t: 'ping' } satisfies ScreenMsg);
    return () => {
      window.clearInterval(iv);
      ch.close();
      chRef.current = null;
    };
  }, []);

  // Màn chiếu đang kết nối mà tự mất (đóng nhầm cửa sổ, treo...): báo to ngay
  useEffect(() => {
    if (prevScreenOn.current && !screenOn) warn('MẤT KẾT NỐI VỚI MÀN CHIẾU. Cửa sổ màn chiếu có thể đã bị đóng. Bấm "Mở màn chiếu" để mở lại, rồi "↻ Gửi lại hình".');
    prevScreenOn.current = screenOn;
  }, [screenOn, warn]);

  const send = useCallback((m: ScreenMsg) => {
    if (m.t === 'show' || m.t === 'black' || m.t === 'logo' || m.t === 'scene' || m.t === 'yt') lastMsgRef.current = m;
    // Màn chiếu chuyển sang hình khác thì video YouTube đang chiếu dừng theo
    if (ytScreenRef.current && (m.t === 'show' || m.t === 'black' || m.t === 'logo' || m.t === 'scene')) {
      ytScreenRef.current = false;
      setYtScreen(false);
      setNow(null);
    }
    chRef.current?.postMessage(m);
  }, []);

  const openScreen = () => {
    const w = window.open(`${window.location.pathname}?chieu=1`, 'vicedu-man-chieu', 'popup=yes,width=1280,height=720');
    if (!w) {
      flash('Trình duyệt đã chặn cửa sổ mới. Hãy cho phép cửa sổ bật lên cho viceduvn.com rồi bấm lại.');
      return;
    }
    winRef.current = w;
    // Nếu máy có màn hình thứ hai (TV/máy chiếu) và Chrome cho phép, đưa cửa sổ sang đó luôn
    type Scr = { isPrimary: boolean; availLeft: number; availTop: number; availWidth: number; availHeight: number };
    const gsd = (window as unknown as { getScreenDetails?: () => Promise<{ screens: Scr[] }> }).getScreenDetails;
    if (gsd) {
      void gsd
        .call(window)
        .then((det) => {
          const ext = det.screens.find((x) => !x.isPrimary);
          if (ext && !w.closed) {
            w.moveTo(ext.availLeft, ext.availTop);
            w.resizeTo(ext.availWidth, ext.availHeight);
          }
        })
        .catch(() => {});
    }
  };

  const resync = () => {
    if (lastMsgRef.current) {
      const m = lastMsgRef.current;
      if (m.t === 'scene' && m.scene.kind === 'countdown') {
        flash('Đồng hồ đếm ngược không gửi lại được (sẽ chạy lại từ đầu). Nếu cần, hãy bấm CHIẾU lại dòng đó.');
        return;
      }
      send(m.t === 'show' || m.t === 'black' || m.t === 'logo' || m.t === 'scene' ? { ...m, fade: false, seq: ++seqRef.current } : m);
    } else {
      send({ t: 'logo', fade: false, seq: ++seqRef.current, bg: bgRef.current });
    }
    flash('Đã gửi lại hình đang chiếu cho màn chiếu.');
  };

  const showSpecial = (kind: 'black' | 'logo') => {
    send(kind === 'logo' ? { t: 'logo', fade, seq: ++seqRef.current, bg: bgRef.current } : { t: 'black', fade, seq: ++seqRef.current });
    setLive(kind);
  };

  // Chiếu video YouTube lên màn chiếu (hình + tiếng ra màn chiếu); cửa sổ này không phát tiếng nữa
  const startYt = (src: string) => {
    const id = ytIdOf(src);
    if (!id) return;
    if (!screenOn) {
      warn('CHƯA MỞ MÀN CHIẾU nên chưa chiếu hình được. Bấm "Mở màn chiếu" rồi bấm lại. Tạm thời nhạc đang phát ở máy này.');
      play(src);
      return;
    }
    const seq = ++seqRef.current;
    send({ t: 'yt', id, fade, seq });
    // Màn chiếu phải xác nhận trong 4 giây; không thì cửa sổ màn chiếu là bản cũ: báo to và phát tiếng ở máy này để không bị im
    window.setTimeout(() => {
      if (ytScreenRef.current && ytAckRef.current < seq) {
        warn('CỬA SỔ MÀN CHIẾU LÀ BẢN CŨ nên không nhận được video. Hãy ĐÓNG cửa sổ màn chiếu, bấm "Mở màn chiếu" lại rồi bấm ▶ lần nữa. Tạm thời nhạc đang phát ở máy này.');
        send({ t: 'logo', fade: false, seq: ++seqRef.current, bg: bgRef.current });
        setLive('logo');
        setNow({ src, label: labelOf(src) });
        setPlaying(true);
      }
    }, 4000);
    ytScreenRef.current = true;
    setYtScreen(true);
    setLive('yt');
    setNow({ src, label: labelOf(src) });
    setPlaying(true);
  };
  // Nút cứu: đang chiếu hình thì chuyển về chỉ phát tiếng ở máy này (bài phát lại từ đầu)
  const ytToLocal = () => {
    const cur = now;
    if (!cur) return;
    send({ t: 'logo', fade, seq: ++seqRef.current, bg: bgRef.current });
    setLive('logo');
    setNow(cur);
    setPlaying(true);
  };
  const stopNow = () => {
    if (ytScreenRef.current) showSpecial('logo');
    setNow(null);
  };

  // ----- Ảnh nền riêng của sự kiện (ảnh từ máy tính hoặc ảnh xuất từ Canva) -----
  const setBgFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      flash('Ảnh nền chỉ nhận file ảnh (PNG, JPG...). Với Canva, hãy tải về dạng ảnh.');
      return;
    }
    const id = 'bg-' + uid() + uid();
    try {
      void navigator.storage?.persist?.();
      await putFile(id, file);
    } catch {
      flash('Không lưu được ảnh nền vào trình duyệt.');
      return;
    }
    const old = bgRef.current;
    const ref: MediaRef = { id, name: file.name, kind: 'image', audio: 'music' };
    setBg(ref);
    if (old) void delFiles([old.id]);
    if (live === 'logo') send({ t: 'logo', fade, seq: ++seqRef.current, bg: ref });
    flash('Đã đổi ảnh nền.');
  };
  const clearBg = () => {
    const old = bgRef.current;
    if (old) void delFiles([old.id]);
    setBg(null);
    if (live === 'logo') send({ t: 'logo', fade, seq: ++seqRef.current, bg: null });
  };

  // Đưa hình (và nhạc) của một dòng lên màn lớn
  const take = (r: Row | undefined) => {
    if (!r) return;
    if (r.ytShow && isYoutube(r.src) && ytIdOf(r.src)) {
      // Dòng karaoke: chiếu video YouTube lên màn chiếu (đang chiếu đúng bài này thì chỉ phát tiếp)
      if (now?.src === r.src && ytScreenRef.current) {
        if (!playing) togglePause();
      } else startYt(r.src);
      return;
    }
    if (r.scene) {
      send({ t: 'scene', scene: r.scene, fade, seq: ++seqRef.current });
      setLive({ kind: 'scene', scene: r.scene });
      if (r.scene.kind === 'countdown') setCd({ remaining: r.scene.seconds, running: true, done: false });
      else if (r.scene.kind === 'wheel') setWheel({ spinning: false, winner: null });
    } else if (r.media) {
      send({ t: 'show', media: r.media, fade, seq: ++seqRef.current, page: 0 });
      setLive(r.media);
      setLivePage(0);
      if (r.media.kind === 'video') setVPlaying(true);
      if (r.media.kind === 'video' && r.media.audio === 'video') {
        setNow(null); // lấy tiếng từ video thì tắt nhạc nền để khỏi chồng tiếng
        return;
      }
    } else {
      showSpecial('logo'); // dòng chưa gắn hình: quay về ảnh nền
    }
    if (r.src) {
      // Đang là bài này thì phát tiếp nếu đang tạm dừng, không bắt đầu lại từ đầu
      if (now?.src === r.src && canPause) {
        if (!playing) togglePause();
      } else play(r.src);
    }
  };
  // Lật trang bộ slide đang chiếu (delta = +1 trang sau, -1 trang trước)
  const slide = (delta: number) => {
    if (typeof live !== 'object' || !live || !('pages' in live) || !live.pages) return;
    const next = Math.min(live.pages - 1, Math.max(0, livePage + delta));
    if (next === livePage) return;
    send({ t: 'show', media: live, fade, seq: ++seqRef.current, page: next });
    setLivePage(next);
  };
  const slideRef = useRef(slide);
  slideRef.current = slide;
  const takeRef = useRef(take);
  takeRef.current = take;
  const specialRef = useRef(showSpecial);
  specialRef.current = showSpecial;

  // ----- Gắn ảnh/video vào dòng -----
  // Gắn file nhạc từ máy (mp3, wav...) vào dòng: lưu trong kho trên máy, đi theo file .vicevent
  const attachAudio = async (rowId: string, file: File) => {
    if (!(file.type.startsWith('audio/') || AUDIO_EXT.test(file.name))) {
      flash('Chỉ nhận file nhạc (mp3, wav, m4a, ogg, aac, flac).');
      return false;
    }
    const id = 'aud-' + uid() + uid();
    try {
      void navigator.storage?.persist?.();
      await putFile(id, file);
    } catch {
      flash('Không lưu được file nhạc vào trình duyệt (có thể đã hết dung lượng).');
      return false;
    }
    const old = dataRef.current.rows.find((r) => r.id === rowId);
    if (old && localIdOf(old.src)) {
      void delFiles([localIdOf(old.src)]);
      localUrls.delete(localIdOf(old.src));
    }
    setRow(rowId, { src: LOCAL_PREFIX + id, audioName: file.name, ytShow: undefined });
    flash('Đã gắn file nhạc: ' + file.name);
    return true;
  };

  // PDF (xuất từ Canva/PowerPoint): vẽ mỗi trang thành một ảnh, lưu trên máy, chiếu bằng phím → ←
  const attachPdf = async (rowId: string, file: File) => {
    if (busy) return;
    const id = uid() + uid();
    let saved = 0;
    try {
      setBusy('Đang mở PDF...');
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      if (doc.numPages > 150) {
        flash('PDF có ' + doc.numPages + ' trang, nhiều hơn mức 150 trang. Hãy tách bớt rồi thử lại.');
        return;
      }
      void navigator.storage?.persist?.();
      for (let n = 1; n <= doc.numPages; n++) {
        setBusy(`Đang xử lý trang ${n}/${doc.numPages}...`);
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, 1920 / base.width) }); // rộng khoảng 1920px, đủ nét cho TV Full HD
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.9));
        if (!blob) throw new Error('canvas');
        await putFile(`${id}~${n - 1}`, blob);
        saved = n;
        page.cleanup();
      }
      const media: MediaRef = { id, name: file.name, kind: 'image', audio: 'music', pages: doc.numPages };
      const old = dataRef.current.rows.find((r) => r.id === rowId)?.media;
      setRow(rowId, { media, scene: undefined });
      if (old) void delFiles(allFileIds(old));
      flash(`Đã nạp ${doc.numPages} trang. Bấm dòng để chiếu, dùng phím → ← để lật trang.`);
    } catch {
      if (saved) void delFiles(Array.from({ length: saved }, (_, i) => `${id}~${i}`));
      flash('Không đọc được file PDF này. Có thể file bị khóa mật khẩu hoặc bị lỗi, hãy xuất lại từ Canva/PowerPoint.');
    } finally {
      setBusy('');
    }
  };

  const attachFile = async (rowId: string, file: File) => {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      await attachPdf(rowId, file);
      return;
    }
    const kind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('image/') ? 'image' : null;
    if (!kind) {
      flash('Chỉ nhận file ảnh, video hoặc PDF.');
      return;
    }
    const id = uid() + uid();
    try {
      void navigator.storage?.persist?.();
      await putFile(id, file);
    } catch {
      flash('Không lưu được file vào trình duyệt (có thể đã hết dung lượng).');
      return;
    }
    const old = dataRef.current.rows.find((r) => r.id === rowId)?.media;
    setRow(rowId, { media: { id, name: file.name, kind, audio: kind === 'video' ? 'video' : 'music' }, scene: undefined });
    if (old) void delFiles(allFileIds(old));
  };
  const removeMedia = (r: Row) => {
    if (r.media) void delFiles(allFileIds(r.media));
    setRow(r.id, { media: undefined });
  };
  const gcMedia = (rows: Row[]) => void delFiles(rows.flatMap(rowFileIds));

  // ----- Vòng quay: lệnh qua kênh riêng, danh sách dùng chung bộ nhớ với trang /vong-quay-may-man -----
  useEffect(() => {
    const ch = new BroadcastChannel(WHEEL_CHANNEL);
    wchRef.current = ch;
    ch.onmessage = (e: MessageEvent<WheelState>) => {
      if (e.data?.t === 'wstate') setWheel({ spinning: e.data.spinning, winner: e.data.winner });
    };
    return () => {
      ch.close();
      wchRef.current = null;
    };
  }, []);
  const wsend = (m: WheelMsg) => wchRef.current?.postMessage(m);
  const readWheelStore = () => {
    try {
      return JSON.parse(localStorage.getItem(WHEEL_STORE) || 'null');
    } catch {
      return null;
    }
  };
  useEffect(() => {
    const load = () => {
      const st = readWheelStore();
      setWheelText(typeof st?.text === 'string' ? st.text : '');
      setWheelResults(Array.isArray(st?.results) ? st.results : []);
    };
    load();
    const onStore = (e: StorageEvent) => {
      if (e.key === WHEEL_STORE) load();
    };
    window.addEventListener('storage', onStore);
    return () => window.removeEventListener('storage', onStore);
  }, []);
  const saveWheelText = (text: string) => {
    setWheelText(text);
    const st = readWheelStore() || {};
    try {
      localStorage.setItem(WHEEL_STORE, JSON.stringify({ ...st, text }));
    } catch {}
  };

  // ----- Chữ chèn (tên tiết mục, đại biểu) -----
  const sendLt = (next: { l1: string; l2: string; show: boolean }) => {
    setLt(next);
    send({ t: 'lt', ...next });
  };
  const toggleLt = () => sendLt({ ...ltRef.current, show: !ltRef.current.show });
  const toggleLtRef = useRef(toggleLt);
  toggleLtRef.current = toggleLt;
  const fillLtFromRow = () => {
    const r = data.rows[data.active];
    if (!r) {
      flash('Hãy chọn một dòng Timeline trước.');
      return;
    }
    const l1 = (r.content || '').split('\n')[0].trim();
    const l2 = (r.owner || '').split('\n')[0].trim();
    sendLt({ l1, l2, show: ltRef.current.show });
  };

  // ----- Đồng hồ đếm ngược: lưu cài đặt cho dòng -----
  const openSceneEdit = (r: Row) => {
    const sc = r.scene?.kind === 'countdown' ? r.scene : null;
    const total = sc ? sc.seconds : 300;
    setSceneEdit({ rowId: r.id, min: Math.floor(total / 60), sec: total % 60, label: sc ? sc.label : 'Chương trình sẽ bắt đầu sau', doneText: sc ? sc.doneText : 'Bắt đầu!' });
  };

  // Phím tắt: Enter = chiếu dòng đang chọn, mũi tên lên/xuống = đổi dòng, B = đen màn, L = logo
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const d = dataRef.current;
      if (e.key === 'Enter') {
        const r = d.rows[d.active];
        if (r) {
          e.preventDefault();
          takeRef.current(r);
        }
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        slideRef.current(e.key === 'ArrowRight' || e.key === 'PageDown' ? 1 : -1);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!d.rows.length) return;
        e.preventDefault();
        const next = Math.max(0, Math.min(d.rows.length - 1, d.active + (e.key === 'ArrowDown' ? 1 : -1)));
        setData((x) => ({ ...x, active: next }));
        if (autoTakeRef.current && next !== d.active) takeRef.current(d.rows[next]); // bật "chiếu luôn" thì mũi tên cũng chiếu
      } else if (e.key === 'b' || e.key === 'B') {
        specialRef.current('black');
      } else if (e.key === 't' || e.key === 'T') {
        toggleLtRef.current();
      } else if (e.key === 'l' || e.key === 'L') {
        specialRef.current('logo');
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // ----- Dán Timeline -----
  const handlePasted = useCallback(
    (html: string, text: string) => {
      const grid = (html && gridFromHtml(html)) || gridFromText(text);
      if (!grid || grid.length < 2) {
        flash('Chưa nhận ra bảng. Hãy chọn cả bảng trong Google Sheet hoặc Word rồi copy lại.');
        return;
      }
      const head = guessHeader(grid);
      if (head) {
        const rows = buildRows(grid, head.map, head.idx + 1);
        if (!rows.length) {
          flash('Nhận ra tiêu đề cột nhưng không có dòng nội dung nào bên dưới.');
          return;
        }
        const meta = grid
          .slice(0, head.idx)
          .map((r) => r.find((c) => c) || '')
          .filter(Boolean)
          .join('\n');
        void delFiles(dataRef.current.rows.flatMap(rowFileIds));
        setData({ meta, rows, active: -1 });
        flash(`Đã nhận ${rows.length} dòng Timeline.`);
      } else {
        const width = Math.max(...grid.slice(0, 8).map((r) => r.length));
        const guess: Field[] = Array.from({ length: width }, (_, i) => (['time', 'content', 'owner', 'note', 'music'] as Field[])[i] || 'skip');
        setPending({ grid, map: guess, first: 0 });
      }
    },
    [flash]
  );

  // Dán bằng Ctrl+V ở bất kỳ đâu trên trang (trừ khi đang gõ trong một ô)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const html = e.clipboardData?.getData('text/html') || '';
      const text = e.clipboardData?.getData('text/plain') || '';
      if (!html && !text) return;
      e.preventDefault();
      if (data.rows.length && !window.confirm('Thay Timeline hiện tại bằng bảng vừa dán?')) return;
      handlePasted(html, text);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [data.rows.length, handlePasted]);

  const pasteButton = async () => {
    try {
      const items = await navigator.clipboard.read();
      let html = '';
      let text = '';
      for (const it of items) {
        if (it.types.includes('text/html')) html = await (await it.getType('text/html')).text();
        if (it.types.includes('text/plain')) text = await (await it.getType('text/plain')).text();
      }
      if (data.rows.length && !window.confirm('Thay Timeline hiện tại bằng bảng vừa dán?')) return;
      handlePasted(html, text);
    } catch {
      flash('Trình duyệt chưa cho đọc bộ nhớ tạm. Hãy bấm Ctrl+V ngay trên trang này.');
    }
  };

  // ----- Sửa Timeline -----
  const setRow = (id: string, patch: Partial<Row>) =>
    setData((d) => ({ ...d, rows: d.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const addRowAfter = (idx: number) =>
    setData((d) => {
      const rows = d.rows.slice();
      rows.splice(idx + 1, 0, emptyRow());
      return { ...d, rows, active: d.active > idx ? d.active + 1 : d.active };
    });
  const delRow = (idx: number) => {
    const dr = data.rows[idx];
    if (dr) void delFiles(rowFileIds(dr));
    setData((d) => ({
      ...d,
      rows: d.rows.filter((_, i) => i !== idx),
      active: d.active === idx ? -1 : d.active > idx ? d.active - 1 : d.active,
    }));
  };

  // ----- Lưu / mở cả sự kiện thành một file .vicevent (sao lưu, chuyển sang máy khác) -----
  useEffect(() => {
    let alive = true;
    void totalFileSize().then((n) => alive && setUsedBytes(n));
    return () => {
      alive = false;
    };
  }, [data.rows, bg, packBusy, busy]);
  const usedText = usedBytes === null ? '' : usedBytes === 0 ? '0 KB' : usedBytes < 1048576 ? `${Math.max(1, Math.round(usedBytes / 1024))} KB` : `${(usedBytes / 1048576).toFixed(usedBytes < 10485760 ? 1 : 0)} MB`;

  // Sự kiện mới: dọn sạch mọi thứ của sự kiện cũ trên máy này
  const newEvent = async () => {
    if (packBusy) return;
    const has = dataRef.current.rows.length > 0 || bgRef.current || usedBytes;
    if (has && !window.confirm('Bắt đầu SỰ KIỆN MỚI?\n\nSẽ xóa khỏi máy này: toàn bộ Timeline, mọi ảnh/video/slide, ảnh nền, danh sách vòng quay và chữ chèn.\nNếu còn cần sự kiện cũ, hãy bấm "Lưu sự kiện" trước. Không thể hoàn tác.')) return;
    await clearAllFiles();
    setData({ meta: '', rows: [], active: -1 });
    setBg(null);
    setLive('logo');
    send({ t: 'logo', fade: false, seq: ++seqRef.current, bg: null });
    sendLt({ l1: '', l2: '', show: false });
    const st = readWheelStore() || {};
    try {
      localStorage.setItem(WHEEL_STORE, JSON.stringify({ ...st, text: '', results: [] }));
    } catch {}
    setWheelText('');
    setWheelResults([]);
    flash('Đã dọn sạch. Trang sẵn sàng cho sự kiện mới.');
  };

  const exportEvent = async () => {
    if (packBusy || !dataRef.current.rows.length) return;
    setPackBusy(true);
    try {
      const rows = dataRef.current.rows;
      const ids = [...rows.flatMap(rowFileIds), ...(bgRef.current ? [bgRef.current.id] : [])];
      const st = readWheelStore();
      const { blob, missing, count } = await buildPack(
        { data: dataRef.current, bg: bgRef.current, wheel: st && typeof st.text === 'string' ? { text: st.text, settings: st.settings ?? null } : null },
        ids,
        getFile
      );
      const d = new Date();
      const name = `su-kien-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.vicevent`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      const mb = Math.max(1, Math.round(blob.size / 1048576));
      flash(`Đã lưu ${name} (${mb} MB, ${count} file ảnh/video/slide). File nằm trong thư mục Tải xuống.${missing ? ` Có ${missing} file bị thiếu trên máy nên chưa đưa vào.` : ''}`);
    } catch {
      flash('Không lưu được file sự kiện. Thử lại, hoặc giảm bớt video nặng.');
    } finally {
      setPackBusy(false);
    }
  };

  const importEvent = async (file: File) => {
    if (packBusy) return;
    setPackBusy(true);
    try {
      const { header, bodyStart } = await readPackHeader(file);
      const slices = packSlices(file, header, bodyStart);
      const have = new Set(slices.map((x) => x.id));
      // Kiểm tra dữ liệu từ file (có thể đến từ máy khác): chỉ nhận đúng kiểu, link Canva dựng lại từ đầu
      const rd = (header.data ?? {}) as { meta?: unknown; rows?: unknown; active?: unknown };
      if (!Array.isArray(rd.rows)) throw new Error('File sự kiện không có Timeline.');
      const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : '');
      const cleanMedia = (m: unknown): MediaRef | undefined => {
        const x = m as Partial<MediaRef> | null;
        if (!x || typeof x.id !== 'string' || !/^[\w-]+$/.test(x.id) || (x.kind !== 'image' && x.kind !== 'video')) return undefined;
        const pages = typeof x.pages === 'number' && x.pages > 0 && x.pages <= 150 ? Math.floor(x.pages) : undefined;
        const ids = pages ? Array.from({ length: pages }, (_, i) => `${x.id}~${i}`) : [x.id];
        if (!ids.every((i) => have.has(i))) return undefined; // thiếu file thì bỏ gắn, tránh dòng hỏng
        return { id: x.id, name: str(x.name, 200) || 'file', kind: x.kind, audio: x.audio === 'video' ? 'video' : 'music', fit: x.fit === 'cover' ? 'cover' : 'contain', ...(pages ? { pages } : {}) };
      };
      const cleanScene = (sc: unknown): Scene | undefined => {
        const x = sc as { kind?: string; seconds?: unknown; label?: unknown; doneText?: unknown; url?: unknown } | null;
        if (!x) return undefined;
        if (x.kind === 'wheel') return { kind: 'wheel' };
        if (x.kind === 'countdown' && typeof x.seconds === 'number' && x.seconds > 0 && x.seconds <= 999 * 60 + 59) {
          return { kind: 'countdown', seconds: Math.floor(x.seconds), label: str(x.label, 200), doneText: str(x.doneText, 200) };
        }
        if (x.kind === 'canva' && typeof x.url === 'string') {
          const c = toCanvaEmbed(x.url);
          return c ? { kind: 'canva', url: c.url } : undefined;
        }
        return undefined;
      };
      const rows: Row[] = (rd.rows as Partial<Row>[]).slice(0, 500).map((r) => {
        const media = cleanMedia(r?.media);
        return {
          id: uid(),
          time: str(r?.time),
          content: str(r?.content),
          owner: str(r?.owner),
          note: str(r?.note),
          music: str(r?.music),
          src: ((): string => {
            const sv = str(r?.src, 2000);
            const lid = localIdOf(sv);
            if (!lid) return sv;
            return /^[\w-]+$/.test(lid) && have.has(lid) ? sv : ''; // file nhạc thiếu trong gói thì bỏ
          })(),
          audioName: str(r?.audioName, 200) || undefined,
          ...(r?.ytShow === true ? { ytShow: true } : {}),
          ...(media ? { media } : {}),
          ...(!media && r?.scene ? (() => { const sc = cleanScene(r.scene); return sc ? { scene: sc } : {}; })() : {}),
        };
      });
      const bgNew = cleanMedia(header.bg);
      if (dataRef.current.rows.length && !window.confirm(`Mở sự kiện này sẽ THAY Timeline hiện tại (${dataRef.current.rows.length} dòng) và xóa ảnh/video đang lưu trên máy. Nếu cần, hãy bấm "Lưu sự kiện" trước. Tiếp tục?`)) return;

      // Xóa hình cũ rồi ghi hình mới vào kho trên máy
      gcMedia(dataRef.current.rows);
      if (bgRef.current) await delFiles([bgRef.current.id]);
      void navigator.storage?.persist?.();
      for (const sl of slices) await putFile(sl.id, sl.blob);

      const active = typeof rd.active === 'number' && rd.active >= -1 && rd.active < rows.length ? Math.floor(rd.active) : -1;
      setData({ meta: str(rd.meta, 2000), rows, active });
      setBg(bgNew ?? null);
      setLive('logo');
      send({ t: 'logo', fade: false, seq: ++seqRef.current, bg: bgNew ?? null });

      const w = header.wheel;
      if (w && typeof w.text === 'string') {
        const st = readWheelStore() || {};
        try {
          localStorage.setItem(WHEEL_STORE, JSON.stringify({ ...st, text: w.text.slice(0, 200000), settings: w.settings ?? st.settings, results: [] }));
        } catch {}
        setWheelText(w.text.slice(0, 200000));
      }
      flash(`Đã mở sự kiện: ${rows.length} dòng Timeline, ${slices.length} file ảnh/video/slide.`);
    } catch (e) {
      flash(e instanceof Error && e.message ? e.message : 'Không mở được file sự kiện.');
    } finally {
      setPackBusy(false);
    }
  };

  // ----- Thanh kéo chia đôi -----
  const onDrag = (e: React.PointerEvent) => {
    if (!dragging || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    setSplit(Math.min(75, Math.max(22, pct)));
  };

  const embed = now ? toEmbed(now.src) : null;
  const activeRow = data.rows[data.active];
  const previewItem: LiveState = !activeRow ? null : activeRow.scene ? { kind: 'scene', scene: activeRow.scene } : (activeRow.media ?? 'logo');
  const pickRow = pick ? data.rows.find((r) => r.id === pick) : null;

  return (
    <div className="sk-wrap" ref={wrapRef} onPointerMove={onDrag} onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)}>
      {/* ===== Nửa trái: Màn chiếu ở trên, nhạc nền ở dưới ===== */}
      <section className="sk-pane sk-left" style={{ flexBasis: `${split}%` }}>
        {/* ===== Màn chiếu: xem trước / đang chiếu ===== */}
        <div className="sk-stage">
          <div className="sk-stage-bar">
            <b>Màn chiếu</b>
            <span className={'sk-status' + (screenOn ? ' on' : '')}>{screenOn ? '● Màn chiếu đang mở và đã kết nối' : '○ Chưa mở màn chiếu'}</span>
            {screenOn ? (
              <button type="button" className="sk-mini sk-open" onClick={resync} title="Dùng khi màn chiếu hiện sai hình hoặc không đổi hình: gửi lại hình đang chiếu">
                ↻ Gửi lại hình
              </button>
            ) : (
              <button type="button" className="sk-mini sk-open sk-open-main" onClick={openScreen}>
                Mở màn chiếu
              </button>
            )}
          </div>
          <div className="sk-pv-grid">
            <div>
              <div className="sk-pv-label">XEM TRƯỚC (dòng đang chọn)</div>
              <div className="sk-pv-box">
                <Thumb item={previewItem === 'logo' && bg ? bg : previewItem} empty="Chọn một dòng Timeline" cdSec={previewItem && typeof previewItem === 'object' && previewItem.kind === 'scene' && previewItem.scene.kind === 'countdown' ? previewItem.scene.seconds : undefined} />
              </div>
            </div>
            <div>
              <div className="sk-pv-label live">ĐANG CHIẾU</div>
              <div className="sk-pv-box live">
                <Thumb item={live === 'logo' && bg ? bg : live} empty="" cdSec={cd.remaining} page={livePage} />
              </div>
            </div>
          </div>
          <div className="sk-stage-btns">
            <button type="button" className="sk-take" disabled={data.active < 0} onClick={() => take(data.rows[data.active])} title="Phím tắt: Enter">
              ▶ CHIẾU
            </button>
            <button type="button" className="sk-ctl" onClick={() => showSpecial('black')} title="Phím tắt: B">
              Đen màn hình
            </button>
            <button type="button" className="sk-ctl" onClick={() => showSpecial('logo')} title="Phím tắt: L">
              Về ảnh nền
            </button>
            {typeof live === 'object' && live && live.kind === 'video' && (
              <>
                <button type="button" className={'sk-ctl' + (vPlaying ? '' : ' sk-ctl-on')} onClick={() => send({ t: 'vctl', a: vPlaying ? 'pause' : 'play' })}>
                  {vPlaying ? '⏸ Tạm dừng video' : '▶ Phát tiếp video'}
                </button>
                <button type="button" className="sk-ctl" onClick={() => send({ t: 'vctl', a: 'restart' })}>
                  ↺ Chiếu lại từ đầu
                </button>
              </>
            )}
          </div>
          {typeof live === 'object' && live && 'pages' in live && live.pages ? (
            <div className="sk-panel">
              <div className="sk-panel-h">
                <b>📑 Slide</b>
                <span className="sk-cd-big">
                  {livePage + 1}/{live.pages}
                </span>
              </div>
              <div className="sk-stage-btns">
                <button type="button" className="sk-ctl" disabled={livePage <= 0} onClick={() => slide(-1)}>
                  ◀ Trang trước
                </button>
                <button type="button" className="sk-take" disabled={livePage >= live.pages - 1} onClick={() => slide(1)}>
                  Trang sau ▶
                </button>
              </div>
              <div className="sk-small">Phím → hoặc PageDown: trang sau · ← hoặc PageUp: trang trước (bút bấm slide cũng dùng được)</div>
            </div>
          ) : null}
          {typeof live === 'object' && live && live.kind === 'scene' && live.scene.kind === 'canva' && (
            <div className="sk-panel">
              <div className="sk-panel-h">
                <b>🎨 Canva đang chiếu</b>
              </div>
              <div className="sk-small">
                Lật slide ngay trên cửa sổ màn chiếu: bấm chuột vào màn chiếu rồi dùng phím → ← hoặc bấm mũi tên của Canva. Cửa sổ điều khiển không lật được vì Canva là trang của họ. Cần mạng ổn định.
              </div>
            </div>
          )}
          {typeof live === 'object' && live && live.kind === 'scene' && live.scene.kind === 'countdown' && (
            <div className="sk-panel">
              <div className="sk-panel-h">
                <b>⏱ Đồng hồ đếm ngược</b>
                <span className={'sk-cd-big' + (cd.done ? ' done' : '')}>{cd.done ? 'HẾT GIỜ' : mmss(cd.remaining)}</span>
              </div>
              <div className="sk-stage-btns">
                <button type="button" className={'sk-ctl' + (cd.running ? '' : ' sk-ctl-on')} onClick={() => send({ t: 'cd', a: cd.running ? 'pause' : 'play' })}>
                  {cd.running ? '⏸ Tạm dừng' : '▶ Tiếp tục'}
                </button>
                <button type="button" className="sk-ctl" onClick={() => send({ t: 'cd', a: 'reset' })}>
                  ↺ Đặt lại
                </button>
                <button type="button" className="sk-ctl" onClick={() => send({ t: 'cd', a: 'add', sec: 60 })}>
                  +1 phút
                </button>
                <button type="button" className="sk-ctl" onClick={() => send({ t: 'cd', a: 'add', sec: -60 })}>
                  −1 phút
                </button>
                <button type="button" className="sk-ctl" onClick={() => send({ t: 'cd', a: 'add', sec: 10 })}>
                  +10 giây
                </button>
              </div>
            </div>
          )}
          {typeof live === 'object' && live && live.kind === 'scene' && live.scene.kind === 'wheel' && (
            <div className="sk-panel">
              <div className="sk-panel-h">
                <b>🎡 Vòng quay may mắn</b>
                <span className="sk-small">{wheel.spinning ? 'Đang quay...' : wheel.winner ? 'Có người trúng' : 'Sẵn sàng'}</span>
              </div>
              <div className="sk-stage-btns">
                <button type="button" className="sk-take" disabled={wheel.spinning || !!wheel.winner} onClick={() => wsend({ a: 'spin' })}>
                  🎡 QUAY
                </button>
              </div>
              {wheel.winner && (
                <div className="sk-winner">
                  <div>
                    🎉 <b>{wheel.winner}</b>
                  </div>
                  <div className="sk-stage-btns">
                    <button type="button" className="sk-ctl" onClick={() => wsend({ a: 'close', remove: false })}>
                      Giữ lại tên
                    </button>
                    <button type="button" className="sk-ctl sk-ctl-on" onClick={() => wsend({ a: 'close', remove: true })}>
                      Xóa tên này, quay tiếp
                    </button>
                  </div>
                </div>
              )}
              <details className="sk-wheel-list">
                <summary>Danh sách vòng quay ({wheelText.split('\n').filter((x) => x.trim()).length} tên)</summary>
                <textarea
                  value={wheelText}
                  disabled={wheel.spinning}
                  rows={6}
                  spellCheck={false}
                  placeholder={'Mỗi dòng một tên. Ví dụ:\nNgọc Diệp - 8A2 - 2243\nCó thể dán thẳng từ Google Sheet'}
                  onChange={(e) => saveWheelText(e.target.value)}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData('text/plain');
                    if (!pasted.includes('\t')) return;
                    e.preventDefault();
                    const clean = pasted.replace(/\r/g, '').split('\n').map(formatPastedLine).join('\n');
                    const el = e.currentTarget;
                    saveWheelText(wheelText.slice(0, el.selectionStart) + clean + wheelText.slice(el.selectionEnd));
                  }}
                />
              </details>
              {wheelResults.length > 0 && (
                <div className="sk-small">
                  Đã trúng gần đây: {wheelResults.slice(0, 5).map((x) => x.name).join(' · ')}
                </div>
              )}
            </div>
          )}
          {busy && <div className="sk-panel sk-busy">⏳ {busy}</div>}
          <div className="sk-panel sk-lt-panel">
            <div className="sk-panel-h">
              <b>Chữ chèn</b>
              <span className="sk-small">đè lên hình, phím tắt T</span>
            </div>
            <input
              value={lt.l1}
              placeholder="Dòng chính: tên tiết mục, tên đại biểu"
              onChange={(e) => sendLt({ ...lt, l1: e.target.value })}
            />
            <input
              value={lt.l2}
              placeholder="Dòng phụ: chức danh, đơn vị (có thể bỏ trống)"
              onChange={(e) => sendLt({ ...lt, l2: e.target.value })}
            />
            <div className="sk-stage-btns">
              <button type="button" className={'sk-ctl' + (lt.show ? ' sk-ctl-on' : '')} onClick={toggleLt}>
                {lt.show ? '✕ Ẩn chữ chèn' : 'Hiện chữ chèn'}
              </button>
              <button type="button" className="sk-ctl" onClick={fillLtFromRow}>
                Lấy từ dòng đang chọn
              </button>
            </div>
          </div>
          <div className="sk-bg-row">
            <span className="sk-small">
              Ảnh nền: <b>{bg ? bg.name : 'Logo VicEdu (mặc định)'}</b>
            </span>
            <label className="sk-mini sk-file" title="Chọn ảnh nền cho sự kiện này (ảnh từ máy tính hoặc ảnh xuất từ Canva)">
              Đổi ảnh nền
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void setBgFile(f);
                }}
              />
            </label>
            {bg && (
              <button type="button" className="sk-mini" onClick={clearBg}>
                Về logo mặc định
              </button>
            )}
          </div>
          <div className="sk-stage-opts">
            <label>
              <input type="checkbox" checked={fade} onChange={(e) => setFade(e.target.checked)} /> Mờ dần khi chuyển hình
            </label>
            <label>
              <input type="checkbox" checked={autoTake} onChange={(e) => setAutoTake(e.target.checked)} /> Bấm dòng là chiếu luôn
            </label>
          </div>
          <div className="sk-small">Phím tắt: Enter chiếu · ↑ ↓ đổi dòng · B đen màn · L ảnh nền · T chữ chèn</div>
        </div>

        {/* ===== Nhạc nền ===== */}
        <h1 className="sk-h1 sk-h1-music">{title}</h1>

        <div className="sk-player">
          {now && ytScreen ? (
            <div className="sk-player-empty">📺 Video đang chiếu trên màn chiếu (hình và tiếng ra màn chiếu). Điều khiển bằng các nút bên dưới.</div>
          ) : now && embed ? (
            embed.kind === 'audio' ? (
              <audio
                key={now.src}
                ref={audRef}
                controls
                autoPlay
                src={embed.url}
                style={{ width: '100%' }}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
              />
            ) : (
              <iframe
                key={now.src}
                ref={ifrRef}
                src={embed.url}
                title={now.label}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                className="sk-iframe"
                onLoad={() => {
                  if (isYoutube(now.src)) ytPost({ event: 'listening', id: 1, channel: 'widget' });
                }}
              />
            )
          ) : (
            <div className="sk-player-empty">Chọn một bài bên dưới hoặc bấm ▶ ở dòng Timeline để phát</div>
          )}
        </div>
        {now && (
          <div className="sk-now">
            <span>
              {playing ? 'Đang phát' : 'Tạm dừng'}: <b>{now.label}</b>
            </span>
            <span className="sk-now-btns">
              {canPause && (
                <button type="button" className="sk-pp" onClick={togglePause}>
                  {playing ? '⏸ Tạm dừng' : '▶ Phát tiếp'}
                </button>
              )}
              {isYoutube(now.src) && (ytScreen ? (
                <button type="button" className="sk-pp" onClick={ytToLocal}>
                  🔈 Chỉ phát tiếng ở laptop
                </button>
              ) : (
                <button type="button" className="sk-pp" onClick={() => startYt(now.src)}>
                  📺 Chiếu hình lên màn chiếu
                </button>
              ))}
              <a href={now.src} target="_blank" rel="noopener noreferrer">
                Mở tab mới
              </a>
              <button type="button" onClick={stopNow}>
                Dừng hẳn
              </button>
            </span>
          </div>
        )}

        <div className="sk-songs">
          {songs.map((s, i) => (
            <button key={s.url + i} type="button" className={'sk-song' + (now?.src === s.url ? ' on' : '')} onClick={() => playOrToggle(s.url, s.title)}>
              <span className="sk-song-ic">{now?.src === s.url ? (playing ? '⏸' : '▶') : '▶'}</span>
              <span>{s.title}</span>
            </button>
          ))}
        </div>

        <form
          className="sk-free"
          onSubmit={(e) => {
            e.preventDefault();
            play(freeUrl.trim());
          }}
        >
          <input value={freeUrl} onChange={(e) => setFreeUrl(e.target.value)} placeholder="Dán link YouTube / Google Drive / mp3 để phát ngay" />
          <button type="submit" disabled={!freeUrl.trim()}>
            Phát
          </button>
        </form>
      </section>

      {/* ===== Thanh kéo ===== */}
      <div
        className={'sk-bar' + (dragging ? ' on' : '')}
        role="separator"
        aria-orientation="vertical"
        title="Kéo để đổi tỷ lệ. Bấm đúp để về mặc định"
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          setDragging(true);
        }}
        onDoubleClick={() => setSplit(42)}
      />

      {/* ===== Nửa phải: Timeline ===== */}
      <section className="sk-pane sk-right">
        <div className="sk-toolbar">
          <strong>Timeline chương trình</strong>
          <span className="sk-toolbar-btns">
            <button type="button" onClick={pasteButton}>
              Dán Timeline
            </button>
            <button type="button" className="sk-ghost" disabled={packBusy || data.rows.length === 0} onClick={exportEvent} title="Lưu cả sự kiện (Timeline, ảnh, video, slide) thành một file để sao lưu hoặc mang sang máy khác">
              {packBusy ? '⏳ ...' : '⬇ Lưu sự kiện'}
            </button>
            <button type="button" className="sk-ghost sk-danger" disabled={packBusy} onClick={newEvent} title="Xóa sạch sự kiện cũ trên máy này để bắt đầu sự kiện mới">
              ✦ Sự kiện mới
            </button>
            <label className={'sk-ghost sk-file sk-btnlike' + (packBusy ? ' disabled' : '')} title="Mở một file .vicevent đã lưu trước đó">
              ⬆ Mở sự kiện
              <input
                type="file"
                accept=".vicevent"
                hidden
                disabled={packBusy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void importEvent(f);
                }}
              />
            </label>
            <button type="button" className="sk-ghost" onClick={() => setHelpOpen(true)} title="Xem hướng dẫn sử dụng cho người mới">
              ❓ Hướng dẫn
            </button>
          </span>
        </div>
        {usedText && (
          <div className="sk-usage" title="Dung lượng ảnh, video, slide đang lưu trong trình duyệt trên máy này">
            Đang lưu trên máy: <b>{usedText}</b> ảnh/video/slide
          </div>
        )}
        {msg && <div className="sk-msg">{msg}</div>}

        {!ready ? null : data.rows.length === 0 ? (
          <div className="sk-empty">
            <div className="sk-empty-box">
              <p className="sk-empty-t">Chưa có Timeline</p>
              <p>
                Mở bảng trong Google Sheet hoặc Word, chọn cả bảng, bấm <b>Ctrl+C</b>, rồi quay lại đây bấm <b>Ctrl+V</b>.
              </p>
              <p className="sk-small">Trang tự nhận các cột Timeline, Nội dung, Phụ trách, Lưu ý, Nhạc. Dữ liệu chỉ lưu trên máy này.</p>
              <p className="sk-small">
                Lần đầu dùng? Bấm{' '}
                <button type="button" className="sk-link" onClick={() => setHelpOpen(true)}>
                  ❓ Hướng dẫn
                </button>{' '}
                để xem cách làm từng bước.
              </p>
              <button type="button" onClick={pasteButton}>
                Dán từ bộ nhớ tạm
              </button>
              <button type="button" className="sk-ghost" onClick={() => setData({ meta: '', rows: [emptyRow()], active: -1 })}>
                Hoặc tự nhập từ đầu
              </button>
            </div>
          </div>
        ) : (
          <div className="sk-table-scroll" ref={scrollRef}>
            {data.meta && (
              <div className="sk-meta">
                {data.meta}
                <button type="button" className="sk-link" onClick={() => setData((d) => ({ ...d, meta: '' }))} title="Bỏ dòng chữ đầu bảng này">
                  {' '}
                  × bỏ
                </button>
              </div>
            )}
            <div className="sk-grid sk-head">
              <span />
              {COLS.map((c) => (
                <span key={c.key}>{c.label}</span>
              ))}
              <span />
            </div>
            {data.rows.map((r, i) => {
              const isActive = i === data.active;
              const past = data.active >= 0 && i < data.active;
              return (
                <div
                  key={r.id}
                  ref={isActive ? activeRef : undefined}
                  className={'sk-grid sk-row' + (isActive ? ' active' : '') + (past ? ' past' : '')}
                  onClick={() => {
                    setData((d) => (d.active === i ? d : { ...d, active: i }));
                    if (autoTake) take(r);
                  }}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes('Files')) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    const f = e.dataTransfer.files?.[0];
                    if (!f) return;
                    e.preventDefault();
                    void attachFile(r.id, f);
                  }}
                >
                  <span className="sk-gutter">
                    <button
                      type="button"
                      className={'sk-dot' + (isActive ? ' on' : '')}
                      title="Đánh dấu đang ở dòng này"
                      onClick={(e) => {
                        e.stopPropagation();
                        const turnOn = data.active !== i;
                        setData((d) => ({ ...d, active: d.active === i ? -1 : i }));
                        if (turnOn && autoTake) take(r);
                      }}
                    >
                      {isActive ? '●' : i + 1}
                    </button>
                  </span>
                  <Cell value={r.time} onChange={(v) => setRow(r.id, { time: v })} />
                  <Cell value={r.content} onChange={(v) => setRow(r.id, { content: v })} />
                  <Cell value={r.owner} onChange={(v) => setRow(r.id, { owner: v })} />
                  <Cell value={r.note} onChange={(v) => setRow(r.id, { note: v })} />
                  <div className="sk-music">
                    <Cell value={r.music} onChange={(v) => setRow(r.id, { music: v })} />
                    <div className="sk-music-btns">
                      {r.src ? (
                        <>
                          <button
                            type="button"
                            className="sk-play"
                            onClick={(e) => {
                              e.stopPropagation();
                              setData((d) => ({ ...d, active: i }));
                              // Bật "chiếu luôn": bấm nút nhạc của dòng cũng đưa hình của dòng lên màn lớn (lần đầu);
                              // các lần sau bấm lại thì tạm dừng/phát tiếp nhạc như cũ
                              if (r.ytShow && isYoutube(r.src)) {
                                if (now?.src === r.src && ytScreen) togglePause();
                                else startYt(r.src);
                                return;
                              }
                              const alreadyLive = typeof live === 'object' && live !== null && 'id' in live && live.id === r.media?.id;
                              if (autoTake && (r.scene || (r.media && !alreadyLive))) take(r);
                              else playOrToggle(r.src);
                            }}
                            title={now?.src === r.src && canPause ? (playing ? 'Bấm để tạm dừng' : 'Bấm để phát tiếp') : r.src}
                          >
                            {now?.src === r.src && playing ? '⏸' : '▶'} {r.ytShow && isYoutube(r.src) ? '🎤 ' : ''}{labelOf(r.src)}
                          </button>
                          <button
                            type="button"
                            className="sk-mini"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPick(r.id);
                              setPickUrl(songs.some((s) => s.url === r.src) || localIdOf(r.src) ? '' : r.src);
                            }}
                          >
                            Đổi
                          </button>
                          {r.ytShow && isYoutube(r.src) && (
                            <span className="sk-ytchk" onClick={(e) => e.stopPropagation()} title="Karaoke: video (hình và lời) chạy trên màn chiếu, tiếng cũng ra màn chiếu">
                              🎤 Karaoke: video lên màn chiếu
                              <button type="button" className="sk-mini" onClick={() => setRow(r.id, { ytShow: undefined })} title="Đổi lại thành nhạc thường (chỉ phát tiếng)">
                                ×
                              </button>
                            </span>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          className="sk-mini"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPick(r.id);
                            setPickUrl('');
                          }}
                        >
                          + Gắn nhạc
                        </button>
                      )}
                    </div>
                    <div className="sk-media">
                      {r.media ? (
                        <>
                          <span className="sk-media-name" title={r.media.name}>
                            {r.media.pages ? '📑' : r.media.kind === 'video' ? '🎬' : '🖼'} {r.media.name}{r.media.pages ? ` (${r.media.pages} trang)` : ''}
                          </span>
                          {r.media.kind === 'video' && (
                            <select
                              value={r.media.audio}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setRow(r.id, { media: { ...r.media!, audio: e.target.value as 'video' | 'music' } })}
                              title="Chọn nguồn tiếng khi chiếu video này"
                            >
                              <option value="video">Tiếng: lấy từ video</option>
                              <option value="music">Tiếng: lấy nhạc nền</option>
                            </select>
                          )}
                          <select
                            value={r.media.fit || 'contain'}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setRow(r.id, { media: { ...r.media!, fit: e.target.value as 'contain' | 'cover' } })}
                            title="Vừa khung: thấy đủ hình, có thể có viền đen. Phủ kín: lấp đầy màn hình nhưng có thể bị cắt mép"
                          >
                            <option value="contain">Hiển thị: vừa khung</option>
                            <option value="cover">Hiển thị: phủ kín màn</option>
                          </select>
                          <button
                            type="button"
                            className="sk-mini"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeMedia(r);
                            }}
                            title="Gỡ hình/video khỏi dòng"
                          >
                            ×
                          </button>
                        </>
                      ) : r.scene ? (
                        <>
                          <span className="sk-media-name">
                            {r.scene.kind === 'countdown' ? `⏱ Đếm ngược ${mmss(r.scene.seconds)}${r.scene.label ? ' · ' + r.scene.label : ''}` : r.scene.kind === 'canva' ? '🎨 Canva' : '🎡 Vòng quay may mắn'}
                          </span>
                          {(r.scene.kind === 'countdown' || r.scene.kind === 'canva') && (
                            <button
                              type="button"
                              className="sk-mini"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (r.scene?.kind === 'canva') setCanvaEdit({ rowId: r.id, link: r.scene.url, err: '' });
                                else openSceneEdit(r);
                              }}
                            >
                              Sửa
                            </button>
                          )}
                          <button
                            type="button"
                            className="sk-mini"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRow(r.id, { scene: undefined });
                            }}
                            title="Gỡ khỏi dòng"
                          >
                            ×
                          </button>
                        </>
                      ) : (
                        <>
                        <label className="sk-mini sk-file" title="Chọn file ảnh, video hoặc PDF (slide), hoặc kéo thả file vào dòng này" onClick={(e) => e.stopPropagation()}>
                          + Ảnh/video/slide
                          <input
                            type="file"
                            accept="image/*,video/*,application/pdf,.pdf"
                            hidden
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (f) void attachFile(r.id, f);
                            }}
                          />
                        </label>
                        <span className="sk-more">
                          <button
                            type="button"
                            className="sk-mini"
                            title="Thêm: đồng hồ đếm ngược, vòng quay may mắn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMoreRow(moreRow === r.id ? null : r.id);
                            }}
                          >
                            ⋯
                          </button>
                          {moreRow === r.id && (
                            <span className="sk-more-menu" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => {
                                  setMoreRow(null);
                                  openSceneEdit(r);
                                }}
                              >
                                ⏱ Đếm ngược
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMoreRow(null);
                                  setRow(r.id, { scene: { kind: 'wheel' } });
                                }}
                              >
                                🎡 Vòng quay
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMoreRow(null);
                                  setCanvaEdit({ rowId: r.id, link: '', err: '' });
                                }}
                              >
                                🎨 Link Canva
                              </button>
                            </span>
                          )}
                        </span>
                        </>
                      )}
                    </div>
                  </div>
                  <span className="sk-rowbtns">
                    <button
                      type="button"
                      title="Thêm dòng bên dưới"
                      onClick={(e) => {
                        e.stopPropagation();
                        addRowAfter(i);
                      }}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      title="Xóa dòng này"
                      onClick={(e) => {
                        e.stopPropagation();
                        delRow(i);
                      }}
                    >
                      ×
                    </button>
                  </span>
                </div>
              );
            })}
            <button type="button" className="sk-addrow" onClick={() => addRowAfter(data.rows.length - 1)}>
              + Thêm dòng
            </button>
          </div>
        )}
      </section>

      {/* Lớp chắn khi kéo, để iframe không nuốt chuột */}
      {dragging && <div className="sk-shield" />}

      {alertMsg && (
        <div className="sk-alert" role="alert">
          <span>⚠ {alertMsg}</span>
          <button type="button" onClick={() => setAlertMsg('')} aria-label="Đóng cảnh báo">
            ×
          </button>
        </div>
      )}

      {/* ===== Hướng dẫn sử dụng ===== */}
      {helpOpen && (
        <div className="sk-modal" onClick={() => setHelpOpen(false)}>
          <div className="sk-dialog sk-wide sk-help" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Hướng dẫn sử dụng">
            <div className="sk-dialog-h">
              <b>❓ Hướng dẫn sử dụng cho người mới</b>
              <button type="button" className="sk-x" onClick={() => setHelpOpen(false)} aria-label="Đóng">
                ×
              </button>
            </div>
            <p className="sk-help-lead">
              Trang này giúp bạn chạy một sự kiện trên TV hoặc máy chiếu: phát nhạc, chiếu hình, video, slide, đồng hồ đếm ngược, vòng quay may mắn, theo đúng chương trình (Timeline). Bên trái là nơi điều khiển, bên phải là Timeline.
            </p>

            <h3>Bắt đầu nhanh: 5 bước</h3>
            <ol className="sk-help-steps">
              <li>
                <b>Dán Timeline.</b> Mở bảng chương trình trong Google Sheet hoặc Word, chọn cả bảng, bấm <kbd>Ctrl</kbd>+<kbd>C</kbd>. Quay lại trang này, bấm nút <b>Dán Timeline</b> (hoặc bấm <kbd>Ctrl</kbd>+<kbd>V</kbd>). Nên chọn từ dòng tiêu đề cột (TIMELINE, NỘI DUNG...) đến dòng cuối. Chưa có bảng thì bấm “Hoặc tự nhập từ đầu” rồi gõ trực tiếp vào các ô.
              </li>
              <li>
                <b>Mở màn chiếu lên TV.</b> Nối TV với laptop bằng cáp HDMI. Trên Windows bấm <kbd>Windows</kbd>+<kbd>P</kbd> rồi chọn <b>Mở rộng (Extend)</b> (máy Mac: Cài đặt → Màn hình → chọn “Mở rộng màn hình”). Sau đó bấm nút <b>Mở màn chiếu</b>, cửa sổ mới hiện ra: kéo nó sang TV (nếu chưa tự sang) và bấm vào đó một lần để chuyển toàn màn hình. Có thanh đỏ ở trên cùng nghĩa là chưa toàn màn hình, bấm vào thanh đó hoặc bấm phím <kbd>F</kbd>.
              </li>
              <li>
                <b>Gắn nhạc và hình cho từng dòng.</b> Ở cột “Nhạc / Hình”, bấm <b>+ Gắn nhạc</b> (chọn bài có sẵn, dán link YouTube/Google Drive, hoặc chọn file mp3, wav trong máy) và <b>+ Ảnh/video/slide</b> (ảnh, video, hoặc file PDF).
              </li>
              <li>
                <b>Chạy chương trình.</b> Tích ô <b>“Bấm dòng là chiếu luôn”</b>, rồi đến phần nào bấm vào dòng đó là hình lên TV (nhạc bấm nút ▶ xanh của dòng). Bấm <b>Đen màn hình</b> hoặc phím <kbd>B</kbd> để tắt hình, <b>Về ảnh nền</b> hoặc phím <kbd>L</kbd> để quay về ảnh nền.
              </li>
              <li>
                <b>Lưu sự kiện.</b> Bấm <b>⬇ Lưu sự kiện</b> để có một file sao lưu (nằm trong thư mục Tải xuống). Cần dùng lại hoặc mang sang máy khác thì bấm <b>⬆ Mở sự kiện</b>.
              </li>
            </ol>

            <h3>Chi tiết từng phần (bấm vào để mở)</h3>

            <details>
              <summary>🎵 Nhạc, ảnh, video, slide</summary>
              <div className="sk-help-body">
                <p><b>Nhạc.</b> Bấm <b>+ Gắn nhạc</b>, chọn một bài trong danh sách “Nhạc nền sự kiện” bên dưới, hoặc dán link YouTube, Google Drive, link mp3 trên mạng, hoặc bấm <b>Chọn file nhạc từ máy</b> (mp3, wav, m4a...). File nhạc từ máy được lưu trong trình duyệt, chạy được cả khi mất mạng. Bấm nút ▶ của dòng để phát, bấm lại để tạm dừng hoặc phát tiếp. Nhạc từ Google Drive không tạm dừng được.</p>
                <p><b>Karaoke (video YouTube lên màn chiếu).</b> Bấm <b>+ Gắn nhạc</b>, dán link YouTube của bài karaoke vào ô link rồi bấm <b>🎤 Dùng làm karaoke</b> (thay vì “Dùng link”). Dòng đó có nhãn <b>🎤 Karaoke</b>; khi bấm ▶ (hoặc bấm dòng), video chạy trên màn chiếu, cả hình, lời và tiếng, để mọi người cùng hát; bảng điều khiển không phát tiếng nữa. Tạm dừng, phát tiếp bằng nút ở khung nhạc; bấm × cạnh nhãn để đổi lại thành nhạc thường. Lỡ gắn nhầm loại thì bấm <b>📺 Chiếu hình lên màn chiếu</b> hoặc <b>🔈 Chỉ phát tiếng ở laptop</b> ngay trong lúc phát (bài chạy lại từ đầu). Cần có mạng, một số video bị chủ kênh chặn chiếu ở trang khác (khi đó trang báo đỏ, hãy đổi link), và nên thử trước giờ diễn vì YouTube có thể chen quảng cáo.</p>
                <p><b>Ảnh và video.</b> Bấm <b>+ Ảnh/video/slide</b> hoặc kéo thả file thẳng vào dòng. Mỗi dòng chiếu được một ảnh hoặc một video. Với video, ô chọn cho phép <i>lấy tiếng từ video</i> (nhạc nền sẽ tắt) hoặc <i>lấy nhạc nền</i> (video chiếu không tiếng).</p>
                <p><b>Vừa khung hay phủ kín.</b> Ô “Hiển thị” cho chọn: <i>vừa khung</i> thấy đủ hình nhưng có thể có viền đen; <i>phủ kín màn</i> lấp đầy TV nhưng có thể bị cắt mép. Video quay dọc trên TV ngang nên dùng “phủ kín” hoặc chấp nhận viền đen hai bên.</p>
                <p><b>Slide PDF.</b> Xuất bài trình chiếu từ Canva hoặc PowerPoint thành PDF, rồi gắn như một ảnh. Trang tự chuyển mỗi trang thành một hình (có thể mất vài giây nếu nhiều trang). Khi chiếu, bấm <kbd>→</kbd> hoặc <kbd>PageDown</kbd> để sang trang sau, <kbd>←</kbd> hoặc <kbd>PageUp</kbd> để lùi. Bút bấm slide thường dùng được. Giới hạn 150 trang mỗi file.</p>
                <p><b>Slide Canva (link).</b> Bấm <b>⋯</b> rồi <b>Link Canva</b>, dán link bài. Cần có mạng. Cửa sổ điều khiển không lật được slide Canva: hãy bấm vào cửa sổ màn chiếu rồi dùng phím mũi tên. Nếu cần lật liên tục, dùng PDF sẽ tiện hơn. Nên chia sẻ bài Canva ở chế độ “Chỉ xem”.</p>
              </div>
            </details>

            <details>
              <summary>⏱ Đồng hồ đếm ngược, 🎡 vòng quay, chữ chèn</summary>
              <div className="sk-help-body">
                <p><b>Đồng hồ đếm ngược.</b> Ở dòng cần dùng bấm <b>⋯</b> rồi <b>Đếm ngược</b>, nhập số phút, số giây, chữ phía trên đồng hồ và chữ hiện khi hết giờ. Khi chiếu, dùng các nút Tạm dừng / Tiếp tục, Đặt lại, +1 phút, −1 phút, +10 giây ở bảng điều khiển.</p>
                <p><b>Vòng quay may mắn.</b> Bấm <b>⋯</b> rồi <b>Vòng quay</b>. Khi chiếu, mở mục “Danh sách vòng quay”, mỗi dòng một tên (dán thẳng từ Google Sheet cũng được). Bấm <b>QUAY</b> ở cửa sổ điều khiển, người trúng hiện trên cả hai màn. Chọn “Giữ lại tên” hoặc “Xóa tên này, quay tiếp”.</p>
                <p><b>Chữ chèn.</b> Gõ tên tiết mục hoặc tên đại biểu vào ô “Chữ chèn”, bấm <b>Hiện chữ chèn</b> (hoặc phím <kbd>T</kbd>), thanh chữ trượt lên ở góc dưới màn hình, đè lên hình đang chiếu. Bấm lại để ẩn. Nút “Lấy từ dòng đang chọn” điền sẵn từ cột Nội dung và Phụ trách.</p>
              </div>
            </details>

            <details>
              <summary>💾 Lưu, mở, chuyển sự kiện sang máy khác</summary>
              <div className="sk-help-body">
                <p><b>Dữ liệu nằm ở đâu.</b> Timeline, ảnh, video, slide, nhạc từ máy đều được lưu ngay trong trình duyệt của máy này, không gửi lên mạng. Tắt trình duyệt, mở lại vẫn còn. Nhưng mở bằng trình duyệt khác, máy khác thì không thấy, và nếu xóa dữ liệu duyệt web thì mất. Dòng “Đang lưu trên máy” cho biết dung lượng đang dùng.</p>
                <p><b>⬇ Lưu sự kiện.</b> Gói cả sự kiện (Timeline, ảnh, video, slide, nhạc từ máy, ảnh nền, danh sách vòng quay) thành một file <code>.vicevent</code> trong thư mục Tải xuống. Nên chép thêm một bản vào USB hoặc Google Drive.</p>
                <p><b>⬆ Mở sự kiện.</b> Chọn file <code>.vicevent</code> để nạp lại. Máy khác cũng làm được: chép file sang, mở trang này, bấm Mở sự kiện. Link YouTube, Drive và Canva vẫn cần mạng khi chạy.</p>
                <p><b>✦ Sự kiện mới.</b> Xóa sạch sự kiện cũ trên máy (Timeline, mọi file, ảnh nền, danh sách vòng quay, chữ chèn) để bắt đầu sự kiện khác. Không hoàn tác được, nên hãy bấm Lưu sự kiện trước nếu còn cần.</p>
              </div>
            </details>

            <details>
              <summary>⌨ Phím tắt và xử lý sự cố</summary>
              <div className="sk-help-body">
                <table className="sk-help-keys">
                  <tbody>
                    <tr><td><kbd>Enter</kbd></td><td>Chiếu dòng đang chọn</td></tr>
                    <tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>Chọn dòng trước / sau</td></tr>
                    <tr><td><kbd>→</kbd> <kbd>PageDown</kbd></td><td>Slide PDF: trang sau</td></tr>
                    <tr><td><kbd>←</kbd> <kbd>PageUp</kbd></td><td>Slide PDF: trang trước</td></tr>
                    <tr><td><kbd>B</kbd></td><td>Đen màn hình</td></tr>
                    <tr><td><kbd>L</kbd></td><td>Về ảnh nền</td></tr>
                    <tr><td><kbd>T</kbd></td><td>Hiện / ẩn chữ chèn</td></tr>
                    <tr><td><kbd>F</kbd></td><td>(Ở cửa sổ màn chiếu) bật / tắt toàn màn hình</td></tr>
                  </tbody>
                </table>
                <p className="sk-help-q">Phím tắt không dùng được khi con trỏ đang nằm trong một ô nhập chữ. Hãy bấm ra ngoài ô trước.</p>
                <p><b>Cửa sổ màn chiếu không sang TV.</b> Kiểm tra đã bấm <kbd>Windows</kbd>+<kbd>P</kbd> chọn “Mở rộng”. Nếu Chrome hỏi quyền quản lý cửa sổ trên các màn hình, chọn <b>Cho phép</b>. Hoặc cứ kéo cửa sổ màn chiếu sang TV bằng chuột.</p>
                <p><b>Không toàn màn hình, còn thanh địa chỉ.</b> Bấm vào cửa sổ màn chiếu một lần rồi bấm phím <kbd>F</kbd> hoặc <kbd>F11</kbd>.</p>
                <p><b>Màn chiếu hiện sai hình hoặc không đổi hình.</b> Bấm <b>↻ Gửi lại hình</b> ở khung Màn chiếu. Nếu hiện “Chưa mở màn chiếu” thì bấm Mở màn chiếu. Sau khi trang được cập nhật, nhớ đóng cửa sổ màn chiếu cũ và mở lại.</p>
                <p><b>Không có tiếng ra TV.</b> Âm thanh đi theo thiết bị phát của Windows, không phải theo màn hình. Bấm biểu tượng loa góc dưới bên phải, chọn thiết bị âm thanh của TV (HDMI). Đồng thời kiểm tra âm lượng laptop và TV, và ô chọn nguồn tiếng của video.</p>
                <p><b>Nhạc YouTube không phát hoặc bị chặn.</b> Một số video không cho phát nhúng. Thử link khác, hoặc tải bài nhạc về rồi gắn bằng “Chọn file nhạc từ máy”.</p>
                <p><b>Dán Timeline không nhận đúng cột.</b> Nếu bảng không có dòng tiêu đề, trang sẽ hiện hộp để bạn chọn mỗi cột là gì. Sau khi dán vẫn sửa trực tiếp được từng ô.</p>
              </div>
            </details>

            <div className="sk-dialog-f">
              <button type="button" onClick={() => setHelpOpen(false)}>
                Đã hiểu, đóng lại
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== Dán link Canva cho một dòng ===== */}
      {canvaEdit && (
        <div className="sk-modal" onClick={() => setCanvaEdit(null)}>
          <div className="sk-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="sk-dialog-h">
              <b>🎨 Link Canva cho dòng này</b>
              <button type="button" className="sk-x" onClick={() => setCanvaEdit(null)}>
                ×
              </button>
            </div>
            <div className="sk-scene-form">
              <label>
                Dán link bài trình chiếu Canva
                <input
                  value={canvaEdit.link}
                  autoFocus
                  placeholder="https://www.canva.com/design/..."
                  onChange={(e) => setCanvaEdit({ ...canvaEdit, link: e.target.value, err: '' })}
                />
              </label>
              {canvaEdit.err && <div className="sk-err">{canvaEdit.err}</div>}
              <div className="sk-small">
                Link chỉnh sửa hay link xem đều được, trang tự đổi sang dạng chỉ-xem để không ai lỡ tay sửa bài. Bài phải được chia sẻ cho "ai có link cũng xem được".
              </div>
            </div>
            <div className="sk-dialog-f">
              <button type="button" className="sk-ghost" onClick={() => setCanvaEdit(null)}>
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  const res = toCanvaEmbed(canvaEdit.link);
                  if (!res) {
                    setCanvaEdit({ ...canvaEdit, err: 'Đây không phải link bài thiết kế Canva. Link đúng có dạng canva.com/design/…/edit hoặc …/view (link rút gọn canva.link thì hãy mở ra rồi chép link đầy đủ).' });
                    return;
                  }
                  const prev = data.rows.find((x) => x.id === canvaEdit.rowId)?.media;
                  if (prev) void delFiles(allFileIds(prev));
                  setRow(canvaEdit.rowId, { scene: { kind: 'canva', url: res.url }, media: undefined });
                  setCanvaEdit(null);
                  flash(res.wasEdit ? 'Đã lưu. Link chỉnh sửa được đổi sang dạng chỉ-xem. Nên đổi quyền chia sẻ bài thành "Chỉ xem" để an toàn.' : 'Đã lưu link Canva.');
                }}
              >
                Lưu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== Cài đồng hồ đếm ngược cho một dòng ===== */}
      {sceneEdit && (
        <div className="sk-modal" onClick={() => setSceneEdit(null)}>
          <div className="sk-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="sk-dialog-h">
              <b>⏱ Đồng hồ đếm ngược cho dòng này</b>
              <button type="button" className="sk-x" onClick={() => setSceneEdit(null)}>
                ×
              </button>
            </div>
            <div className="sk-scene-form">
              <label>
                Thời gian đếm
                <span className="sk-scene-time">
                  <input type="number" min={0} max={999} value={sceneEdit.min} onChange={(e) => setSceneEdit({ ...sceneEdit, min: Math.max(0, parseInt(e.target.value, 10) || 0) })} /> phút
                  <input type="number" min={0} max={59} value={sceneEdit.sec} onChange={(e) => setSceneEdit({ ...sceneEdit, sec: Math.min(59, Math.max(0, parseInt(e.target.value, 10) || 0)) })} /> giây
                </span>
              </label>
              <label>
                Dòng chữ phía trên đồng hồ
                <input value={sceneEdit.label} onChange={(e) => setSceneEdit({ ...sceneEdit, label: e.target.value })} placeholder="Chương trình sẽ bắt đầu sau" />
              </label>
              <label>
                Chữ hiện khi hết giờ
                <input value={sceneEdit.doneText} onChange={(e) => setSceneEdit({ ...sceneEdit, doneText: e.target.value })} placeholder="Bắt đầu!" />
              </label>
            </div>
            <div className="sk-dialog-f">
              <button type="button" className="sk-ghost" onClick={() => setSceneEdit(null)}>
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  const seconds = sceneEdit.min * 60 + sceneEdit.sec;
                  if (seconds <= 0) {
                    flash('Hãy nhập thời gian lớn hơn 0.');
                    return;
                  }
                  const prev = data.rows.find((x) => x.id === sceneEdit.rowId)?.media;
                  if (prev) void delFiles(allFileIds(prev));
                  setRow(sceneEdit.rowId, { scene: { kind: 'countdown', seconds, label: sceneEdit.label.trim(), doneText: sceneEdit.doneText.trim() }, media: undefined });
                  setSceneEdit(null);
                }}
              >
                Lưu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== Hộp chọn nhạc cho một dòng ===== */}
      {pickRow && (
        <div className="sk-modal" onClick={() => setPick(null)}>
          <div className="sk-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="sk-dialog-h">
              <b>Gắn nhạc cho dòng: {pickRow.content.split('\n')[0] || pickRow.time || '(chưa có tên)'}</b>
              <button type="button" className="sk-x" onClick={() => setPick(null)}>
                ×
              </button>
            </div>
            <div className="sk-dialog-list">
              {songs.map((s, i) => (
                <button
                  key={s.url + i}
                  type="button"
                  className={'sk-song' + (pickRow.src === s.url ? ' on' : '')}
                  onClick={() => {
                    if (localIdOf(pickRow.src)) void delFiles([localIdOf(pickRow.src)]);
                    setRow(pickRow.id, { src: s.url, audioName: undefined, ytShow: undefined });
                    setPick(null);
                  }}
                >
                  <span className="sk-song-ic">{pickRow.src === s.url ? '✓' : '♪'}</span>
                  <span>{s.title}</span>
                </button>
              ))}
            </div>
            <label className="sk-mini sk-file sk-audiopick" title="Chọn file nhạc trong máy: lưu trong trình duyệt, đi theo file .vicevent, chạy được khi mất mạng">
              🎵 Chọn file nhạc từ máy (mp3, wav, m4a...)
              <input
                type="file"
                accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.flac"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f && (await attachAudio(pickRow.id, f))) setPick(null);
                }}
              />
            </label>
            <form
              className="sk-free"
              onSubmit={(e) => {
                e.preventDefault();
                const u = pickUrl.trim();
                if (!u) return;
                if (!toEmbed(u)) {
                  flash('Link không hợp lệ. Cần bắt đầu bằng http hoặc https.');
                  return;
                }
                if (localIdOf(pickRow.src)) void delFiles([localIdOf(pickRow.src)]);
                setRow(pickRow.id, { src: u, audioName: undefined, ytShow: undefined });
                setPick(null);
              }}
            >
              <input value={pickUrl} onChange={(e) => setPickUrl(e.target.value)} placeholder="Hoặc dán link ngoài (YouTube, Google Drive, mp3...)" />
              <button type="submit" disabled={!pickUrl.trim()}>
                Dùng link
              </button>
              <button
                type="button"
                className="sk-karaoke-btn"
                disabled={!pickUrl.trim()}
                title="Dành cho bài karaoke: video YouTube (hình và lời) chiếu lên màn chiếu, tiếng cũng ra màn chiếu"
                onClick={() => {
                  const u = pickUrl.trim();
                  if (!u) return;
                  if (!ytIdOf(u)) {
                    flash('Karaoke cần link YouTube (dạng youtu.be/... hoặc youtube.com/watch?v=...).');
                    return;
                  }
                  if (localIdOf(pickRow.src)) void delFiles([localIdOf(pickRow.src)]);
                  setRow(pickRow.id, { src: u, audioName: undefined, ytShow: true });
                  setPick(null);
                }}
              >
                🎤 Dùng làm karaoke
              </button>
            </form>
            {pickRow.src && (
              <button
                type="button"
                className="sk-ghost sk-remove"
                onClick={() => {
                  if (localIdOf(pickRow.src)) void delFiles([localIdOf(pickRow.src)]);
                  setRow(pickRow.id, { src: '', audioName: undefined, ytShow: undefined });
                  setPick(null);
                }}
              >
                Gỡ nhạc khỏi dòng này
              </button>
            )}
          </div>
        </div>
      )}

      {/* ===== Xác nhận cột khi không tự nhận được ===== */}
      {pending && (
        <div className="sk-modal">
          <div className="sk-dialog sk-wide">
            <div className="sk-dialog-h">
              <b>Chưa nhận ra tiêu đề cột. Sếp chọn giúp mỗi cột là gì</b>
            </div>
            <div className="sk-confirm-scroll">
              <table className="sk-confirm">
                <thead>
                  <tr>
                    {pending.grid[0].map((_, c) => (
                      <th key={c}>
                        <select
                          value={pending.map[c] || 'skip'}
                          onChange={(e) => {
                            const map = pending.map.slice();
                            map[c] = e.target.value as Field;
                            setPending({ ...pending, map });
                          }}
                        >
                          {(Object.keys(FIELD_LABEL) as Field[]).map((f) => (
                            <option key={f} value={f}>
                              {FIELD_LABEL[f]}
                            </option>
                          ))}
                        </select>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pending.grid.slice(0, 8).map((r, i) => (
                    <tr key={i} className={i < pending.first ? 'skipped' : ''}>
                      {pending.grid[0].map((_, c) => (
                        <td key={c}>{r[c] || ''}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <label className="sk-first">
              Dòng nội dung đầu tiên là dòng số{' '}
              <input
                type="number"
                min={1}
                max={pending.grid.length}
                value={pending.first + 1}
                onChange={(e) => setPending({ ...pending, first: Math.max(0, Math.min(pending.grid.length - 1, (parseInt(e.target.value, 10) || 1) - 1)) })}
              />
              <span className="sk-small"> (các dòng mờ phía trên sẽ bị bỏ qua)</span>
            </label>
            <div className="sk-dialog-f">
              <button type="button" className="sk-ghost" onClick={() => setPending(null)}>
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  const rows = buildRows(pending.grid, pending.map, pending.first);
                  if (!rows.length) {
                    flash('Không có dòng nào để nhập. Kiểm tra lại cột và dòng bắt đầu.');
                    return;
                  }
                  const meta = pending.grid
                    .slice(0, pending.first)
                    .map((r) => r.find((c) => c) || '')
                    .filter(Boolean)
                    .join('\n');
                  gcMedia(data.rows);
                  setData({ meta, rows, active: -1 });
                  setPending(null);
                  flash(`Đã nhập ${rows.length} dòng Timeline.`);
                }}
              >
                Nhập Timeline
              </button>
            </div>
          </div>
        </div>
      )}

      <style dangerouslySetInnerHTML={{ __html: CSS }} />
    </div>
  );
}

// Ô xem trước nhỏ: ảnh, khung hình đầu của video, nền đen hoặc logo
function Thumb({ item, empty, cdSec, page = 0 }: { item: LiveState; empty: string; cdSec?: number; page?: number }) {
  const [url, setUrl] = useState('');
  const id = typeof item === 'object' && item && 'id' in item ? fileIdOf(item, page) : '';
  useEffect(() => {
    let alive = true;
    let u = '';
    setUrl('');
    if (id) {
      getFile(id)
        .then((b) => {
          if (!alive || !b) return;
          u = URL.createObjectURL(b);
          setUrl(u);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
      if (u) URL.revokeObjectURL(u);
    };
  }, [id]);

  if (item === 'black') return <div className="sk-th-black">Đen màn hình</div>;
  if (item === 'logo') return <div className="sk-th-logo">{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/logo.png" alt="" /></div>;
  if (item === 'yt') return <div className="sk-th-scene"><span>📺</span><b>Video YouTube</b></div>;
  if (!item) return <div className="sk-th-empty">{empty}</div>;
  if (item.kind === 'scene') {
    return item.scene.kind === 'countdown' ? (
      <div className="sk-th-scene">
        <span>⏱</span>
        <b>{mmss(cdSec ?? item.scene.seconds)}</b>
      </div>
    ) : item.scene.kind === 'canva' ? (
      <div className="sk-th-scene">
        <span>🎨</span>
        <b>Canva</b>
      </div>
    ) : (
      <div className="sk-th-scene">
        <span>🎡</span>
        <b>Vòng quay</b>
      </div>
    );
  }
  if (!url) return <div className="sk-th-empty">Đang nạp...</div>;
  return item.kind === 'image' ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className={'sk-th-img' + (item.fit === 'cover' ? ' cover' : '')} />
  ) : (
    <video src={url + '#t=0.1'} muted preload="metadata" className={'sk-th-img' + (item.fit === 'cover' ? ' cover' : '')} />
  );
}

// Ô văn bản tự giãn theo nội dung
function Cell({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }, [value]);
  return <textarea ref={ref} className="sk-cell" rows={1} value={value} onChange={(e) => onChange(e.target.value)} />;
}

const GRID = '34px 92px minmax(0,1.5fr) minmax(0,1fr) minmax(0,1.2fr) minmax(0,1.3fr) 44px';

const CSS = `
.sk-wrap{position:relative;display:flex;height:calc(100dvh - 80px);min-height:520px;background:#f1f5f9;border-top:1px solid #e2e8f0}
.sk-pane{min-width:0;display:flex;flex-direction:column;overflow:hidden}
.sk-left{flex:0 0 42%;padding:14px 16px;background:#fff;overflow-y:auto}
.sk-right{flex:1 1 0;background:#fff}
.sk-h1{font-size:1.25rem;line-height:1.3;margin:0 0 10px;color:#0f172a}
.sk-h1-music{margin-top:18px;padding-top:12px;border-top:2px solid #e2e8f0}
.sk-now .sk-pp{background:#dcfce7;border-radius:8px;color:#166534;font-weight:600;padding:5px 10px}
.sk-bg-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sk-bg-row b{color:#0f172a}
.sk-bar{flex:0 0 10px;cursor:col-resize;background:#e2e8f0;position:relative;touch-action:none}
.sk-bar::after{content:'';position:absolute;left:3px;top:50%;width:4px;height:44px;margin-top:-22px;border-radius:3px;background:#94a3b8}
.sk-bar:hover,.sk-bar.on{background:#bfdbfe}
.sk-shield{position:absolute;inset:0;cursor:col-resize;z-index:30}
.sk-player{width:min(100%,360px);background:#0f172a;border-radius:12px;overflow:hidden;aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;flex:0 0 auto}
.sk-iframe{width:100%;height:100%;border:0;display:block}
.sk-player-empty{color:#94a3b8;font-size:.95rem;padding:20px;text-align:center}
.sk-now{display:flex;justify-content:space-between;gap:10px;align-items:center;font-size:.9rem;margin:8px 0 2px;color:#334155}
.sk-now-btns{display:flex;gap:12px;align-items:center;flex:0 0 auto}
.sk-now a{color:#155eef;text-decoration:underline}
.sk-now button{background:none;border:0;color:#b91c1c;cursor:pointer;font-size:.9rem;padding:0}
.sk-songs{display:grid;gap:6px;margin:12px 0}
.sk-song{display:flex;gap:10px;align-items:center;text-align:left;width:100%;padding:10px 12px;border:1px solid #e2e8f0;border-radius:10px;background:#f8fafc;cursor:pointer;font-size:.98rem;color:#0f172a}
.sk-song:hover{background:#eff6ff;border-color:#93c5fd}
.sk-song.on{background:#dbeafe;border-color:#155eef;font-weight:600}
.sk-song-ic{flex:0 0 22px;color:#155eef;text-align:center}
.sk-free{display:flex;flex-wrap:wrap;gap:8px;margin-top:auto;padding-top:8px}
.sk-free input{flex:1 1 100%}
.sk-free input{flex:1;min-width:0;padding:9px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:.92rem}
.sk-free button,.sk-toolbar button,.sk-empty button,.sk-dialog-f button,.sk-addrow{padding:8px 14px;border:0;border-radius:8px;background:#155eef;color:#fff;font-weight:600;cursor:pointer;font-size:.92rem}
.sk-free button:disabled{opacity:.45;cursor:default}
.sk-ghost{background:#f1f5f9 !important;color:#334155 !important}
.sk-toolbar{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 14px;border-bottom:1px solid #e2e8f0;background:#fff}
.sk-toolbar-btns{display:flex;gap:8px}
.sk-msg{margin:8px 14px 0;padding:8px 12px;border-radius:8px;background:#fef3c7;color:#92400e;font-size:.9rem}
.sk-empty{flex:1;display:flex;align-items:center;justify-content:center;padding:20px}
.sk-empty-box{max-width:460px;text-align:center;border:2px dashed #93c5fd;border-radius:16px;padding:28px 24px;background:#f8fbff;display:grid;gap:10px;justify-items:center}
.sk-empty-t{font-size:1.15rem;font-weight:700;margin:0}
.sk-empty-box p{margin:0;line-height:1.55}
.sk-small{font-size:.85rem;color:#64748b}
.sk-table-scroll{flex:1;overflow:auto;padding:0 8px 40px;position:relative}
.sk-meta{white-space:pre-line;font-size:.9rem;padding:10px 6px;color:#334155;font-weight:600}
.sk-grid{display:grid;grid-template-columns:${GRID};gap:6px;align-items:start}
.sk-head{position:sticky;top:0;z-index:5;background:#fff;padding:8px 0 6px;font-weight:700;color:#dc2626;font-size:.85rem;border-bottom:2px solid #e2e8f0}
.sk-head span{padding:0 6px}
.sk-row{padding:5px 0;border-bottom:1px solid #eef2f7;transition:opacity .2s,background .2s;border-left:4px solid transparent}
.sk-row.active{background:#fff7cc;border-left-color:#f59e0b}
.sk-row.past{opacity:.45}
.sk-row.past:hover{opacity:.9}
.sk-gutter{display:flex;justify-content:center;padding-top:4px}
.sk-dot{width:26px;height:26px;border-radius:50%;border:1px solid #cbd5e1;background:#fff;color:#64748b;font-size:.75rem;cursor:pointer;padding:0}
.sk-dot.on{background:#f59e0b;border-color:#f59e0b;color:#fff}
.sk-cell{width:100%;border:1px solid transparent;border-radius:6px;padding:4px 6px;font:inherit;font-size:.92rem;line-height:1.45;background:transparent;resize:none;overflow:hidden;display:block;color:#0f172a}
.sk-cell:hover{border-color:#e2e8f0}
.sk-cell:focus{outline:none;border-color:#155eef;background:#fff}
.sk-music{min-width:0;display:flex;flex-wrap:wrap;align-items:flex-start}
.sk-music>:first-child{flex:1 0 100%;min-width:0}
.sk-more{position:relative;display:inline-block}
.sk-more-menu{position:absolute;z-index:20;top:100%;right:0;margin-top:4px;display:flex;flex-direction:column;min-width:150px;background:#fff;border:1px solid #cbd5e1;border-radius:10px;box-shadow:0 8px 24px rgba(15,23,42,.18);overflow:hidden}
.sk-more-menu button{border:0;background:#fff;padding:9px 12px;text-align:left;font-size:.88rem;cursor:pointer;color:#334155}
.sk-more-menu button:hover{background:#eef4ff;color:#155eef}
.sk-music-btns{display:flex;gap:6px;flex-wrap:wrap;padding:0 6px 2px}
.sk-alert{position:fixed;top:78px;left:50%;transform:translateX(-50%);z-index:300;background:#b91c1c;color:#fff;padding:12px 16px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.35);display:flex;gap:14px;align-items:flex-start;max-width:min(720px,92vw);font-weight:700;line-height:1.4}
.sk-alert button{background:rgba(255,255,255,.2);border:0;color:#fff;border-radius:8px;cursor:pointer;font-size:1.1rem;padding:0 9px;flex:0 0 auto}
.sk-ytchk{display:flex;gap:6px;align-items:center;width:100%;font-size:.8rem;color:#9a3412;font-weight:600}
.sk-karaoke-btn{background:#fff7ed;border:1px solid #fdba74;color:#9a3412;border-radius:8px;padding:6px 10px;cursor:pointer;font-weight:600}
.sk-karaoke-btn:disabled{opacity:.5;cursor:not-allowed}
.sk-play{border:0;border-radius:8px;background:#dcfce7;color:#166534;font-weight:600;cursor:pointer;padding:5px 10px;font-size:.85rem;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sk-play:hover{background:#bbf7d0}
.sk-mini{border:1px dashed #94a3b8;border-radius:8px;background:#fff;color:#334155;cursor:pointer;padding:4px 9px;font-size:.82rem}
.sk-mini:hover{border-color:#155eef;color:#155eef}
.sk-rowbtns{display:flex;flex-direction:column;gap:2px;opacity:0;transition:opacity .15s}
.sk-row:hover .sk-rowbtns,.sk-row.active .sk-rowbtns{opacity:1}
.sk-rowbtns button{width:28px;height:24px;border:1px solid #e2e8f0;background:#fff;border-radius:6px;cursor:pointer;color:#475569;padding:0}
.sk-addrow{margin:14px 6px 0;background:#e0e7ff;color:#1e3a8a}
.sk-stage{margin-top:12px;padding:10px;border:1px solid #cbd5e1;border-radius:12px;background:#f8fafc;display:grid;gap:8px}
.sk-stage-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.sk-status{font-size:.82rem;color:#64748b}
.sk-status.on{color:#16a34a;font-weight:600}
.sk-open{margin-left:auto}
.sk-pv-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.sk-pv-label{font-size:.72rem;font-weight:700;color:#475569;margin-bottom:3px;letter-spacing:.02em}
.sk-pv-label.live{color:#dc2626}
.sk-pv-box{aspect-ratio:16/9;background:#0f172a;border-radius:8px;overflow:hidden;border:2px solid #94a3b8;display:flex;align-items:center;justify-content:center}
.sk-pv-box.live{border-color:#dc2626}
.sk-th-img{width:100%;height:100%;object-fit:contain;display:block}
.sk-th-empty{color:#94a3b8;font-size:.75rem;text-align:center;padding:6px}
.sk-th-black{color:#475569;font-size:.78rem}
.sk-th-logo{width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 40%,#16233f,#05070d)}
.sk-th-logo img{max-width:40%;max-height:50%;object-fit:contain}
.sk-stage-btns{display:flex;gap:6px;flex-wrap:wrap}
.sk-stage-btns button{border:0;border-radius:8px;padding:8px 12px;font-weight:600;cursor:pointer;font-size:.88rem}
.sk-take{background:#dc2626;color:#fff}
.sk-take:disabled{opacity:.4;cursor:default}
.sk-ctl{background:#e2e8f0;color:#0f172a}
.sk-ctl-on{background:#dcfce7 !important;color:#166534 !important}
.sk-th-img.cover{object-fit:cover}
.sk-btnlike{border:1px solid #cbd5e1;border-radius:8px;padding:6px 12px;font-size:.88rem;background:#fff;color:#334155;cursor:pointer}
.sk-btnlike.disabled{opacity:.5;pointer-events:none}
.sk-audiopick{display:block;margin:8px 0;text-align:center;padding:8px 10px}
.sk-link{border:0;background:none;color:#155eef;cursor:pointer;font:inherit;text-decoration:underline;padding:0}
.sk-help{line-height:1.5;font-size:.93rem;color:#1e293b}
.sk-help h3{margin:6px 0 2px;font-size:1.02rem;color:#155eef}
.sk-help-lead{margin:0;color:#475569}
.sk-help-steps{margin:0;padding-left:20px;display:grid;gap:10px}
.sk-help-steps li::marker{font-weight:700;color:#155eef}
.sk-help kbd{display:inline-block;padding:1px 6px;border:1px solid #cbd5e1;border-bottom-width:2px;border-radius:5px;background:#f8fafc;font-size:.82em;font-family:inherit}
.sk-help code{background:#f1f5f9;border-radius:4px;padding:0 4px}
.sk-help details{border:1px solid #e2e8f0;border-radius:10px;padding:0}
.sk-help summary{cursor:pointer;padding:10px 12px;font-weight:700;list-style:none}
.sk-help summary::-webkit-details-marker{display:none}
.sk-help summary::before{content:'▸ ';color:#155eef}
.sk-help details[open] summary::before{content:'▾ '}
.sk-help details[open] summary{border-bottom:1px solid #e2e8f0}
.sk-help-body{padding:10px 12px;display:grid;gap:8px}
.sk-help-body p{margin:0}
.sk-help-q{color:#64748b;font-size:.85rem}
.sk-help-keys{border-collapse:collapse;width:100%}
.sk-help-keys td{padding:5px 8px;border-bottom:1px solid #f1f5f9}
.sk-help-keys td:first-child{width:38%;white-space:nowrap}
.sk-usage{font-size:.8rem;color:#64748b;padding:2px 6px 0}
.sk-danger{color:#b91c1c;border-color:#fecaca}
.sk-err{padding:8px 10px;border-radius:8px;background:#fee2e2;color:#991b1b;font-size:.85rem}
.sk-busy{background:#fef9c3;border-color:#facc15;font-weight:600}
.sk-th-scene{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;background:radial-gradient(circle at 50% 35%,#1d3a7a,#070b16 75%);color:#fff}
.sk-th-scene span{font-size:1.4rem}
.sk-th-scene b{font-size:1.1rem;font-variant-numeric:tabular-nums}
.sk-panel{display:grid;gap:8px;padding:10px;border:1px solid #cbd5e1;border-radius:10px;background:#fff}
.sk-panel-h{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.sk-cd-big{font-size:1.9rem;font-weight:800;font-variant-numeric:tabular-nums;color:#155eef}
.sk-cd-big.done{color:#dc2626}
.sk-winner{padding:10px;border-radius:8px;background:#fef9c3;display:grid;gap:8px}
.sk-wheel-list summary{cursor:pointer;font-size:.88rem;color:#334155}
.sk-wheel-list textarea{width:100%;margin-top:6px;padding:8px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;font-size:.88rem}
.sk-lt-panel input{width:100%;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:.92rem}
.sk-scene-form{display:grid;gap:12px}
.sk-scene-form label{display:grid;gap:5px;font-size:.9rem;color:#334155}
.sk-scene-form input{padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:.95rem}
.sk-scene-time{display:flex;gap:8px;align-items:center}
.sk-scene-time input{width:80px}
.sk-open-main{background:#155eef !important;color:#fff !important;border:0 !important;font-weight:600}
.sk-stage-opts{display:flex;gap:16px;flex-wrap:wrap;font-size:.85rem;color:#334155}
.sk-media{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:2px 6px}
.sk-media-name{font-size:.8rem;color:#334155;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sk-media select{font-size:.8rem;padding:3px;border:1px solid #cbd5e1;border-radius:6px;max-width:100%}
.sk-file{display:inline-block;cursor:pointer}
.sk-modal{position:fixed;inset:0;background:rgba(15,23,42,.5);z-index:100;display:flex;align-items:center;justify-content:center;padding:16px}
.sk-dialog{background:#fff;border-radius:14px;width:min(520px,100%);max-height:88vh;overflow:auto;padding:16px;display:grid;gap:12px;box-shadow:0 20px 50px rgba(0,0,0,.3)}
.sk-wide{width:min(900px,100%)}
.sk-dialog-h{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}
.sk-x{border:0;background:none;font-size:1.6rem;line-height:1;cursor:pointer;color:#64748b}
.sk-dialog-list{display:grid;gap:6px;max-height:42vh;overflow:auto}
.sk-remove{border:0;border-radius:8px;padding:9px;cursor:pointer;font-weight:600}
.sk-confirm-scroll{overflow:auto;max-height:46vh;border:1px solid #e2e8f0;border-radius:8px}
.sk-confirm{border-collapse:collapse;width:100%;font-size:.85rem}
.sk-confirm th,.sk-confirm td{border:1px solid #e2e8f0;padding:5px 7px;vertical-align:top;text-align:left}
.sk-confirm th{background:#f8fafc;position:sticky;top:0}
.sk-confirm select{width:100%}
.sk-confirm tr.skipped td{opacity:.35}
.sk-first input{width:64px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px}
.sk-dialog-f{display:flex;justify-content:flex-end;gap:8px}
@media (max-width:900px){
  .sk-wrap{flex-direction:column;height:auto}
  .sk-left{flex:none !important;overflow:visible}
  .sk-bar{display:none}
  .sk-right{min-height:70vh}
  .sk-grid{grid-template-columns:30px 70px 1fr 1fr}
  .sk-grid>:nth-child(n+5){grid-column:2 / -1}
}
`;
