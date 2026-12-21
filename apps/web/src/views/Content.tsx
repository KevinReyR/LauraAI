import { useEffect, useState, type FormEvent } from 'react';
import type { Api } from '../api';

type Service = {id:string;name:string;category:string;price_cop:string;duration_minutes:number;preparation:string;active:boolean;is_test:boolean};
type Schedule = {slot_minutes:number;capacity:number;hours:Record<string,string>};
type Location = Schedule & {id:string;name:string;address:string;hours:Record<string,string>;active:boolean};
type Document = {id:string;title:string;body:string;status:'draft'|'published';version:number;
  is_test:boolean;category:string;valid_until:string|null;clinical_approved:boolean};
type Section = 'servicios'|'sedes'|'conocimiento';
type CatalogMeta = {exams:Array<{service_id:string;code:string;home_eligible:boolean;synonyms:string[]}>;
  packages:Array<{service_id:string;exam_ids:string[]}>;
  zones:Array<{id:string;municipality:string;neighborhood:string;fee_cents:string;active:boolean}>};
const days = ['lunes','martes','miércoles','jueves','viernes','sábado','domingo'];

export default function Content({api}:{api:Api}) {
  const [section,setSection] = useState<Section>('servicios');
  const [services,setServices] = useState<Service[]>([]);
  const [locations,setLocations] = useState<Location[]>([]);
  const [documents,setDocuments] = useState<Document[]>([]);
  const [catalogMeta,setCatalogMeta] = useState<CatalogMeta>({exams:[],packages:[],zones:[]});
  const [itemType,setItemType] = useState<'exam'|'package'>('exam');
  const [examCode,setExamCode] = useState('');
  const [synonyms,setSynonyms] = useState('');
  const [homeEligible,setHomeEligible] = useState(false);
  const [componentIds,setComponentIds] = useState<string[]>([]);
  const [municipality,setMunicipality] = useState('');
  const [neighborhood,setNeighborhood] = useState('');
  const [feeCents,setFeeCents] = useState('');
  const [selected,setSelected] = useState<string|null>(null);
  const [name,setName] = useState('');
  const [category,setCategory] = useState('clinico');
  const [price,setPrice] = useState('');
  const [duration,setDuration] = useState('30');
  const [preparation,setPreparation] = useState('');
  const [address,setAddress] = useState('');
  const [home,setHome]=useState<Schedule>({hours:{},slot_minutes:30,capacity:1});
  const [slotMinutes,setSlotMinutes]=useState(30);
  const [capacity,setCapacity]=useState(2);
  const [hours,setHours] = useState<Record<string,string>>({});
  const [body,setBody] = useState('');
  const [knowledgeCategory,setKnowledgeCategory] = useState('general');
  const [validUntil,setValidUntil] = useState('');
  const [clinicalApproved,setClinicalApproved] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');

  async function load() {
    const [mobile,s,l,d,m] = await Promise.all([api.get<Schedule>('/home-schedule'),
      api.get<{items:Service[]}>('/services'),api.get<{items:Location[]}>('/locations'),
      api.get<{items:Document[]}>('/knowledge'),api.get<CatalogMeta>('/v2/content/catalog-metadata')
    ]);
    setServices(s.items.filter(item=>item.active));setLocations(l.items);setHome(mobile);
    setDocuments(d.items);setCatalogMeta(m);
  }
  useEffect(()=>{void load().catch(cause=>setError((cause as Error).message));},[api]);

  function choose(next:Section,id:string) {
    setSelected(id);setError('');setNotice('');
    if(next==='servicios') {
      const item = services.find(x=>x.id===id)!;
      setName(item.name);setCategory(item.category);setPrice(item.price_cop);setDuration(String(item.duration_minutes));setPreparation(item.preparation);
      const exam=catalogMeta.exams.find(x=>x.service_id===id);
      const pkg=catalogMeta.packages.find(x=>x.service_id===id);
      setItemType(pkg?'package':'exam');setExamCode(exam?.code||'');
      setSynonyms(exam?.synonyms.join(', ')||'');setHomeEligible(exam?.home_eligible||false);
      setComponentIds(pkg?.exam_ids||[]);
    } else if(next==='sedes') {
      const item=id==='home'?{...home,name:'Domicilios',address:''}:locations.find(x=>x.id===id)!;
      setSlotMinutes(item.slot_minutes);setCapacity(item.capacity);
      setName(item.name);setAddress(item.address);setHours(item.hours||{});
    } else {
      const item=documents.find(x=>x.id===id)!;setName(item.title);setBody(item.body);
      setKnowledgeCategory(item.category);setValidUntil(item.valid_until?.slice(0,10)||'');
      setClinicalApproved(item.clinical_approved);
    }
  }
  function switchSection(next:Section) {
    setSection(next);setSelected(null);setName('');setAddress('');setPrice('');setBody('');setPreparation('');setHours({});setSlotMinutes(30);setCapacity(2);setError('');setNotice('');
    setKnowledgeCategory('general');setValidUntil('');setClinicalApproved(false);
  }

  async function save(event:FormEvent) {
    event.preventDefault();setError('');setNotice('');
    try {
      if(section==='servicios') {
        if(selected) await api.patch(`/services/${selected}`,{name,priceCop:Number(price),preparation});
        else await api.post('/services',{name,category,priceCop:Number(price),durationMinutes:Number(duration),preparation});
      } else if(section==='sedes') {
        const clean=Object.fromEntries(Object.entries(hours).filter(([,value])=>value.trim()).map(([day,value])=>[day,value.trim()]));
        if(selected==='home') await api.patch('/home-schedule',{hours:clean,slotMinutes,capacity});
        else if(selected) await api.patch(`/locations/${selected}`,{name,address,hours:clean,slotMinutes,capacity});
        else await api.post('/locations',{name,address,hours:clean,slotMinutes,capacity});
      } else {
        if(selected) await api.patch(`/knowledge/${selected}`,{title:name,body,
          category:knowledgeCategory,validUntil:validUntil||null,clinicalApproved});
        else await api.post('/knowledge',{title:name,body,category:knowledgeCategory,
          validUntil:validUntil||null});
      }
      await load();setNotice('Contenido guardado.');
      if(!selected){setName('');setPrice('');setAddress('');setBody('');setPreparation('');setHours({});setSlotMinutes(30);setCapacity(2);}
    } catch(cause) {setError((cause as Error).message);}
  }

  async function publish(id:string) {
    setError('');setNotice('');
    try {await api.post(`/knowledge/${id}/publish`,{});await load();setNotice('Documento publicado y enviado a reindexación RAG.');}
    catch(cause) {setError((cause as Error).message);}
  }
  async function retire(id:string) {
    setError('');setNotice('');
    try {await api.post(`/knowledge/${id}/retire`,{});await load();setNotice('Documento retirado de las respuestas.');}
    catch(cause){setError((cause as Error).message);}
  }

  async function saveV2Metadata(event:FormEvent) {
    event.preventDefault();setError('');setNotice('');
    if(!selected) return;
    try {
      if(itemType==='exam') await api.put(`/v2/content/exams/${selected}`,{
        code:examCode,homeEligible,synonyms:synonyms.split(',').map(x=>x.trim()).filter(Boolean)
      });
      else await api.put(`/v2/content/packages/${selected}`,{examIds:componentIds});
      await load();setNotice('Metadatos V2 guardados.');
    } catch(cause){setError((cause as Error).message);}
  }
  async function saveZone(event:FormEvent) {
    event.preventDefault();setError('');setNotice('');
    try {
      await api.put('/v2/content/coverage-zones',{
        municipality,neighborhood,feeCents:Number(feeCents),active:true
      });
      await load();setNotice('Zona guardada.');
      setMunicipality('');setNeighborhood('');setFeeCents('');
    } catch(cause){setError((cause as Error).message);}
  }

  return <div className="stack gap-lg">
    <div className="intro-row"><p>Los precios, sedes y horarios se consultan como datos exactos. Las preguntas frecuentes y preparaciones publicadas alimentan la búsqueda RAG.</p></div>
    <div className="segmented" role="tablist" aria-label="Tipo de contenido">{(['servicios','sedes','conocimiento'] as Section[]).map(item=><button role="tab" aria-selected={section===item} key={item} className={section===item?'active':''} onClick={()=>switchSection(item)}>{item==='conocimiento'?'Conocimiento':item==='sedes'?'Sedes':'Servicios'}</button>)}</div>
    <div className="two-column">
      <section className="panel">
        <div className="panel-heading padded-top"><div><p className="eyebrow">Publicación</p><h2>{section==='servicios'?'Catálogo':section==='sedes'?'Sedes y horarios':'Documentos'}</h2></div></div>
        <div className="list-rows">
          {section==='servicios'&&services.map(item=><button key={item.id} className={`list-row ${selected===item.id?'selected':''}`} onClick={()=>choose('servicios',item.id)}><span><strong>{item.name}</strong><small>{item.category} · ${Number(item.price_cop).toLocaleString('es-CO')} COP</small></span>{item.active&&<span className="tiny-status">Activo</span>}</button>)}
          {section==='sedes'&&<button className={'list-row '+(selected==='home'?'selected':'')} onClick={()=>choose('sedes','home')}><span><strong>Domicilios</strong><small>Horario independiente para todas las zonas</small></span></button>}
          {section==='sedes'&&locations.map(item=><button key={item.id} className={`list-row ${selected===item.id?'selected':''}`} onClick={()=>choose('sedes',item.id)}><span><strong>{item.name}</strong><small>{item.address}</small></span></button>)}
          {section==='conocimiento'&&documents.map(item=><div key={item.id} className={`list-row document-row ${selected===item.id?'selected':''}`}><button onClick={()=>choose('conocimiento',item.id)}><strong>{item.title}</strong><small>Versión {item.version} · {item.status==='published'?'Publicado':'Borrador'} · {item.category}</small></button><button className="text-button" onClick={()=>item.status==='published'?retire(item.id):publish(item.id)}>{item.status==='published'?'Retirar':'Publicar'}</button></div>)}
        </div>
      </section>
      <section className="panel padded">
        <div className="panel-heading"><div><p className="eyebrow">Editor</p><h2>{selected==='home'?'Horarios de domicilios':<>{selected?'Editar':'Nuevo'} {section==='servicios'?'servicio':section==='sedes'?'sede':'documento'}</>}</h2></div>{selected&&<button className="text-button" onClick={()=>switchSection(section)}>Nuevo</button>}</div>
        <form className="stack gap-md" onSubmit={save}>
          {selected!=='home'&&<label>{section==='conocimiento'?'Título':'Nombre'}<input value={name} onChange={e=>setName(e.target.value)} required /></label>}
          {section==='servicios'&&<><div className="form-grid"><label>Categoría<select value={category} onChange={e=>setCategory(e.target.value)} disabled={Boolean(selected)}><option value="clinico">Clínico</option><option value="especializado">Especializado</option><option value="electrocardiograma">Electrocardiograma</option></select></label><label>Tarifa COP<input type="number" min="0" value={price} onChange={e=>setPrice(e.target.value)} required /></label></div><label>Duración, minutos<input type="number" min="5" value={duration} onChange={e=>setDuration(e.target.value)} disabled={Boolean(selected)} /></label><label>Preparación<textarea value={preparation} onChange={e=>setPreparation(e.target.value)} rows={4} /></label></>}
          {section==='sedes'&&<>{selected!=='home'&&<label>Dirección<input value={address} onChange={e=>setAddress(e.target.value)} required /></label>}
            <p className="muted">Al guardar se actualizan los cupos en Agenda y WhatsApp. Se conservan las citas confirmadas.</p>
            <div className="form-grid">
              <label>Intervalo en minutos<input type="number" required min="10" max="240" value={slotMinutes||''} onChange={e=>setSlotMinutes(Number(e.target.value))}/></label>
              <label>Cupos simultáneos<input type="number" required min="1" max="100" value={capacity||''} onChange={e=>setCapacity(Number(e.target.value))}/></label>
            </div>
            <small>Usa el formato 07:00-12:00 / 14:00-16:30. Escribe «Cerrado» o deja el día vacío si no hay atención.</small>
            <div className="form-grid">{days.map(day=><label key={day}>{day[0]!.toUpperCase()+day.slice(1)}<input value={hours[day]??'Cerrado'} onChange={e=>setHours({...hours,[day]:e.target.value})} placeholder="08:00-17:00 o Cerrado" /></label>)}</div></>}
          {section==='conocimiento'&&<><div className="form-grid"><label>Categoría<select value={knowledgeCategory} onChange={e=>setKnowledgeCategory(e.target.value)}><option value="general">General</option><option value="faq">Pregunta frecuente</option><option value="location">Sede</option><option value="policy">Política</option><option value="preparation">Preparación clínica</option></select></label><label>Vigente hasta<input type="date" value={validUntil} onChange={e=>setValidUntil(e.target.value)} /></label></div><label>Texto de conocimiento<textarea value={body} onChange={e=>setBody(e.target.value)} rows={11} required /></label>{selected&&knowledgeCategory==='preparation'&&<label className="checkline"><input type="checkbox" checked={clinicalApproved} onChange={e=>setClinicalApproved(e.target.checked)} /> Confirmo que la preparación fue aprobada por SAINSA IPS.</label>}</>}
          <button className="primary">Guardar {section==='conocimiento'?'borrador':'cambios'}</button>
        </form>
        {section==='servicios'&&selected&&<form className="stack gap-md" onSubmit={saveV2Metadata}>
          <h3>Catálogo V2</h3>
          <label>Tipo<select value={itemType} onChange={e=>setItemType(e.target.value as 'exam'|'package')}>
            <option value="exam">Examen</option><option value="package">Paquete</option></select></label>
          {itemType==='exam'?<>
            <label>Código<input value={examCode} onChange={e=>setExamCode(e.target.value)} required /></label>
            <label>Sinónimos, separados por coma<input value={synonyms} onChange={e=>setSynonyms(e.target.value)} /></label>
            <label className="checkline"><input type="checkbox" checked={homeEligible} onChange={e=>setHomeEligible(e.target.checked)} /> Habilitado a domicilio</label>
          </>:<fieldset><legend>Exámenes incluidos</legend>{catalogMeta.exams.map(exam=><label className="checkline" key={exam.service_id}>
            <input type="checkbox" checked={componentIds.includes(exam.service_id)} onChange={e=>setComponentIds(current=>e.target.checked?[...current,exam.service_id]:current.filter(id=>id!==exam.service_id))} />
            {services.find(service=>service.id===exam.service_id)?.name||exam.code}</label>)}</fieldset>}
          <button className="quiet">Guardar catálogo V2</button>
        </form>}
      </section>
    </div>
    {section==='servicios'&&!catalogMeta.zones.some(z=>z.active&&z.municipality.startsWith('Mapa '))&&<section className="panel padded stack gap-md">
      <h2>Cobertura a domicilio V2</h2>
      <p>Solo las zonas activas permiten calcular desplazamiento.</p>
      <form className="form-grid" onSubmit={saveZone}>
        <label>Municipio<input value={municipality} onChange={e=>setMunicipality(e.target.value)} required /></label>
        <label>Barrio<input value={neighborhood} onChange={e=>setNeighborhood(e.target.value)} required /></label>
        <label>Tarifa de desplazamiento, centavos COP<input type="number" min="0" value={feeCents} onChange={e=>setFeeCents(e.target.value)} required /></label>
        <button className="quiet">Guardar zona</button>
      </form>
      <p>{catalogMeta.zones.length} zonas configuradas.</p>
    </section>}
    {notice&&<p className="success" role="status">{notice}</p>}{error&&<p className="error" role="alert">{error}</p>}
  </div>;
}

