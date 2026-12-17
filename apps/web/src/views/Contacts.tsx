import { useEffect, useState, type FormEvent } from 'react';
import type { Api, Role } from '../api';

type Contact = {
  id:string;full_name:string;phone_e164:string|null;email:string|null;
  identity_verified_at:string|null;consent_form_date:string|null;consent_verified_at:string|null;
  tags:string[];notes:string|null;updated_at:string;automatic_tags:string[];
  last_interaction:string|null;
};
type Overview = {conversation:{id:string;mode:string;status:string;last_topic_label:string|null;
  inbound_count:number;last_interaction:string|null}|null;
  quote:{status:string;modality:string;created_at:string;expires_at:string}|null;
  nextAppointment:{starts_at:string;service_name:string|null;kind:string}|null;
  timeline:Array<{kind:string;at:string;detail:Record<string,string>}>};
const automaticFilters=['Cita próxima','Solicitud en curso','Atención humana',
  'Resultado por entregar','Entrega fallida','Autorización pendiente'];
const dateTime=(value:string)=>new Date(value).toLocaleString('es-CO',{
  timeZone:'America/Bogota',dateStyle:'medium',timeStyle:'short'});

export default function Contacts({api,role,onOpenConversation}:{api:Api;role:Role;
  onOpenConversation?:(id:string)=>void}) {
  const [items,setItems] = useState<Contact[]>([]);
  const [overview,setOverview] = useState<Overview|null>(null);
  const [filter,setFilter] = useState('');
  const [page,setPage] = useState(1);
  const [total,setTotal] = useState(0);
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
    const params=new URLSearchParams({q:query,tag:filter,page:String(page)});
    const response = await api.get<{items:Contact[];total:number}>(`/contact-directory?${params}`);
    setItems(response.items);setTotal(response.total);
  }
  useEffect(()=>{ void load().catch(cause=>setError((cause as Error).message)); },[api,query,filter,page]);
  useEffect(()=>{
    if(!selected){setOverview(null);return;}
    let active=true;
    void api.get<Overview>(`/contacts/${selected}/overview`).then(value=>{
      if(active)setOverview(value);
    }).catch(cause=>{if(active)setError((cause as Error).message)});
    return()=>{active=false};
  },[api,selected,items]);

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

  return <div className="two-column contacts-workspace">
    <section className="panel">
      <div className="panel-heading"><div><p className="eyebrow">Directorio</p><h2>Contactos</h2></div><span className="count">{total}</span></div>
      <input className="search" placeholder="Buscar nombre o celular" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}} aria-label="Buscar contactos" />
      <div className="contact-filters" role="group" aria-label="Filtrar por estado">
        {['',...automaticFilters.filter(value=>role!=='administracion'||
          !['Resultado por entregar','Entrega fallida'].includes(value))].map(value=><button
          key={value} type="button" className={filter===value?'active':''}
          aria-pressed={filter===value} onClick={()=>{setFilter(value);setPage(1)}}>
          {value||'Todos'}</button>)}
      </div>
      <div className="list-rows">
        {items.map(item=><button key={item.id} className={`list-row ${selected===item.id?'selected':''}`} onClick={()=>{setSelected(item.id);setTags(item.tags.join(', '));setFormDate(item.consent_form_date?.slice(0,10)||'')}}>
          <span className="contact-list-main"><strong>{item.full_name}</strong><small>{item.phone_e164||'Número no disponible en WhatsApp'}</small>
            <small>{item.last_interaction?`Última interacción: ${dateTime(item.last_interaction)}`:'Sin interacción por WhatsApp'}</small>
            <span className="contact-tag-line">{item.automatic_tags.slice(0,2).map(tag=><em
              key={tag} className="contact-auto-tag">{tag}</em>)}
              {item.automatic_tags.length>2&&<em className="contact-auto-tag">+{item.automatic_tags.length-2}</em>}</span>
          </span>
        </button>)}
        {!items.length && <p className="muted empty-small">No hay contactos para este filtro.</p>}
      </div>
      {total>50&&<div className="contact-pagination"><button type="button" disabled={page===1}
        onClick={()=>setPage(page-1)}>Anterior</button><span>Página {page} de {Math.ceil(total/50)}</span>
        <button type="button" disabled={page*50>=total} onClick={()=>setPage(page+1)}>Siguiente</button></div>}
    </section>
    <div className="stack gap-lg">
      {canEdit && <details className="panel padded contact-create">
        <summary>Agregar contacto</summary>
        <form className="form-grid" onSubmit={create}>
          <label>Nombre completo<input value={name} onChange={e=>setName(e.target.value)} required /></label>
          <label>Celular internacional<input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="+573001234567" required /></label>
          <label>Correo confirmado<input type="email" value={email} onChange={e=>setEmail(e.target.value)} /></label>
          <button className="primary form-action">Guardar contacto</button>
        </form>
      </details>}
      <section className="panel padded">
        <div className="panel-heading"><div><p className="eyebrow">Ficha</p><h2>{contact?.full_name || 'Selecciona un contacto'}</h2></div></div>
        {contact ? <div className="stack gap-lg">
          <div className="contact-status-section"><h3>Estado actual</h3><div className="contact-tag-line">
            {contact.automatic_tags.length?contact.automatic_tags.map(tag=><span
              className="contact-auto-tag" key={tag}>{tag}</span>):<span className="muted">Sin gestiones pendientes</span>}
          </div><h3>Etiquetas del equipo</h3><div className="contact-tag-line">
            {contact.tags.length?contact.tags.map(tag=><span className="contact-manual-tag"
              key={tag}>{tag}</span>):<span className="muted">Sin etiquetas manuales</span>}</div></div>
          <dl className="detail-grid"><div><dt>Celular</dt><dd>{contact.phone_e164||'No compartido por WhatsApp'}</dd></div><div><dt>Correo</dt><dd>{contact.email||'Sin registrar'}</dd></div><div><dt>Identidad</dt><dd>{contact.identity_verified_at?'Confirmada':'Pendiente'}</dd></div><div><dt>Formulario físico</dt><dd>{contact.consent_verified_at?`Verificado · ${contact.consent_form_date}`:'Pendiente'}</dd></div></dl>
          <section className="contact-activity" aria-label="Interacciones con el asistente">
            <div className="contact-section-heading"><h3>Interacciones</h3>{overview?.conversation&&onOpenConversation&&
              <button className="text-button" type="button" onClick={()=>onOpenConversation(overview.conversation!.id)}>
                Abrir conversación →</button>}</div>
            <dl className="detail-grid"><div><dt>Última interacción</dt><dd>{contact.last_interaction?dateTime(contact.last_interaction):'Sin mensajes'}</dd></div>
              <div><dt>Tema reciente</dt><dd>{overview?.conversation?.last_topic_label||'Sin tema activo'}</dd></div>
              <div><dt>Mensajes recibidos</dt><dd>{overview?.conversation?.inbound_count??0}</dd></div>
              <div><dt>Atención</dt><dd>{overview?.conversation?.mode==='human'&&overview.conversation.status==='open'?'Con asesor':'Asistente'}</dd></div>
              <div><dt>Cotización reciente</dt><dd>{overview?.quote?`${overview.quote.status==='accepted'?'Aceptada':overview.quote.status==='expired'?'Vencida':'En preparación'} · ${dateTime(overview.quote.created_at)}`:'Sin cotización'}</dd></div>
              <div><dt>Próxima cita</dt><dd>{overview?.nextAppointment?`${dateTime(overview.nextAppointment.starts_at)} · ${overview.nextAppointment.service_name||'Servicio general'}`:'Sin cita próxima'}</dd></div></dl>
            <h3>Actividad reciente</h3><ol className="contact-timeline">{overview?.timeline.map((entry,index)=><li key={`${entry.kind}:${entry.at}:${index}`}>
              <span className="contact-timeline-dot"/><div><strong>{entry.kind}</strong>
              <small>{entry.detail.status==='cancelled'?'Cancelada':entry.detail.status==='confirmed'?'Confirmada':
                entry.detail.status==='failed'?'Fallida':entry.detail.mode==='human'?'Con asesor':
                entry.detail.status==='accepted'?'Aceptada':entry.detail.status==='draft'?'En preparación':
                entry.detail.status==='sent'?'Enviada':entry.detail.status==='notified'?'Notificada':
                entry.detail.status==='requested'?'Solicitada':entry.detail.status==='pending'?'Pendiente':''}</small></div>
              <time>{dateTime(entry.at)}</time></li>)}
              {!overview?.timeline.length&&<li className="muted">Aún no hay eventos administrativos.</li>}</ol>
          </section>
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

