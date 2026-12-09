import { useEffect, useRef, useState } from 'preact/hooks';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { CameraOff } from 'lucide-preact';
import { DEMO } from '../lib/supabase.js';
import { DemoScan } from '../demo/DemoScan.jsx';

let seq = 0;

/**
 * Kamera pemindai QR (html5-qrcode).
 * camera: 'user' (kamera depan, tablet di pintu) | 'environment' (kamera belakang, HP atasan)
 * onScan(text, videoEl) dipanggil setiap QR terbaca.
 */
export default function Scanner({ camera = 'environment', onScan, paused = false, hint, height = 300, fps = 8 }) {
  const id = useRef(`qr-reader-${++seq}`);
  const box = useRef();
  const scanner = useRef();
  const cb = useRef(onScan);
  cb.current = onScan;
  const fpsNow = useRef(fps); // fps bisa diubah tanpa menyalakan ulang kamera (mode hemat)
  fpsNow.current = fps;
  const [err, setErr] = useState(null);

  useEffect(() => {
    let stopped = false;
    const s = new Html5Qrcode(id.current, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
    scanner.current = s;
    s.getTimeoutFps = () => 1000 / Math.max(1, fpsNow.current);
    s.start(
      { facingMode: camera },
      { fps, disableFlip: false },
      (text) => cb.current && cb.current(text, box.current && box.current.querySelector('video')),
      () => {},
    ).catch((e) => {
      if (stopped) return;
      setErr(DEMO ? 'Kamera tidak tersedia di simulasi. Pilih QR di bawah untuk meniru scan.' : /NotAllowed|Permission/i.test(String(e))
        ? 'Izin kamera ditolak. Buka pengaturan browser dan izinkan kamera untuk situs ini.'
        : 'Kamera tidak bisa dibuka. Pastikan perangkat punya kamera dan halaman dibuka lewat https.');
    });
    return () => {
      stopped = true;
      const st = s.getState && s.getState();
      (st === 2 || st === 3 ? s.stop() : Promise.resolve()).catch(() => {}).finally(() => { try { s.clear(); } catch { /* sudah bersih */ } });
    };
  }, [camera]);

  useEffect(() => {
    const s = scanner.current; if (!s || !s.getState) return;
    try {
      if (paused && s.getState() === 2) s.pause(true);
      if (!paused && s.getState() === 3) s.resume();
    } catch { /* belum siap */ }
  }, [paused]);

  const view = (
    <div ref={box} class={`scanbox relative overflow-hidden rounded-box bg-black ${camera === 'user' ? 'mirror' : ''}`} style={{ height }}>
      <div id={id.current} class="absolute inset-0" />
      <div class="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div class="relative aspect-square w-3/5 max-w-60 rounded-2xl border-[3px] border-white/90">
          <div class="laser absolute left-2 right-2 top-2.5 h-0.5 bg-primary" />
        </div>
      </div>
      <div class="absolute bottom-3 w-full px-3 text-center text-sm text-white drop-shadow">
        {err ? <span class="inline-flex items-center gap-1"><CameraOff size={16} />{err}</span> : hint}
      </div>
    </div>
  );
  return import.meta.env.VITE_DEMO === '1' ? <>{view}<DemoScan kind={camera === 'user' ? 'employees' : 'requests'} onPick={(t) => cb.current && cb.current(t, null)} /></> : view;
}

// Ambil foto kecil dari video kamera (bukti siapa yang scan di tablet).
export function snapshot(videoEl, width = 240) {
  try {
    if (!videoEl || !videoEl.videoWidth) return null;
    const c = document.createElement('canvas');
    c.width = width;
    c.height = Math.round((videoEl.videoHeight / videoEl.videoWidth) * width);
    c.getContext('2d').drawImage(videoEl, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.6);
  } catch { return null; }
}
