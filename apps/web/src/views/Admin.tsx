import { useEffect, useState, type FormEvent } from 'react';
import type { Api, Role } from '../api';

type User = {id:string;email:string;display_name:string;role:Role;active:boolean;created_at:string};
type Audit = {id:number;actor:string|null;action:string;entity_type:string;entity_id:string|null;created_at:string};

export default function Admin({api,mode}:{api:Api;mode:'usuarios'|'auditoria'}) {
  const [users,setUsers] = useState<User[]>([]);
  const [audits,setAudits] = useState<Audit[]>([]);
  const [name,setName] = useState('');
  const [email,setEmail] = useState('');
  const [role,setRole] = useState<Role>('recepcion');
  const [password,setPassword] = useState('');
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  async function load() {
    if(mode==='usuarios') setUsers((await api.get<{items:User[]}>('/staff')).items);
    else setAudits((await api.get<{items:Audit[]}>('/audit')).items);
  }
  useEffect(()=>{void load().catch(cause=>setError((cause as Error).message));},[api,mode]);
  async function create(event:FormEvent) {
    event.preventDefault();setError('');setNotice('');
    try {await api.post('/staff',{displayName:name,email,role,password});setName('');setEmail('');setPassword('');await load();setNotice('Usuario creado.');}
    catch(cause){setError((cause as Error).message);}
  }
  if(mode==='auditoria')return <div className="stack gap-lg"><section className="panel padded"><div className="panel-heading"><div><p className="eyebrow">Trazabilidad</p><h2>Acciones recientes</h2></div></div><div className="table-wrap"><table><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Entidad</th></tr></thead><tbody>{audits.map(item=><tr key={item.id}><td>{new Date(item.created_at).toLocaleString('es-CO')}</td><td>{item.actor||'Integración'}</td><td>{item.action}</td><td>{item.entity_type}</td></tr>)}{!audits.length&&<tr><td colSpan={4} className="empty-cell">No hay acciones registradas.</td></tr>}</tbody></table></div></section>{error&&<p className="error">{error}</p>}</div>;
  return <div className="two-column"><section className="panel padded"><div className="panel-heading"><div><p className="eyebrow">Personal</p><h2>Usuarios y roles</h2></div></div><div className="table-wrap"><table><thead><tr><th>Nombre</th><th>Correo</th><th>Rol</th></tr></thead><tbody>{users.map(user=><tr key={user.id}><td><strong>{user.display_name}</strong></td><td>{user.email}</td><td>{user.role}</td></tr>)}</tbody></table></div><p className="field-note">Solo Recepción y Auxiliares pueden abrir y cargar resultados PDF.</p></section><section className="panel padded"><div className="panel-heading"><div><p className="eyebrow">Alta</p><h2>Crear usuario</h2></div></div><form className="stack gap-md" onSubmit={create}><label>Nombre<input value={name} onChange={e=>setName(e.target.value)} required /></label><label>Correo<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required /></label><label>Rol<select value={role} onChange={e=>setRole(e.target.value as Role)}><option value="recepcion">Recepción</option><option value="auxiliar">Auxiliares</option><option value="gerencia">Gerencia</option><option value="administracion">Administración</option></select></label><label>Contraseña inicial<input type="password" minLength={12} value={password} onChange={e=>setPassword(e.target.value)} required /></label><button className="primary">Crear usuario</button></form>{notice&&<p className="success">{notice}</p>}{error&&<p className="error">{error}</p>}</section></div>;
}

