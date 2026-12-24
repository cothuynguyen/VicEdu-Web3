'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styles from './wheel.module.css';
import {
  DEFAULT_SETTINGS, PALETTES, SAMPLE_TEXT, Settings,
  cleanSettings, decodeShare, encodeShare, formatPastedLine, pickIndex, toEntries, uniqueEntries,
} from './wheel-core';

const STORE = 'vicedu-vong-quay-v1';
const TAU = Math.PI * 2;
const LONG_LINK = 2000;
// Nhạc quay số phát bằng trình phát nhúng của YouTube (không tải nhạc về), lặp lại tới khi bỏ tích.
const MUSIC_ID = 'atq9S7pp1rQ';
const MUSIC_SRC = `https://www.youtube-nocookie.com/embed/${MUSIC_ID}?autoplay=1&loop=1&playlist=${MUSIC_ID}&playsinline=1&rel=0`;

type Result = { name: string; time: string };
type Winner = { name: string; index: number };

const textColor = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const light = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return light > 150 ? '#0f172a' : '#ffffff';
};

/** Vẽ sẵn mặt vòng quay một lần; lúc quay chỉ xoay ảnh nên 150-500 tên vẫn mượt. */
function drawFace(size: number, entries: string[], colors: string[]) {
  const face = document.createElement('canvas');
  face.width = face.height = size;
  const ctx = face.getContext('2d')!;
  const r = size / 2;
  const n = entries.length;
  if (!n) {
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(r, r, r, 0, TAU);
    ctx.fill();
    return face;
  }
  const a = TAU / n;
  const family = getComputedStyle(document.body).fontFamily;
  const maxFont = Math.min(size * 0.055, Math.max(a * r * 0.82, 6));
  const maxWidth = r * 0.68;
  for (let i = 0; i < n; i++) {
    // Tránh hai ô cùng màu nằm cạnh nhau ở chỗ nối vòng.
    let c = i % colors.length;
    if (i === n - 1 && n > 1 && c === 0) c = 1;
    ctx.fillStyle = colors[c];
    ctx.beginPath();
    ctx.moveTo(r, r);
    ctx.arc(r, r, r, i * a, (i + 1) * a);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(r, r);
    ctx.rotate((i + 0.5) * a);
    ctx.fillStyle = textColor(colors[c]);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${maxFont}px ${family}`;
    const width = ctx.measureText(entries[i]).width;
    if (width > maxWidth) ctx.font = `600 ${(maxFont * maxWidth) / width}px ${family}`;
    ctx.fillText(entries[i], r * 0.92, 0);
    ctx.restore();
  }
  return face;
}

export default function LuckyWheel({ embed = false }: { embed?: boolean }) {
  const [text, setText] = useState(SAMPLE_TEXT);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [results, setResults] = useState<Result[]>([]);
  const [centerImage, setCenterImage] = useState('');
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<'list' | 'results'>('list');
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<Winner | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [hidePanel, setHidePanel] = useState(embed);
  const [isFull, setIsFull] = useState(false);
  const [toast, setToast] = useState('');
  const [music, setMusic] = useState(false);
  const [size, setSize] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const confettiRef = useRef<HTMLCanvasElement>(null);
  const faceRef = useRef<HTMLCanvasElement | null>(null);
  const rotationRef = useRef(0);
  const spinningRef = useRef(false);
  const audioRef = useRef<AudioContext | null>(null);
  const frameRef = useRef(0);
  const confettiFrameRef = useRef(0);
  const toastTimer = useRef(0);

  const entries = useMemo(() => toEntries(text), [text]);
  const duplicates = useMemo(() => entries.length - uniqueEntries(entries).length, [entries]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 5000);
  }, []);

  // Nạp dữ liệu đã lưu trên máy, rồi tới dữ liệu trong link chia sẻ (nếu có).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let savedText: string | null = null;
      let next: { text?: string; settings?: Settings; results?: Result[]; image?: string } = {};
      try {
        const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
        if (saved && typeof saved.text === 'string') {
          savedText = saved.text;
          next = {
            text: saved.text,
            settings: cleanSettings(saved.settings),
            results: Array.isArray(saved.results) ? saved.results : [],
            image: typeof saved.image === 'string' ? saved.image : '',
          };
        }
      } catch { /* bộ nhớ máy hỏng thì dùng mặc định */ }

      const code = new URLSearchParams(window.location.hash.slice(1)).get('d');
      if (code) {
        try {
          const shared = await decodeShare(code);
          if (cancelled) return;
          const replace = savedText === null || savedText === shared.text || savedText === SAMPLE_TEXT
            || window.confirm('Link này chứa một danh sách khác. Thay danh sách đang lưu trên máy bằng danh sách trong link?');
          if (replace) next = { text: shared.text, settings: shared.settings, results: [], image: next.image };
        } catch {
          notify('Không đọc được link chia sẻ. Có thể link đã bị cắt ngắn khi gửi.');
        }
        window.history.replaceState(window.history.state, '', window.location.pathname);
      }
      if (cancelled) return;
      if (next.text !== undefined) setText(next.text);
      if (next.settings) setSettings(next.settings);
      if (next.results) setResults(next.results);
      if (next.image) setCenterImage(next.image);
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [notify]);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(STORE, JSON.stringify({ text, settings, results, image: centerImage }));
    } catch {
      window.setTimeout(() => notify('Máy không còn chỗ để lưu danh sách.'));
    }
  }, [ready, text, settings, results, centerImage, notify]);

  useEffect(() => {
    const box = boxRef.current!;
    const observer = new ResizeObserver(() => {
      // Chừa 24px để kim chỉ không bị cắt mất.
      setSize(Math.max(0, Math.floor(Math.min(box.clientWidth - 24, box.clientHeight - 8))));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const face = faceRef.current;
    if (!canvas || !face) return;
    const ctx = canvas.getContext('2d')!;
    const r = canvas.width / 2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(r, r);
    ctx.rotate(rotationRef.current);
    ctx.drawImage(face, -r, -r);
    ctx.restore();
  }, []);

  useEffect(() => {
    if (!size || !canvasRef.current) return;
    const px = Math.round(size * Math.min(window.devicePixelRatio || 1, 2));
    canvasRef.current.width = canvasRef.current.height = px;
    const redraw = () => {
      faceRef.current = drawFace(px, entries, PALETTES[settings.palette].colors);
      paint();
    };
    redraw();
    document.fonts?.ready.then(redraw);
  }, [size, entries, settings.palette, paint]);

  useEffect(() => () => {
    cancelAnimationFrame(frameRef.current);
    cancelAnimationFrame(confettiFrameRef.current);
    audioRef.current?.close();
  }, []);

  const beep = useCallback((freq: number, duration: number, delay = 0) => {
    const audio = audioRef.current;
    if (!audio || settings.volume === 0) return;
    const at = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime((settings.volume / 100) * 0.35, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + duration);
  }, [settings.volume]);

  const celebrate = useCallback(() => {
    const canvas = confettiRef.current;
    if (!canvas) return;
    cancelAnimationFrame(confettiFrameRef.current);
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
    const ctx = canvas.getContext('2d')!;
    const colors = ['#155eef', '#ff8c00', '#ffd166', '#2a9d8f', '#e63946'];
    const parts = Array.from({ length: 180 }, (_, i) => ({
      x: Math.random() * canvas.width,
      y: -Math.random() * canvas.height * 0.6,
      vx: (Math.random() - 0.5) * 3,
      vy: 2 + Math.random() * 4,
      rot: Math.random() * TAU,
      color: colors[i % colors.length],
    }));
    const start = performance.now();
    const step = (now: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (now - start > 4500) return;
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += 0.15;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-5, -3, 10, 6);
        ctx.restore();
      }
      confettiFrameRef.current = requestAnimationFrame(step);
    };
    confettiFrameRef.current = requestAnimationFrame(step);
  }, []);

  const spin = useCallback(() => {
    if (spinningRef.current || winner || showSettings || entries.length < 2) return;
    spinningRef.current = true;
    setSpinning(true);
    audioRef.current ??= new AudioContext();
    audioRef.current.resume();

    // Chọn người trúng TRƯỚC (chia đều), sau đó vòng quay chỉ chạy tới đúng ô đó.
    const index = pickIndex(entries);
    const slice = TAU / entries.length;
    const stopAt = -(index + 0.15 + Math.random() * 0.7) * slice;
    const from = rotationRef.current;
    const delta = ((((stopAt - from) % TAU) + TAU) % TAU);
    const turns = Math.max(3, Math.round(settings.seconds * (settings.slow ? 0.25 : 0.9)));
    const total = delta + turns * TAU;
    const duration = settings.seconds * 1000;
    const start = performance.now();
    let lastSlice = -1;
    let lastTick = 0;

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      rotationRef.current = from + total * (1 - Math.pow(1 - t, 4));
      paint();
      const current = Math.floor((((-rotationRef.current % TAU) + TAU) % TAU) / slice);
      if (current !== lastSlice && now - lastTick > 55) {
        beep(900, 0.04);
        lastTick = now;
        lastSlice = current;
      }
      if (t < 1) {
        frameRef.current = requestAnimationFrame(step);
        return;
      }
      rotationRef.current = ((rotationRef.current % TAU) + TAU) % TAU;
      spinningRef.current = false;
      setSpinning(false);
      const name = entries[index];
      setWinner({ name, index });
      setResults((list) => [
        { name, time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) },
        ...list,
      ]);
      [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.35, i * 0.12));
      celebrate();
    };
    frameRef.current = requestAnimationFrame(step);
  }, [entries, winner, showSettings, settings.seconds, settings.slow, paint, beep, celebrate]);

  const removeWinner = useCallback((w: Winner) => {
    setText((current) => {
      const list = toEntries(current);
      if (list[w.index] === w.name) list.splice(w.index, 1);
      return list.join('\n');
    });
  }, []);

  const closeWinner = useCallback((remove: boolean) => {
    if (winner && (remove || settings.autoRemove)) removeWinner(winner);
    setWinner(null);
  }, [winner, settings.autoRemove, removeWinner]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        spin();
      } else if (e.key === 'Escape') {
        if (winner) closeWinner(false);
        setShowSettings(false);
      }
    };
    const onFull = () => setIsFull(Boolean(document.fullscreenElement));
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFull);
    };
  }, [spin, winner, closeWinner]);

  // Bản nhúng trong màn chiếu sự kiện: nhận lệnh quay/đóng từ bảng điều khiển và báo lại trạng thái
  useEffect(() => {
    if (!embed) return;
    const ch = new BroadcastChannel('vicedu-sukien-wheel-v1');
    const report = () => ch.postMessage({ t: 'wstate', spinning, winner: winner ? winner.name : null });
    ch.onmessage = (e: MessageEvent<{ a: string; remove?: boolean }>) => {
      if (e.data.a === 'spin') spin();
      else if (e.data.a === 'close') closeWinner(Boolean(e.data.remove));
      else if (e.data.a === 'ping') report();
    };
    report();
    return () => ch.close();
  }, [embed, spin, closeWinner, spinning, winner]);

  // Bản nhúng: bảng điều khiển sửa danh sách trong bộ nhớ máy thì vòng quay cập nhật theo
  useEffect(() => {
    if (!embed) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORE || !e.newValue || spinningRef.current) return;
      try {
        const saved = JSON.parse(e.newValue);
        if (typeof saved.text === 'string') setText((cur) => (cur === saved.text ? cur : saved.text));
        if (saved.settings) setSettings(cleanSettings(saved.settings));
      } catch { /* bỏ qua dữ liệu hỏng */ }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [embed]);

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData.getData('text/plain');
    if (!pasted.includes('\t')) return;
    e.preventDefault();
    const clean = pasted.replace(/\r/g, '').split('\n').map(formatPastedLine).join('\n');
    const el = e.currentTarget;
    const { selectionStart, selectionEnd } = el;
    setText(text.slice(0, selectionStart) + clean + text.slice(selectionEnd));
  };

  const shuffle = () => {
    const list = [...entries];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    setText(list.join('\n'));
  };

  const share = async () => {
    const url = `${window.location.origin}${window.location.pathname}#d=${await encodeShare({ text, settings })}`;
    try {
      await navigator.clipboard.writeText(url);
      notify(url.length > LONG_LINK
        ? `Đã chép link. Link dài ${url.length.toLocaleString('vi-VN')} ký tự, ứng dụng chat có thể cắt bớt: hãy mở thử trước khi dùng.`
        : 'Đã chép link. Ai có link đều đọc được danh sách.');
    } catch {
      window.prompt('Chép link này:', url);
    }
  };

  const copyResults = async () => {
    await navigator.clipboard.writeText(results.map((r) => `${r.time}\t${r.name}`).reverse().join('\n'));
    notify('Đã chép kết quả.');
  };

  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else rootRef.current?.requestFullscreen?.();
  };

  const pickImage = (file?: File) => {
    if (!file) return;
    const img = new Image();
    const src = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      const side = Math.min(img.width, img.height);
      canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      setCenterImage(canvas.toDataURL('image/png'));
      URL.revokeObjectURL(src);
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      notify('Không đọc được ảnh này.');
    };
    img.src = src;
  };

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setSettings((s) => ({ ...s, [key]: value }));

  // "Ngọc Diệp - 8A2 - 2243" -> tên thật to, lớp và số máy ở dòng dưới.
  const parts = winner ? winner.name.split(/\s+[-–]\s+/) : [];
  const structured = (parts.length === 2 || parts.length === 3) && /^\d{4}$/.test(parts[parts.length - 1]);

  return (
    <div ref={rootRef} className={`${styles.app} ${embed ? styles.embed : ''}`}>
      <header className={styles.bar}>
        <Link href="/" className={styles.brand}>
          <img src="/logo.png" alt="Về trang chủ VicEdu" />
          <span>Vic<em>Edu</em></span>
        </Link>
        <div className={styles.actions}>
          <button type="button" onClick={share} disabled={spinning}>🔗 <span>Chia sẻ</span></button>
          <button type="button" onClick={() => setShowSettings(true)} disabled={spinning}>⚙️ <span>Cài đặt</span></button>
          <button type="button" onClick={() => setHidePanel((v) => !v)}>👁️ <span>{hidePanel ? 'Hiện danh sách' : 'Ẩn danh sách'}</span></button>
          <button type="button" onClick={toggleFull}>⛶ <span>{isFull ? 'Thoát toàn màn hình' : 'Toàn màn hình'}</span></button>
        </div>
      </header>

      <div className={`${styles.stage} ${hidePanel ? styles.noPanel : ''} ${hidePanel && !music ? styles.noSide : ''}`}>
        <section className={styles.wheelArea}>
          <h1 className={styles.title}>{settings.title}</h1>
          <div ref={boxRef} className={styles.wheelBox}>
            <div className={styles.wheel} style={{ width: size, height: size }}>
              <canvas
                ref={canvasRef}
                onClick={spin}
                role="button"
                tabIndex={0}
                aria-label="Quay vòng quay"
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) spin(); }}
              />
              <button type="button" className={styles.hub} onClick={spin} disabled={spinning || entries.length < 2}>
                <img src={centerImage || '/logo.png'} alt="" />
              </button>
              <div className={styles.pointer} />
            </div>
          </div>
          <button type="button" className={styles.spin} onClick={spin} disabled={spinning || entries.length < 2}>
            {spinning ? 'Đang quay…' : entries.length < 2 ? 'Cần ít nhất 2 tên' : 'QUAY'}
          </button>
          <label className={styles.music}>
            <input type="checkbox" checked={music} onChange={(e) => setMusic(e.target.checked)} /> 🎵 Nhạc quay số
          </label>
          <p className={styles.hint}>Bấm vào vòng quay hoặc nhấn Ctrl + Enter</p>
        </section>

        {/* Khung nhạc nằm cùng cột với danh sách. Ẩn danh sách chỉ giấu phần .panel, nên nhạc không bị phát lại từ đầu. */}
        <aside className={styles.side}>
         <div className={styles.panel}>
          <div className={styles.tabs}>
            <button type="button" className={tab === 'list' ? styles.active : ''} onClick={() => setTab('list')}>
              Danh sách <b>{entries.length}</b>
            </button>
            <button type="button" className={tab === 'results' ? styles.active : ''} onClick={() => setTab('results')}>
              Kết quả <b>{results.length}</b>
            </button>
          </div>

          {tab === 'list' ? (
            <>
              <div className={styles.tools}>
                <button type="button" onClick={shuffle} disabled={spinning}>Xáo trộn</button>
                <button type="button" onClick={() => setText([...entries].sort((a, b) => a.localeCompare(b, 'vi')).join('\n'))} disabled={spinning}>Sắp xếp</button>
                <button type="button" onClick={() => { if (window.confirm('Xóa toàn bộ danh sách?')) setText(''); }} disabled={spinning}>Xóa hết</button>
              </div>
              {duplicates > 0 && (
                <div className={styles.warn}>
                  Có {duplicates} dòng trùng.
                  <button type="button" onClick={() => setText(uniqueEntries(entries).join('\n'))} disabled={spinning}>Bỏ trùng</button>
                </div>
              )}
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onPaste={onPaste}
                disabled={spinning}
                spellCheck={false}
                aria-label="Danh sách, mỗi dòng một tên"
                placeholder={'Mỗi dòng một tên. Ví dụ:\nNgọc Diệp - 8A2 - 2243'}
              />
            </>
          ) : (
            <>
              <div className={styles.tools}>
                <button type="button" onClick={copyResults} disabled={!results.length}>Chép kết quả</button>
                <button type="button" onClick={() => { if (window.confirm('Xóa toàn bộ kết quả?')) setResults([]); }} disabled={!results.length}>Xóa kết quả</button>
              </div>
              <ol className={styles.results} reversed>
                {results.map((r, i) => (
                  <li key={results.length - i}><span>{r.name}</span><time>{r.time}</time></li>
                ))}
              </ol>
            </>
          )}
         </div>

          {music && (
            <div className={styles.musicCard}>
              <div className={styles.musicLabel}>🎵 Nhạc quay số</div>
              <iframe
                className={styles.player}
                src={MUSIC_SRC}
                title="Nhạc quay số"
                allow="autoplay; encrypted-media"
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </div>
          )}
        </aside>
      </div>

      <canvas ref={confettiRef} className={styles.confetti} aria-hidden="true" />

      {winner && (
        <div className={styles.overlay}>
          <div className={styles.modal} role="dialog" aria-modal="true" aria-label="Kết quả quay">
            <div className={styles.modalHead}>{settings.message}</div>
            {structured ? (
              <>
                <div className={styles.winName}>{parts[0]}</div>
                <div className={styles.winMeta}>
                  {parts.length === 3 && <span>Lớp {parts[1]}</span>}
                  <span>SĐT đuôi {parts[parts.length - 1]}</span>
                </div>
              </>
            ) : (
              <div className={styles.winName}>{winner.name}</div>
            )}
            <div className={styles.modalActions}>
              <button type="button" onClick={() => closeWinner(false)}>
                {settings.autoRemove ? 'Đóng (tự xóa tên này)' : 'Giữ lại'}
              </button>
              {!settings.autoRemove && (
                <button type="button" className={styles.primary} onClick={() => closeWinner(true)}>Xóa tên này</button>
              )}
            </div>
          </div>
        </div>
      )}

      {showSettings && (
        <div className={styles.overlay} onClick={() => setShowSettings(false)}>
          <div className={`${styles.modal} ${styles.form}`} role="dialog" aria-modal="true" aria-label="Cài đặt" onClick={(e) => e.stopPropagation()}>
            <h2>Cài đặt</h2>
            <label>Tiêu đề
              <input type="text" value={settings.title} maxLength={120} onChange={(e) => set('title', e.target.value)} />
            </label>
            <label>Câu thông báo khi trúng
              <input type="text" value={settings.message} maxLength={120} onChange={(e) => set('message', e.target.value)} />
            </label>
            <label>Thời gian quay: {settings.seconds} giây
              <input type="range" min={3} max={30} value={settings.seconds} onChange={(e) => set('seconds', Number(e.target.value))} />
            </label>
            <label>Âm lượng: {settings.volume}%
              <input type="range" min={0} max={100} step={5} value={settings.volume} onChange={(e) => set('volume', Number(e.target.value))} />
            </label>
            <label className={styles.check}>
              <input type="checkbox" checked={settings.slow} onChange={(e) => set('slow', e.target.checked)} /> Quay chậm
            </label>
            <label className={styles.check}>
              <input type="checkbox" checked={settings.autoRemove} onChange={(e) => set('autoRemove', e.target.checked)} /> Tự xóa tên đã trúng
            </label>
            <label>Bộ màu
              <select value={settings.palette} onChange={(e) => set('palette', e.target.value as Settings['palette'])}>
                {Object.entries(PALETTES).map(([key, p]) => <option key={key} value={key}>{p.name}</option>)}
              </select>
            </label>
            <label>Ảnh ở tâm vòng quay (chỉ lưu trên máy này)
              <input type="file" accept="image/*" onChange={(e) => pickImage(e.target.files?.[0])} />
            </label>
            <div className={styles.modalActions}>
              {centerImage && <button type="button" onClick={() => setCenterImage('')}>Dùng lại logo VicEdu</button>}
              <button type="button" className={styles.primary} onClick={() => setShowSettings(false)}>Xong</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={styles.toast} role="status">{toast}</div>}
    </div>
  );
}
