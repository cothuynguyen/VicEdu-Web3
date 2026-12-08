// Dựng chữ viết tay từ nét: ghép nét giữa các chữ, làm mượt, gộp thành một hình rồi dò viền thành đường Bezier.
// Đơn vị toạ độ: 1 = chiều cao chữ thường (2 ô ly), gốc ở đường kẻ chân, y âm là đi lên.

type Node = number[]; // x, y, góc tiếp tuyến, tay cầm vào, tay cầm ra, độ dày
type Stroke = Node[];
type P3 = [number, number, number]; // x, y, độ dày
type P2 = [number, number];
type Dot = [number, number, number, number]; // x, y, rx, ry
type Seg = [P2, P2, P2, P2];
export type Letters = Record<string, { st: Stroke[]; dot: number[] | null }>;

export type Shape = {
  model: string; // đường viền chữ đậm, tô theo luật chẵn lẻ
  trace: string; // đường đi giữa nét, để chấm cho con tô
  dots: Dot[]; // dấu chấm tròn của i, j, dấu câu
  x0: number; // mép trái
  width: number;
};

const EXIT: Record<string, number> = {
  a: 1, b: 0, c: 0, d: 1, e: 0, f: 2, g: 1, h: 1, i: 1, j: 1, k: 1, l: 0, m: 2, n: 1, p: 2, r: 0, t: 1, u: 2, v: 0, w: 2, x: 1, y: 2, z: 2,
};
const ROUND = 'acdgoq';
const HIGH = 'mnvxz';
const SHORT = 'ijptuwy';
const HIGH_EXIT = 'bovw';
const THIN = 0.085;
const TAU = Math.PI * 2;
const wrap = (a: number) => a - TAU * Math.round(a / TAU);

// ---------- nét cơ sở ----------
function nodesFrom(pts: P3[]): Stroke {
  return pts.map(([x, y, w], i) => {
    const a = pts[Math.max(i - 1, 0)];
    const b = pts[Math.min(i + 1, pts.length - 1)];
    return [x, y, Math.atan2(b[1] - a[1], b[0] - a[0]), Math.hypot(x - a[0], y - a[1]) / 3, Math.hypot(b[0] - x, b[1] - y) / 3, w];
  });
}

function sample(nodes: Stroke, n: number): P3[] {
  const w = nodes.map((nd) => nd[5]);
  const d = w.slice(1).map((v, i) => v - w[i]);
  // Độ dày nội suy đơn điệu để mép nét không gãy khúc.
  const m = [0, ...d.slice(1).map((y, i) => (d[i] * y <= 0 ? 0 : (2 * d[i] * y) / (d[i] + y))), 0];
  const out: P3[] = [];
  for (let s = 0; s + 1 < nodes.length; s += 1) {
    const p = nodes[s];
    const r = nodes[s + 1];
    const x1 = p[0] + p[4] * Math.cos(p[2]);
    const y1 = p[1] + p[4] * Math.sin(p[2]);
    const x2 = r[0] - r[3] * Math.cos(r[2]);
    const y2 = r[1] - r[3] * Math.sin(r[2]);
    for (let i = 0; i < n; i += 1) {
      const t = i / n;
      const u = 1 - t;
      const c = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      out.push([
        c[0] * p[0] + c[1] * x1 + c[2] * x2 + c[3] * r[0],
        c[0] * p[1] + c[1] * y1 + c[2] * y2 + c[3] * r[1],
        (2 * t * t * t - 3 * t * t + 1) * p[5] + (t * t * t - 2 * t * t + t) * m[s]
          + (-2 * t * t * t + 3 * t * t) * r[5] + (t * t * t - t * t) * m[s + 1],
      ]);
    }
  }
  const e = nodes[nodes.length - 1];
  out.push([e[0], e[1], e[5]]);
  return out;
}

// ---------- ghép chữ ----------
function bounds(U: Letters, c: string) {
  const pts = U[c].st.flatMap((st) => sample(st, 60));
  return { lo: Math.min(...pts.map((p) => p[0] - p[2] / 2)), hi: Math.max(...pts.map((p) => p[0] + p[2] / 2)), pts };
}

function merge(prev: Stroke, tail: Stroke) {
  const end = prev[prev.length - 1];
  let rest = tail;
  while (rest.length > 1 && Math.hypot(rest[0][0] - end[0], rest[0][1] - end[1]) < 0.12) rest = rest.slice(1);
  const d = Math.hypot(rest[0][0] - end[0], rest[0][1] - end[1]) / 3;
  if (prev.length > 1) {
    // Điểm nối đi theo hướng chung để không gãy khúc.
    const before = prev[prev.length - 2];
    const a = Math.atan2(rest[0][1] - before[1], rest[0][0] - before[0]);
    end[2] += wrap(a - end[2]) * 0.7;
  }
  end[4] = d;
  rest[0][3] = d;
  prev.push(...rest);
}

function xAt(stroke: Stroke, y: number) {
  const hit = sample(stroke, 60).find((p) => p[1] <= y);
  return hit ? hit[0] : stroke[0][0];
}

type Prev = { line: Stroke | null; x: number; y: number; high: boolean };

const GAP = 0.12;
// Cặp chữ viết rời, không nối: mọi chữ đứng trước z, và b, o, v, w đứng trước r.
const separate = (a: string, b: string) => b === 'z' || (HIGH_EXIT.includes(a) && b === 'r');

// Độ dời để mực chữ mới cách mực phía trước đúng GAP.
function apart(before: Stroke[], S: Stroke[]) {
  let old = before.flatMap((st) => sample(st, 60));
  const right = Math.max(...old.map((p) => p[0]));
  old = old.filter((p) => p[0] > right - 1.5);
  let need = -Infinity;
  for (const q of S.flatMap((st) => sample(st, 60))) {
    for (const p of old) {
      const r = (p[2] + q[2]) / 2 + GAP;
      const dy = p[1] - q[1];
      if (Math.abs(dy) < r) need = Math.max(need, p[0] - q[0] + Math.sqrt(r * r - dy * dy));
    }
  }
  return need;
}

function compose(U: Letters, word: string) {
  const strokes: Stroke[] = [];
  const dots: Dot[] = [];
  let prev: Prev | null = null;
  for (let i = 0; i < word.length; i += 1) {
    const c = word[i];
    let S: Stroke[] = U[c].st.map((st) => st.map((nd) => nd.slice()));
    let lead: 'e' | 'high' | 'trim' | null = null;
    let drop = false;
    let dx = 0;
    if (i > 0 && separate(word[i - 1], c)) {
      dx = apart(strokes, S);
      prev = null;
    } else if (prev) {
      const { x: xE, y: yE, high } = prev;
      if (c === 'e') {
        dx = xE - (bounds(U, c).lo + (high ? 0.02 : 0.12));
        lead = 'e';
      } else if (ROUND.includes(c)) {
        dx = xE - (bounds(U, c).lo + (high ? 0.18 : 0.22));
      } else if (HIGH.includes(c)) {
        dx = xE + (high ? 0.05 : Math.max(yE - S[0][0][1], 0) * 0.5) - S[0][0][0];
        lead = 'high';
      } else if (high && SHORT.includes(c)) {
        dx = xE - S[1][0][0] + 0.02;
        drop = true;
      } else if (high) {
        dx = xE - xAt(S[0], yE) + 0.02;
        lead = 'trim';
      } else {
        const [x0, y0] = S[0][0];
        const a = c === 'f' ? U.h.st[0][0][2] : S[0][0][2];
        const run = Math.cos(a) / Math.max(-Math.sin(a), 0.35);
        dx = xE - (x0 + (y0 - yE) * run);
        lead = 'trim';
      }
    }
    for (const st of S) for (const nd of st) nd[0] += dx;
    let out: Stroke = S[EXIT[c] ?? 0];
    if (drop) S = S.slice(1);
    if (lead && prev?.line) {
      const { line, x: xE, y: yE, high } = prev;
      const s0 = S[0];
      let rest: Stroke;
      if (lead === 'e') {
        rest = s0.slice(3);
        // Sau b, o, v, w: nét ra võng xuống rồi mới lên vòng của e.
        if (high) rest = [[xE + 0.2, -0.53, -0.15, 0.1, 0.2, THIN], ...rest];
      } else if (lead === 'high') {
        rest = high ? s0.slice(1) : s0;
      } else {
        const j = s0.findIndex((nd) => nd[0] > xE + 0.05 && nd[1] < yE - 0.04);
        rest = s0.slice(j < 0 ? s0.length - 1 : j);
      }
      merge(line, rest);
      if (out === s0) out = line;
      S = S.slice(1);
    }
    strokes.push(...S);
    const dot = U[c].dot;
    if (dot) dots.push([dot[0] + dx, dot[1], dot[2], dot[3]]);
    if (c === 'z') dots.push([0.95 + dx, -0.96, 0.048, 0.048], [0.13 + dx, -0.07, 0.048, 0.048]);
    if (i === word.length - 1) break;
    if (separate(c, word[i + 1])) continue; // chữ sau viết rời: không cần nét dẫn

    // Điểm ra cho chữ tiếp theo.
    if (c === 'o') {
      const { lo, hi } = bounds(U, c);
      const mid = (lo + hi) / 2 + dx;
      const top = U.o.st.flatMap((st) => sample(st, 80)).filter((p) => p[1] < -0.5);
      const p0 = top.reduce((a, b) => (Math.abs(b[0] + dx - mid - 0.2) < Math.abs(a[0] + dx - mid - 0.2) ? b : a));
      const t = nodesFrom([[p0[0] + dx, p0[1], THIN], [hi + dx + 0.01, -0.76, THIN], [hi + dx + 0.22, -0.81, THIN]]);
      strokes.push(t);
      prev = { line: t, x: t[t.length - 1][0], y: t[t.length - 1][1], high: true };
    } else if (c === 's') {
      const { lo, hi, pts } = bounds(U, c);
      const low = pts.filter((p) => p[0] > (lo + hi) / 2 - 0.1).reduce((a, b) => (b[1] > a[1] ? b : a))[0] + dx;
      const t = nodesFrom([[low + 0.12, -0.05, THIN], [hi + dx + 0.02, -0.22, THIN], [hi + dx + 0.2, -0.5, THIN]]);
      t[0][2] = -0.15;
      strokes.push(t);
      prev = { line: t, x: t[t.length - 1][0], y: t[t.length - 1][1], high: false };
    } else if (c === 'q') {
      prev = { line: null, x: U.q.st[1][0][0] + dx, y: -0.5, high: false };
    } else {
      prev = { line: out, x: out[out.length - 1][0], y: out[out.length - 1][1], high: HIGH_EXIT.includes(c) };
    }
  }
  return { strokes, dots };
}

// ---------- làm mượt nét ----------
const H = 0.008;
const SMAX = 0.05;
const WSIG = 0.045;

function resample(st: Stroke): P3[] {
  const p = sample(st, 80);
  const out: P3[] = [p[0]];
  let need = H;
  for (let i = 0; i + 1 < p.length; i += 1) {
    const a = p[i];
    const b = p[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let pos = 0;
    while (len - pos >= need) {
      pos += need;
      const t = pos / len;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
      need = H;
    }
    need -= len - pos;
  }
  const last = p[p.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(tail[0] - last[0], tail[1] - last[1]) > H * 0.3) out.push(last);
  else out[out.length - 1] = last;
  return out;
}

function gauss(v: number[], sig: number[]) {
  const n = v.length;
  // Kéo dài đối xứng hai đầu để làm trơn mà không xê dịch đầu nét.
  const ext = (i: number) => {
    if (i < 0) return 2 * v[0] - v[Math.min(-i, n - 1)];
    if (i >= n) return 2 * v[n - 1] - v[Math.max(2 * (n - 1) - i, 0)];
    return v[i];
  };
  let width = -1;
  let ker: number[] = [];
  let tot = 1;
  return v.map((_, i) => {
    const s = sig[i] / H;
    const r = Math.floor(3 * s) + 1;
    if (Math.abs(s - width) > 0.02) {
      width = s;
      ker = Array.from({ length: 2 * r + 1 }, (_, k) => Math.exp(-0.5 * ((k - r) / s) ** 2));
      tot = ker.reduce((a, b) => a + b, 0);
    }
    const half = (ker.length - 1) / 2;
    let acc = 0;
    for (let k = -half; k <= half; k += 1) acc += ker[k + half] * ext(i + k);
    return acc / tot;
  });
}

// Làm trơn mà không làm co đường cong.
function keep(v: number[], sig: number[]) {
  const a = gauss(v, sig);
  const b = gauss(a, sig);
  return a.map((p, i) => 2 * p - b[i]);
}

function smooth(st: Stroke): P3[] {
  const p = resample(st);
  const n = p.length;
  if (n < 5) return p;
  let x = p.map((a) => a[0]);
  let y = p.map((a) => a[1]);
  const radius = x.map((_, i) => {
    const a = Math.max(i - 6, 0);
    const c = Math.min(i + 6, n - 1);
    if (i <= a || c <= i) return 1;
    const turn = Math.abs(wrap(Math.atan2(y[c] - y[i], x[c] - x[i]) - Math.atan2(y[i] - y[a], x[i] - x[a])));
    return ((c - a) * H) / 2 / Math.max(turn, 1e-3);
  });
  // Giữ nguyên vòng nhỏ (nút thắt).
  const rawSig = radius.map((_, i) => {
    let least = Infinity;
    for (let k = Math.max(i - 8, 0); k < Math.min(i + 9, n); k += 1) if (radius[k] < least) least = radius[k];
    return Math.min(SMAX, Math.max(0.012, 0.28 * least));
  });
  const sig = gauss(rawSig, new Array(n).fill(0.04));

  // Nắn thẳng các đoạn sổ đứng.
  const vert = x.map((_, i) => i > 0 && i < n - 1
    && Math.abs(x[Math.min(i + 4, n - 1)] - x[Math.max(i - 4, 0)]) < 0.11 * Math.abs(y[Math.min(i + 4, n - 1)] - y[Math.max(i - 4, 0)]));
  for (let i = 0; i < n;) {
    if (!vert[i]) { i += 1; continue; }
    let j = i;
    while (j < n && vert[j]) j += 1;
    if ((j - i) * H > 0.3) {
      const core = x.slice(i, j).sort((a, b) => a - b)[Math.floor((j - i) / 2)];
      let first = -1;
      let last = -1;
      for (let m = i; m < j; m += 1) if (Math.abs(x[m] - core) < 0.03) { if (first < 0) first = m; last = m; }
      if (first >= 0) {
        const fade = Math.floor(0.2 / H);
        for (let m = Math.max(first - fade, 0); m < Math.min(last + fade + 1, n); m += 1) {
          let t = m >= first && m <= last ? 1 : 1 - (m < first ? first - m : m - last) / fade;
          t = t * t * (3 - 2 * t);
          x[m] += (core - x[m]) * t;
        }
        if (first < Math.floor(0.1 / H)) x.fill(core, 0, first);
        if (n - 1 - last < Math.floor(0.1 / H)) x.fill(core, last);
      }
    }
    i = j;
  }
  x = keep(x, sig);
  y = keep(y, sig);
  const w = gauss(p.map((a) => a[2]), new Array(n).fill(WSIG));
  return x.map((v, i) => [v, y[i], w[i]]);
}

// Đường cong Bezier đi qua các điểm (Catmull-Rom).
function curve(v: P2[]): Seg[] {
  const segs: Seg[] = [];
  for (let i = 0; i + 1 < v.length; i += 1) {
    const p0 = v[Math.max(i - 1, 0)];
    const p1 = v[i];
    const p2 = v[i + 1];
    const p3 = v[Math.min(i + 2, v.length - 1)];
    const d = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const c1: P2 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: P2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    for (const [c, a] of [[c1, p1], [c2, p2]]) {
      const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (d > 0 && l > d / 2) {
        c[0] = a[0] + ((c[0] - a[0]) * d) / 2 / l;
        c[1] = a[1] + ((c[1] - a[1]) * d) / 2 / l;
      }
    }
    segs.push([p1, c1, c2, p2]);
  }
  return segs;
}

// ---------- gộp hình và dò viền ----------
const RES = 220; // điểm ảnh trên 1 đơn vị khi dò viền
const STEP = (2 * RES) / 320; // khoảng cách giữa hai điểm trên viền (điểm ảnh)
const KNOT = 0.065;
const SIG = 0.03;

// Đầu nét mảnh xuyên qua một nét dày hơn thì cắt ngay giữa nét dày.
function trim(all: P3[][]) {
  return all.map((stroke, i) => {
    const ends = [stroke[0], stroke[stroke.length - 1]];
    const others = all.flatMap((b, j) => (j === i ? [] : b.filter((p, k) => k % 3 === 0
      && ends.some((e) => Math.abs(p[0] - e[0]) < 0.3 && Math.abs(p[1] - e[1]) < 0.3))));
    let a = stroke;
    for (let side = 0; side < 2; side += 1) {
      const n = a.length;
      const reach = Math.min(Math.floor(0.24 / H), Math.floor(n / 3));
      let best = Infinity;
      let cut = -1;
      for (let k = n - 1; k > n - 1 - reach; k -= 1) {
        const [x, y, w] = a[k];
        for (const [bx, by, bw] of others) {
          if (bw <= 1.4 * w || Math.abs(x - bx) >= 0.03 || Math.abs(y - by) >= 0.03) continue;
          const d = Math.hypot(x - bx, y - by);
          if (d < 0.03 && d < best) { best = d; cut = k; }
        }
      }
      if (cut >= 0) a = a.slice(0, cut + 1);
      a = a.slice().reverse();
    }
    return a;
  });
}

function raster(strokes: P3[][], dots: Dot[]) {
  const xs = [...strokes.flatMap((s) => s.map((p) => p[0])), ...dots.map((d) => d[0])];
  const ys = [...strokes.flatMap((s) => s.map((p) => p[1])), ...dots.map((d) => d[1])];
  const x0 = Math.min(...xs) - 0.4;
  const y0 = Math.min(...ys) - 0.4;
  const W = Math.floor((Math.max(...xs) + 0.4 - x0) * RES);
  const Ht = Math.floor((Math.max(...ys) + 0.4 - y0) * RES);
  const bits = new Uint8Array(W * Ht);
  const P = (x: number, y: number): P2 => [(x - x0) * RES, (y - y0) * RES];

  const span = (y: number, from: number, to: number) => {
    const a = Math.max(0, Math.ceil(from - 0.5));
    const b = Math.min(W - 1, Math.floor(to - 0.5));
    if (b >= a) bits.fill(255, y * W + a, y * W + b + 1);
  };
  const polygon = (v: P2[]) => {
    const top = Math.max(0, Math.floor(Math.min(...v.map((p) => p[1]))));
    const bottom = Math.min(Ht - 1, Math.ceil(Math.max(...v.map((p) => p[1]))));
    for (let y = top; y <= bottom; y += 1) {
      const cy = y + 0.5;
      const cross: number[] = [];
      for (let i = 0; i < v.length; i += 1) {
        const a = v[i];
        const b = v[(i + 1) % v.length];
        if ((a[1] <= cy && b[1] > cy) || (b[1] <= cy && a[1] > cy)) cross.push(a[0] + ((cy - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      cross.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cross.length; i += 2) span(y, cross[i], cross[i + 1]);
    }
  };
  const ellipse = (cx: number, cy: number, rx: number, ry: number) => {
    for (let y = Math.max(0, Math.floor(cy - ry)); y <= Math.min(Ht - 1, Math.ceil(cy + ry)); y += 1) {
      const t = (y + 0.5 - cy) / ry;
      if (Math.abs(t) > 1) continue;
      const half = rx * Math.sqrt(1 - t * t);
      span(y, cx - half, cx + half);
    }
  };

  for (const s of strokes) {
    const n = s.length;
    const normal = s.map((_, i): P2 => {
      const a = s[Math.max(i - 3, 0)];
      const b = s[Math.min(i + 3, n - 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    });
    const side = (i: number, sign: number) => P(s[i][0] + (sign * normal[i][0] * s[i][2]) / 2, s[i][1] + (sign * normal[i][1] * s[i][2]) / 2);
    for (let i = 0; i + 1 < n; i += 1) polygon([side(i, 1), side(i + 1, 1), side(i + 1, -1), side(i, -1)]);
    const total = (n - 1) * H;
    s.forEach(([x, y, w], i) => {
      if (Math.min(i * H, total - i * H) < w / 2) return; // hai đầu nét để phẳng
      const c = P(x, y);
      ellipse(c[0], c[1], (w / 2) * RES, (w / 2) * RES);
    });
  }
  for (const [cx, cy, rx, ry] of dots) {
    const c = P(cx, cy);
    ellipse(c[0], c[1], rx * RES, ry * RES);
  }
  return { bits, W, Ht, x0, y0 };
}

// Làm trơn mép: chỉ tính ở dải sát đường biên, chỗ đồng màu giữ nguyên.
function soften2d(bits: Uint8Array, W: number, Ht: number, sigma: number) {
  const r = 4;
  const ker = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sigma) ** 2));
  const total = ker.reduce((a, b) => a + b, 0) ** 2;
  const gray = Float32Array.from(bits);
  const near = new Uint8Array(W * Ht);
  const band: number[] = [];
  // Hình luôn cách mép ảnh 0,4 đơn vị nên không lo tràn chỉ số.
  for (let i = 0; i < W * (Ht - 1) - 1; i += 1) {
    if (bits[i] === bits[i + 1] && bits[i] === bits[i + W]) continue;
    for (let dy = -2; dy <= 3; dy += 1) {
      for (let dx = -2; dx <= 3; dx += 1) {
        const j = i + dy * W + dx;
        if (!near[j]) { near[j] = 1; band.push(j); }
      }
    }
  }
  const across = new Float32Array(W * Ht).fill(-1);
  const row = (j: number) => {
    if (across[j] < 0) {
      let acc = 0;
      for (let dx = -r; dx <= r; dx += 1) if (bits[j + dx]) acc += ker[dx + r];
      across[j] = acc;
    }
    return across[j];
  };
  for (const j of band) {
    let acc = 0;
    for (let dy = -r; dy <= r; dy += 1) acc += row(j + dy * W) * ker[dy + r];
    gray[j] = (acc * 255) / total;
  }
  band.sort((a, b) => a - b);
  return { gray, band };
}

// Marching squares: trả về các vòng viền kín.
function march(gray: Float32Array, band: number[], W: number) {
  const T = 127.5;
  const next = new Map<number, number>();
  const pos = new Map<number, P2>();
  const edge = (key: number, ax: number, ay: number, av: number, bx: number, by: number, bv: number) => {
    if (!pos.has(key)) {
      const t = (T - av) / (bv - av);
      pos.set(key, [ax + (bx - ax) * t, ay + (by - ay) * t]);
    }
    return key;
  };
  // Cạnh: 0 trên, 1 phải, 2 dưới, 3 trái.
  const TABLE: number[][][] = [
    [], [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [[3, 0], [1, 2]], [[0, 2]], [[3, 2]],
    [[2, 3]], [[2, 0]], [[0, 1], [2, 3]], [[2, 1]], [[1, 3]], [[1, 0]], [[0, 3]], [],
  ];
  for (const i of band) {
    const x = i % W;
    const y = (i / W) | 0;
    const a = gray[i];
    const b = gray[i + 1];
    const c = gray[i + W + 1];
    const d = gray[i + W];
    const code = (a > T ? 1 : 0) | (b > T ? 2 : 0) | (c > T ? 4 : 0) | (d > T ? 8 : 0);
    if (code === 0 || code === 15) continue;
    const point = (side: number) => {
      if (side === 0) return edge(i * 2, x, y, a, x + 1, y, b);
      if (side === 1) return edge((i + 1) * 2 + 1, x + 1, y, b, x + 1, y + 1, c);
      if (side === 2) return edge((i + W) * 2, x, y + 1, d, x + 1, y + 1, c);
      return edge(i * 2 + 1, x, y, a, x, y + 1, d);
    };
    for (const [from, to] of TABLE[code]) next.set(point(from), point(to));
  }
  const loops: P2[][] = [];
  for (const start of Array.from(next.keys())) {
    if (!next.has(start)) continue;
    let k = start;
    const loop: P2[] = [];
    while (next.has(k)) {
      loop.push(pos.get(k)!);
      const to = next.get(k)!;
      next.delete(k);
      k = to;
    }
    if (loop.length > 12) loops.push(loop);
  }
  return loops;
}

function even(loop: P2[]) {
  const out: P2[] = [loop[0]];
  let need = STEP;
  for (let i = 0; i < loop.length; i += 1) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let p = 0;
    while (len - p >= need) {
      p += need;
      const t = p / len;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      need = STEP;
    }
    need -= len - p;
  }
  return out;
}

// Góc thật: đổi hướng dồn vào một điểm (cung tròn thì cửa sổ rộng gấp đôi, đổi hướng cũng gấp đôi).
function corners(v: P2[]) {
  const n = v.length;
  const at = (i: number) => v[((i % n) + n) % n];
  const turn = (i: number, g: number) => {
    const a = at(i - g - 4);
    const b = at(i - g);
    const c = at(i + g);
    const d = at(i + g + 4);
    return Math.abs(wrap(Math.atan2(d[1] - c[1], d[0] - c[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]))) * (180 / Math.PI);
  };
  const t1 = v.map((_, i) => turn(i, 1));
  const out: number[] = [];
  for (const i of v.map((_, k) => k).sort((a, b) => t1[b] - t1[a])) {
    if (t1[i] < 22) break;
    const sharp = t1[i] >= 58 || turn(i, 7) < 1.3 * t1[i];
    if (sharp && out.every((j) => Math.min((i - j + n) % n, (j - i + n) % n) > 8)) out.push(i);
  }
  return out.sort((a, b) => a - b);
}

function blurLine(seg: P2[], sig: number): P2[] {
  const n = seg.length;
  const r = Math.floor(3 * sig) + 1;
  const ker = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-0.5 * ((i - r) / sig) ** 2));
  const total = ker.reduce((a, b) => a + b, 0);
  const value = (m: number, c: 0 | 1) => {
    if (m < 0) return 2 * seg[0][c] - seg[Math.min(-m, n - 1)][c];
    if (m >= n) return 2 * seg[n - 1][c] - seg[Math.max(2 * (n - 1) - m, 0)][c];
    return seg[m][c];
  };
  return seg.map((_, i) => {
    let x = 0;
    let y = 0;
    for (let j = -r; j <= r; j += 1) {
      x += ker[j + r] * value(i + j, 0);
      y += ker[j + r] * value(i + j, 1);
    }
    return [x / total, y / total];
  });
}

function soften(seg: P2[], sig: number): P2[] {
  const a = blurLine(seg, sig);
  const b = blurLine(a, sig);
  return a.map((p, i) => [2 * p[0] - b[i][0], 2 * p[1] - b[i][1]]);
}

// Cạnh gần thẳng đứng và đủ dài thì kéo thành đường thẳng.
function plumb(v: P2[], closed: boolean): P2[] {
  const n = v.length;
  const at = (i: number) => v[closed ? ((i % n) + n) % n : Math.min(Math.max(i, 0), n - 1)];
  const vert = v.map((_, i) => Math.abs(at(i + 6)[0] - at(i - 6)[0]) < 0.07 * Math.abs(at(i + 6)[1] - at(i - 6)[1]));
  const out = v.slice();
  for (let i = 0; i < n;) {
    if (!vert[i]) { i += 1; continue; }
    let j = i;
    while (j < n && vert[j]) j += 1;
    if ((j - i) * STEP > 0.3 * RES) {
      const core = v.slice(i, j).map((p) => p[0]).sort((a, b) => a - b)[Math.floor((j - i) / 2)];
      let lo = -1;
      let hi = -1;
      for (let m = i; m < j; m += 1) if (Math.abs(v[m][0] - core) < 0.016 * RES) { if (lo < 0) lo = m; hi = m; }
      if (lo >= 0) {
        const fade = Math.floor((0.14 * RES) / STEP);
        for (let m = Math.max(lo - fade, 0); m < Math.min(hi + fade + 1, n); m += 1) {
          let t = m >= lo && m <= hi ? 1 : 1 - (m < lo ? lo - m : m - hi) / fade;
          t = t * t * (3 - 2 * t);
          out[m] = [v[m][0] + (core - v[m][0]) * t, v[m][1]];
        }
      }
    }
    i = j;
  }
  return out;
}

function outlines(strokes: P3[][], dots: Dot[]): Seg[][] {
  const { bits, W, Ht, x0, y0 } = raster(trim(strokes), dots);
  const { gray, band } = soften2d(bits, W, Ht, (2 * RES) / 320);
  const sig = (SIG * RES) / STEP;
  const unit = (p: P2): P2 => [x0 + (p[0] + 0.5) / RES, y0 + (p[1] + 0.5) / RES];
  return march(gray, band, W).map((loop) => {
    const v = even(loop);
    const n = v.length;
    const cs = corners(v);
    const segs: Seg[] = [];
    if (!cs.length) {
      const pad = Math.min(n, 40);
      const w = plumb(soften([...v.slice(-pad), ...v, ...v.slice(0, pad)], sig).slice(pad, pad + n), true);
      const every = Math.max(1, Math.floor((KNOT * RES) / STEP));
      let q = w.filter((_, i) => i % every === 0);
      if (q.length < 4) q = w.filter((_, i) => i % 2 === 0);
      const m = q.length;
      for (let i = 0; i < m; i += 1) {
        const p0 = q[(i - 1 + m) % m];
        const p1 = q[i];
        const p2 = q[(i + 1) % m];
        const p3 = q[(i + 2) % m];
        segs.push([p1, [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6], p2]);
      }
    } else {
      cs.forEach((a, index) => {
        const b = index + 1 < cs.length ? cs[index + 1] : cs[0] + n;
        const part = Array.from({ length: b - a + 1 }, (_, i) => v[(a + i) % n]);
        const w = plumb(soften(part, sig), false);
        const count = Math.max(1, Math.round(((w.length - 1) * STEP) / (KNOT * RES)));
        segs.push(...curve(Array.from({ length: count + 1 }, (_, i) => w[Math.round((i * (w.length - 1)) / count)])));
      });
    }
    return segs.map((s) => s.map(unit) as Seg);
  });
}

// ---------- một từ hoặc cụm từ ----------
// Một phần liền nét (chuỗi chữ cái hoặc một dấu câu), toạ độ riêng của nó.
type Part = { loops: Seg[][]; trace: Seg[][]; dots: Dot[]; lo: number; hi: number };
const cache = new Map<string, Part>();

function centre(pts: P3[]): Seg[] {
  const v: P2[] = [[pts[0][0], pts[0][1]]];
  for (let i = 1; i < pts.length - 1; i += 1) {
    const last = v[v.length - 1];
    if (Math.hypot(pts[i][0] - last[0], pts[i][1] - last[1]) >= 0.032) v.push([pts[i][0], pts[i][1]]);
  }
  v.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);
  return curve(v);
}

function punctuation(mark: string): { strokes: Stroke[]; dots: Dot[] } {
  if (mark === '.') return { strokes: [], dots: [[0.12, -0.1, 0.1, 0.1]] };
  if (mark === '-') return { strokes: [nodesFrom([[0, -0.45, 0.1], [0.2, -0.45, 0.1], [0.4, -0.45, 0.1]])], dots: [] };
  return { strokes: [nodesFrom([[0.2, -1.35, 0.13], [0.16, -1.18, 0.1], [0.09, -1.02, 0.07]])], dots: [] };
}

function part(U: Letters, token: string): Part {
  let made = cache.get(token);
  if (made) return made;
  const { strokes, dots } = /^[a-z]/.test(token) ? compose(U, token) : punctuation(token);
  const smoothed = strokes.map(smooth);
  const loops = strokes.length ? outlines(smoothed, dots) : [];
  const pts = strokes.flatMap((s) => sample(s, 40));
  const lo = Math.min(...pts.map((p) => p[0] - p[2] / 2), ...dots.map((d) => d[0] - d[2]));
  const hi = Math.max(...pts.map((p) => p[0] + p[2] / 2), ...dots.map((d) => d[0] + d[2]));
  // Dấu chấm câu không có nét: giữ trong danh sách dots để vẽ bằng hình tròn.
  made = { loops, trace: smoothed.map(centre), dots: strokes.length ? dots.filter((d) => d[2] >= 0.1) : dots, lo, hi };
  cache.set(token, made);
  return made;
}

const SUPPORTED = /^[a-z .'’-]+$/;
export const canWrite = (text: string) => SUPPORTED.test(text) && /[a-z]/.test(text);

export function shapeText(U: Letters, text: string): Shape | null {
  if (!canWrite(text)) return null;
  let cursor = 0;
  let model = '';
  let trace = '';
  const dots: Dot[] = [];
  for (const token of text.match(/[a-z]+| |[.'’-]/g) ?? []) {
    if (token === ' ') { cursor += 0.8; continue; }
    const p = part(U, token === '’' ? "'" : token);
    const dx = cursor - p.lo;
    const f = (q: P2) => `${(q[0] + dx).toFixed(3)} ${q[1].toFixed(3)}`;
    const path = (segs: Seg[]) => `M${f(segs[0][0])}${segs.map((s) => `C${f(s[1])} ${f(s[2])} ${f(s[3])}`).join('')}`;
    model += p.loops.map((segs) => `${path(segs)}Z`).join('');
    trace += p.trace.map(path).join('');
    dots.push(...p.dots.map(([x, y, rx, ry]): Dot => [x + dx, y, rx, ry]));
    cursor += p.hi - p.lo + 0.12;
  }
  return { model, trace, dots, x0: 0, width: Math.max(cursor - 0.12, 0) };
}
