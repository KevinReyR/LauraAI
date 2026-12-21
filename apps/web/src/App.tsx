import { useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, BookOpen, CalendarBlank, ChartBar, ChatCircleDots, ClipboardText, FilePdf, House, List, Plugs, ShieldCheck, SignOut, UserGear, Users, X } from '@phosphor-icons/react';
import { client, request, type Role, type Staff } from './api';
import Conversations from './views/Conversations';
import Contacts from './views/Contacts';
import Coverage from './views/Coverage';
import Agenda from './views/Agenda';
import Content from './views/Content';
import Results from './views/Results';
import Admin from './views/Admin';
import Operations from './views/Operations';
import Dashboard from './views/Dashboard';

type View = 'inicio'|'conversaciones'|'contactos'|'agenda'|'cobertura'|'contenido'|'resultados'|'integraciones'|'usuarios'|'auditoria'|'reportes';
const labels: Record<View,string> = {
  inicio: 'Inicio',
  conversaciones: 'Conversaciones', contactos: 'Contactos', agenda: 'Agenda', cobertura:'Cobertura',
  contenido: 'Contenido', resultados: 'Resultados', integraciones: 'Integraciones', usuarios: 'Usuarios',
  auditoria: 'Auditoría', reportes: 'Reportes'
};
const icons = {inicio:House,conversaciones:ChatCircleDots,contactos:Users,cobertura:Plugs,agenda:CalendarBlank,contenido:BookOpen,resultados:FilePdf,integraciones:Plugs,usuarios:UserGear,auditoria:ClipboardText,reportes:ChartBar};
const descriptions: Record<View,string> = {
  inicio:'Un vistazo a las conversaciones, citas y actividad del equipo.',
  conversaciones:'Atiende mensajes y coordina la intervención humana.',
  contactos:'Consulta pacientes, autorizaciones y seguimiento.',
  cobertura:'Zonas y tarifas de desplazamiento.',
  agenda:'Gestiona citas en sede y servicios a domicilio.',
  contenido:'Actualiza servicios, sedes y conocimiento del asistente.',
  resultados:'Prepara archivos protegidos y avisos de entrega.',
  integraciones:'Revisa incidencias de los servicios conectados.',
  usuarios:'Administra el acceso del equipo.',
  auditoria:'Consulta el registro de acciones relevantes.',
  reportes:'Consulta el estado de la operación.'
};
const navigationGroups: {label:string;items:View[]}[] = [
  {label:'OPERACIÓN',items:['inicio','conversaciones','agenda','cobertura','contactos','resultados']},
  {label:'ADMINISTRACIÓN',items:['contenido','integraciones','usuarios','auditoria','reportes']}
];

function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true"><span className="brand-mark-core" /></span><span className="brand-wordmark"><strong>SAINSA</strong><small>Gestión del asistente</small></span></div>;
}

function allowed(view: View, role: Role): boolean {
  if (view === 'resultados') return role === 'recepcion' || role === 'auxiliar';
  if (view === 'integraciones') return role === 'administracion' || role === 'recepcion';
  if (view === 'usuarios' || view === 'auditoria' || view === 'contenido') return role === 'administracion';
  if(view==='cobertura')return role==='administracion'||role==='recepcion';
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
    <section className="login-story" aria-label="SAINSA">
      <Brand />
      <div className="login-story-main"><span className="story-rule" /><h1>La atención, en buenas manos.</h1><p>Un espacio para acompañar cada conversación, organizar la agenda y entregar resultados con cuidado.</p></div>
      <div className="story-flow" aria-hidden="true"><div><span>01</span><ChatCircleDots size={21} /><strong>Conversaciones</strong></div><div><span>02</span><CalendarBlank size={21} /><strong>Agenda</strong></div><div><span>03</span><FilePdf size={21} /><strong>Resultados</strong></div></div>
      <p className="story-foot">SAINSA IPS · Portal de gestión</p>
    </section>
    <section className="login-entry"><div className="login-mobile-brand"><Brand /></div>
    <div className="login-panel">
      <div className="login-panel-icon"><ShieldCheck size={23} weight="duotone" /></div>
      <h2>Bienvenido de nuevo</h2>
      <p className="login-helper">Ingresa con tu cuenta del equipo para continuar.</p>
      <form onSubmit={submit} className="stack gap-lg">
        <label>Correo institucional<input type="email" autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)} placeholder="nombre@laboratorio.com" required /></label>
        <label>Contraseña<input type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Ingresa tu contraseña" required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary login-submit" disabled={busy}>{busy ? 'Ingresando…' : 'Ingresar al portal'} {!busy&&<ArrowRight size={18} weight="bold" />}</button>
      </form>
      <p className="login-support">¿Necesitas acceso? Contacta a la persona administradora de SAINSA.</p>
    </div>
    <p className="login-note"><span className="live-dot" /> Atención organizada para el equipo de SAINSA IPS</p></section>
  </main>;
}

export default function App() {
  const [token,setToken] = useState<string|null>(null);
  const [user,setUser] = useState<Staff|null>(null);
  const [view,setView] = useState<View>('inicio');
  const [conversationTarget,setConversationTarget] = useState<string|null>(null);
  const [menuOpen,setMenuOpen] = useState(false);
  const api = useMemo(()=>client(token||''),[token]);
  if (!token || !user) return <Login onLogin={(nextToken,nextUser)=>{
    setToken(nextToken); setUser(nextUser);
    setView('inicio');
  }} />;
  const navigation = (Object.keys(labels) as View[]).filter(item => allowed(item,user.role));
  async function logout() {
    try { await api.post('/auth/logout', {}); } catch { /* End local session regardless. */ }
    setToken(null); setUser(null);
  }
  return <div className="app-shell">
    <a className="skip-link" href="#main-content">Saltar al contenido</a>
    {menuOpen&&<button className="sidebar-backdrop" aria-label="Cerrar menú" onClick={()=>setMenuOpen(false)} />}
    <aside className={`sidebar ${menuOpen?'sidebar-open':''}`}>
      <div className="sidebar-top">
        <Brand />
      </div>
      <nav aria-label="Secciones" className="sidebar-nav">
        {navigationGroups.map(group=>{
          const entries=group.items.filter(item=>navigation.includes(item));
          return entries.length?<div className="nav-group" key={group.label}><p className="nav-group-label">{group.label}</p>{entries.map(item=>{
            const Icon=icons[item];
            return <button key={item} className={view===item?'nav-item active':'nav-item'} aria-current={view===item?'page':undefined} onClick={()=>{setView(item);setMenuOpen(false)}}><Icon size={19} weight={view===item?'fill':'regular'} /><span>{labels[item]}</span></button>;
          })}</div>:null;
        })}
      </nav>
      <div className="sidebar-foot">
        <div className="user-block"><span className="avatar">{user.display_name.charAt(0).toUpperCase()}</span><span><strong>{user.display_name}</strong><small>{labelsByRole[user.role]}</small></span></div>
        <button className="logout-button" onClick={logout}><SignOut size={17} /> Cerrar sesión</button>
      </div>
    </aside>
    <div className="main-area">
      <header className="topbar">
        <button className="menu-button" aria-label={menuOpen?'Cerrar menú':'Abrir menú'} aria-expanded={menuOpen} onClick={()=>setMenuOpen(!menuOpen)}>{menuOpen?<X size={22}/>:<List size={22}/>}</button>
        <div className="topbar-title"><div className="breadcrumb">Portal de gestión <span>/</span> {labels[view]}</div><h1>{labels[view]}</h1><p>{descriptions[view]}</p></div>
      </header>
      <main className="workspace" id="main-content">
        {view==='inicio' && <Dashboard api={api} />}
        {view==='conversaciones' && <Conversations api={api} role={user.role} userId={user.id}
          initialConversationId={conversationTarget} />}
        {view==='contactos' && <Contacts api={api} role={user.role}
          onOpenConversation={id=>{setConversationTarget(id);setView('conversaciones')}} />}
        {view==='cobertura'&&<Coverage api={api} admin={user.role==='administracion'}/>}
        {view==='agenda' && <Agenda api={api} role={user.role} />}
        {view==='contenido' && <Content api={api} />}
        {view==='resultados' && <Results api={api} />}
        {view==='integraciones' && <Operations api={api} />}
        {(view==='usuarios' || view==='auditoria') && <Admin api={api} mode={view} />}
        {view==='reportes' && <section className="empty-state report-placeholder"><ChartBar size={32} weight="duotone" /><h2>Reportes en desarrollo</h2><p>El sistema registra eventos operativos. El tablero gerencial y las exportaciones a Excel estarán disponibles más adelante.</p></section>}
      </main>
    </div>
  </div>;
}

const labelsByRole: Record<Role,string> = {
  administracion:'Administración',recepcion:'Recepción',gerencia:'Gerencia',auxiliar:'Auxiliares'
};

