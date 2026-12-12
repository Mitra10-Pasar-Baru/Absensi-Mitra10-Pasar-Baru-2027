import { useEffect, useRef, useState } from 'preact/hooks';
import { CameraOff } from 'lucide-preact';
import { DEMO } from '../lib/supabase.js';
import { DemoScan } from '../demo/DemoScan.jsx';

let seq = 0;

// Pembaca QR bawaan browser (Chrome Android/tablet): cepat & tanpa unduhan tambahan.
let nativeOk;
async function hasNative() {
  if (nativeOk !== undefined) return nativeOk;
  try { nativeOk = 'BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code'); }
  catch { nativeOk = false; }
  return nativeOk;
}

const camMsg = (e) => DEMO ? 'Kamera tidak tersedia di simulasi. Pilih QR di bawah untuk meniru scan.' : /NotAllowed|Permission/i.test(String(e && (e.name || e)))
  ? 'Izin kamera ditolak. Buka pengaturan browser dan izinkan kamera untuk situs ini.'
  : 'Kamera tidak bisa dibuka. Pastikan perangkat punya kamera dan halaman dibuka lewat https.';

/** Mesin bawaan: getUserMedia + BarcodeDetector. Mengembalikan objek kendali { stop, pause, resume }. */
async function startNative(host, camera, getFps, onText, lite) {
  // lite: resolusi kecil untuk tablet pintu berspesifikasi rendah (lebih ringan, QR ID card tetap terbaca).
  const size = lite ? { width: { ideal: 640 }, height: { ideal: 480 } } : { width: { ideal: 1280 }, height: { ideal: 720 } };
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: camera, ...size } });
  const video = document.createElement('video');
  video.setAttribute('playsinline', ''); video.muted = true; video.srcObject = stream;
  host.appendChild(video);
  await video.play().catch(() => {});
  const det = new window.BarcodeDetector({ formats: ['qr_code'] });
  let run = true, paused = false, t = 0;
  const loop = async () => {
    if (!run) return;
    if (!paused && video.readyState >= 2) {
      try { const r = await det.detect(video); if (run && !paused && r.length && r[0].rawValue) onText(r[0].rawValue); } catch { /* bingkai belum siap */ }
    }
    if (run) t = setTimeout(loop, 1000 / Math.max(1, getFps()));
  };
  loop();
  return {
    stop: () => { run = false; clearTimeout(t); stream.getTracks().forEach((k) => k.stop()); video.remove(); },
    pause: () => { paused = true; },
    resume: () => { paused = false; },
  };
}

/** Cadangan untuk browser tanpa pembaca bawaan (mis. iPhone lama): pustaka html5-qrcode, dimuat saat perlu. */
async function startLib(hostId, camera, fps, getFps, onText) {
  const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
  const s = new Html5Qrcode(hostId, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE], verbose: false });
  s.getTimeoutFps = () => 1000 / Math.max(1, getFps());
  await s.start({ facingMode: camera }, { fps, disableFlip: false }, onText, () => {});
  return {
    stop: () => { const st = s.getState && s.getState(); (st === 2 || st === 3 ? s.stop() : Promise.resolve()).catch(() => {}).finally(() => { try { s.clear(); } catch { /* bersih */ } }); },
    pause: () => { try { if (s.getState() === 2) s.pause(true); } catch { /* belum siap */ } },
    resume: () => { try { if (s.getState() === 3) s.resume(); } catch { /* belum siap */ } },
  };
}

/**
 * Kamera pemindai QR: pembaca bawaan browser bila ada, cadangan html5-qrcode.
 * camera: 'user' (kamera depan, dipakai di semua scan) | 'environment' (kamera belakang)
 * onScan(text, videoEl) dipanggil setiap QR terbaca.
 */
export default function Scanner({ camera = 'user', demo = 'employees', onScan, paused = false, hint, height = 300, fps = 8, lite = false }) {
  const id = useRef(`qr-reader-${++seq}`);
  const box = useRef();
  const scanner = useRef();
  const cb = useRef(onScan);
  cb.current = onScan;
  const fpsNow = useRef(fps); // fps bisa diubah tanpa menyalakan ulang kamera (mode hemat)
  fpsNow.current = fps;
  const [err, setErr] = useState(null);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    let stopped = false;
    const host = document.getElementById(id.current);
    const onText = (text) => cb.current && cb.current(text, box.current && box.current.querySelector('video'));
    const getFps = () => fpsNow.current;
    (async () => {
      let ctl = null;
      if (await hasNative()) {
        try { ctl = await startNative(host, camera, getFps, onText, lite); }
        catch (e) { if (/NotAllowed|Permission/i.test(String(e && (e.name || e)))) throw e; } // gagal lain: pakai cadangan
      }
      if (!ctl && !stopped) ctl = await startLib(id.current, camera, fps, getFps, onText);
      if (!ctl) return;
      if (stopped) { ctl.stop(); return; }
      scanner.current = ctl;
      if (pausedRef.current) ctl.pause();
    })().catch((e) => { if (!stopped) setErr(camMsg(e)); });
    return () => { stopped = true; if (scanner.current) { scanner.current.stop(); scanner.current = null; } };
  }, [camera]);

  useEffect(() => {
    const s = scanner.current; if (!s) return;
    if (paused) s.pause(); else s.resume();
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
  return import.meta.env.VITE_DEMO === '1' ? <>{view}<DemoScan kind={demo} onPick={(t) => cb.current && cb.current(t, null)} /></> : view;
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
