import { useEffect, useState, type FormEvent } from 'react';
import type { Api, Role } from '../api';

type Conversation = {
  id:string; mode:'bot'|'human'; status:'open'|'closed'; assigned_to:string|null; assigned_name?:string|null;
  full_name:string; phone_e164:string|null; last_message:string|null; updated_at:string;
};
type Message = {id:string;direction:'inbound'|'outbound';kind:string;body:string;delivery_status:string;created_at:string};
type Detail = {review?:{version:string;address:string;zones:{id:string;name:string;price:number}[]}|null;conversation:Conversation;messages:Message[]};

export default function Conversations({api,role,userId,initialConversationId}:{api:Api;role:Role;userId:string;
  initialConversationId?:string|null}) {
  const [items,setItems] = useState<Conversation[]>([]);
  const [selected,setSelected] = useState<string|null>(initialConversationId??null);
  const [detail,setDetail] = useState<Detail|null>(null);
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState<'all'|'human'|'bot'>('all');
  const [reply,setReply] = useState('');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const canManage = role==='administracion' || role==='recepcion';
  const active=detail?.conversation;
  const mine=active?.mode==='human'&&active.assigned_to===userId;
  const available=active?.mode==='bot'||(active?.mode==='human'&&!active.assigned_to);
  const filteredItems = items.filter(item=>filter==='all'||item.mode===filter);
  const humanCount = items.filter(item=>item.mode==='human').length;

  async function refresh() {
    const result = await api.get<{items:Conversation[]}>(`/conversations?q=${encodeURIComponent(query)}`);
    setItems(result.items);
    if (selected) {
      const next = await api.get<Detail>(`/conversations/${selected}`);
      setDetail(next);
    }
  }
  useEffect(()=>{
    let live = true;
    const tick = async () => {
      try {
        const result = await api.get<{items:Conversation[]}>(`/conversations?q=${encodeURIComponent(query)}`);
        if (live) setItems(result.items);
        if (live && selected&&!busy) {
          const next=await api.get<Detail>(`/conversations/${selected}`);
          if(live)setDetail(next);
        }
      } catch (cause) { if (live) setError((cause as Error).message); }
    };
    void tick();
    const timer = window.setInterval(tick, 10000);
    return ()=>{ live=false; window.clearInterval(timer); };
  },[api,query,selected,busy]);

  function choose(id:string) {
    if(busy||id===selected)return;
    setSelected(id); setDetail(null); setReply(''); setError('');
  }

  async function action(name:'take'|'return'|'close'|'coverage-return',payload:object={}) {
    if (!selected) return;
    setBusy(true); setError('');
    try { await api.post(`/conversations/${selected}/${name}`, payload); await refresh(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  async function send(event:FormEvent) {
    event.preventDefault(); if (busy || !mine || !selected || !reply.trim()) return;
    setBusy(true); setError('');
    try { await api.post(`/conversations/${selected}/reply`, {body:reply}); setReply(''); await refresh(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  return <div className={`inbox-layout ${detail?'has-selection':''}`}>
    <section className="inbox-list panel">
      <div className="panel-heading"><div><p className="eyebrow">Atención</p><h2>Bandeja</h2></div><span className="count">{items.length}</span></div>
      <input className="search" placeholder="Buscar nombre o celular" value={query} onChange={e=>setQuery(e.target.value)} aria-label="Buscar conversaciones" />
      <div className="inbox-filters" role="group" aria-label="Filtrar conversaciones">
        <button className={filter==='all'?'active':''} aria-pressed={filter==='all'} onClick={()=>setFilter('all')}>Todas <span>{items.length}</span></button>
        <button className={filter==='human'?'active':''} aria-pressed={filter==='human'} onClick={()=>setFilter('human')}>Atención humana <span>{humanCount}</span></button>
        <button className={filter==='bot'?'active':''} aria-pressed={filter==='bot'} onClick={()=>setFilter('bot')}>Asistente</button>
      </div>
      <div className="thread-list">
        {filteredItems.map(item=><button key={item.id} className={`thread ${selected===item.id?'selected':''}`} aria-pressed={selected===item.id} onClick={()=>choose(item.id)}>
          <span className="thread-avatar">{item.full_name.charAt(0).toUpperCase()}</span>
          <span className="thread-content"><span className="thread-title">{item.full_name}</span><span className="thread-preview">{item.mode==='human'&&!item.assigned_to?'Por asignar · ':''}{item.last_message || 'Sin mensajes'}</span></span>
          <span className={`mode-dot ${item.mode}`} title={item.mode==='human'?'Intervención humana':'Asistente activo'} />
        </button>)}
        {!filteredItems.length && <p className="muted empty-small">{query?'No encontramos conversaciones con esa búsqueda.':filter==='all'?'Las nuevas conversaciones aparecerán aquí.':'No hay conversaciones en este estado.'}</p>}
      </div>
    </section>
    <section className="conversation panel">
      {!detail ? <div className="empty-state"><h2>Selecciona una conversación</h2><p>Consulta el historial y toma el chat cuando necesites intervenir.</p></div> : <>
        <div className="conversation-head">
          <div><button className="inbox-back" disabled={busy} onClick={()=>{setSelected(null);setDetail(null);setReply('');setError('')}}>← Volver a la bandeja</button><h2>{detail.conversation.full_name}</h2><p className="muted">{detail.conversation.phone_e164||'Número no compartido por WhatsApp'}</p></div>
          <div className="row gap-sm"><span className={`status ${detail.conversation.mode}`}>{detail.conversation.mode==='bot'?'Asistente activo':mine?'Asignada a ti':available?'Pendiente de asignación':'En atención · '+(detail.conversation.assigned_name||'Otro asesor')}</span></div>
        </div>
        <div className="conversation-actions">
          {canManage && available && <button className="secondary" onClick={()=>action('take')} disabled={busy}>Tomar conversación</button>}
          {canManage && mine && <>{detail.review?<form className="stack gap-sm" key={detail.conversation.id+detail.review.version}
            onSubmit={e=>{e.preventDefault();const values=new FormData(e.currentTarget);
              void action('coverage-return',{version:detail.review!.version,address:values.get('address'),zone:values.get('zone')})}}>
            <label>Dirección verificada<input name="address" required maxLength={300} onChange={e=>{const field=e.target.form?.elements.namedItem('zone') as HTMLSelectElement|null;if(field)field.value=''}} defaultValue={detail.review.address??''}/></label>
            <label>Cobertura y traslado<select required name="zone" defaultValue="">
              <option value="" disabled>Selecciona la zona verificada</option>
              {detail.review.zones.map(z=><option value={z.id} key={z.id}>{z.name} · ${z.price.toLocaleString('es-CO')}</option>)}
              <option value="outside">Fuera de cobertura</option>
            </select></label>
            <button className="primary" disabled={busy}>Confirmar y devolver al asistente</button>
          </form>:<button className="secondary" onClick={()=>action('return')} disabled={busy}>Devolver al asistente</button>}<button className="quiet" onClick={()=>action('close')} disabled={busy}>Cerrar</button></>}
        </div>
        <div className="message-list">
          {detail.messages.map(message=><div key={message.id} className={`message ${message.direction}`}>
            <p>{message.body || (message.kind==='document'?'Documento enviado':'Mensaje sin texto')}</p>
            <small>{new Date(message.created_at).toLocaleString('es-CO',{timeZone:'America/Bogota'})} · {deliveryLabel(message.delivery_status)}</small>
          </div>)}
          {!detail.messages.length && <p className="empty-message">Esta conversación aún no tiene mensajes.</p>}
        </div>
        {canManage && mine && <form className="composer" onSubmit={send}>
          <input disabled={busy} value={reply} onChange={e=>setReply(e.target.value)} placeholder="Escribe una respuesta" aria-label="Respuesta" />
          <button className="primary" disabled={busy || !reply.trim()}>Enviar</button>
        </form>}
      </>}
      {error && <p className="error inbox-error" role="alert">{error}</p>}
    </section>
  </div>;
}

function deliveryLabel(status:string):string {
  return ({queued:'En cola',received:'Recibido',sent:'Enviado',delivered:'Entregado',read:'Leído',failed:'Fallido',pending:'Pendiente'} as Record<string,string>)[status]||status;
}


