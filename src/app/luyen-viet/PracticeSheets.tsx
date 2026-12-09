'use client';

import { useEffect, useMemo, useState } from 'react';
import { canWrite, Letters, Shape, shapeText } from './chu';
import letterData from './chu.json';
import data from './words.json';
import Sheet, { blockRows, Block, FONT, FONT_SIZE, LAYOUTS, Size, Word } from './Sheet';
import { tangLuotIn, xemLuotIn } from './luot-in';
import styles from './luyen-viet.module.css';

type Source = 'lop' | 'cambridge' | 'tuGo';
type Group = { name: string; words: string[][] };
type SetItem = { id: string; name: string; groups: Group[] };

const LETTERS = letterData as unknown as Letters;
const SETS = data as unknown as Record<'lop' | 'cambridge', SetItem[]>;
const FIRST_PICK = 6;
const MAX_TYPED = 60;
const MAX_LENGTH = 80; // dài hơn thì chắc chắn không vừa một dòng, khỏi dựng

let canvas: CanvasRenderingContext2D | null = null;
function measure(text: string, font: string) {
  canvas ??= document.createElement('canvas').getContext('2d');
  if (!canvas) return 0;
  canvas.font = font;
  return canvas.measureText(text).width;
}

const toWord = ([text, ipa, meaning]: string[]): Word => ({ text, ipa, meaning });

function parseTyped(input: string): Word[] {
  return input
    .split('\n')
    .map((row) => {
      const [text = '', ...rest] = row.split('=');
      return { text: text.replace(/\s+/g, ' ').trim(), ipa: '', meaning: rest.join('=').trim().slice(0, 60) };
    })
    .filter((word) => word.text)
    .slice(0, MAX_TYPED);
}

export default function PracticeSheets() {
  const [notebook, setNotebook] = useState<'4' | '5'>('4');
  const [size, setSize] = useState<Size>('vua');
  const [source, setSource] = useState<Source>('lop');
  const [setIndex, setSetIndex] = useState(0);
  const [groupIndex, setGroupIndex] = useState(0);
  const [skipped, setSkipped] = useState<Set<number> | null>(null);
  const [typed, setTyped] = useState('hello = xin chào\nschool = trường học');
  const [showIpa, setShowIpa] = useState(true);
  const [showMeaning, setShowMeaning] = useState(true);
  const [blank, setBlank] = useState(true);
  const [fontState, setFontState] = useState<'loading' | 'ready' | 'error'>('loading');
  // Tên bé và lớp chỉ nằm trong trang này, không lưu và không gửi đi đâu.
  const [studentName, setStudentName] = useState('');
  const [studentClass, setStudentClass] = useState('');
  const [printCount, setPrintCount] = useState<number | null>(null);

  useEffect(() => {
    xemLuotIn().then(setPrintCount);
  }, []);

  useEffect(() => {
    document.fonts
      .load(`20px ${FONT}`, 'aăâđêôơư')
      .then((faces) => setFontState(faces.length ? 'ready' : 'error'))
      .catch(() => setFontState('error'));
  }, []);

  const set = source === 'tuGo' ? null : SETS[source][setIndex];
  const group = set?.groups[groupIndex];
  const groupWords = useMemo(() => group?.words.map(toWord) ?? [], [group]);
  // Mặc định chỉ chọn vài từ đầu để không in quá nhiều tờ.
  const unchecked = useMemo(
    () => skipped ?? new Set(groupWords.map((_, i) => i).filter((i) => i >= FIRST_PICK)),
    [skipped, groupWords],
  );

  const words = source === 'tuGo' ? parseTyped(typed) : groupWords.filter((_, i) => !unchecked.has(i));

  // Dựng chữ lần lượt từng từ để trang không bị đứng. Gõ tay thì chờ ngừng gõ rồi mới dựng.
  const [shapes, setShapes] = useState<Map<string, Shape | null>>(() => new Map());
  const pending = words.find((word) => word.text.length <= MAX_LENGTH && canWrite(word.text) && !shapes.has(word.text))?.text;
  const delay = source === 'tuGo' ? 400 : 20;
  const remaining = words.filter((word) => word.text.length <= MAX_LENGTH && canWrite(word.text) && !shapes.has(word.text)).length;
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      const shape = shapeText(LETTERS, pending);
      setShapes((old) => new Map(old).set(pending, shape));
    }, delay);
    return () => clearTimeout(timer);
  }, [pending, delay]);
  const layout = LAYOUTS[notebook];
  const available = layout.width - layout.line - 3;

  const blocks: Block[] = [];
  const tooLong: string[] = [];
  if (fontState === 'ready') {
    for (const word of words) {
      // Từ chỉ gồm chữ thường thì dựng từ nét; còn lại vẽ bằng font.
      if (word.text.length > MAX_LENGTH) {
        tooLong.push(word.text);
        continue;
      }
      const shape = canWrite(word.text) ? shapes.get(word.text) : null;
      if (shape === undefined) continue; // đang dựng
      const textWidth = shape
        ? (shape.width * FONT_SIZE[size]) / 2
        : (measure(word.text, `1000px ${FONT}`) * FONT_SIZE[size]) / 1000;
      if (textWidth > available) {
        tooLong.push(word.text);
        continue;
      }
      const label = [showIpa || showMeaning ? word.text : '', showIpa ? word.ipa : '', showMeaning ? word.meaning : '']
        .filter(Boolean)
        .join('  ·  ');
      blocks.push({ word, label, textWidth, shape, labelWidth: (measure(label, '100px Arial') * 3.4) / 100 });
    }
  }

  // Khối cuối cùng không cần chừa khoảng trống bên dưới nữa (cỡ vừa).
  const perPage = Math.floor((layout.rows + (size === 'vua' ? 1 : 0)) / blockRows(size, blank));
  const pages: Block[][] = [];
  for (let i = 0; i < blocks.length; i += perPage) pages.push(blocks.slice(i, i + perPage));

  // Đếm mỗi lần mở hộp thoại in (cả khi bấm Ctrl+P). Không đếm khi chưa có tờ nào.
  // Pixel chỉ nhận số tờ và loại từ vựng, không nhận tên bé hay từ cụ thể.
  const pageCount = pages.length;
  useEffect(() => {
    let last = 0;
    const onPrint = () => {
      if (!pageCount || Date.now() - last < 5000) return;
      last = Date.now();
      tangLuotIn().then((total) => total !== null && setPrintCount(total));
      const fbq = (window as unknown as { fbq?: (...args: unknown[]) => void }).fbq;
      fbq?.('trackCustom', 'InPhieuLuyenViet', { so_to: pageCount, nguon: source });
    };
    window.addEventListener('beforeprint', onPrint);
    return () => window.removeEventListener('beforeprint', onPrint);
  }, [pageCount, source]);

  const pickSource = (next: Source) => {
    setSource(next);
    setSetIndex(0);
    setGroupIndex(0);
    setSkipped(null);
  };

  const pickSet = (next: number) => {
    setSetIndex(next);
    setGroupIndex(0);
    setSkipped(null);
  };

  const toggleWord = (index: number) => {
    const next = new Set(unchecked);
    if (!next.delete(index)) next.add(index);
    setSkipped(next);
  };

  const choice = <T extends string>(label: string, value: T, current: T, onPick: (v: T) => void) => (
    <button type="button" className={value === current ? styles.on : styles.off} aria-pressed={value === current} onClick={() => onPick(value)}>
      {label}
    </button>
  );

  return (
    <div className={styles.wrap}>
      <div className={styles.panel}>
        <h1 className={styles.title}>Phiếu luyện chữ đẹp kèm từ tiếng Anh</h1>
        <p className={styles.lead}>Chọn từ, bấm In, con vừa rèn chữ trên ô ly vừa học từ mới.</p>

        <div className={styles.row}>
          <span>Loại vở</span>
          {choice('4 ô ly', '4', notebook, setNotebook)}
          {choice('5 ô ly', '5', notebook, setNotebook)}
        </div>
        <div className={styles.row}>
          <span>Cỡ chữ</span>
          {choice('Vừa', 'vua', size, setSize)}
          {choice('Nhỏ', 'nho', size, setSize)}
        </div>
        <div className={styles.row}>
          <span>Từ vựng</span>
          {choice('Theo lớp', 'lop', source, pickSource)}
          {choice('Cambridge', 'cambridge', source, pickSource)}
          {choice('Tự gõ', 'tuGo', source, pickSource)}
        </div>

        {source !== 'tuGo' && SETS[source].length > 1 && (
          <div className={styles.row}>
            <span>{source === 'lop' ? 'Khối' : 'Cấp độ'}</span>
            {SETS[source].map((item, i) => (
              <button key={item.id} type="button" className={i === setIndex ? styles.on : styles.off} aria-pressed={i === setIndex} onClick={() => pickSet(i)}>
                {item.name}
              </button>
            ))}
          </div>
        )}

        {set && (
          <>
            <label className={styles.field}>
              {set.name}
              <select value={groupIndex} onChange={(e) => { setGroupIndex(Number(e.target.value)); setSkipped(null); }}>
                {set.groups.map((g, i) => (
                  <option key={g.name} value={i}>{g.name} ({g.words.length} từ)</option>
                ))}
              </select>
            </label>
            <div className={styles.row}>
              <button type="button" className={styles.off} onClick={() => setSkipped(new Set())}>Chọn tất cả</button>
              <button type="button" className={styles.off} onClick={() => setSkipped(new Set(groupWords.map((_, i) => i)))}>Bỏ chọn</button>
            </div>
            <ul className={styles.words}>
              {groupWords.map((word, i) => (
                <li key={`${word.text}-${i}`}>
                  <label>
                    <input type="checkbox" checked={!unchecked.has(i)} onChange={() => toggleWord(i)} />
                    <b>{word.text}</b> <small>{word.meaning}</small>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}

        {source === 'tuGo' && (
          <label className={styles.field}>
            Mỗi dòng một từ, có thể ghi thêm nghĩa sau dấu =
            <textarea rows={7} value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
        )}

        <div className={styles.checks}>
          <label><input type="checkbox" checked={showIpa} onChange={(e) => setShowIpa(e.target.checked)} /> Phiên âm</label>
          <label><input type="checkbox" checked={showMeaning} onChange={(e) => setShowMeaning(e.target.checked)} /> Nghĩa tiếng Việt</label>
          <label><input type="checkbox" checked={blank} onChange={(e) => setBlank(e.target.checked)} /> Dòng trống tự viết</label>
        </div>

        <div className={styles.names}>
          <label className={styles.field}>
            Họ và tên của con
            <input type="text" maxLength={24} value={studentName} onChange={(e) => setStudentName(e.target.value)} placeholder="Để trống nếu muốn tự viết" autoComplete="off" />
          </label>
          <label className={styles.field}>
            Lớp
            <input type="text" maxLength={8} value={studentClass} onChange={(e) => setStudentClass(e.target.value)} placeholder="3A" autoComplete="off" />
          </label>
        </div>

        {tooLong.length > 0 && <p className={styles.warn}>Quá dài cho một dòng, chưa đưa vào phiếu: {tooLong.join(', ')}</p>}
        {fontState === 'error' && <p className={styles.warn}>Chưa tải được chữ mẫu. Vui lòng tải lại trang.</p>}

        <button type="button" className={styles.print} disabled={!pages.length || !!pending} onClick={() => window.print()}>
          {pending ? `Đang dựng chữ… còn ${remaining} từ` : `In ${pages.length} tờ A4`}
        </button>
        <p className={styles.note}>
          Khi in: chọn khổ A4, tỷ lệ 100% hoặc &quot;Kích thước thực&quot;, không chọn &quot;Vừa trang&quot;. Nên in từ máy tính để ô ly đúng cỡ.
          {printCount !== null && <span className={styles.count}>({printCount})</span>}
        </p>
      </div>

      <div className={styles.preview}>
        {fontState === 'loading' && <p>Đang tải chữ mẫu…</p>}
        {fontState === 'ready' && pending && <p>Đang dựng chữ mẫu…</p>}
        {fontState === 'ready' && !pending && !pages.length && <p>Hãy chọn hoặc gõ ít nhất một từ.</p>}
        {pages.map((page, i) => (
          <div className={styles.sheet} key={i}>
            <Sheet id={`p${i}`} layout={layout} size={size} blank={blank} blocks={page} studentName={studentName.trim()} studentClass={studentClass.trim()} />
          </div>
        ))}
      </div>
    </div>
  );
}
