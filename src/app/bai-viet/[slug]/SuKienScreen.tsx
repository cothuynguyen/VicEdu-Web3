'use client';

// Cửa sổ "Màn chiếu": chỉ có hình, kéo sang màn lớn rồi bấm một lần để bật toàn màn hình.
// Nhận lệnh từ cửa sổ điều khiển qua BroadcastChannel (cùng trình duyệt, cùng máy).

import { useEffect, useRef, useState } from 'react';
import { CHANNEL_NAME, getFile, type MediaRef, type ScreenMsg } from './sukienMedia';

type Layer = { key: number; kind: 'media' | 'black' | 'logo'; media?: MediaRef; url?: string; fade: boolean };

export default function SuKienScreen() {
  const [armed, setArmed] = useState(false);
  const [fs, setFs] = useState(false); // đang ở chế độ toàn màn hình
  const [fsFail, setFsFail] = useState(false);
  const [layers, setLayers] = useState<Layer[]>([{ key: 0, kind: 'logo', fade: false }]);
  const urlsRef = useRef<Map<number, string>>(new Map());
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const chRef = useRef<BroadcastChannel | null>(null);
  const lastSeq = useRef(-1);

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
        const blob = await getFile(m.media.id);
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
.ks-fsbar{position:absolute;top:0;left:0;right:0;z-index:6;border:0;background:#dc2626;color:#fff;font-size:1.1rem;font-weight:700;padding:12px;cursor:pointer}
`;
