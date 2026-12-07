import { useMemo, useState, type FormEvent } from 'react';
import { client, request, type Role, type Staff } from './api';
import Conversations from './views/Conversations';
import Contacts from './views/Contacts';
import Agenda from './views/Agenda';
import Content from './views/Content';
import Results from './views/Results';
import Admin from './views/Admin';
import Operations from './views/Operations';

type View = 'conversaciones'|'contactos'|'agenda'|'contenido'|'resultados'|'integraciones'|'usuarios'|'auditoria'|'reportes';
const labels: Record<View,string> = {
  conversaciones: 'Conversaciones', contactos: 'Contactos', agenda: 'Agenda',
  contenido: 'Contenido', resultados: 'Resultados', integraciones: 'Integraciones', usuarios: 'Usuarios',
  auditoria: 'Auditoría', reportes: 'Reportes'
};

function allowed(view: View, role: Role): boolean {
  if (view === 'resultados') return role === 'recepcion' || role === 'auxiliar';
  if (view === 'integraciones') return role === 'administracion' || role === 'recepcion';
  if (view === 'usuarios' || view === 'auditoria' || view === 'contenido') return role === 'administracion';
  if (view === 'agenda') return role === 'administracion' || role === 'recepcion' || role === 'auxiliar';
  if (view === 'contactos' || view === 'conversaciones') return role !== 'gerencia';
  return true;
}

function Login({ onLogin }: {onLogin:(token:string,user:Staff)=>void}) {
  const [email,setEmail] = useState('');
  const [password,setPassword] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await request<{token:string;user:Staff}>(null, '/auth/login', {
        method: 'POST', body: JSON.stringify({email,password})
      });
      onLogin(result.token, result.user);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  return <main className="login-layout">
    <div className="login-brand"><span className="brand-mark">S</span><span>SAINSA</span></div>
    <section className="login-panel">
      <p className="eyebrow">Sistema de gestión</p>
      <h1>Accede al asistente</h1>
      <p className="muted">Conversaciones, agenda, contenido y resultados en un mismo lugar.</p>
      <form onSubmit={submit} className="stack gap-lg">
        <label>Correo institucional<input type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} required /></label>
        <label>Contraseña<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Ingresando…' : 'Ingresar'}</button>
      </form>
    </section>
    <p className="login-note">Entorno piloto · Utiliza únicamente datos ficticios</p>
  </main>;
}

export default function App() {
  const [token,setToken] = useState<string|null>(null);
  const [user,setUser] = useState<Staff|null>(null);
  const [view,setView] = useState<View>('conversaciones');
  const [menuOpen,setMenuOpen] = useState(false);
  const api = useMemo(()=>client(token||''),[token]);
  if (!token || !user) return <Login onLogin={(nextToken,nextUser)=>{
    setToken(nextToken); setUser(nextUser);
    setView(nextUser.role === 'gerencia' ? 'reportes' : 'conversaciones');
  }} />;
  const navigation = (Object.keys(labels) as View[]).filter(item => allowed(item,user.role));
  async function logout() {
    try { await api.post('/auth/logout', {}); } catch { /* End local session regardless. */ }
    setToken(null); setUser(null);
  }
  return <div className="app-shell">
    <aside className={`sidebar ${menuOpen?'sidebar-open':''}`}>
      <div className="sidebar-top">
        <div className="brand"><span className="brand-mark">S</span><span><strong>SAINSA</strong><small>Asistente virtual</small></span></div>
        <span className="pilot-tag">PILOTO</span>
      </div>
      <nav aria-label="Secciones" className="sidebar-nav">
        {navigation.map(item=><button key={item} className={view===item?'nav-item active':'nav-item'} onClick={()=>{setView(item);setMenuOpen(false)}}>{labels[item]}</button>)}
      </nav>
      <div className="sidebar-foot">
        <div className="user-block"><span className="avatar">{user.display_name.charAt(0).toUpperCase()}</span><span><strong>{user.display_name}</strong><small>{labelsByRole[user.role]}</small></span></div>
        <button className="text-button" onClick={logout}>Cerrar sesión</button>
      </div>
    </aside>
    <div className="main-area">
      <header className="topbar">
        <button className="menu-button" aria-label="Abrir menú" onClick={()=>setMenuOpen(!menuOpen)}>☰</button>
        <div><span className="topbar-kicker">Operación SAINSA</span><h1>{labels[view]}</h1></div>
        <span className="environment-badge">Datos de prueba</span>
      </header>
      <main className="workspace">
        {view==='conversaciones' && <Conversations api={api} role={user.role} />}
        {view==='contactos' && <Contacts api={api} role={user.role} />}
        {view==='agenda' && <Agenda api={api} role={user.role} />}
        {view==='contenido' && <Content api={api} />}
        {view==='resultados' && <Results api={api} />}
        {view==='integraciones' && <Operations api={api} />}
        {(view==='usuarios' || view==='auditoria') && <Admin api={api} mode={view} />}
        {view==='reportes' && <section className="empty-state"><h2>Reportes en la segunda etapa</h2><p>El piloto registra los eventos operativos que alimentarán el tablero y las exportaciones a Excel.</p></section>}
      </main>
    </div>
  </div>;
}

const labelsByRole: Record<Role,string> = {
  administracion:'Administración',recepcion:'Recepción',gerencia:'Gerencia',auxiliar:'Auxiliares'
};

