// Pengumuman suara di tablet LP-PK (Alternatif A: bel "ding-dong" + suara wanita formal).
// Browser hanya mengizinkan suara setelah layar disentuh sekali: panggil unlock() dari event sentuh.
let actx = null, unlocked = false, busy = false;
const queue = [];

export const isUnlocked = () => unlocked;

export function unlock() {
  if (unlocked) return true;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.resume) actx.resume();
    if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); }
    unlocked = true;
  } catch { unlocked = false; }
  return unlocked;
}

function tone(f, t0, d, v) {
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = 'sine'; o.frequency.value = f;
  g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(v, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t0 + d);
  o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + d + 0.05);
}

function dingdong() {
  try { const t = actx.currentTime + 0.05; tone(880, t, 0.9, 0.35); tone(698, t + 0.55, 1.2, 0.35); return 1700; } catch { return 0; }
}

// Nada peringatan 3 nada ×2 (beda dari bel istirahat)
function alertTone() {
  try {
    const t = actx.currentTime + 0.05;
    [0, 1.2].forEach((o) => { tone(988, t + o, 0.18, 0.4); tone(988, t + o + 0.25, 0.18, 0.4); tone(1319, t + o + 0.5, 0.5, 0.4); });
    return 2400;
  } catch { return 0; }
}

function idVoice() {
  const vs = (window.speechSynthesis && speechSynthesis.getVoices()) || [];
  return vs.find((v) => /^id/i.test(v.lang)) || null;
}

function next() {
  if (busy || !queue.length) return;
  busy = true;
  const item = queue.shift();
  const text = typeof item === 'string' ? item : item.text;
  const wait = actx ? (item.alert ? alertTone() : dingdong()) : 0;
  setTimeout(() => {
    if (!('speechSynthesis' in window)) { busy = false; next(); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'id-ID'; u.pitch = 1.15; u.rate = 0.95;
    const v = idVoice(); if (v) u.voice = v;
    let done = false;
    const end = () => { if (done) return; done = true; busy = false; setTimeout(next, 600); };
    u.onend = end; u.onerror = end;
    setTimeout(end, 15000); // jaga-jaga bila onend tidak terpanggil
    speechSynthesis.speak(u);
  }, wait);
}

export function announce(text) { queue.push(text); next(); }
export function announceAlert(text) { queue.push({ text, alert: true }); next(); }
export function stopAll() { queue.length = 0; try { speechSynthesis.cancel(); } catch { /* abaikan */ } busy = false; }

const spoken = (d) => String(d || '').replace(/\s*·\s*/g, ' ').trim();
export const breakOverText = (name, deptRaw, over, dept = spoken(deptRaw)) => over > 0
  ? `Perhatian. ${name}${dept ? `, bagian ${dept}` : ''}, waktu istirahat sudah lewat ${over} menit. Mohon segera kembali.`
  : `Perhatian. Waktu istirahat ${name}${dept ? `, bagian ${dept}` : ''}, sudah selesai. Mohon segera kembali ke area kerja.`;

export const pulangAlertText = (name, deptRaw, ps, dept = spoken(deptRaw)) => {
  const why = ps === 'pending' ? 'izin pulangnya masih menunggu persetujuan atasan' : ps === 'rejected' ? 'izin pulangnya ditolak atasan' : 'belum meminta izin pulang';
  return `Perhatian petugas. ${name}${dept ? `, bagian ${dept}` : ''}, scan pulang, tetapi ${why}. Mohon dicek.`;
};
