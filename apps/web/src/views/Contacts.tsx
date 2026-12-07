import { useEffect, useState, type FormEvent } from 'react';
import type { Api, Role } from '../api';

type Contact = {
  id:string;full_name:string;phone_e164:string;email:string|null;
  identity_verified_at:string|null;consent_form_date:string|null;consent_verified_at:string|null;
  tags:string[];notes:string|null;updated_at:string;
};

export default function Contacts({api,role}:{api:Api;role:Role}) {
  const [items,setItems] = useState<Contact[]>([]);
  const [selected,setSelected] = useState<string|null>(null);
  const [query,setQuery] = useState('');
  const [name,setName] = useState('');
  const [phone,setPhone] = useState('');
  const [email,setEmail] = useState('');
  const [formDate,setFormDate] = useState('');
  const [tags,setTags] = useState('');
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const canEdit = role==='administracion' || role==='recepcion';
  const contact = items.find(item=>item.id===selected);

  async function load() {
    const response = await api.get<{items:Contact[]}>(`/contacts?q=${encodeURIComponent(query)}`);
    setItems(response.items);
  }
  useEffect(()=>{ void load().catch(cause=>setError((cause as Error).message)); },[api,query]);

  async function create(event:FormEvent) {
    event.preventDefault(); setError(''); setNotice('');
    try {
      const result = await api.post<{id:string}>('/contacts',{fullName:name,phone,email});
      setName('');setPhone('');setEmail('');setSelected(result.id);
      await load(); setNotice('Contacto creado. Confirma identidad y formulario antes de enviar resultados.');
    } catch(cause) {setError((cause as Error).message);}
  }

  async function action(kind:'verify-identity'|'verify-consent'|'tags') {
    if (!contact) return;
    setError('');setNotice('');
    try {
      if(kind==='verify-consent') await api.post(`/contacts/${contact.id}/verify-consent`,{formDate});
      if(kind==='verify-identity') await api.post(`/contacts/${contact.id}/verify-identity`,{});
      if(kind==='tags') await api.patch(`/contacts/${contact.id}`,{tags:tags.split(',').map(s=>s.trim()).filter(Boolean)});
      await load(); setNotice('Cambios guardados.');
    } catch(cause) {setError((cause as Error).message);}
  }

  return <div className="two-column">
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Directorio</p><h2>Contactos</h2></div><span className="count">{items.length}</span></div>
      <input className="search" placeholder="Buscar nombre o celular" value={query} onChange={e=>setQuery(e.target.value)} aria-label="Buscar contactos" />
      <div className="list-rows">
        {items.map(item=><button key={item.id} className={`list-row ${selected===item.id?'selected':''}`} onClick={()=>{setSelected(item.id);setTags(item.tags.join(', '));setFormDate(item.consent_form_date?.slice(0,10)||'')}}>
          <span><strong>{item.full_name}</strong><small>{item.phone_e164}</small></span>
          <span className={`tiny-status ${item.consent_verified_at?'ok':'pending'}`}>{item.consent_verified_at?'Autorizado':'Pendiente'}</span>
        </button>)}
        {!items.length && <p className="muted empty-small">No hay contactos.</p>}
      </div>
    </section>
    <div className="stack gap-lg">
      {canEdit && <section className="panel padded">
        <div className="panel-heading"><div><p className="eyebrow">Nuevo registro</p><h2>Agregar contacto</h2></div></div>
        <form className="form-grid" onSubmit={create}>
          <label>Nombre completo<input value={name} onChange={e=>setName(e.target.value)} required /></label>
          <label>Celular internacional<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+573001234567" required /></label>
          <label>Correo confirmado<input type="email" value={email} onChange={e=>setEmail(e.target.value)} /></label>
          <button className="primary form-action">Guardar contacto</button>
        </form>
      </section>}
      <section className="panel padded">
        <div className="panel-heading"><div><p className="eyebrow">Ficha</p><h2>{contact?.full_name || 'Selecciona un contacto'}</h2></div></div>
        {contact ? <div className="stack gap-lg">
          <dl className="detail-grid"><div><dt>Celular</dt><dd>{contact.phone_e164}</dd></div><div><dt>Correo</dt><dd>{contact.email||'Sin registrar'}</dd></div><div><dt>Identidad</dt><dd>{contact.identity_verified_at?'Confirmada':'Pendiente'}</dd></div><div><dt>Formulario físico</dt><dd>{contact.consent_verified_at?`Verificado · ${contact.consent_form_date}`:'Pendiente'}</dd></div></dl>
          {canEdit && <>
            <div className="action-row"><button className="secondary" onClick={()=>action('verify-identity')} disabled={!contact.email || Boolean(contact.identity_verified_at)}>Confirmar celular, correo e identidad</button></div>
            <div className="form-grid"><label>Fecha del formulario físico<input type="date" value={formDate} onChange={e=>setFormDate(e.target.value)} /></label><button className="secondary form-action" onClick={()=>action('verify-consent')} disabled={!formDate}>Registrar autorización</button></div>
            <div className="form-grid"><label>Etiquetas, separadas por coma<input value={tags} onChange={e=>setTags(e.target.value)} /></label><button className="quiet form-action" onClick={()=>action('tags')}>Guardar etiquetas</button></div>
          </>}
        </div> : <p className="muted">Consulta el celular, la autorización y el seguimiento.</p>}
      </section>
      {notice && <p className="success" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  </div>;
}

