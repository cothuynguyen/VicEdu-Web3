'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ACTION_LABELS,
  Action,
  DEFAULT_KEYS,
  LIMITS,
  LINE_HEIGHT,
  Mode,
  PRESET_INFO,
  PresetId,
  PresetSettings,
  Settings,
  actionForKey,
  assignKey,
  countWords,
  formatClock,
  formatDuration,
  keyName,
  parseSettings,
  readingMs,
  splitChunks,
} from './prompter-core';
import styles from './prompter.module.css';

const SCRIPT_KEY = 'may-nhac-chu:loi';
const SETTINGS_KEY = 'may-nhac-chu:cai-dat';

type Status = 'idle' | 'countdown' | 'playing' | 'paused' | 'done';

export default function Teleprompter() {
  const [script, setScript] = useState('');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [reading, setReading] = useState(false);

  // localStorage chỉ có trên trình duyệt nên đọc sau lần dựng đầu tiên.
  useEffect(() => {
    let savedScript = '';
    let savedSettings: string | null = null;
    try {
      savedScript = localStorage.getItem(SCRIPT_KEY) ?? '';
      savedSettings = localStorage.getItem(SETTINGS_KEY);
    } catch {}
    /* eslint-disable react-hooks/set-state-in-effect */
    setScript(savedScript);
    setSettings(parseSettings(savedSettings, window.innerWidth < 700));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  useEffect(() => {
    if (!settings) return;
    try {
      localStorage.setItem(SCRIPT_KEY, script);
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {}
  }, [script, settings]);

  if (!settings) return <div className={styles.loading}>Đang mở máy nhắc chữ…</div>;

  const update = (patch: Partial<Settings>) => setSettings((s) => (s ? { ...s, ...patch } : s));

  const start = () => {
    // iPhone không hỗ trợ toàn màn hình cho trang web: bỏ qua nếu không được.
    document.documentElement.requestFullscreen?.().catch(() => {});
    setReading(true);
  };

  const exit = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setReading(false);
  };

  return reading ? (
    <Stage script={script} settings={settings} setSettings={setSettings} onExit={exit} />
  ) : (
    <Setup script={script} setScript={setScript} settings={settings} update={update} onStart={start} />
  );
}

function Setup({
  script,
  setScript,
  settings,
  update,
  onStart,
}: {
  script: string;
  setScript: (v: string) => void;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  onStart: () => void;
}) {
  const words = countWords(script);
  const wpm = settings.presets[settings.preset].wpm;
  const seconds = Math.round(readingMs(words, wpm) / 1000);
  const [capturing, setCapturing] = useState<Action | null>(null);
  const { keys } = settings;

  useEffect(() => {
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.key !== 'Escape') update({ keys: assignKey(keys, capturing, e.key) });
      setCapturing(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [capturing, keys, update]);

  return (
    <div className={styles.setup}>
      <div className={styles.card}>
        <h1 className={styles.title}>Máy nhắc chữ</h1>

        <label className={styles.label} htmlFor="loi">Dán lời đọc vào đây</label>
        <textarea
          id="loi"
          className={styles.textarea}
          value={script}
          onChange={(e) => setScript(e.target.value)}
          placeholder="Dán phần “Lời máy nhắc chữ” của kịch bản…"
          rows={8}
        />
        <div className={styles.meta}>
          <span>{words} từ · đọc khoảng {seconds} giây ở tốc độ {wpm} từ/phút</span>
          {script && <button type="button" className={styles.link} onClick={() => setScript('')}>Xóa lời</button>}
        </div>

        <p className={styles.label}>Cách bày máy</p>
        <div className={styles.choices}>
          {(Object.keys(PRESET_INFO) as PresetId[]).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={settings.preset === id}
              className={styles.choice}
              onClick={() => update({ preset: id })}
            >
              <strong>{PRESET_INFO[id].name}</strong>
              <span>{PRESET_INFO[id].desc}</span>
            </button>
          ))}
        </div>

        <p className={styles.label}>Kiểu chữ chạy</p>
        <ModeSwitch mode={settings.mode} onChange={(mode) => update({ mode })} />

        {settings.mode === 'cuon' && (
          <>
            <p className={styles.label}>Vạch đọc</p>
            <GuideToggles settings={settings} onChange={update} />
          </>
        )}

        <button type="button" className={styles.start} disabled={!words} onClick={onStart}>
          Bắt đầu đọc
        </button>

        <details className={styles.details}>
          <summary>Bút thuyết trình và gán nút</summary>
          <p>Bấm “Gán”, rồi bấm một nút trên bút để chọn việc cho nút đó. Bấm Esc để hủy.</p>
          {(Object.keys(ACTION_LABELS) as Action[]).map((action) => (
            <div key={action} className={styles.keyRow}>
              <span className={styles.keyLabel}>{ACTION_LABELS[action]}</span>
              <span className={styles.keyList}>{keys[action].map(keyName).join(', ') || 'chưa có'}</span>
              <button
                type="button"
                className={styles.small}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setCapturing(action);
                }}
              >
                {capturing === action ? 'Đang chờ nút…' : 'Gán'}
              </button>
            </div>
          ))}
          <button type="button" className={styles.link} onClick={() => update({ keys: DEFAULT_KEYS })}>
            Trả về nút mặc định
          </button>
        </details>

        <p className={styles.note}>Lời bạn dán chỉ lưu trên máy này, không gửi đi đâu.</p>
      </div>
    </div>
  );
}

function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div className={styles.segment}>
      <button type="button" aria-pressed={mode === 'cuon'} onClick={() => onChange('cuon')}>Tự cuộn</button>
      <button type="button" aria-pressed={mode === 'cau'} onClick={() => onChange('cau')}>Từng câu</button>
    </div>
  );
}

function GuideToggles({ settings, onChange }: { settings: Settings; onChange: (patch: Partial<Settings>) => void }) {
  const items = [
    ['guideArrows', 'Mũi tên hai bên'],
    ['guideLine', 'Đường kẻ dưới dòng'],
  ] as const;
  return (
    <div className={styles.segment}>
      {items.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={settings[key]}
          onClick={(e) => {
            e.currentTarget.blur();
            onChange({ [key]: !settings[key] });
          }}
        >
          {label}: {settings[key] ? 'Bật' : 'Tắt'}
        </button>
      ))}
    </div>
  );
}

function Stage({
  script,
  settings,
  setSettings,
  onExit,
}: {
  script: string;
  settings: Settings;
  setSettings: React.Dispatch<React.SetStateAction<Settings | null>>;
  onExit: () => void;
}) {
  const { mode, preset } = settings;
  const view = settings.presets[preset];
  const chunks = useMemo(() => splitChunks(script, settings.wordsPerChunk), [script, settings.wordsPerChunk]);
  const words = countWords(script);

  const [status, setStatus] = useState<Status>('idle');
  const [count, setCount] = useState(0);
  const [index, setIndex] = useState(0);
  const [adjusting, setAdjusting] = useState(false);

  const textRef = useRef<HTMLDivElement>(null);
  const progress = useRef(0); // 0 → 1, giữ nguyên vị trí khi đổi cỡ chữ
  const lastPress = useRef(0);
  const elapsed = useRef(0); // ms đã đọc, không tính đếm ngược và lúc dừng
  const [clock, setClock] = useState({ ms: 0, progress: 0 }); // bản chụp để hiển thị

  const lineHeight = view.fontSize * LINE_HEIGHT;

  const hasGuide = mode === 'cuon' && (settings.guideArrows || settings.guideLine);
  const guideRow = Math.min(view.guideRow, view.lines);

  const paint = useCallback(() => {
    const el = textRef.current;
    if (!el) return;
    // Có vạch đọc: bài bắt đầu ngay tại dòng có vạch. Không có: sát mép trên.
    const anchor = hasGuide ? (guideRow - 1) * lineHeight : lineHeight * 0.3;
    el.style.transform = mode === 'cuon' ? `translateY(${anchor - progress.current * el.offsetHeight}px)` : 'none';
  }, [mode, lineHeight, hasGuide, guideRow]);

  useLayoutEffect(paint);

  useEffect(() => {
    window.addEventListener('resize', paint);
    return () => window.removeEventListener('resize', paint);
  }, [paint]);

  const reset = useCallback(() => {
    progress.current = 0;
    setIndex(0);
    setStatus('idle');
    paint();
  }, [paint]);

  const begin = useCallback(() => {
    elapsed.current = 0;
    setClock({ ms: 0, progress: 0 });
    if (settings.countdown > 0) {
      setCount(settings.countdown);
      setStatus('countdown');
    } else {
      setStatus('playing');
    }
  }, [settings.countdown]);

  const changeView = useCallback(
    (key: keyof PresetSettings, value: number) => {
      const { min, max } = LIMITS[key];
      setSettings((s) =>
        s
          ? {
              ...s,
              presets: {
                ...s.presets,
                [s.preset]: { ...s.presets[s.preset], [key]: Math.min(max, Math.max(min, value)) },
              },
            }
          : s,
      );
    },
    [setSettings],
  );

  const run = useCallback(
    (action: Action) => {
      if (action === 'faster') return changeView('wpm', view.wpm + 10);
      if (action === 'slower') return changeView('wpm', view.wpm - 10);
      if (action === 'restart') return reset();

      if (action === 'back') {
        if (mode === 'cuon' || status === 'countdown') return reset();
        if (status === 'done') return setStatus('playing');
        return setIndex((i) => Math.max(0, i - 1));
      }

      if (status === 'idle') return begin();
      if (status === 'done') return reset();
      if (status === 'countdown') return setStatus('idle');
      if (mode === 'cuon') return setStatus(status === 'playing' ? 'paused' : 'playing');
      if (index >= chunks.length - 1) return setStatus('done');
      setStatus('playing');
      setIndex(index + 1);
    },
    [begin, changeView, chunks.length, index, mode, reset, status, view.wpm],
  );

  // Đếm ngược trước khi chạy.
  useEffect(() => {
    if (status !== 'countdown') return;
    const t = setTimeout(() => {
      if (count <= 1) setStatus('playing');
      else setCount(count - 1);
    }, 1000);
    return () => clearTimeout(t);
  }, [status, count]);

  // Tự cuộn: cả bài trôi hết đúng bằng thời gian đọc ước tính.
  useEffect(() => {
    if (status !== 'playing' || mode !== 'cuon') return;
    const duration = readingMs(Math.max(1, words), view.wpm);
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      progress.current = Math.min(1, progress.current + (now - last) / duration);
      last = now;
      paint();
      if (progress.current >= 1) setStatus('done');
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [status, mode, words, view.wpm, paint]);

  // Đồng hồ đọc.
  useEffect(() => {
    if (status !== 'playing') return;
    let last = performance.now();
    const add = () => {
      const now = performance.now();
      elapsed.current += now - last;
      last = now;
      setClock({ ms: elapsed.current, progress: progress.current });
    };
    const t = setInterval(add, 200);
    return () => {
      clearInterval(t);
      add();
    };
  }, [status]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') return onExit();
      const action = actionForKey(settings.keys, e.key);
      if (!action) return;
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
      if (e.repeat) return;
      // Một số bút gửi hai tín hiệu cho một lần bấm.
      const now = Date.now();
      if (action === 'main' && now - lastPress.current < 250) return;
      if (action === 'main') lastPress.current = now;
      run(action);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settings.keys, run, onExit]);

  // Khóa cuộn trang phía sau, để vuốt tay lúc đọc không làm trang trôi.
  useEffect(() => {
    const root = document.documentElement;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = '';
    };
  }, []);

  // Giữ cho màn hình không tự tắt trong lúc đọc.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let closed = false;
    const request = async () => {
      try {
        const next = (await navigator.wakeLock?.request('screen')) ?? null;
        if (closed) next?.release();
        else lock = next;
      } catch {}
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') request();
    };
    request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', onVisible);
      lock?.release().catch(() => {});
    };
  }, []);

  const hint =
    status === 'idle' ? 'Bấm bút, phím cách hoặc chạm để bắt đầu'
    : status === 'paused' ? 'Đang dừng'
    : status === 'done' ? (mode === 'cau' ? `Bạn đọc hết ${formatClock(Math.round(clock.ms / 1000))} · bấm để về đầu` : 'Hết bài · bấm để về đầu')
    : '';

  const duration = readingMs(words, view.wpm);
  const started = status === 'playing' || status === 'paused';
  const passed = formatClock(Math.floor(clock.ms / 1000));
  // Tự cuộn: tổng = đã đọc + phần còn lại ở tốc độ hiện tại (đổi tốc độ giữa chừng vẫn đúng).
  const timeText =
    mode === 'cau' ? (started ? passed : '')
    : started ? `${passed} / ${formatClock(Math.round((clock.ms + (1 - clock.progress) * duration) / 1000))}`
    : status === 'done' ? formatClock(Math.round(clock.ms / 1000))
    : `dự kiến ${formatClock(Math.round(duration / 1000))}`;
  const statusText = [
    hint,
    mode === 'cau' ? `${Math.min(index + 1, chunks.length)}/${chunks.length}` : `${view.wpm} từ/phút`,
    timeText,
  ].filter(Boolean).join(' · ');

  const column: React.CSSProperties = {
    top: `${view.offsetY}vh`,
    left: `calc(50% + ${view.offsetX}vw)`,
    // Chừa chỗ cho mũi tên trên màn hình nhỏ.
    width: `min(${view.width}em, ${hasGuide && settings.guideArrows ? 'calc(100vw - 1.8em)' : '96vw'})`,
    fontSize: view.fontSize,
    lineHeight: LINE_HEIGHT,
  };

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div className={styles.stage} onClick={() => run('main')}>
      <div className={`${styles.column} ${adjusting ? styles.outlined : ''}`} style={column}>
        <div
          className={mode === 'cuon' ? styles.scrolling : undefined}
          style={mode === 'cuon' ? { height: lineHeight * view.lines } : undefined}
        >
          <div ref={textRef} className={styles.text}>
            {mode === 'cuon' ? script.trim() : chunks[Math.min(index, chunks.length - 1)]}
          </div>
        </div>
        {hasGuide && (
          <div className={styles.guide} style={{ top: (guideRow - 1) * lineHeight, height: lineHeight }}>
            {settings.guideArrows && (
              <>
                <span className={styles.arrowLeft} />
                <span className={styles.arrowRight} />
              </>
            )}
            {settings.guideLine && <span className={styles.underline} />}
          </div>
        )}
        {adjusting && <div className={styles.lens}>{PRESET_INFO[preset].lensHint}</div>}
      </div>

      {status === 'countdown' && <div className={styles.countdown}>{count}</div>}

      <div className={styles.status}>{statusText}</div>

      <div className={styles.toolbar} onClick={stop}>
        <button type="button" onClick={() => run('back')}>{mode === 'cuon' ? 'Về đầu' : 'Lùi'}</button>
        <button type="button" aria-pressed={adjusting} onClick={() => setAdjusting((v) => !v)}>Canh chỉnh</button>
        <button type="button" onClick={onExit}>Thoát</button>
      </div>

      {adjusting && (
        <div className={styles.panel} onClick={stop}>
          <strong>{PRESET_INFO[preset].name}</strong>
          <ModeSwitch
            mode={mode}
            onChange={(m) => {
              reset();
              setSettings((s) => (s ? { ...s, mode: m } : s));
            }}
          />
          {mode === 'cuon' && (
            <GuideToggles settings={settings} onChange={(patch) => setSettings((s) => (s ? { ...s, ...patch } : s))} />
          )}
          {(Object.keys(LIMITS) as (keyof PresetSettings)[])
            .filter((k) => mode === 'cuon' || (k !== 'lines' && k !== 'wpm' && k !== 'guideRow'))
            .map((k) => (
              <Slider
                key={k}
                {...LIMITS[k]}
                value={view[k]}
                note={k === 'wpm' ? `Đọc hết khoảng ${formatDuration(Math.round(duration / 1000))}` : undefined}
                onChange={(v) => changeView(k, v)}
              />
            ))}
          {mode === 'cau' && (
            <Slider
              label="Số từ tối đa mỗi câu"
              min={4}
              max={20}
              step={1}
              value={settings.wordsPerChunk}
              onChange={(v) => {
                reset();
                setSettings((s) => (s ? { ...s, wordsPerChunk: v } : s));
              }}
            />
          )}
          <Slider
            label="Đếm ngược (giây)"
            min={0}
            max={10}
            step={1}
            value={settings.countdown}
            onChange={(v) => setSettings((s) => (s ? { ...s, countdown: v } : s))}
          />
        </div>
      )}
    </div>
  );
}

function Slider({
  label,
  min,
  max,
  step,
  value,
  note,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  note?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className={styles.slider}>
      <span>{label}<b>{value}</b></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {note && <small className={styles.sliderNote}>{note}</small>}
    </label>
  );
}
