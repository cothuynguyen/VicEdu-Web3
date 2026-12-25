'use client';

// Cửa sổ "Màn chiếu": chỉ có hình, kéo sang màn lớn rồi bấm một lần để bật toàn màn hình.
// Nhận lệnh từ cửa sổ điều khiển qua BroadcastChannel (cùng trình duyệt, cùng máy).

import { useCallback, useEffect, useRef, useState } from 'react';
import { CHANNEL_NAME, fileIdOf, getFile, type MediaRef, type Scene, type ScreenMsg } from './sukienMedia';

type Layer = {
  key: number;
  kind: 'media' | 'black' | 'logo' | 'countdown' | 'wheel' | 'canva' | 'yt';
  ytId?: string;
  media?: MediaRef;
  scene?: Scene;
  url?: string;
  fade: boolean;
};
type CdCmd = { n: number; a: 'pause' | 'play' | 'reset' | 'add'; sec: number };

const mmss = (totalSec: number) => {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

// Đồng hồ đếm ngược: chạy ngay khi hiện, nhận lệnh tạm dừng/tiếp/đặt lại/thêm giây từ bảng điều khiển
function Countdown({
  scene,
  cmd,
  report,
}: {
  scene: Extract<Scene, { kind: 'countdown' }>;
  cmd: CdCmd;
  report: (remaining: number, running: boolean, done: boolean) => void;
}) {
  const [ms, setMs] = useState(scene.seconds * 1000);
  const [running, setRunning] = useState(true);
  const endRef = useRef(Date.now() + scene.seconds * 1000);
  const msRef = useRef(scene.seconds * 1000);
  const runRef = useRef(true);

  const setRun = (v: boolean) => {
    runRef.current = v;
    setRunning(v);
  };

  useEffect(() => {
    const iv = window.setInterval(() => {
      if (!runRef.current) return;
      const left = Math.max(0, endRef.current - Date.now());
      msRef.current = left;
      setMs(left);
      if (left <= 0) setRun(false);
    }, 200);
    return () => window.clearInterval(iv);
  }, []);

  // Lệnh từ bảng điều khiển
  const lastCmd = useRef(cmd.n);
  useEffect(() => {
    if (cmd.n === lastCmd.current) return;
    lastCmd.current = cmd.n;
    if (cmd.a === 'pause') {
      msRef.current = Math.max(0, endRef.current - Date.now());
      setMs(msRef.current);
      setRun(false);
    } else if (cmd.a === 'play') {
      if (msRef.current > 0) {
        endRef.current = Date.now() + msRef.current;
        setRun(true);
      }
    } else if (cmd.a === 'reset') {
      msRef.current = scene.seconds * 1000;
      endRef.current = Date.now() + msRef.current;
      setMs(msRef.current);
      setRun(true);
    } else if (cmd.a === 'add') {
      const cur = runRef.current ? Math.max(0, endRef.current - Date.now()) : msRef.current;
      const wasDone = cur <= 0;
      msRef.current = Math.max(0, cur + cmd.sec * 1000);
      endRef.current = Date.now() + msRef.current;
      setMs(msRef.current);
      if (wasDone && msRef.current > 0) setRun(true); // hết giờ mà cộng thêm thì chạy tiếp; đang tạm dừng thì giữ nguyên tạm dừng
    }
  }, [cmd, scene.seconds]);

  const sec = Math.ceil(ms / 1000);
  const done = ms <= 0;
  useEffect(() => {
    report(sec, running, done);
  }, [sec, running, done, report]);

  return (
    <div className={'ks-cd' + (done ? ' done' : '')}>
      <div className="ks-cd-label">{done ? scene.doneText || 'Đã đến giờ!' : scene.label}</div>
      <div className="ks-cd-time">{mmss(sec)}</div>
      {!running && !done && <div className="ks-cd-paused">Tạm dừng</div>}
    </div>
  );
}

export default function SuKienScreen() {
  const [armed, setArmed] = useState(false);
  const [fs, setFs] = useState(false); // đang ở chế độ toàn màn hình
  const [fsFail, setFsFail] = useState(false);
  const [layers, setLayers] = useState<Layer[]>([{ key: 0, kind: 'logo', fade: false }]);
  const urlsRef = useRef<Map<number, string>>(new Map());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytFrameRef = useRef<HTMLIFrameElement | null>(null);
  const chRef = useRef<BroadcastChannel | null>(null);
  const lastSeq = useRef(-1);
  const [cdCmd, setCdCmd] = useState<CdCmd>({ n: 0, a: 'pause', sec: 0 });
  const [lt, setLt] = useState<{ show: boolean; l1: string; l2: string }>({ show: false, l1: '', l2: '' });

  const goFullscreen = async () => {
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      setFsFail(false);
    } catch {
      setFsFail(true);
    }
  };

  useEffect(() => {
    document.title = 'Màn chiếu sự kiện - VicEdu';
    // Trang có đầu trang/chân trang phía sau màn chiếu nên trình duyệt hiện thanh cuộn bên phải: tắt hẳn ở cửa sổ này
    const html = document.documentElement;
    const prevHtml = html.style.overflow;
    const prevBody = document.body.style.overflow;
    html.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    window.scrollTo(0, 0);
    const ch = new BroadcastChannel(CHANNEL_NAME);
    chRef.current = ch;

    const push = (layer: Layer) => {
      setLayers((prev) => [...prev, layer]);
      // Sau khi mờ dần xong thì bỏ các lớp cũ
      window.setTimeout(() => {
        setLayers((prev) => {
          const keep = prev.filter((l) => l.key >= layer.key);
          prev.filter((l) => l.key < layer.key).forEach((l) => {
            const u = urlsRef.current.get(l.key);
            if (u) {
              URL.revokeObjectURL(u);
              urlsRef.current.delete(l.key);
            }
          });
          return keep;
        });
      }, layer.fade ? 800 : 60);
    };

    ch.onmessage = async (e: MessageEvent<ScreenMsg>) => {
      const m = e.data;
      if (m.t === 'ping') {
        ch.postMessage({ t: 'alive' } satisfies ScreenMsg);
      } else if (m.t === 'show') {
        if (m.seq === lastSeq.current) return;
        lastSeq.current = m.seq;
        const blob = await getFile(fileIdOf(m.media, m.page));
        if (!blob) {
          push({ key: m.seq, kind: 'black', fade: m.fade });
          return;
        }
        const url = URL.createObjectURL(blob);
        urlsRef.current.set(m.seq, url);
        push({ key: m.seq, kind: 'media', media: m.media, url, fade: m.fade });
      } else if (m.t === 'black' || m.t === 'logo') {
        if (m.seq === lastSeq.current) return;
        lastSeq.current = m.seq;
        // Nền sự kiện: nếu có ảnh nền riêng thì hiện ảnh đó thay cho logo mặc định
        if (m.t === 'logo' && m.bg) {
          const blob = await getFile(m.bg.id);
          if (blob) {
            const url = URL.createObjectURL(blob);
            urlsRef.current.set(m.seq, url);
            push({ key: m.seq, kind: 'media', media: m.bg, url, fade: m.fade });
            return;
          }
        }
        push({ key: m.seq, kind: m.t, fade: m.fade });
      } else if (m.t === 'scene') {
        if (m.seq === lastSeq.current) return;
        lastSeq.current = m.seq;
        push({ key: m.seq, kind: m.scene.kind, scene: m.scene, fade: m.fade });
      } else if (m.t === 'yt') {
        if (m.seq === lastSeq.current) return;
        lastSeq.current = m.seq;
        push({ key: m.seq, kind: 'yt', ytId: m.id, fade: m.fade });
        ch.postMessage({ t: 'yack', seq: m.seq } satisfies ScreenMsg);
      } else if (m.t === 'yctl') {
        ytFrameRef.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: m.a === 'pause' ? 'pauseVideo' : 'playVideo', args: '' }), 'https://www.youtube.com');
      } else if (m.t === 'cd') {
        setCdCmd((c) => ({ n: c.n + 1, a: m.a, sec: m.sec ?? 0 }));
      } else if (m.t === 'lt') {
        setLt({ show: m.show, l1: m.l1, l2: m.l2 });
      } else if (m.t === 'vctl') {
        const v = videoRef.current;
        if (!v) return;
        if (m.a === 'pause') v.pause();
        else if (m.a === 'play') void v.play().catch(() => {});
        else {
          v.currentTime = 0;
          void v.play().catch(() => {});
        }
      }
    };
    // Nghe trạng thái của video YouTube đang chiếu để báo về cửa sổ điều khiển
    const onYt = (e: MessageEvent) => {
      if (e.origin !== 'https://www.youtube.com' || e.source !== ytFrameRef.current?.contentWindow) return;
      let d: unknown = e.data;
      if (typeof d === 'string') {
        try {
          d = JSON.parse(d);
        } catch {
          return;
        }
      }
      const o = d as { event?: string; info?: unknown };
      if (o?.event === 'onError') {
        ch.postMessage({ t: 'ystate', playing: false, err: true } satisfies ScreenMsg);
        return;
      }
      let state: number | undefined;
      if (o?.event === 'onStateChange' && typeof o.info === 'number') state = o.info;
      else if (o?.event === 'infoDelivery' && o.info && typeof (o.info as { playerState?: number }).playerState === 'number') state = (o.info as { playerState: number }).playerState;
      if (state === 1 || state === 3) ch.postMessage({ t: 'ystate', playing: true } satisfies ScreenMsg);
      else if (state === 2 || state === 0 || state === 5) ch.postMessage({ t: 'ystate', playing: false } satisfies ScreenMsg);
    };
    window.addEventListener('message', onYt);
    // Báo cho cửa sổ điều khiển biết màn chiếu đã sẵn sàng (để gửi lại hình đang chiếu)
    ch.postMessage({ t: 'hello' } satisfies ScreenMsg);

    const onFs = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    onFs();
    // Phím F: bật/tắt toàn màn hình
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'f' || e.key === 'F') {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void goFullscreen();
      }
    };
    document.addEventListener('keydown', onKey);

    const urls = urlsRef.current;
    return () => {
      ch.close();
      chRef.current = null;
      html.style.overflow = prevHtml;
      document.body.style.overflow = prevBody;
      window.removeEventListener('message', onYt);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('keydown', onKey);
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const arm = async () => {
    await goFullscreen();
    setArmed(true);
    void videoRef.current?.play().catch(() => {});
  };

  const reportCd = useCallback(
    (remaining: number, running: boolean, done: boolean) => chRef.current?.postMessage({ t: 'cdstate', remaining, running, done } satisfies ScreenMsg),
    []
  );
  const reportVideo = (playing: boolean) => chRef.current?.postMessage({ t: 'vstate', playing } satisfies ScreenMsg);
  const topKey = layers.length ? layers[layers.length - 1].key : -1;

  return (
    <div className="ks-root" onDoubleClick={() => !document.fullscreenElement && void goFullscreen()}>
      {layers.map((l) => (
        <div key={l.key} className={'ks-layer' + (l.fade ? ' fade' : '')}>
          {l.kind === 'black' && <div className="ks-black" />}
          {l.kind === 'logo' && (
            <div className="ks-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="VicEdu" />
            </div>
          )}
          {l.kind === 'countdown' && l.scene?.kind === 'countdown' && (
            <Countdown scene={l.scene} cmd={l.key === topKey ? cdCmd : { n: 0, a: 'pause', sec: 0 }} report={l.key === topKey ? reportCd : noopReport} />
          )}
          {l.kind === 'canva' && l.scene?.kind === 'canva' && (
            <iframe
              className="ks-media ks-wheel"
              src={l.scene.url}
              title="Canva"
              allow="autoplay; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              ref={(el) => {
                if (el && l.key === topKey) window.setTimeout(() => el.focus(), 600); // để bấm phím lật slide được ngay
              }}
            />
          )}
          {l.kind === 'yt' && l.ytId && (
            <iframe
              ref={l.key === topKey ? ytFrameRef : undefined}
              className="ks-media ks-wheel"
              src={`https://www.youtube.com/embed/${l.ytId}?autoplay=1&rel=0&playsinline=1&controls=0&modestbranding=1&enablejsapi=1&origin=${encodeURIComponent(window.location.origin)}`}
              title="Video YouTube"
              allow="autoplay; encrypted-media; fullscreen"
              allowFullScreen
              onLoad={(e) => {
                if (l.key === topKey) e.currentTarget.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), 'https://www.youtube.com');
              }}
            />
          )}
          {l.kind === 'wheel' && <iframe className="ks-media ks-wheel" src="/vong-quay-may-man?chieu=1" title="Vòng quay may mắn" allow="autoplay" />}
          {l.kind === 'media' && l.media && l.url && (
            l.media.kind === 'image' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={l.url} alt="" className={'ks-media' + (l.media.fit === 'cover' ? ' cover' : '')} />
            ) : (
              <video
                ref={l.key === topKey ? videoRef : undefined}
                src={l.url}
                className={'ks-media' + (l.media.fit === 'cover' ? ' cover' : '')}
                autoPlay
                playsInline
                muted={l.media.audio === 'music'}
                onPlay={() => l.key === topKey && reportVideo(true)}
                onPause={() => l.key === topKey && reportVideo(false)}
                onEnded={() => l.key === topKey && reportVideo(false)}
              />
            )
          )}
        </div>
      ))}

      {/* Chữ chèn: thanh tên tiết mục / đại biểu đè lên hình */}
      <div className={'ks-lt' + (lt.show ? ' show' : '')} aria-hidden={!lt.show}>
        <div className="ks-lt-l1">{lt.l1}</div>
        {lt.l2 && <div className="ks-lt-l2">{lt.l2}</div>}
      </div>

      {!armed && (
        <button type="button" className="ks-arm" onClick={arm}>
          <b>Bấm vào đây để bật toàn màn hình</b>
          <span>Kéo cửa sổ này sang màn lớn trước, rồi mới bấm. Sau đó có thể bỏ qua cửa sổ này.</span>
        </button>
      )}

      {/* Đã bấm mà vẫn chưa toàn màn hình (hoặc vừa thoát): hiện thanh nhắc ở trên cùng */}
      {armed && !fs && (
        <button type="button" className="ks-fsbar" onClick={() => void goFullscreen()}>
          {fsFail
            ? 'Trình duyệt chưa cho toàn màn hình. Hãy bấm phím F11, hoặc bấm vào đây thử lại'
            : 'Màn chiếu CHƯA ở chế độ toàn màn hình. Bấm vào đây (hoặc phím F) để bật'}
        </button>
      )}

      <style dangerouslySetInnerHTML={{ __html: SCREEN_CSS }} />
    </div>
  );
}

const noopReport = () => {};

const SCREEN_CSS = `
.ks-root{position:fixed;inset:0;z-index:9999;background:#000;overflow:hidden;cursor:none}
.ks-layer{position:absolute;inset:0;background:#000;display:flex;align-items:center;justify-content:center}
.ks-layer.fade{animation:ksFade .7s ease both}
@keyframes ksFade{from{opacity:0}to{opacity:1}}
.ks-media{width:100%;height:100%;object-fit:contain;display:block;background:#000}
.ks-media.cover{object-fit:cover}
.ks-black{width:100%;height:100%;background:#000}
.ks-logo{width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 40%,#16233f,#05070d)}
.ks-logo img{max-width:34vw;max-height:34vh;object-fit:contain}
.ks-arm{position:absolute;inset:0;z-index:5;border:0;background:rgba(5,7,13,.92);color:#fff;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center;font-size:1.6rem;cursor:default;padding:30px;text-align:center}
.ks-arm span{font-size:1rem;color:#94a3b8}
.ks-wheel{border:0;background:#000}
.ks-cd{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2vh;background:radial-gradient(circle at 50% 35%,#1d3a7a,#070b16 75%);color:#fff;text-align:center;padding:4vw}
.ks-cd-label{font-size:4.2vw;font-weight:700;color:#cfe0ff;line-height:1.2}
.ks-cd-time{font-size:20vw;font-weight:800;line-height:1;font-variant-numeric:tabular-nums;letter-spacing:.02em;text-shadow:0 0 40px rgba(82,139,255,.55)}
.ks-cd-paused{font-size:2.4vw;color:#fbbf24;letter-spacing:.3em;text-transform:uppercase}
.ks-cd.done .ks-cd-time{color:#fbbf24;animation:ksBlink 1s ease-in-out infinite}
.ks-cd.done .ks-cd-label{color:#fbbf24;font-size:5.5vw}
@keyframes ksBlink{50%{opacity:.35}}
.ks-lt{position:absolute;left:4vw;bottom:6vh;z-index:4;max-width:84vw;padding:1.2vw 2.4vw;background:linear-gradient(90deg,#155eef,#0b3fa8);color:#fff;border-left:.6vw solid #ff8c00;border-radius:.6vw;box-shadow:0 .6vw 2vw rgba(0,0,0,.45);transform:translateY(160%);opacity:0;transition:transform .5s ease,opacity .5s ease;pointer-events:none}
.ks-lt.show{transform:none;opacity:1}
.ks-lt-l1{font-size:3.4vw;font-weight:800;line-height:1.15}
.ks-lt-l2{font-size:2.1vw;color:#dbe8ff;margin-top:.3vw}
.ks-fsbar{position:absolute;top:0;left:0;right:0;z-index:6;border:0;background:#dc2626;color:#fff;font-size:1.1rem;font-weight:700;padding:12px;cursor:pointer}
`;
