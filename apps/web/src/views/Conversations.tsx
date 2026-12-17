import { useEffect, useState, type FormEvent } from 'react';
import type { Api, Role } from '../api';

type Conversation = {
  id:string; mode:'bot'|'human'; status:'open'|'closed'; assigned_to:string|null;
  full_name:string; phone_e164:string|null; last_message:string|null; updated_at:string;
};
type Message = {id:string;direction:'inbound'|'outbound';kind:string;body:string;delivery_status:string;created_at:string};
type Detail = {conversation:Conversation;messages:Message[]};

export default function Conversations({api,role,initialConversationId}:{api:Api;role:Role;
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
        if (live && selected) setDetail(await api.get<Detail>(`/conversations/${selected}`));
      } catch (cause) { if (live) setError((cause as Error).message); }
    };
    void tick();
    const timer = window.setInterval(tick, 10000);
    return ()=>{ live=false; window.clearInterval(timer); };
  },[api,query,selected]);

  async function choose(id:string) {
    setSelected(id); setError('');
    try { setDetail(await api.get<Detail>(`/conversations/${id}`)); }
    catch (cause) { setError((cause as Error).message); }
  }

  async function action(name:'take'|'return'|'close') {
    if (!selected) return;
    setBusy(true); setError('');
    try { await api.post(`/conversations/${selected}/${name}`, {}); await refresh(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  async function send(event:FormEvent) {
    event.preventDefault(); if (!selected || !reply.trim()) return;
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
        <button className={filter==='human'?'active':''} aria-pressed={filter==='human'} onClick={()=>setFilter('human')}>Con asesor <span>{humanCount}</span></button>
        <button className={filter==='bot'?'active':''} aria-pressed={filter==='bot'} onClick={()=>setFilter('bot')}>Asistente</button>
      </div>
      <div className="thread-list">
        {filteredItems.map(item=><button key={item.id} className={`thread ${selected===item.id?'selected':''}`} aria-pressed={selected===item.id} onClick={()=>choose(item.id)}>
          <span className="thread-avatar">{item.full_name.charAt(0).toUpperCase()}</span>
          <span className="thread-content"><span className="thread-title">{item.full_name}</span><span className="thread-preview">{item.last_message || 'Sin mensajes'}</span></span>
          <span className={`mode-dot ${item.mode}`} title={item.mode==='human'?'Intervención humana':'Asistente activo'} />
        </button>)}
        {!filteredItems.length && <p className="muted empty-small">{query?'No encontramos conversaciones con esa búsqueda.':filter==='all'?'Las nuevas conversaciones aparecerán aquí.':'No hay conversaciones en este estado.'}</p>}
      </div>
    </section>
    <section className="conversation panel">
      {!detail ? <div className="empty-state"><h2>Selecciona una conversación</h2><p>Consulta el historial y toma el chat cuando necesites intervenir.</p></div> : <>
        <div className="conversation-head">
          <div><button className="inbox-back" onClick={()=>{setSelected(null);setDetail(null)}}>← Volver a la bandeja</button><h2>{detail.conversation.full_name}</h2><p className="muted">{detail.conversation.phone_e164||'Número no compartido por WhatsApp'}</p></div>
          <div className="row gap-sm"><span className={`status ${detail.conversation.mode}`}>{detail.conversation.mode==='human'?'Asesor humano':'Asistente activo'}</span></div>
        </div>
        <div className="conversation-actions">
          {canManage && detail.conversation.mode==='bot' && <button className="secondary" onClick={()=>action('take')} disabled={busy}>Tomar conversación</button>}
          {canManage && detail.conversation.mode==='human' && <><button className="secondary" onClick={()=>action('return')} disabled={busy}>Devolver al asistente</button><button className="quiet" onClick={()=>action('close')} disabled={busy}>Cerrar</button></>}
        </div>
        <div className="message-list">
          {detail.messages.map(message=><div key={message.id} className={`message ${message.direction}`}>
            <p>{message.body || (message.kind==='document'?'Documento enviado':'Mensaje sin texto')}</p>
            <small>{new Date(message.created_at).toLocaleString('es-CO',{timeZone:'America/Bogota'})} · {deliveryLabel(message.delivery_status)}</small>
          </div>)}
          {!detail.messages.length && <p className="empty-message">Esta conversación aún no tiene mensajes.</p>}
        </div>
        {canManage && detail.conversation.mode==='human' && <form className="composer" onSubmit={send}>
          <input value={reply} onChange={e=>setReply(e.target.value)} placeholder="Escribe una respuesta" aria-label="Respuesta" />
          <button className="primary" disabled={busy || !reply.trim()}>Enviar</button>
        </form>}
      </>}
      {error && <p className="error inbox-error" role="alert">{error}</p>}
    </section>
  </div>;
}

function deliveryLabel(status:string):string {
  return ({received:'Recibido',sent:'Enviado',delivered:'Entregado',read:'Leído',failed:'Fallido',pending:'Pendiente'} as Record<string,string>)[status]||status;
}


