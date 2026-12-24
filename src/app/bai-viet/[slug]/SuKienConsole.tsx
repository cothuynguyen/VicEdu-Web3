'use client';

// Bảng điều khiển chạy nhạc sự kiện: nửa trái = kho nhạc + trình phát, nửa phải = Timeline.
// Timeline lưu trong localStorage của máy người chạy nhạc (không gửi lên máy chủ).

import { useCallback, useEffect, useRef, useState } from 'react';

export type Song = { title: string; url: string };

type Row = { id: string; time: string; content: string; owner: string; note: string; music: string; src: string };
type Saved = { meta: string; rows: Row[]; active: number };
type Field = 'time' | 'content' | 'owner' | 'note' | 'music' | 'skip';

const STORE_KEY = 'vicedu-sukien-timeline-v1';
const SPLIT_KEY = 'vicedu-sukien-split-v1';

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
  { key: 'music', label: 'Nhạc', width: '1.2fr' },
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
    if (seen.size >= 2 && (seen.has('time') || seen.has('content'))) return { idx: i, map };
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
  if (yt) return { kind: 'iframe', url: `https://www.youtube.com/embed/${yt[1]}?autoplay=1&rel=0` };
  const dr = src.match(/drive\.google\.com\/file\/d\/([\w-]+)/) || src.match(/drive\.google\.com\/(?:open|uc)\?[^#]*id=([\w-]+)/);
  if (dr) return { kind: 'iframe', url: `https://drive.google.com/file/d/${dr[1]}/preview` };
  if (/\.(mp3|wav|m4a|ogg|aac)(?:[?#].*)?$/i.test(src)) return { kind: 'audio', url: src };
  if (/^https?:\/\//i.test(src)) return { kind: 'iframe', url: src };
  return null;
}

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

  // Nạp dữ liệu đã lưu
  useEffect(() => {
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

  // Chỉ cuộn bên trong bảng Timeline, không kéo cả trang theo
  useEffect(() => {
    const box = scrollRef.current;
    const row = activeRef.current;
    if (!box || !row) return;
    const top = row.offsetTop - box.clientHeight / 2 + row.offsetHeight / 2;
    box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, [data.active]);

  const flash = useCallback((t: string) => {
    setMsg(t);
    window.setTimeout(() => setMsg(''), 4000);
  }, []);

  const labelOf = useCallback(
    (src: string) => songs.find((s) => s.url === src)?.title || hostOf(src),
    [songs]
  );

  const play = useCallback(
    (src: string, label?: string) => {
      if (!src) return;
      if (!toEmbed(src)) {
        flash('Link này không phát được trong trang. Hãy kiểm tra lại link.');
        return;
      }
      setNow({ src, label: label || labelOf(src) });
    },
    [labelOf, flash]
  );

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
  const delRow = (idx: number) =>
    setData((d) => ({
      ...d,
      rows: d.rows.filter((_, i) => i !== idx),
      active: d.active === idx ? -1 : d.active > idx ? d.active - 1 : d.active,
    }));
  const clearAll = () => {
    if (window.confirm('Xóa toàn bộ Timeline đang lưu trên máy này?')) setData({ meta: '', rows: [], active: -1 });
  };

  // ----- Thanh kéo chia đôi -----
  const onDrag = (e: React.PointerEvent) => {
    if (!dragging || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    setSplit(Math.min(75, Math.max(22, pct)));
  };

  const embed = now ? toEmbed(now.src) : null;
  const pickRow = pick ? data.rows.find((r) => r.id === pick) : null;

  return (
    <div className="sk-wrap" ref={wrapRef} onPointerMove={onDrag} onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)}>
      {/* ===== Nửa trái: nhạc ===== */}
      <section className="sk-pane sk-left" style={{ flexBasis: `${split}%` }}>
        <h1 className="sk-h1">{title}</h1>

        <div className="sk-player">
          {now && embed ? (
            embed.kind === 'audio' ? (
              <audio key={now.src} controls autoPlay src={embed.url} style={{ width: '100%' }} />
            ) : (
              <iframe
                key={now.src}
                src={embed.url}
                title={now.label}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                className="sk-iframe"
              />
            )
          ) : (
            <div className="sk-player-empty">Chọn một bài bên dưới hoặc bấm ▶ ở dòng Timeline để phát</div>
          )}
        </div>
        {now && (
          <div className="sk-now">
            <span>
              Đang phát: <b>{now.label}</b>
            </span>
            <span className="sk-now-btns">
              <a href={now.src} target="_blank" rel="noopener noreferrer">
                Mở tab mới
              </a>
              <button type="button" onClick={() => setNow(null)}>
                Dừng
              </button>
            </span>
          </div>
        )}

        <div className="sk-songs">
          {songs.map((s, i) => (
            <button key={s.url + i} type="button" className={'sk-song' + (now?.src === s.url ? ' on' : '')} onClick={() => play(s.url, s.title)}>
              <span className="sk-song-ic">{now?.src === s.url ? '♪' : '▶'}</span>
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
            {data.rows.length > 0 && (
              <button type="button" className="sk-ghost" onClick={clearAll}>
                Xóa
              </button>
            )}
          </span>
        </div>
        {msg && <div className="sk-msg">{msg}</div>}

        {!ready ? null : data.rows.length === 0 ? (
          <div className="sk-empty">
            <div className="sk-empty-box">
              <p className="sk-empty-t">Chưa có Timeline</p>
              <p>
                Mở bảng trong Google Sheet hoặc Word, chọn cả bảng, bấm <b>Ctrl+C</b>, rồi quay lại đây bấm <b>Ctrl+V</b>.
              </p>
              <p className="sk-small">Trang tự nhận các cột Timeline, Nội dung, Phụ trách, Lưu ý, Nhạc. Dữ liệu chỉ lưu trên máy này.</p>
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
            {data.meta && <div className="sk-meta">{data.meta}</div>}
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
                  onClick={() => setData((d) => (d.active === i ? d : { ...d, active: i }))}
                >
                  <span className="sk-gutter">
                    <button
                      type="button"
                      className={'sk-dot' + (isActive ? ' on' : '')}
                      title="Đánh dấu đang ở dòng này"
                      onClick={(e) => {
                        e.stopPropagation();
                        setData((d) => ({ ...d, active: d.active === i ? -1 : i }));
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
                              play(r.src);
                            }}
                            title={r.src}
                          >
                            ▶ {labelOf(r.src)}
                          </button>
                          <button
                            type="button"
                            className="sk-mini"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPick(r.id);
                              setPickUrl(songs.some((s) => s.url === r.src) ? '' : r.src);
                            }}
                          >
                            Đổi
                          </button>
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
                    setRow(pickRow.id, { src: s.url });
                    setPick(null);
                  }}
                >
                  <span className="sk-song-ic">{pickRow.src === s.url ? '✓' : '♪'}</span>
                  <span>{s.title}</span>
                </button>
              ))}
            </div>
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
                setRow(pickRow.id, { src: u });
                setPick(null);
              }}
            >
              <input value={pickUrl} onChange={(e) => setPickUrl(e.target.value)} placeholder="Hoặc dán link ngoài (YouTube, Google Drive, mp3...)" />
              <button type="submit" disabled={!pickUrl.trim()}>
                Dùng link
              </button>
            </form>
            {pickRow.src && (
              <button
                type="button"
                className="sk-ghost sk-remove"
                onClick={() => {
                  setRow(pickRow.id, { src: '' });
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
.sk-bar{flex:0 0 10px;cursor:col-resize;background:#e2e8f0;position:relative;touch-action:none}
.sk-bar::after{content:'';position:absolute;left:3px;top:50%;width:4px;height:44px;margin-top:-22px;border-radius:3px;background:#94a3b8}
.sk-bar:hover,.sk-bar.on{background:#bfdbfe}
.sk-shield{position:absolute;inset:0;cursor:col-resize;z-index:30}
.sk-player{background:#0f172a;border-radius:12px;overflow:hidden;aspect-ratio:16/9;display:flex;align-items:center;justify-content:center;flex:0 0 auto}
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
.sk-free{display:flex;gap:8px;margin-top:auto;padding-top:8px}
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
.sk-music{min-width:0}
.sk-music-btns{display:flex;gap:6px;flex-wrap:wrap;padding:0 6px 2px}
.sk-play{border:0;border-radius:8px;background:#dcfce7;color:#166534;font-weight:600;cursor:pointer;padding:5px 10px;font-size:.85rem;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sk-play:hover{background:#bbf7d0}
.sk-mini{border:1px dashed #94a3b8;border-radius:8px;background:#fff;color:#334155;cursor:pointer;padding:4px 9px;font-size:.82rem}
.sk-mini:hover{border-color:#155eef;color:#155eef}
.sk-rowbtns{display:flex;flex-direction:column;gap:2px;opacity:0;transition:opacity .15s}
.sk-row:hover .sk-rowbtns,.sk-row.active .sk-rowbtns{opacity:1}
.sk-rowbtns button{width:28px;height:24px;border:1px solid #e2e8f0;background:#fff;border-radius:6px;cursor:pointer;color:#475569;padding:0}
.sk-addrow{margin:14px 6px 0;background:#e0e7ff;color:#1e3a8a}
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
