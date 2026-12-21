import {useEffect,useRef,useState} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@geoman-io/leaflet-geoman-free';
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css';
import type {Api} from '../api';
type Rate={id:string;name:string;color:string;price:number};
type Zone={id:string;name:string;rate:string;ring:number[][]};
type Plan={rates:Rate[];zones:Zone[]};
type Hit={name:string;rate:Rate}|null;
type Data={current:Plan|null;configured:boolean;canCheck?:boolean;history:{revision:number;published:boolean;content:Plan}[]};
const money=(n:number)=>'$'+n.toLocaleString('es-CO');
export default function Coverage({api,admin}:{api:Api;admin:boolean}){
 const ref=useRef<HTMLDivElement>(null),map=useRef<L.Map|null>(null);
 const [data,set]=useState<Data>(),[plan,change]=useState<Plan>({rates:[],zones:[]}),[rate,pick]=useState(''),[selected,select]=useState('');
 const [message,say]=useState(''),[query,type]=useState(''),[pt,mark]=useState<number[]>(),[result,show]=useState<{current:Hit;draft:Hit}>(),[services,list]=useState<{id:string;name:string;price_cop:string;active:boolean}[]>([]),[sum,total]=useState(0);
 const sequence=useRef(0),[busy,setBusy]=useState(false),[notice,notify]=useState('');
 const onPoint=useRef<(point:number[])=>void>(()=>{});
 const [checking,toggleCheck]=useState(false),[source,setSource]=useState('');
 useEffect(()=>{if(!checking)map.current?.invalidateSize()},[checking]);
 const zone=plan.zones.find(z=>z.id===selected);
 function restore(p:Plan){change(p);pick(p.rates[0]?.id||'');select('');show(undefined)}
 async function load(){const d=await api.get<Data>('/coverage');set(d);restore(d.history[0]?.content||d.current||{zones:[],rates:[]})}
 useEffect(()=>{
 load().catch(e=>say(e.message));api.get<{items:typeof services}>('/services').then(d=>list(d.items.filter(x=>x.active))).catch(()=>{});
 const m=map.current=L.map(ref.current!).setView([7.12,-73.12],12);
 L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',maxZoom:19}).addTo(m);
 api.get<{items:{address:string;active:boolean;name:string}[]}>('/locations').then(async d=>{
 for(const site of d.items.filter(x=>x.active)){
 const a=await api.post<{point:number[]}>('/coverage/resolve',{address:site.address.split('.')[0]+', Bucaramanga'});
 if(a.point){const el=document.createElement('span');el.textContent=site.name;
 L.circleMarker([a.point[1]!,a.point[0]!],{color:'#152c55',pmIgnore:true}).addTo(m).bindTooltip(el,{permanent:true})}
 }
 }).catch(()=>{});
 m.pm.setLang('es');
 m.on('click',e=>{if(!m.pm.globalDrawModeEnabled()&&!m.pm.globalEditModeEnabled()){onPoint.current([e.latlng.lng,e.latlng.lat])}});
 return ()=>{m.remove()};
 },[api]);
 useEffect(()=>{
 const m=map.current!,group=L.layerGroup().addTo(m);
 const ring=(l:L.Polygon)=>(l.toGeoJSON(7).geometry.coordinates[0] as number[][]);
 function add(e:any){const id=crypto.randomUUID();const coords=ring(e.layer);e.layer.remove();
 change(p=>({...p,zones:[...p.zones,{id,rate,name:'Zona '+(p.zones.length+1),ring:coords}]}));select(id)}
 m.on('pm:create',add);
 for(const z of plan.zones){
 const color=plan.rates.find(t=>t.id===z.rate)?.color;
 const l=L.polygon(z.ring.map(([x,y])=>L.latLng(y!,x!)),{color:message.includes('Superposición')&&message.includes(z.name)?'#dc2626':color,fillColor:color,fillOpacity:.32,weight:z.id===selected?5:2}).addTo(group);
 const label=document.createElement('span');label.textContent=z.name;l.bindTooltip(label);
 l.on('click',()=>select(z.id));
 if(admin&&selected===z.id){l.pm.enable({allowSelfIntersection:false});l.on('pm:edit',()=>{const coords=ring(l);change(p=>({...p,zones:p.zones.map(a=>a.id===z.id?{...a,ring:coords}:a)}))})}
 }
 return ()=>{m.off('pm:create',add);group.eachLayer(l=>(l as L.Polygon).pm?.disable());group.remove()};
 },[plan,rate,selected,message,admin]);
 useEffect(()=>{sequence.current++;setBusy(false);notify('');show(undefined)},[plan]);
 useEffect(()=>{if(!pt)return;const m=map.current!,pos=L.latLng(pt[1]!,pt[0]!);const pin=L.circleMarker(pos,{radius:8,color:'white',fillColor:'#142d55',fillOpacity:1,pmIgnore:true}).addTo(m);m.panTo(pos);return ()=>{pin.remove()}},[pt]);
 onPoint.current=point=>{type('');mark(point);void simulate(point)};
 async function simulate(clicked?:number[]){
   const id=++sequence.current;
   show(undefined);notify('');setBusy(true);
   try{
     const text=clicked?'':query.trim();
     const pair=text.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
     const point=clicked??(pair?[Number(pair[2]),Number(pair[1])]:text?undefined:pt);
     if(!point&&!text)throw Error('Marca un punto en el mapa o pega las coordenadas.');
     if(!point&&!data?.configured)throw Error('La búsqueda por dirección no está habilitada. Marca el domicilio en el mapa o pega su latitud y longitud.');
     const a=await api.post<{point:number[]|null;current:Hit;source:string;precision:string}>('/coverage/resolve',point?{point}:{address:text});
     if(id!==sequence.current)return;
     if(!a.point)throw Error('No pudimos ubicar el domicilio con precisión. Marca el punto en el mapa.');
     setSource(a.source+' · '+a.precision);mark(a.point);show({current:a.current,draft:null});
     if(admin){
       try{
         const b=await api.post<{draft:Hit}>('/coverage/preview',{plan,point:a.point});
         if(id===sequence.current)show({current:a.current,draft:b.draft});
       }catch(e){if(id===sequence.current)notify('No se pudo evaluar el borrador. '+(e as Error).message)}
     }
   }catch(e){if(id===sequence.current)notify((e as Error).message)}
   finally{if(id===sequence.current)setBusy(false)}
 }
 async function save(publish:boolean){
 if(publish&&!window.confirm('¿Publicar estas tarifas para nuevas cotizaciones y reemplazar la cobertura anterior?'))return;
 await api.post('/coverage',{plan,publish,revision:data?.history[0]?.revision||0});await load();say(publish?'Mapa publicado':'Borrador guardado')
 }
 function update(a:Partial<Zone>){change({...plan,zones:plan.zones.map(z=>z===zone?{...z,...a}:z)})}
 return <section className="panel padded stack gap-md">
 {data?.canCheck&&<button className="secondary" onClick={()=>toggleCheck(!checking)}>{checking?'Volver al mapa y las tarifas':'Verificar una dirección escrita'}</button>}
 {checking&&<AddressCheck api={api}/>}
 <div style={{display:checking?'none':'contents'}}>
 <div className="panel-heading"><h2>{data?.current?'Cobertura por polígonos':'Cobertura por barrios activa'}</h2>
 {admin&&<div className="action-row"><button className="secondary" onClick={()=>save(false).catch(e=>say(e.message))}>Guardar borrador</button><button className="primary" onClick={()=>save(true).catch(e=>say(e.message))}>Publicar mapa</button></div>}</div>
 {message&&<strong role="status">{message}</strong>}
 <div style={{display:'flex',flexWrap:'wrap',gap:18}}>
 <div style={{flex:'3 1 390px',minWidth:0}}>
 <div ref={ref} style={{height:'55vh',minHeight:350,borderRadius:16,zIndex:0}}/>
 <p>Haz clic en el mapa para simular una ubicación. Selecciona una zona para ajustar su contorno.</p>
 <h3>Simulador de domicilio</h3>
 <form className="form-grid" onSubmit={e=>{e.preventDefault();void simulate()}}>
 <label>{data?.configured?'Dirección y municipio o coordenadas':'Coordenadas del domicilio'}
 <input value={query} onChange={e=>{sequence.current++;setBusy(false);notify('');type(e.target.value);mark(undefined);show(undefined)}} placeholder={data?.configured?'Carrera, número y municipio':'Latitud, longitud'}/></label>
 <button className="primary" disabled={busy}>{busy?'Calculando…':'Calcular tarifa'}</button></form>
 {data&&!data.configured&&<small>La búsqueda por dirección requiere Geoapify. Haz clic en el mapa o pega coordenadas del domicilio.</small>}
 {pt&&<p>{result?source:"Punto seleccionado"} · {pt[1]?.toFixed(6)}, {pt[0]?.toFixed(6)}</p>}
 <div aria-live="polite" style={{marginBlock:12,padding:14,borderRadius:10,background:notice?'#fff5e5':'#edf8f6'}}>
 {notice&&<strong role="alert">{notice}</strong>}
 {busy?'Calculando tarifa…':!result&&!notice?'Selecciona una ubicación para consultar la cobertura.':null}
 {result&&Object.entries(result).map(([k,h])=>k==='draft'&&(!admin||busy||notice)?null:<p key={k}><strong>{k==='draft'?'Borrador':'Publicado'} · </strong>{h?h.name+' · '+h.rate.name+' · Traslado '+money(h.rate.price)+' · Exámenes '+money(sum)+' · Total '+money(h.rate.price+sum):k==='current'&&!data?.current?'Sin mapa publicado':'Fuera de cobertura'}</p>)}
 </div>
 <label>Exámenes para simular<select multiple onChange={e=>total([...e.target.selectedOptions].reduce((s,o)=>s+Number(o.value),0))}>{services.map(s=><option key={s.id} value={s.price_cop}>{s.name} · {money(Number(s.price_cop))}</option>)}</select></label>
 </div>
 <div className="stack gap-md" style={{flex:'1 1 270px'}}><h3>Tarifas por color · COP</h3>
 {plan.rates.map(t=><div key={t.id} style={{display:'grid',gridTemplateColumns:'44px 1fr 1fr',gap:5,outline:t.id===rate?'2px solid #18ac93':'none',borderRadius:8}} onClick={()=>pick(t.id)}>
 {(['color','name','price'] as const).map(k=><input key={k} aria-label={k} disabled={!admin} type={k==='price'?'number':k==='name'?'text':'color'} min="0" value={t[k]} onChange={e=>change({...plan,rates:plan.rates.map(a=>a===t?{...a,[k]:k==='price'?Number(e.target.value):e.target.value}:a)})}/>)}</div>)}
 {admin&&<><button className="quiet" onClick={()=>{const id=crypto.randomUUID();pick(id);change({...plan,rates:[...plan.rates,{id,name:'Nueva tarifa',price:0,color:'#00896f'}]})}}>+ Añadir tarifa</button>
 <button className="secondary" disabled={!rate} onClick={()=>map.current?.pm.enableDraw('Polygon',{allowSelfIntersection:false,continueDrawing:false})}>Dibujar zona</button>
 {zone&&<><label>Zona<input value={zone.name} onChange={e=>update({name:e.target.value})}/></label><select value={zone.rate} onChange={e=>update({rate:e.target.value})}>{plan.rates.map(t=><option key={t.id} value={t.id}>{t.name} · {money(t.price)}</option>)}</select>
 <button className="quiet" onClick={()=>{const id=crypto.randomUUID();change({...plan,zones:[...plan.zones,{...zone,id,name:zone.name+' copia',ring:zone.ring.map(([x,y])=>[x!+.005,y!])}]});select(id)}}>Duplicar zona</button>
 <button className="text-button danger" onClick={()=>{change({...plan,zones:plan.zones.filter(z=>z!==zone)});select('')}}>Eliminar zona</button></>}
 <h3>Historial</h3>{data?.history.map(h=><button className="quiet" key={h.revision} onClick={()=>restore(h.content)}>Restaurar v{h.revision} · {h.published?'Publicada':'Borrador'}</button>)}</>}
 </div></div></div></section>
}

function AddressCheck({api}:{api:Api}){
 const [address,setAddress]=useState(''),[feedback,setFeedback]=useState(''),[busy,setBusy]=useState(false);
 async function verify(){
   setBusy(true);setFeedback('');
   try{
     const answer=await api.post<{kind:string;label?:string}>('/coverage/check-address',{address});
     setFeedback(answer.kind==='exact'?'Google Maps identificó un inmueble.':
       answer.kind==='confirm'?'Google Maps encontró una dirección aproximada. Confírmala con el paciente. '+answer.label:
       answer.kind==='incomplete'?'Falta identificar el inmueble. Solicita el punto del domicilio por WhatsApp.':
       'No se pudo consultar Google Maps. Puedes usar el simulador de tarifas.');
   }catch(e){setFeedback((e as Error).message)}finally{setBusy(false)}
 }
 return <form className="stack gap-md" onSubmit={e=>{e.preventDefault();void verify()}}>
  <h3>Verificar dirección con Google Maps</h3>
  <p>Esta consulta es independiente. Para calcular el traslado, vuelve al mapa y usa la dirección original o la ubicación compartida.</p>
  <label>Dirección y municipio<input required disabled={busy} maxLength={300} placeholder="Carrera 32 #33-33, Bucaramanga" value={address} onChange={e=>{setAddress(e.target.value);setFeedback('')}}/></label>
  <button className="primary" disabled={busy||!address.trim()}>{busy?'Consultando…':'Verificar dirección'}</button>
  <p role="status">{feedback}</p>
 </form>
}
