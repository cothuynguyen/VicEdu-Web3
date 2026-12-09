import type { Shape } from './chu';
import { QR_MODULES, QR_PATH } from './qr';

// Một tờ phiếu A4. Đơn vị trong SVG là milimét để ô ly in ra đúng kích thước thật.
export const FONT = 'VicEduLuyenChu';

export type Word = { text: string; ipa: string; meaning: string };
export type Size = 'vua' | 'nho';
// shape: chữ dựng từ nét; null thì vẽ bằng font (chữ hoa, tiếng Việt có dấu, chữ số).
export type Block = { word: Word; label: string; labelWidth: number; textWidth: number; shape: Shape | null };

export type Layout = { line: number; x0: number; width: number; rows: number; name: string };
export const LAYOUTS: Record<'4' | '5', Layout> = {
  '4': { line: 8, x0: 13, width: 184, rows: 31, name: 'Vở 4 ô ly' },
  '5': { line: 10, x0: 10, width: 190, rows: 25, name: 'Vở 5 ô ly' },
};
export const FONT_SIZE: Record<Size, number> = { vua: 8, nho: 4 };
const TOP = 22;

// Nét thanh đậm: chồng nhiều bản chữ nét mảnh dọc một đoạn nghiêng 35 độ.
const ANGLE = (35 * Math.PI) / 180;
const STEPS = 9;
const NIB = 60; // đơn vị trên 1000 của cỡ chữ
function nib(fontSize: number): [number, number][] {
  const length = (NIB * fontSize) / 1000;
  return Array.from({ length: STEPS }, (_, i) => {
    const t = (i / (STEPS - 1) - 0.5) * length;
    return [t * Math.cos(ANGLE), -t * Math.sin(ANGLE)];
  });
}

// Số dòng đậm mỗi từ chiếm: dòng nghĩa, dòng mẫu, dòng tô và dòng tự viết.
export function blockRows(size: Size, blank: boolean) {
  if (size === 'vua') return blank ? 8 : 6;
  return blank ? 4 : 3;
}

type Props = { id: string; layout: Layout; size: Size; blank: boolean; blocks: Block[]; studentName?: string; studentClass?: string };

export default function Sheet({ id, layout, size, blank, blocks, studentName = '', studentClass = '' }: Props) {
  const { line, x0, width, rows } = layout;
  const height = rows * line;
  const fontSize = FONT_SIZE[size];
  const step = size === 'vua' ? 2 : 1;
  const offsets = nib(fontSize);
  const left = x0 + line + 2;
  const right = x0 + width - 1;
  const baseline = (n: number) => TOP + n * line;

  const cell = fontSize / 2; // chiều cao chữ thường = 2 ô ly
  const defs: React.ReactNode[] = [];
  const traced: React.ReactNode[] = [];
  const models: React.ReactNode[] = [];
  const dots: React.ReactNode[] = [];
  const whites: React.ReactNode[] = [];

  const trace = (key: string, x: number, y: number, text: string) => {
    [offsets[0], offsets[STEPS - 1]].forEach(([dx, dy], i) => {
      dots.push(
        <text key={`${key}-d${i}`} x={x + dx} y={y + dy} fontFamily={FONT} fontSize={fontSize} fill="none" stroke="#333"
          strokeWidth={size === 'vua' ? 0.36 : 0.26} strokeLinecap="round" strokeDasharray={size === 'vua' ? '0.01 0.65' : '0.01 0.5'}>{text}</text>,
      );
    });
    offsets.forEach(([dx, dy], i) => {
      whites.push(<text key={`${key}-w${i}`} x={x + dx} y={y + dy} fontFamily={FONT} fontSize={fontSize} fill="#fff">{text}</text>);
    });
  };

  // Mỗi từ chỉ khai báo hình một lần, các lần sau dùng lại.
  blocks.forEach(({ shape }, index) => {
    if (!shape) return;
    defs.push(
      <g key={`m${index}`} id={`${id}-m${index}`}>
        <path d={shape.model} fill="#111" fillRule="evenodd" />
        {shape.dots.map(([cx, cy, rx, ry], i) => <ellipse key={i} cx={cx} cy={cy} rx={rx} ry={ry} fill="#111" />)}
      </g>,
      <g key={`t${index}`} id={`${id}-t${index}`}>
        <path d={shape.trace} fill="none" stroke="#333" strokeWidth={(size === 'vua' ? 0.36 : 0.26) / cell} strokeLinecap="round"
          strokeLinejoin="round" strokeDasharray={`${0.01 / cell} ${(size === 'vua' ? 0.65 : 0.5) / cell}`} />
        {shape.dots.map(([cx, cy, rx, ry], i) => <ellipse key={i} cx={cx} cy={cy} rx={rx * 0.8} ry={ry * 0.8} fill="#999" />)}
      </g>,
    );
  });
  const place = (key: string, ref: string, x: number, y: number) => (
    <use key={key} href={`#${ref}`} transform={`translate(${x} ${y}) scale(${cell})`} />
  );

  const repeat = (key: string, y: number, block: Block, index: number, withModel: boolean) => {
    const { text } = block.word;
    const w = block.textWidth;
    let x = left;
    if (block.shape) {
      if (withModel) {
        models.push(place(`${key}-m`, `${id}-m${index}`, x, y));
        x += w + fontSize;
      }
      for (let n = 0; x + w <= right; n += 1, x += w + fontSize) traced.push(place(`${key}-${n}`, `${id}-t${index}`, x, y));
      return;
    }
    if (withModel) {
      offsets.forEach(([dx, dy], i) => {
        models.push(
          <text key={`${key}-m${i}`} x={x + dx} y={y + dy} fontFamily={FONT} fontSize={fontSize} fill="#111" stroke="#111" strokeWidth={0.04}>{text}</text>,
        );
      });
      x += w + fontSize;
    }
    for (let n = 0; x + w <= right; n += 1, x += w + fontSize) trace(`${key}-${n}`, x, y, text);
  };

  blocks.forEach((block, index) => {
    const start = index * blockRows(size, blank);
    repeat(`${index}a`, baseline(start + 1 + step), block, index, true);
    repeat(`${index}b`, baseline(start + 1 + step * 2), block, index, false);
  });

  const stroke = (bold: boolean) => ({ stroke: bold ? '#4f83c9' : '#a9c4e4', strokeWidth: bold ? 0.15 : 0.1 });
  const footerY = 280;

  return (
    <svg viewBox="0 0 210 297" xmlns="http://www.w3.org/2000/svg" fontFamily="Arial, sans-serif">
      <text x={x0} y={11} fontSize={3.6}>
        Họ và tên: {studentName ? <tspan fontWeight="bold">{studentName}</tspan> : '....................................................'}
      </text>
      <text x={x0 + 82} y={11} fontSize={3.6}>
        Lớp: {studentClass ? <tspan fontWeight="bold">{studentClass}</tspan> : '................'}
      </text>
      <text x={x0 + width} y={11} fontSize={3.2} textAnchor="end">{layout.name} (ô nhỏ 2 mm, dòng {line} mm)</text>
      <text x={x0} y={18} fontSize={3.2} fill="#555">Chữ đậm là mẫu, chữ chấm để tô{blank ? ', dòng trống để tự viết' : ''}.</text>

      <defs>{defs}</defs>
      <g>{dots}</g>
      <g>{whites}</g>
      <g>
        {Array.from({ length: height / 2 + 1 }, (_, i) => (
          <line key={`h${i}`} x1={x0} x2={x0 + width} y1={TOP + i * 2} y2={TOP + i * 2} {...stroke((i * 2) % line === 0)} />
        ))}
        {Array.from({ length: width / 2 + 1 }, (_, i) => (
          <line key={`v${i}`} y1={TOP} y2={TOP + height} x1={x0 + i * 2} x2={x0 + i * 2} {...stroke((i * 2) % line === 0)} />
        ))}
        <line x1={x0 + line} x2={x0 + line} y1={TOP} y2={TOP + height} stroke="#d9534f" strokeWidth={0.2} />
      </g>
      <g>{traced}</g>
      <g>{models}</g>

      {blocks.map((block, index) => {
        const y = baseline(index * blockRows(size, blank) + 1) - 1.2;
        return block.label ? (
          <g key={`l${index}`}>
            <rect x={left - 1} y={y - 3.4} width={block.labelWidth + 2} height={4.4} fill="#fff" />
            <text x={left} y={y} fontSize={3.4} fill="#1d4f91">{block.label}</text>
          </g>
        ) : null;
      })}

      <path d={`M${x0} ${footerY - 2}v4M${x0} ${footerY}h50M${x0 + 50} ${footerY - 2}v4`} stroke="#000" strokeWidth={0.2} fill="none" />
      <text x={x0 + 53} y={footerY + 1} fontSize={2.8}>Vạch này phải dài đúng 50 mm. In khổ A4, tỷ lệ 100%.</text>
      <image href="/logo.png" x={x0} y={footerY + 3} width={11} height={11} />
      <text x={x0 + 14} y={footerY + 7.5} fontSize={3.2} fontWeight="bold">VicEdu · viceduvn.com/luyen-viet</text>
      <text x={x0 + 14} y={footerY + 12} fontSize={3}>Fanpage: facebook.com/VicEduVietTri</text>
      {/* Mã QR cạnh 16 mm, quét để mở Fanpage. */}
      <path d={QR_PATH} transform={`translate(${x0 + width - 16} ${footerY - 4}) scale(${16 / QR_MODULES})`} fill="#000" shapeRendering="crispEdges" />
    </svg>
  );
}
