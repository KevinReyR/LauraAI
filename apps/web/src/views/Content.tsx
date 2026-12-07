import { useEffect, useState, type FormEvent } from 'react';
import type { Api } from '../api';

type Service = {id:string;name:string;category:string;price_cop:string;duration_minutes:number;preparation:string;active:boolean;is_test:boolean};
type Location = {id:string;name:string;address:string;hours:Record<string,string>;active:boolean};
type Document = {id:string;title:string;body:string;status:'draft'|'published';version:number;is_test:boolean};
type Section = 'servicios'|'sedes'|'conocimiento';
const days = ['lunes','martes','miércoles','jueves','viernes','sábado','domingo'];

export default function Content({api}:{api:Api}) {
  const [section,setSection] = useState<Section>('servicios');
  const [services,setServices] = useState<Service[]>([]);
  const [locations,setLocations] = useState<Location[]>([]);
  const [documents,setDocuments] = useState<Document[]>([]);
  const [selected,setSelected] = useState<string|null>(null);
  const [name,setName] = useState('');
  const [category,setCategory] = useState('clinico');
  const [price,setPrice] = useState('');
  const [duration,setDuration] = useState('30');
  const [preparation,setPreparation] = useState('');
  const [address,setAddress] = useState('');
  const [hours,setHours] = useState<Record<string,string>>({});
  const [body,setBody] = useState('');
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');

  async function load() {
    const [s,l,d] = await Promise.all([
      api.get<{items:Service[]}>('/services'),api.get<{items:Location[]}>('/locations'),api.get<{items:Document[]}>('/knowledge')
    ]);
    setServices(s.items);setLocations(l.items);setDocuments(d.items);
  }
  useEffect(()=>{void load().catch(cause=>setError((cause as Error).message));},[api]);

  function choose(next:Section,id:string) {
    setSelected(id);setError('');setNotice('');
    if(next==='servicios') {
      const item = services.find(x=>x.id===id)!;
      setName(item.name);setCategory(item.category);setPrice(item.price_cop);setDuration(String(item.duration_minutes));setPreparation(item.preparation);
    } else if(next==='sedes') {
      const item=locations.find(x=>x.id===id)!;
      setName(item.name);setAddress(item.address);setHours(item.hours||{});
    } else {
      const item=documents.find(x=>x.id===id)!;setName(item.title);setBody(item.body);
    }
  }
  function switchSection(next:Section) {
    setSection(next);setSelected(null);setName('');setAddress('');setPrice('');setBody('');setPreparation('');setHours({});setError('');setNotice('');
  }

  async function save(event:FormEvent) {
    event.preventDefault();setError('');setNotice('');
    try {
      if(section==='servicios') {
        if(selected) await api.patch(`/services/${selected}`,{name,priceCop:Number(price),preparation});
        else await api.post('/services',{name,category,priceCop:Number(price),durationMinutes:Number(duration),preparation});
      } else if(section==='sedes') {
        const clean=Object.fromEntries(Object.entries(hours).filter(([,value])=>value.trim()).map(([day,value])=>[day,value.trim()]));
        if(selected) await api.patch(`/locations/${selected}`,{name,address,hours:clean});
        else await api.post('/locations',{name,address,hours:clean});
      } else {
        if(selected) await api.patch(`/knowledge/${selected}`,{title:name,body});
        else await api.post('/knowledge',{title:name,body});
      }
      await load();setNotice('Contenido guardado.');
      if(!selected){setName('');setPrice('');setAddress('');setBody('');setPreparation('');setHours({});}
    } catch(cause) {setError((cause as Error).message);}
  }

  async function publish(id:string) {
    setError('');setNotice('');
    try {await api.post(`/knowledge/${id}/publish`,{});await load();setNotice('Documento publicado y enviado a reindexación RAG.');}
    catch(cause) {setError((cause as Error).message);}
  }

  return <div className="stack gap-lg">
    <div className="intro-row"><p>Los precios, sedes y horarios se consultan como datos exactos. Las preguntas frecuentes y preparaciones publicadas alimentan la búsqueda RAG.</p><span className="subtle-badge">Contenido ficticio</span></div>
    <div className="segmented" role="tablist" aria-label="Tipo de contenido">{(['servicios','sedes','conocimiento'] as Section[]).map(item=><button role="tab" aria-selected={section===item} key={item} className={section===item?'active':''} onClick={()=>switchSection(item)}>{item==='conocimiento'?'Conocimiento':item==='sedes'?'Sedes':'Servicios'}</button>)}</div>
    <div className="two-column">
      <section className="panel">
        <div className="panel-heading padded-top"><div><p className="eyebrow">Publicación</p><h2>{section==='servicios'?'Catálogo':section==='sedes'?'Sedes y horarios':'Documentos'}</h2></div></div>
        <div className="list-rows">
          {section==='servicios'&&services.map(item=><button key={item.id} className={`list-row ${selected===item.id?'selected':''}`} onClick={()=>choose('servicios',item.id)}><span><strong>{item.name}</strong><small>{item.category} · ${Number(item.price_cop).toLocaleString('es-CO')} COP</small></span><span className="tiny-status pending">Prueba</span></button>)}
          {section==='sedes'&&locations.map(item=><button key={item.id} className={`list-row ${selected===item.id?'selected':''}`} onClick={()=>choose('sedes',item.id)}><span><strong>{item.name}</strong><small>{item.address}</small></span></button>)}
          {section==='conocimiento'&&documents.map(item=><div key={item.id} className={`list-row document-row ${selected===item.id?'selected':''}`}><button onClick={()=>choose('conocimiento',item.id)}><strong>{item.title}</strong><small>Versión {item.version} · {item.status==='published'?'Publicado':'Borrador'}</small></button><button className="text-button" onClick={()=>publish(item.id)} disabled={item.status==='published'}>Publicar</button></div>)}
        </div>
      </section>
      <section className="panel padded">
        <div className="panel-heading"><div><p className="eyebrow">Editor</p><h2>{selected?'Editar':'Nuevo'} {section==='servicios'?'servicio':section==='sedes'?'sede':'documento'}</h2></div>{selected&&<button className="text-button" onClick={()=>{setSelected(null);setName('');setBody('');setPrice('')}}>Nuevo</button>}</div>
        <form className="stack gap-md" onSubmit={save}>
          <label>{section==='conocimiento'?'Título':'Nombre'}<input value={name} onChange={e=>setName(e.target.value)} required /></label>
          {section==='servicios'&&<><div className="form-grid"><label>Categoría<select value={category} onChange={e=>setCategory(e.target.value)} disabled={Boolean(selected)}><option value="clinico">Clínico</option><option value="especializado">Especializado</option><option value="electrocardiograma">Electrocardiograma</option></select></label><label>Tarifa COP<input type="number" min="0" value={price} onChange={e=>setPrice(e.target.value)} required /></label></div><label>Duración, minutos<input type="number" min="5" value={duration} onChange={e=>setDuration(e.target.value)} disabled={Boolean(selected)} /></label><label>Preparación<textarea value={preparation} onChange={e=>setPreparation(e.target.value)} rows={4} /></label></>}
          {section==='sedes'&&<><label>Dirección<input value={address} onChange={e=>setAddress(e.target.value)} required /></label><div className="form-grid">{days.map(day=><label key={day}>{day[0]!.toUpperCase()+day.slice(1)}<input value={hours[day]||''} onChange={e=>setHours({...hours,[day]:e.target.value})} placeholder="08:00-17:00 o Cerrado" /></label>)}</div></>}
          {section==='conocimiento'&&<label>Texto de conocimiento<textarea value={body} onChange={e=>setBody(e.target.value)} rows={11} required /></label>}
          <button className="primary">Guardar {section==='conocimiento'?'borrador':'cambios'}</button>
        </form>
      </section>
    </div>
    {notice&&<p className="success" role="status">{notice}</p>}{error&&<p className="error" role="alert">{error}</p>}
  </div>;
}

