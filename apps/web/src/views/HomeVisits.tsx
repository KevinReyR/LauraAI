import {useEffect,useState,type FormEvent} from 'react';
import type {Api,Role} from '../api';

type Contact={id:string;full_name:string};
type Service={id:string;name:string};
type Zone={id:string;municipality:string;neighborhood:string;fee_cents:string;active:boolean};
type Slot={rule_id:string;starts_at:string;capacity:number;used:number};
type Visit={id:string;starts_at:string;address:string;patient_count:number;
  assigned_to:string|null;assigned_name:string|null;status:string};
type Auxiliary={id:string;display_name:string};
type Patient={contactId:string;serviceIds:string[]};
type Prepared={patients:Array<{contactId:string;quoteId:string;
  serviceTotalCents:number;travelShareCents:number;confirmedTotalCents:number}>;
  travelFeeCents:number;expiresInMinutes:number};
const formatMoney=(cents:number)=>new Intl.NumberFormat('es-CO',{
  style:'currency',currency:'COP',maximumFractionDigits:2}).format(cents/100);
const formatDate=(value:string)=>new Date(value).toLocaleString('es-CO',{
  timeZone:'America/Bogota',dateStyle:'medium',timeStyle:'short'});

export default function HomeVisits({api,role,contacts,services}:{api:Api;role:Role;
  contacts:Contact[];services:Service[]}){
  const canEdit=role==='administracion'||role==='recepcion';
  const [visits,setVisits]=useState<Visit[]>([]);
  const [staff,setStaff]=useState<Auxiliary[]>([]);
  const [zones,setZones]=useState<Zone[]>([]);
  const [slots,setSlots]=useState<Slot[]>([]);
  const [date,setDate]=useState(new Intl.DateTimeFormat('en-CA',{
    timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
  const [zoneId,setZoneId]=useState('');
  const [address,setAddress]=useState('');
  const [slotKey,setSlotKey]=useState('');
  const [patients,setPatients]=useState<Patient[]>([
    {contactId:'',serviceIds:[]},{contactId:'',serviceIds:[]}]);
  const [prepared,setPrepared]=useState<Prepared|null>(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [cancelId,setCancelId]=useState<string|null>(null);
  const [cancelReason,setCancelReason]=useState('');
  async function load(){
    const result=await api.get<{items:Visit[]}>('/v2/home-visits');
    setVisits(result.items);
  }
  useEffect(()=>{void load().catch(cause=>setError((cause as Error).message));},[api]);
  useEffect(()=>{
    if(!canEdit)return;
    void Promise.all([
      api.get<{zones:Zone[]}>('/v2/content/catalog-metadata'),
      api.get<{items:Auxiliary[]}>('/v2/home-visits/staff')
    ]).then(([content,people])=>{
      setZones(content.zones.filter(zone=>zone.active));setStaff(people.items);
    }).catch(cause=>setError((cause as Error).message));
  },[api,canEdit]);
  useEffect(()=>{
    if(!canEdit)return;
    void api.get<{items:Slot[]}>(`/availability?kind=domicilio&date=${date}`)
      .then(result=>setSlots(result.items))
      .catch(cause=>setError((cause as Error).message));
  },[api,canEdit,date,visits.length]);
  function updatePatient(index:number,patch:Partial<Patient>){
    setPrepared(null);
    setPatients(current=>current.map((person,i)=>i===index?{...person,...patch}:person));
  }
  async function prepare(event:FormEvent){
    event.preventDefault();setError('');setNotice('');setPrepared(null);
    try{
      const result=await api.post<Prepared>('/v2/home-visits/quotes',{
        coverageZoneId:zoneId,address,patients});
      setPrepared(result);
    }catch(cause){setError((cause as Error).message);}
  }
  async function confirm(){
    setError('');setNotice('');
    if(!prepared)return;
    const slot=slots.find(item=>`${item.rule_id}|${item.starts_at}`===slotKey);
    if(!slot){setError('Selecciona una franja disponible');return;}
    try{
      await api.post('/v2/home-visits',{
        requestId:crypto.randomUUID(),ruleId:slot.rule_id,startsAt:slot.starts_at,
        coverageZoneId:zoneId,address,patients:prepared.patients.map(person=>({
          contactId:person.contactId,quoteId:person.quoteId,
          confirmedTotalCents:person.confirmedTotalCents})),confirmed:true
      });
      setPrepared(null);setNotice('Visita confirmada. Calendar se sincronizará en segundo plano.');
      await load();
    }catch(cause){setError((cause as Error).message);}
  }
  async function assign(visitId:string,staffId:string|null){
    setError('');setNotice('');
    try{
      await api.post(`/v2/home-visits/${visitId}/assign`,{staffId});
      setNotice('Asignación guardada.');await load();
    }catch(cause){setError((cause as Error).message);}
  }
  async function cancelVisit(){
    if(!cancelId)return;
    setError('');setNotice('');
    try{
      await api.post(`/v2/home-visits/${cancelId}/cancel`,{
        confirmed:true,reason:cancelReason});
      setCancelId(null);setCancelReason('');setPrepared(null);
      setNotice('Visita completa cancelada. Cotiza de nuevo antes de reprogramarla.');
      await load();
    }catch(cause){setError((cause as Error).message);}
  }
  return <section className="panel padded stack gap-md">
    <div className="panel-heading"><div><p className="eyebrow">Operación domiciliaria</p>
      <h2>Visitas compartidas y personal</h2></div></div>
    <p>Una visita ocupa una franja. El desplazamiento se divide entre sus pacientes antes de confirmar.</p>
    {canEdit&&<form className="stack gap-md" onSubmit={prepare}>
      <div className="form-grid"><label>Fecha<input type="date" value={date}
        onChange={e=>{setDate(e.target.value);setSlotKey('');setPrepared(null);}} required /></label>
      <label>Franja<select value={slotKey} onChange={e=>{setSlotKey(e.target.value);setPrepared(null);}} required>
        <option value="">Selecciona</option>{slots.map(slot=><option
          key={`${slot.rule_id}|${slot.starts_at}`}
          value={`${slot.rule_id}|${slot.starts_at}`}>
          {formatDate(slot.starts_at)} · {slot.capacity-slot.used} cupo(s)</option>)}</select></label></div>
      <div className="form-grid">{!zones.some(z=>z.municipality.startsWith("Mapa "))&&<label>Zona de cobertura<select value={zoneId}
        onChange={e=>{setZoneId(e.target.value);setPrepared(null);}} required>
        <option value="">Selecciona</option>{zones.map(zone=><option key={zone.id}
          value={zone.id}>{zone.municipality} · {zone.neighborhood}</option>)}</select></label>}
      <label>Dirección y municipio<input value={address} onChange={e=>{setAddress(e.target.value);
        setPrepared(null);}} maxLength={300} required /></label></div>
      {patients.map((patient,index)=><div className="form-grid" key={index}>
        <label>Paciente {index+1}<select value={patient.contactId}
          onChange={e=>updatePatient(index,{contactId:e.target.value})} required>
          <option value="">Selecciona</option>{contacts.map(contact=><option
            key={contact.id} value={contact.id}>{contact.full_name}</option>)}</select></label>
        <label>Exámenes del paciente {index+1}<select multiple
          value={patient.serviceIds} onChange={e=>updatePatient(index,{serviceIds:
            Array.from(e.target.selectedOptions,option=>option.value)})} required
          aria-label={`Exámenes del paciente ${index+1}`}>
          {services.map(service=><option key={service.id}
            value={service.id}>{service.name}</option>)}</select></label>
      </div>)}
      <div className="row gap-sm"><button className="quiet" type="button"
        disabled={patients.length>=10} onClick={()=>{setPrepared(null);setPatients(old=>[
          ...old,{contactId:'',serviceIds:[]}]);}}>Agregar paciente</button>
        {patients.length>2&&<button type="button" className="quiet" onClick={()=>{
          setPrepared(null);setPatients(old=>old.slice(0,-1));}}>Quitar último</button>}</div>
      <button className="secondary" disabled={!slotKey}>Calcular totales por paciente</button>
    </form>}
    {prepared&&<div className="stack gap-sm" role="status">
      <strong>Resumen de la visita · desplazamiento {formatMoney(prepared.travelFeeCents)}</strong>
      {prepared.patients.map(person=><p key={person.contactId}>
        {contacts.find(contact=>contact.id===person.contactId)?.full_name}:
        {' '}{formatMoney(person.serviceTotalCents)} en exámenes +
        {' '}{formatMoney(person.travelShareCents)} de desplazamiento =
        {' '}{formatMoney(person.confirmedTotalCents)}</p>)}
      <p>Estos importes vencen en {prepared.expiresInMinutes} minutos.</p>
      <button className="primary" type="button" onClick={()=>void confirm()}>
        Confirmar visita y totales</button>
    </div>}
    <div className="table-wrap"><table><thead><tr><th>Franja</th><th>Dirección</th>
      <th>Pacientes</th><th>Personal</th><th>Acción</th></tr></thead><tbody>
      {visits.map(visit=><tr key={visit.id}><td>{formatDate(visit.starts_at)}</td>
        <td>{visit.address}</td><td>{visit.patient_count}</td><td>
        {canEdit?<select value={visit.assigned_to||''}
          onChange={e=>void assign(visit.id,e.target.value||null)}
          aria-label={`Auxiliar para visita ${formatDate(visit.starts_at)}`}>
          <option value="">Sin asignar</option>{staff.map(person=><option
            key={person.id} value={person.id}>{person.display_name}</option>)}</select>
          :visit.assigned_name||'Sin asignar'}</td><td>
          {canEdit&&visit.status==='confirmed'&&<button type="button"
            className="text-button danger" onClick={()=>setCancelId(visit.id)}>
            Cancelar visita</button>}</td></tr>)}
      </tbody></table></div>
    {cancelId&&<div className="stack gap-sm">
      <strong>Cancelar toda la visita</strong>
      <p>Se cancelarán las citas de todos los pacientes de esta visita. Para cambiar el grupo,
        crea una nueva cotización con los importes recalculados.</p>
      <label>Motivo<input value={cancelReason} maxLength={300}
        onChange={e=>setCancelReason(e.target.value)} required /></label>
      <div className="row gap-sm"><button type="button" className="primary"
        disabled={!cancelReason.trim()} onClick={()=>void cancelVisit()}>
        Confirmar cancelación</button>
        <button type="button" className="quiet" onClick={()=>setCancelId(null)}>
          Conservar visita</button></div>
    </div>}
    {notice&&<p className="success" role="status">{notice}</p>}
    {error&&<p className="error" role="alert">{error}</p>}
  </section>;
}
