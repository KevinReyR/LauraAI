import { useEffect, useState, type FormEvent } from 'react';
import { CalendarBlank } from '@phosphor-icons/react';
import type { Api, Role } from '../api';

type Contact = {id:string;full_name:string;phone_e164:string};
type Service = {id:string;name:string;duration_minutes:number};
type Location = {id:string;name:string};
type Rule = {id:string;kind:'sede'|'domicilio';weekday:number;start_time:string;end_time:string;slot_minutes:number;capacity:number;location_id:string|null};
type Slot = {rule_id:string;starts_at:string;capacity:number;used:number;location_id:string|null};
type Appointment = {id:string;full_name:string;service_id:string|null;service_name:string|null;location_name:string|null;kind:string;starts_at:string;status:string;sync_state:string};

const weekdays = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
const showDate = (value:string) => new Date(value).toLocaleString('es-CO',{timeZone:'America/Bogota',dateStyle:'medium',timeStyle:'short'});

export default function Agenda({api,role}:{api:Api;role:Role}) {
  const [appointments,setAppointments] = useState<Appointment[]>([]);
  const [contacts,setContacts] = useState<Contact[]>([]);
  const [services,setServices] = useState<Service[]>([]);
  const [locations,setLocations] = useState<Location[]>([]);
  const [rules,setRules] = useState<Rule[]>([]);
  const [slots,setSlots] = useState<Slot[]>([]);
  const [kind,setKind] = useState<'sede'|'domicilio'>('sede');
  const [date,setDate] = useState(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
  const [locationId,setLocationId] = useState('');
  const [serviceId,setServiceId] = useState('');
  const [contactId,setContactId] = useState('');
  const [slotId,setSlotId] = useState('');
  const [address,setAddress] = useState('');
  const [rescheduleId,setRescheduleId] = useState<string|null>(null);
  const [ruleWeekday,setRuleWeekday] = useState('1');
  const [ruleStart,setRuleStart] = useState('08:00');
  const [ruleEnd,setRuleEnd] = useState('17:00');
  const [ruleLength,setRuleLength] = useState('30');
  const [ruleCapacity,setRuleCapacity] = useState('1');
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const canEdit = role==='administracion'||role==='recepcion';

  async function load() {
    const [a,c,s,l,r] = await Promise.all([
      api.get<{items:Appointment[]}>('/appointments'),
      api.get<{items:Contact[]}>('/contacts'),
      api.get<{items:Service[]}>('/services'),
      api.get<{items:Location[]}>('/locations'),
      canEdit ? api.get<{items:Rule[]}>('/availability-rules') : Promise.resolve({items:[] as Rule[]})
    ]);
    setAppointments(a.items);setContacts(c.items);setServices(s.items);setLocations(l.items);setRules(r.items);
  }
  useEffect(()=>{void load().catch(cause=>setError((cause as Error).message));},[api]);
  useEffect(()=>{
    if (!canEdit) return;
    const params = new URLSearchParams({kind,date});
    if (kind==='sede' && locationId) params.set('locationId',locationId);
    if (serviceId) params.set('serviceId',serviceId);
    void api.get<{items:Slot[]}>(`/availability?${params}`).then(result=>setSlots(result.items)).catch(cause=>setError((cause as Error).message));
  },[api,kind,date,locationId,serviceId,rules.length,appointments.length]);

  async function saveRule(event:FormEvent) {
    event.preventDefault();setError('');setNotice('');
    try {
      await api.post('/availability-rules',{
        kind,locationId:kind==='sede'?locationId:null,serviceId:serviceId||null,
        weekday:Number(ruleWeekday),startTime:ruleStart,endTime:ruleEnd,
        slotMinutes:Number(ruleLength),capacity:Number(ruleCapacity)
      });
      await load();setNotice('Cupos guardados.');
    } catch(cause) {setError((cause as Error).message);}
  }

  async function book(event:FormEvent) {
    event.preventDefault();setError('');setNotice('');
    const slot = slots.find(item=>`${item.rule_id}|${item.starts_at}`===slotId);
    if (!slot) {setError('Selecciona un horario disponible');return;}
    try {
      if (rescheduleId) {
        await api.post(`/appointments/${rescheduleId}/reschedule`,{ruleId:slot.rule_id,startsAt:slot.starts_at});
        setNotice('Cita reprogramada. La sincronización con Calendar está en proceso.');
        setRescheduleId(null);
      } else {
        await api.post('/appointments',{contactId,serviceId:serviceId||null,ruleId:slot.rule_id,startsAt:slot.starts_at,address:kind==='domicilio'?address:null});
        setNotice('Cita confirmada. La sincronización con Calendar está en proceso.');
      }
      setSlotId('');await load();
    } catch(cause) {setError((cause as Error).message);}
  }

  async function cancel(id:string) {
    setError('');setNotice('');
    try {await api.post(`/appointments/${id}/cancel`,{});await load();setNotice('Cita cancelada.');}
    catch(cause) {setError((cause as Error).message);}
  }

  return <div className="stack gap-lg">
    <div className="intro-row"><p>La agenda del sistema define los cupos. Google Calendar refleja los cambios y muestra el estado de sincronización.</p><span className="subtle-badge">Zona horaria: Bogotá</span></div>
    <section className="panel padded">
      <div className="panel-heading"><div><p className="eyebrow">Próximas</p><h2>Citas y domicilios</h2></div><span className="count">{appointments.filter(a=>a.status==='confirmed').length}</span></div>
      {!appointments.length?<div className="agenda-empty"><CalendarBlankIcon /><strong>Aún no hay citas registradas</strong><p>Cuando confirmes una cita o domicilio, aparecerá aquí con el estado de sincronización.</p></div>:<div className="table-wrap"><table><thead><tr><th>Paciente</th><th>Servicio</th><th>Tipo</th><th>Horario</th><th>Calendar</th><th></th></tr></thead><tbody>
        {appointments.map(item=><tr key={item.id} className={item.status==='cancelled'?'dimmed':''}><td><strong>{item.full_name}</strong></td><td>{item.service_name||'Sin especificar'}</td><td>{item.kind==='sede'?item.location_name||'Sede':'Domicilio'}</td><td>{showDate(item.starts_at)}<small>{item.status==='cancelled'?'Cancelada':'Confirmada'}</small></td><td><span className={`tiny-status ${item.sync_state==='synced'?'ok':'pending'}`}>{item.sync_state}</span></td><td>{canEdit&&item.status==='confirmed'&&<div className="row gap-sm"><button className="text-button" onClick={()=>{setRescheduleId(item.id);setKind(item.kind as 'sede'|'domicilio');setServiceId(item.service_id||'');window.scrollTo({top:0,behavior:'smooth'})}}>Mover</button><button className="text-button danger" onClick={()=>cancel(item.id)}>Cancelar</button></div>}</td></tr>)}
      </tbody></table></div>}
    </section>
    {canEdit && <div className="two-column agenda-forms">
      <section className="panel padded">
        <div className="panel-heading"><div><p className="eyebrow">Operación</p><h2>{rescheduleId?'Reprogramar cita':'Reservar horario'}</h2></div></div>
        <form className="stack gap-md" onSubmit={book}>
          {!rescheduleId&&<label>Contacto<select value={contactId} onChange={e=>setContactId(e.target.value)} required><option value="">Selecciona</option>{contacts.map(c=><option key={c.id} value={c.id}>{c.full_name} · {c.phone_e164}</option>)}</select></label>}
          <div className="form-grid"><label>Tipo<select value={kind} onChange={e=>{setKind(e.target.value as 'sede'|'domicilio');setSlotId('')}}><option value="sede">En sede</option><option value="domicilio">Domicilio</option></select></label><label>Fecha<input type="date" value={date} onChange={e=>{setDate(e.target.value);setSlotId('')}} required /></label></div>
          <div className="form-grid"><label>Servicio<select value={serviceId} onChange={e=>setServiceId(e.target.value)}><option value="">General</option>{services.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>{kind==='sede'&&<label>Sede<select value={locationId} onChange={e=>setLocationId(e.target.value)} required><option value="">Selecciona</option>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}</div>
          {kind==='domicilio'&&!rescheduleId&&<label>Dirección del domicilio<input value={address} onChange={e=>setAddress(e.target.value)} required /></label>}
          <label>Horarios disponibles<select value={slotId} onChange={e=>setSlotId(e.target.value)} required><option value="">Selecciona un cupo</option>{slots.map(slot=><option key={`${slot.rule_id}|${slot.starts_at}`} value={`${slot.rule_id}|${slot.starts_at}`}>{showDate(slot.starts_at)} · {slot.capacity-slot.used} cupo(s)</option>)}</select></label>
          <div className="row gap-sm"><button className="primary" disabled={!slotId}>{rescheduleId?'Guardar nuevo horario':'Confirmar cita'}</button>{rescheduleId&&<button type="button" className="quiet" onClick={()=>setRescheduleId(null)}>Salir</button>}</div>
        </form>
      </section>
      <section className="panel padded">
        <div className="panel-heading"><div><p className="eyebrow">Configuración</p><h2>Horarios y cupos</h2></div></div>
        <form className="stack gap-md" onSubmit={saveRule}>
          <div className="form-grid"><label>Día<select value={ruleWeekday} onChange={e=>setRuleWeekday(e.target.value)}>{weekdays.map((day,index)=><option key={day} value={index}>{day}</option>)}</select></label><label>Cupos simultáneos<input type="number" min="1" max="100" value={ruleCapacity} onChange={e=>setRuleCapacity(e.target.value)} /></label></div>
          <div className="form-grid"><label>Inicio<input type="time" value={ruleStart} onChange={e=>setRuleStart(e.target.value)} /></label><label>Fin<input type="time" value={ruleEnd} onChange={e=>setRuleEnd(e.target.value)} /></label></div>
          <label>Minutos por cupo<input type="number" min="10" max="240" value={ruleLength} onChange={e=>setRuleLength(e.target.value)} /></label>
          <button className="secondary">Agregar regla para {kind==='sede'?'la sede':'domicilios'}</button>
        </form>
        <div className="rule-list">{rules.map(rule=><div key={rule.id} className="rule-row"><strong>{rule.kind==='sede'?'Sede':'Domicilio'} · {weekdays[rule.weekday]}</strong><span>{rule.start_time.slice(0,5)}–{rule.end_time.slice(0,5)} · {rule.capacity} cupo(s)</span></div>)}</div>
      </section>
    </div>}
    {notice&&<p className="success" role="status">{notice}</p>}
    {error&&<p className="error" role="alert">{error}</p>}
  </div>;
}

function CalendarBlankIcon() { return <span className="agenda-empty-icon" aria-hidden="true"><CalendarBlank size={21} weight="duotone" /></span>; }

