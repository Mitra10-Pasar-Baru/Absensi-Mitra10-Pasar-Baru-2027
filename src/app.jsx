import { createContext } from 'preact';
import { useContext, useEffect, useState } from 'preact/hooks';
import { configured, supabase, rpc, select } from './lib/supabase.js';
import { useRoute, match, go } from './lib/router.js';
import { Toaster, Spinner } from './components/ui.jsx';

import Login from './pages/Login.jsx';
import Activate from './pages/Activate.jsx';
import Home from './pages/Home.jsx';
import MyQR from './pages/MyQR.jsx';
import Schedule from './pages/Schedule.jsx';
import Requests, { RequestForm, RequestDetail } from './pages/Requests.jsx';
import Approvals, { ApprovalScan, ApprovalDetail } from './pages/Approvals.jsx';
import Team from './pages/Team.jsx';
import Report from './pages/Report.jsx';
import Menu from './pages/Menu.jsx';
import Employees, { EmployeeEdit, IdCards } from './pages/admin/Employees.jsx';
import ScheduleEditor from './pages/admin/ScheduleEditor.jsx';
import Devices from './pages/admin/Devices.jsx';
import Audit from './pages/admin/Audit.jsx';
import Settings from './pages/admin/Settings.jsx';
import Kiosk from './pages/Kiosk.jsx';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

const ROUTES = [
  ['/', Home],
  ['/qr', MyQR],
  ['/jadwal', Schedule],
  ['/pengajuan', Requests],
  ['/pengajuan/baru', RequestForm],
  ['/pengajuan/:id', RequestDetail],
  ['/approval', Approvals, (p) => p.has_subordinates || p.is_admin],
  ['/approval/scan', ApprovalScan, (p) => p.has_subordinates || p.is_admin],
  ['/approval/:id', ApprovalDetail, (p) => p.has_subordinates || p.is_admin],
  ['/tim', Team, (p) => p.has_subordinates || p.is_admin],
  ['/rekap', Report, (p) => p.has_subordinates || p.is_admin],
  ['/menu', Menu],
  ['/admin/karyawan', Employees, (p) => p.is_admin],
  ['/admin/karyawan/:id', EmployeeEdit, (p) => p.is_admin],
  ['/admin/kartu', IdCards, (p) => p.is_admin],
  ['/admin/jadwal', ScheduleEditor, (p) => p.is_admin],
  ['/admin/tablet', Devices, (p) => p.is_admin],
  ['/admin/audit', Audit, (p) => p.is_admin],
  ['/admin/pengaturan', Settings, (p) => p.is_admin],
];

function Tabs({ path, profile }) {
  const tabs = [['/', 'Beranda', '⌂'], ['/jadwal', 'Jadwal', '▦'], ['/pengajuan', 'Pengajuan', '✎']];
  if (profile.has_subordinates || profile.is_admin) tabs.push(['/approval', 'Approval', '✓']);
  tabs.push(['/menu', 'Menu', '≡']);
  const active = (t) => (t === '/' ? path === '/' : path === t || path.startsWith(t + '/'));
  return (
    <nav class="tabs">
      {tabs.map(([p, l, i]) => (
        <a href={`#${p}`} class={active(p) ? 'on' : ''}><span class="ti">{i}</span>{l}</a>
      ))}
    </nav>
  );
}

function NotConfigured() {
  return (
    <div class="wrap narrow pad">
      <h1>Absensi belum terhubung</h1>
      <p>Aplikasi ini belum dihubungkan ke database Supabase. Isi <code>VITE_SUPABASE_URL</code> dan <code>VITE_SUPABASE_ANON_KEY</code>
        (lihat README bagian “Menghubungkan ke Supabase”), lalu bangun ulang aplikasi.</p>
    </div>
  );
}

export default function App() {
  const route = useRoute();
  const [session, setSession] = useState(undefined);
  const [profile, setProfile] = useState(undefined);
  const [shifts, setShifts] = useState({});
  const [pending, setPending] = useState(0);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const loadProfile = async () => {
    try {
      const [p, sh] = await Promise.all([rpc('my_profile'), select(supabase.from('shifts').select('*').order('code'))]);
      const rank = (s) => ['P', 'S', 'M', 'L', 'C', 'SK', 'I'].indexOf(s.code) + 1 || 99;
      sh.sort((a, b) => rank(a) - rank(b));
      setShifts(Object.fromEntries(sh.map((s) => [s.code, s])));
      setProfile(p);
      if (p && (p.has_subordinates || p.is_admin)) rpc('my_approvals').then((a) => setPending(a.length)).catch(() => {});
    } catch (e) {
      setProfile({ error: e.message });
    }
  };
  const uid = session && session.user && session.user.id;
  useEffect(() => { if (uid) loadProfile(); else setProfile(undefined); }, [uid]);

  if (route.path.startsWith('/kiosk')) return configured ? <><Kiosk query={route.query} /><Toaster /></> : <NotConfigured />;
  if (!configured) return <NotConfigured />;
  if (session === undefined) return <Spinner />;

  if (!session) {
    return <>{route.path === '/aktivasi' ? <Activate query={route.query} /> : <Login />}<Toaster /></>;
  }
  if (profile === undefined) return <Spinner />;
  if (!profile || profile.error) {
    return (
      <div class="wrap narrow pad">
        <h1>Akun belum terhubung</h1>
        <p>{profile && profile.error ? profile.error : 'Akun ini belum terhubung ke data karyawan atau sudah dinonaktifkan. Hubungi HR.'}</p>
        <button class="btn" onClick={() => supabase.auth.signOut()}>Keluar</button>
      </div>
    );
  }
  if (route.path === '/aktivasi' || route.path === '/login') { go('/'); return null; }

  let Page = null, params = {};
  for (const [pat, C, allow] of ROUTES) {
    const m = match(pat, route.path);
    if (m) { if (!allow || allow(profile)) { Page = C; params = m; } break; }
  }
  const wide = route.path.startsWith('/admin') || route.path === '/rekap' || route.path === '/tim';
  const ctx = { profile, shifts, reloadProfile: loadProfile, pending, setPending };

  return (
    <Ctx.Provider value={ctx}>
      <div class={`app ${wide ? 'wide' : ''}`}>
        <main class="content">
          {Page ? <Page params={params} query={route.query} /> : (
            <div class="pad"><h2>Halaman tidak tersedia</h2><p class="muted">Halaman ini tidak ada atau tidak sesuai peran Anda.</p><a class="btn" href="#/">Ke Beranda</a></div>
          )}
        </main>
        {route.path !== '/admin/kartu' && <Tabs path={route.path} profile={profile} />}
      </div>
      <Toaster />
    </Ctx.Provider>
  );
}
