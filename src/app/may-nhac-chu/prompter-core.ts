// Phần tính toán thuần của máy nhắc chữ (không phụ thuộc React).

export type PresetId = 'dung-may' | 'tu-lam';
export type Mode = 'cuon' | 'cau';
export type Action = 'main' | 'back' | 'restart' | 'faster' | 'slower';

export type PresetSettings = {
  fontSize: number; // px
  width: number; // bề rộng cột chữ, tính theo em
  offsetX: number; // lệch ngang, % bề rộng màn hình
  offsetY: number; // khoảng cách từ mép trên, % chiều cao màn hình
  lines: number; // số dòng hiện ra khi tự cuộn
  wpm: number; // từ / phút
  guideRow: number; // vạch đọc nằm ở dòng thứ mấy (tự cuộn)
};

export type Settings = {
  preset: PresetId;
  mode: Mode;
  countdown: number;
  wordsPerChunk: number;
  guideArrows: boolean;
  guideLine: boolean;
  presets: Record<PresetId, PresetSettings>;
  keys: Record<Action, string[]>;
};

export const LINE_HEIGHT = 1.35;

export const PRESET_INFO: Record<PresetId, { name: string; desc: string; lensHint: string }> = {
  'dung-may': {
    name: 'Dựng máy sau màn hình',
    desc: 'Điện thoại trên chân máy, sau laptop. Chữ sát mép trên màn hình.',
    lensHint: '▲ Ống kính ở sát mép trên màn hình, thẳng giữa cột chữ',
  },
  'tu-lam': {
    name: 'Dựng máy trước màn hình',
    desc: 'Điện thoại dựng trước màn hình laptop. Chữ ngay trên đỉnh điện thoại.',
    lensHint: '▼ Đỉnh điện thoại (ống kính) đặt ngay dưới vạch này',
  },
};

export const ACTION_LABELS: Record<Action, string> = {
  main: 'Chạy / dừng (từng câu: câu tiếp)',
  back: 'Lùi lại (tự cuộn: về đầu bài)',
  restart: 'Về đầu bài',
  faster: 'Nhanh hơn',
  slower: 'Chậm lại',
};

export const DEFAULT_KEYS: Record<Action, string[]> = {
  main: [' ', 'Enter', 'PageDown', 'ArrowRight'],
  back: ['PageUp', 'ArrowLeft'],
  restart: ['Home', '.', 'b', 'F5'],
  faster: ['ArrowUp'],
  slower: ['ArrowDown'],
};

export const LIMITS: Record<keyof PresetSettings, { min: number; max: number; step: number; label: string }> = {
  fontSize: { min: 24, max: 130, step: 2, label: 'Cỡ chữ' },
  width: { min: 6, max: 22, step: 0.5, label: 'Bề rộng cột' },
  offsetX: { min: -35, max: 35, step: 1, label: 'Dịch trái / phải' },
  offsetY: { min: 0, max: 70, step: 1, label: 'Dịch lên / xuống' },
  lines: { min: 2, max: 10, step: 1, label: 'Số dòng hiện' },
  wpm: { min: 60, max: 260, step: 5, label: 'Tốc độ (từ/phút)' },
  guideRow: { min: 1, max: 6, step: 1, label: 'Vạch đọc ở dòng thứ' },
};

export function defaultSettings(smallScreen: boolean): Settings {
  const base = { fontSize: smallScreen ? 34 : 60, width: 11, offsetX: 0, wpm: 150, guideRow: 2 };
  return {
    preset: 'dung-may',
    mode: 'cuon',
    countdown: 3,
    wordsPerChunk: 10,
    guideArrows: true,
    guideLine: true,
    presets: {
      'dung-may': { ...base, offsetY: 0, lines: 5 },
      'tu-lam': { ...base, offsetY: 6, lines: 3 },
    },
    keys: DEFAULT_KEYS,
  };
}

const clamp = (v: unknown, min: number, max: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

function mergePreset(saved: Partial<PresetSettings> | undefined, base: PresetSettings): PresetSettings {
  const out = { ...base };
  (Object.keys(LIMITS) as (keyof PresetSettings)[]).forEach((k) => {
    out[k] = clamp(saved?.[k], LIMITS[k].min, LIMITS[k].max, base[k]);
  });
  return out;
}

// Dữ liệu lưu trên máy có thể cũ hoặc hỏng: luôn ghép với mặc định.
export function parseSettings(raw: string | null, smallScreen: boolean): Settings {
  const base = defaultSettings(smallScreen);
  if (!raw) return base;
  try {
    const s = JSON.parse(raw) as Partial<Settings>;
    const keys = { ...base.keys };
    (Object.keys(keys) as Action[]).forEach((a) => {
      const list = s.keys?.[a];
      if (Array.isArray(list)) keys[a] = list.filter((k) => typeof k === 'string');
    });
    return {
      preset: s.preset === 'tu-lam' ? 'tu-lam' : 'dung-may',
      mode: s.mode === 'cau' ? 'cau' : 'cuon',
      countdown: clamp(s.countdown, 0, 10, base.countdown),
      wordsPerChunk: clamp(s.wordsPerChunk, 4, 20, base.wordsPerChunk),
      guideArrows: s.guideArrows !== false,
      guideLine: s.guideLine !== false,
      presets: {
        'dung-may': mergePreset(s.presets?.['dung-may'], base.presets['dung-may']),
        'tu-lam': mergePreset(s.presets?.['tu-lam'], base.presets['tu-lam']),
      },
      keys,
    };
  } catch {
    return base;
  }
}

export const normalizeKey = (key: string) => (key.length === 1 ? key.toLowerCase() : key);

export function actionForKey(keys: Record<Action, string[]>, key: string): Action | null {
  const k = normalizeKey(key);
  return (Object.keys(keys) as Action[]).find((a) => keys[a].includes(k)) ?? null;
}

// Gán một phím cho một việc, đồng thời gỡ phím đó khỏi việc khác.
export function assignKey(keys: Record<Action, string[]>, action: Action, key: string) {
  const k = normalizeKey(key);
  const next = { ...keys };
  (Object.keys(next) as Action[]).forEach((a) => {
    next[a] = next[a].filter((x) => x !== k);
  });
  next[action] = [...next[action], k];
  return next;
}

export function keyName(key: string) {
  if (key === ' ') return 'Phím cách';
  return key.length === 1 ? key.toUpperCase() : key;
}

export function countWords(text: string) {
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

// Thời gian cả bài khi tự cuộn đều ở một tốc độ.
export const readingMs = (words: number, wpm: number) => (words / wpm) * 60_000;

// 24 → "0:24"
export function formatClock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// 84 → "1 phút 24 giây"
export function formatDuration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (!m) return `${s} giây`;
  return s ? `${m} phút ${s} giây` : `${m} phút`;
}

// Chia lời thành từng cụm ngắn: theo dòng, theo câu, rồi theo dấu phẩy nếu câu còn dài.
export function splitChunks(text: string, maxWords: number): string[] {
  const words = (s: string) => s.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  const sentences = text.split(/\n+|(?<=[.!?…])\s+/).map((s) => s.trim()).filter(Boolean);

  for (const sentence of sentences) {
    if (words(sentence).length <= maxWords) {
      chunks.push(sentence);
      continue;
    }
    let current: string[] = [];
    const flush = () => {
      if (current.length) chunks.push(current.join(' '));
      current = [];
    };
    for (const clause of sentence.split(/(?<=[,;:–—])\s+/)) {
      const w = words(clause);
      if (current.length + w.length > maxWords) flush();
      if (w.length <= maxWords) {
        current.push(...w);
        continue;
      }
      // Mệnh đề không có dấu ngắt mà vẫn dài: chia đều để không còn một chữ lẻ.
      const size = Math.ceil(w.length / Math.ceil(w.length / maxWords));
      for (let i = 0; i < w.length; i += size) chunks.push(w.slice(i, i + size).join(' '));
    }
    flush();
  }
  return chunks;
}
