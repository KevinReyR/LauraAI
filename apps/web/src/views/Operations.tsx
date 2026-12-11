import { useEffect, useState } from 'react';
import type { Api } from '../api';

type Event = {id:string;kind:string;status:'failed'|'processing';attempts:number;last_error:string|null;updated_at:string};
type Monitoring = {queue:{pending:string;failed:string;oldest_pending_seconds:number|null};
  incidents:Array<{id:string;workflow_name:string;error_code:string;severity:string;created_at:string}>};

export default function Operations({api}:{api:Api}) {
  const [events,setEvents]=useState<Event[]>([]);
  const [monitoring,setMonitoring]=useState<Monitoring|null>(null);
  const [confirmed,setConfirmed]=useState<Record<string,boolean>>({});
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState<string|null>(null);

  async function load() {
    const [response,health]=await Promise.all([
      api.get<{items:Event[]}>('/operations/events'),
      api.get<Monitoring>('/operations/v2/monitoring')
    ]);
    setEvents(response.items);setMonitoring(health);
  }
  useEffect(()=>{void load().catch(cause=>setError((cause as Error).message));},[api]);

  async function retry(item:Event) {
    setBusy(item.id);setError('');setNotice('');
    try {
      await api.post(`/operations/events/${item.id}/retry`,{confirmedNoSend:Boolean(confirmed[item.id])});
      setConfirmed(previous=>({...previous,[item.id]:false}));
      await load();setNotice('Evento devuelto a la cola.');
    } catch(cause){setError((cause as Error).message);}
    finally{setBusy(null);}
  }

  return <div className="stack gap-lg">
    <div className="intro-row"><p>Revisa los envíos fallidos antes de reintentarlos. Si WhatsApp aceptó un mensaje aunque n8n marcó error, reenviarlo produciría un duplicado.</p></div>
    <section className="panel padded">
      <div className="panel-heading"><div><p className="eyebrow">Seguimiento</p><h2>Cola de integraciones</h2></div><button className="quiet" onClick={()=>void load().catch(cause=>setError((cause as Error).message))}>Actualizar</button></div>
      <div className="table-wrap"><table><thead><tr><th>Integración</th><th>Estado</th><th>Intentos</th><th>Último error</th><th>Actualizado</th><th></th></tr></thead><tbody>
        {events.map(item=>{
          const whatsapp=item.kind.startsWith('whatsapp.');
          const stale=item.status==='processing' && Date.now()-new Date(item.updated_at).getTime()>5*60_000;
          return <tr key={item.id}><td><strong>{item.kind}</strong></td><td><span className="tiny-status pending">{item.status==='failed'?'Fallido':'Procesando'}</span></td><td>{item.attempts}</td><td>{item.last_error||'—'}</td><td>{new Date(item.updated_at).toLocaleString('es-CO',{timeZone:'America/Bogota'})}</td><td>{(item.status==='failed'||stale)&&<div className="stack gap-sm">{whatsapp&&<label className="checkline"><input type="checkbox" checked={Boolean(confirmed[item.id])} onChange={event=>setConfirmed(previous=>({...previous,[item.id]:event.target.checked}))} /> Confirmé que Meta no lo entregó</label>}<button className="text-button" disabled={busy===item.id||(whatsapp&&!confirmed[item.id])} onClick={()=>retry(item)}>Reintentar</button></div>}</td></tr>;
        })}
        {!events.length&&<tr><td colSpan={6} className="empty-cell">No hay incidencias registradas.</td></tr>}
      </tbody></table></div>
    </section>
    {monitoring&&<section className="panel padded">
      <div className="panel-heading"><div><p className="eyebrow">V2 · solo pruebas</p><h2>Salud de la cola e incidentes</h2></div></div>
      <p>Eventos pendientes: <strong>{monitoring.queue.pending}</strong> · Fallidos: <strong>{monitoring.queue.failed}</strong> · Más antiguo: <strong>{monitoring.queue.oldest_pending_seconds==null?'—':`${Math.round(monitoring.queue.oldest_pending_seconds/60)} min`}</strong></p>
      <div className="table-wrap"><table><thead><tr><th>Workflow</th><th>Código</th><th>Severidad</th><th>Fecha</th></tr></thead><tbody>
        {monitoring.incidents.map(item=><tr key={item.id}><td>{item.workflow_name}</td><td>{item.error_code}</td><td>{item.severity}</td><td>{new Date(item.created_at).toLocaleString('es-CO',{timeZone:'America/Bogota'})}</td></tr>)}
        {!monitoring.incidents.length&&<tr><td colSpan={4} className="empty-cell">No hay incidentes V2 registrados.</td></tr>}
      </tbody></table></div>
    </section>}
    {notice&&<p className="success" role="status">{notice}</p>}{error&&<p className="error" role="alert">{error}</p>}
  </div>;
}
