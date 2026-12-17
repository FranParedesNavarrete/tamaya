import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Link, NavLink, Navigate, useLocation } from 'react-router-dom';
import { LayoutDashboard, ListTodo, LogOut, Radio, Settings as SettingsIcon, X } from 'lucide-react';
import { Dashboard } from './pages/Dashboard';
import { JobsList } from './pages/JobsList';
import { NewJob } from './pages/NewJob';
import { ChannelsList } from './pages/ChannelsList';
import { ChannelForm } from './pages/ChannelForm';
import { ChannelShow } from './pages/ChannelShow';
import { Settings } from './pages/Settings';
import { EmbedWidget } from './pages/EmbedWidget';
import { Login } from './pages/Login';
import { AuthProvider, useAuth } from './lib/use-auth';
// Scalar pesa bastante: solo se descarga al entrar en la documentación.
const ApiDocs = lazy(() => import('./pages/ApiDocs'));
import { ThemeToggle } from './components/theme-toggle';
import { isEmbed } from './lib/use-embed';

function NavItem({ to, icon, children }: { to: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <NavLink to={to} end
             className={({ isActive }) =>
               `flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm transition-colors ${
                 isActive ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted'
               }`}>
      {icon}
      {children}
    </NavLink>
  );
}

/** Aviso global cuando la API devuelve 401 (token ausente o inválido). */
function UnauthorizedBanner() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const handler = () => setVisible(true);
    window.addEventListener('tamaya:unauthorized', handler);
    return () => window.removeEventListener('tamaya:unauthorized', handler);
  }, []);
  if (!visible) return null;
  return (
    <div className="bg-destructive text-destructive-foreground px-6 py-2 text-sm flex items-center justify-between">
      <span>
        API token no configurado o inválido.{' '}
        <Link to="/settings" className="underline font-medium" onClick={() => setVisible(false)}>
          Ve a Ajustes
        </Link>.
      </span>
      <button onClick={() => setVisible(false)} aria-label="Cerrar aviso" className="p-1 hover:opacity-80">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/**
 * Rutas que NO exigen sesión: la documentación de la API y los widgets
 * `/embed/*` (pensados para iframes en otras apps; sus datos siguen protegidos
 * por el token de la API). `?embed=1` en cualquier otra ruta SÍ exige sesión.
 */
function isPublicPath(pathname: string): boolean {
  return pathname === '/embed' || pathname.startsWith('/embed/') || pathname.startsWith('/api/v1/documentation');
}

function UserMenu() {
  const { state, logout } = useAuth();
  if (state.status !== 'authed') return null;
  const u = state.user;
  return (
    <div className="flex items-center gap-2 ml-2 pl-3 border-l">
      {u.picture ? (
        <img src={u.picture} alt="" referrerPolicy="no-referrer" className="h-7 w-7 rounded-full" />
      ) : (
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-muted text-xs font-medium uppercase">
          {(u.name || u.email).charAt(0)}
        </span>
      )}
      <span className="hidden md:inline max-w-[180px] truncate text-sm text-muted-foreground" title={u.email}>{u.email}</span>
      <button
        type="button"
        onClick={() => void logout()}
        aria-label="Cerrar sesión"
        title="Cerrar sesión"
        className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
      >
        <LogOut className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Pantalla que sustituye a la app mientras no hay sesión. */
function GateScreen() {
  const { state, reload } = useAuth();
  const { pathname, search } = useLocation();
  if (state.status === 'anon') {
    const next = pathname === '/login' ? '/' : `${pathname}${search.replace(/([?&])error=[^&]*&?/, '$1').replace(/[?&]$/, '')}`;
    return <Login providers={state.providers} next={next} />;
  }
  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6 text-center">
      {state.status === 'error' ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">No se pudo contactar con la API para comprobar la sesión.</p>
          <button onClick={reload} className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted">Reintentar</button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" role="status">Cargando…</p>
      )}
    </div>
  );
}

function Shell() {
  // Modo embed (?embed=1): oculta navbar y controles globales para incrustar.
  const embed = isEmbed();
  const { pathname } = useLocation();
  const { state } = useAuth();

  if (!isPublicPath(pathname) && state.status !== 'authed') {
    return (
      <>
        <GateScreen />
        {!embed && <ThemeToggle />}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-background" data-embed={embed ? '1' : undefined}>
      {!embed && (
        <nav className="bg-card border-b px-6 py-3 flex justify-between items-center sticky top-0 z-10">
          <Link to="/" className="flex items-center gap-2 font-bold text-xl tracking-tight">
            <img src="/favicon.png" alt="" aria-hidden="true" className="h-7 w-7 rounded-md" />
            <span>Tamaya</span>
          </Link>
          <div className="flex items-center gap-1">
            <NavItem to="/" icon={<LayoutDashboard className="h-4 w-4" />}>Dashboard</NavItem>
            <NavItem to="/jobs" icon={<ListTodo className="h-4 w-4" />}>Jobs</NavItem>
            <NavItem to="/channels" icon={<Radio className="h-4 w-4" />}>Canales</NavItem>
            <NavItem to="/settings" icon={<SettingsIcon className="h-4 w-4" />}>Ajustes</NavItem>
            <UserMenu />
          </div>
        </nav>
      )}
      {/* El aviso de 401 es un error crítico → se muestra también en embed. */}
      <UnauthorizedBanner />
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="/jobs" element={<JobsList />} />
        <Route path="/jobs/new" element={<NewJob />} />
        <Route path="/channels" element={<ChannelsList />} />
        <Route path="/channels/new" element={<ChannelForm />} />
        <Route path="/channels/:id/edit" element={<ChannelForm />} />
        <Route path="/channels/:id" element={<ChannelShow />} />
        <Route path="/settings" element={<Settings />} />
        <Route
          path="/api/v1/documentation"
          element={<Suspense fallback={<div className="p-6 text-sm text-muted-foreground">Cargando documentación…</div>}><ApiDocs /></Suspense>}
        />
        <Route path="/embed" element={<EmbedWidget />} />
        <Route path="/embed/:widget" element={<EmbedWidget />} />
      </Routes>
      {!embed && <ThemeToggle />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Shell />
      </AuthProvider>
    </BrowserRouter>
  );
}
