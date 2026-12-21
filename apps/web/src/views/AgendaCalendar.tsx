import { useEffect, useMemo, useState } from 'react';
import { CalendarBlank, CaretLeft, CaretRight, MapPin, Users, X } from '@phosphor-icons/react';
import type { Api, Role } from '../api';

type CalendarEvent = {
  id: string; event_type: 'appointment' | 'home_visit'; kind: 'sede' | 'domicilio';
  starts_at: string; ends_at: string; status: 'confirmed' | 'cancelled';
  blocked:boolean; sync_state: 'pending' | 'synced' | 'failed'; full_name?: string;
  service_name?: string | null; location_name?: string | null; address?: string;
  patient_count?: number; patient_names?: string[]; assigned_to?: string | null;
  assigned_name?: string | null;
};
type Staff = { id: string; display_name: string };
type Mode = 'week' | 'month' | 'day';
const dateKey = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (date: Date, count: number) => new Date(date.getTime() + count * 86400000);
const parseDay = (value: string) => new Date(`${value}T12:00:00Z`);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const localDay = (value: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
const format = (value: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', ...options }).format(new Date(value));
const titleDay = (value: string) => new Intl.DateTimeFormat('es-CO', {
  timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short'
}).format(parseDay(value));

function range(anchor: string, mode: Mode) {
  const point = parseDay(anchor);
  if (mode === 'day') return { from: anchor, to: dateKey(addDays(point, 1)) };
  const first = mode === 'month'
    ? new Date(Date.UTC(point.getUTCFullYear(), point.getUTCMonth(), 1, 12)) : point;
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const start = addDays(first, -mondayOffset);
  return { from: dateKey(start), to: dateKey(addDays(start, mode === 'week' ? 7 : 42)) };
}
function dateList(from: string, to: string) {
  const result: string[] = [];
  for (let point = parseDay(from); dateKey(point) < to; point = addDays(point, 1)) result.push(dateKey(point));
  return result;
}
function eventLabel(item: CalendarEvent) {
  return item.event_type === 'home_visit'
    ? `Visita · ${item.patient_count ?? 0} pacientes`
    : item.full_name ?? 'Paciente';
}

export default function AgendaCalendar({ api, role, onReschedule, onExams, canChangeExams, onCancel,
  onChanged }: { api: Api; role: Role; onReschedule: (id: string) => void;
  onExams: (id: string) => void; canChangeExams: (id: string) => boolean;
  onCancel: (id: string) => Promise<void>;
  onChanged: () => Promise<void> }) {
  const [mode, setMode] = useState<Mode>('week');
  const [anchor, setAnchor] = useState(today);
  const [kind, setKind] = useState<'all' | 'sede' | 'domicilio'>('all');
  const [cancelled, setCancelled] = useState(false);
  const [items, setItems] = useState<CalendarEvent[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [cancelReason, setCancelReason] = useState('');
  const [confirmVisit, setConfirmVisit] = useState(false);
  const [confirmAppointment, setConfirmAppointment] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const canEdit = role === 'administracion' || role === 'recepcion';
  const dates = useMemo(() => range(anchor, mode), [anchor, mode]);
  const cells = useMemo(() => dateList(dates.from, dates.to), [dates]);
  const selected = items.find(item => `${item.event_type}:${item.id}` === selectedId);
  const byDate = useMemo(() => {
    const groups = new Map<string, CalendarEvent[]>();
    for (const item of items) {
      const key = localDay(item.starts_at);
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    return groups;
  }, [items]);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ ...dates, kind, includeCancelled: String(cancelled) });
    void api.get<{ items: CalendarEvent[] }>(`/agenda/calendar?${params}`).then(result => {
      if (active) setItems(result.items);
    }).catch(cause => { if (active) setError((cause as Error).message); });
    return () => { active = false; };
  }, [api, dates, kind, cancelled, revision]);
  useEffect(() => {
    if (!canEdit) return;
    void api.get<{ items: Staff[] }>('/v2/home-visits/staff')
      .then(result => setStaff(result.items)).catch(() => {});
  }, [api, canEdit]);
  useEffect(() => {
    if (selectedId && !items.some(item => `${item.event_type}:${item.id}` === selectedId))
      setSelectedId(null);
  }, [items, selectedId]);

  function move(direction: number) {
    const point = parseDay(anchor);
    if (mode === 'month') setAnchor(dateKey(new Date(Date.UTC(point.getUTCFullYear(),
      point.getUTCMonth() + direction, Math.min(point.getUTCDate(), 28), 12))));
    else setAnchor(dateKey(addDays(point, direction * (mode === 'week' ? 7 : 1))));
  }
  async function assign(staffId: string) {
    if (!selected || selected.event_type !== 'home_visit') return;
    setBusy(true); setError('');
    try {
      await api.post(`/v2/home-visits/${selected.id}/assign`, { staffId: staffId || null });
      setRevision(value => value + 1); await onChanged();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function cancelVisit() {
    if (!selected || selected.event_type !== 'home_visit' || !cancelReason.trim()) return;
    setBusy(true); setError('');
    try {
      await api.post(`/v2/home-visits/${selected.id}/cancel`, {
        confirmed: true, reason: cancelReason.trim()
      });
      setConfirmVisit(false); setSelectedId(null); setCancelReason('');
      setRevision(value => value + 1); await onChanged();
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function cancelAppointment() {
    if (!selected || selected.event_type !== 'appointment') return;
    setBusy(true); setError('');
    try {
      await onCancel(selected.id); setSelectedId(null); setRevision(value => value + 1);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  const heading = mode === 'month' ? new Intl.DateTimeFormat('es-CO', {
    timeZone: 'UTC', month: 'long', year: 'numeric' }).format(parseDay(anchor))
    : mode === 'day' ? titleDay(anchor) : `${titleDay(dates.from)} – ${titleDay(dateKey(addDays(parseDay(dates.to), -1)))}`;
  return <section className="panel padded agenda-calendar" aria-label="Calendario de citas">
    <div className="calendar-heading"><div><p className="eyebrow">Agenda operativa</p><h2>Citas y domicilios</h2>
      <p>Estado de la cita y sincronización con Google Calendar.</p></div>
      <div className="calendar-view-switch" role="group" aria-label="Vista del calendario">
        {(['day','week','month'] as Mode[]).map(value => <button key={value} type="button"
          className={mode === value ? 'active' : ''} aria-pressed={mode === value}
          onClick={() => setMode(value)}>{value === 'day' ? 'Día' : value === 'week' ? 'Semana' : 'Mes'}</button>)}
      </div></div>
    <div className="calendar-toolbar"><div className="calendar-navigation">
      <button type="button" aria-label="Período anterior" onClick={() => move(-1)}><CaretLeft size={17}/></button>
      <strong>{heading}</strong>
      <button type="button" aria-label="Período siguiente" onClick={() => move(1)}><CaretRight size={17}/></button>
      <button type="button" className="calendar-today" onClick={() => setAnchor(today())}>Hoy</button>
    </div><div className="calendar-filters"><label>Modalidad<select value={kind}
      onChange={event => setKind(event.target.value as typeof kind)}><option value="all">Todas</option>
      <option value="sede">Sede</option><option value="domicilio">Domicilio</option></select></label>
      <label className="calendar-checkbox"><input type="checkbox" checked={cancelled}
        onChange={event => setCancelled(event.target.checked)}/> Ver canceladas</label></div></div>
    <div className={`calendar-grid ${mode}`}>
      {mode !== 'day' && ['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'].map(label =>
        <span className="calendar-weekday" key={label}>{label}</span>)}
      {cells.map(date => <div key={date} className={`calendar-cell ${date === today() ? 'is-today' : ''}
        ${mode === 'month' && date.slice(0,7) !== anchor.slice(0,7) ? 'outside-month' : ''}`}>
        <div className="calendar-date"><span>{mode === 'day' ? titleDay(date) : Number(date.slice(-2))}</span>
          <small>{(byDate.get(date) ?? []).length} {(byDate.get(date) ?? []).length === 1 ? 'evento' : 'eventos'}</small></div>
        <div className="calendar-events">{(byDate.get(date) ?? []).map(item =>
          <button type="button" key={`${item.event_type}:${item.id}`}
            className={`calendar-event ${item.kind} ${item.status} ${item.sync_state}`}
            onClick={() => {setSelectedId(`${item.event_type}:${item.id}`);
              setConfirmAppointment(false);setConfirmVisit(false);setCancelReason('');}}>
            <time>{format(item.starts_at, { hour: 'numeric', minute: '2-digit', hour12: true })}</time>
            <strong>{eventLabel(item)}</strong>
            {mode !== 'month' && <small>{item.event_type === 'appointment'
              ? item.service_name || 'Servicio general' : 'Domicilio compartido'}</small>}
          </button>)}</div></div>)}
    </div>
    {!items.length && <div className="calendar-empty"><CalendarBlank size={28}/>
      <strong>No hay citas en este período</strong><p>Prueba otra fecha o modalidad.</p></div>}
    {error && <p className="error" role="alert">{error}</p>}
    {selected && <div className="calendar-drawer-backdrop" onClick={() => setSelectedId(null)}>
      <aside className="calendar-drawer" aria-label="Detalle del evento" onClick={event => event.stopPropagation()}>
        <button className="calendar-drawer-close" type="button" aria-label="Cerrar detalle"
          onClick={() => setSelectedId(null)}><X size={20}/></button>
        <span className={`calendar-state ${selected.status}`}>{selected.status === 'confirmed' ? 'Confirmada' : 'Cancelada'}</span>
        <h2>{eventLabel(selected)}</h2>
        <p className="calendar-drawer-time">{format(selected.starts_at, { dateStyle: 'full', timeStyle: 'short' })}</p>
        <dl className="calendar-facts"><div><dt>Modalidad</dt><dd>{selected.kind === 'sede' ? 'En sede' : 'Domicilio'}</dd></div>
          {selected.blocked&&selected.status==='confirmed'&&<div><dt>WhatsApp</dt><dd>{selected.event_type==='appointment'?'Recordatorios bloqueados por autorización':'Hay pacientes sin autorización vigente'}</dd></div>}
          <div><dt>Google Calendar</dt><dd>{selected.sync_state === 'synced' ? 'Sincronizada'
            : selected.sync_state === 'failed' ? 'Error de sincronización' : 'Por sincronizar'}</dd></div>
          {selected.event_type === 'appointment' && <><div><dt>Paciente</dt><dd>{selected.full_name}</dd></div>
            <div><dt>Servicio</dt><dd>{selected.service_name || 'General'}</dd></div>
            {selected.location_name && <div><dt>Sede</dt><dd>{selected.location_name}</dd></div>}</>}
          {selected.event_type === 'home_visit' && <><div><dt>Pacientes</dt><dd><Users size={16}/>
            {selected.patient_names?.join(', ') || selected.patient_count}</dd></div>
            <div><dt>Dirección</dt><dd><MapPin size={16}/>{selected.address}</dd></div>
            <div><dt>Auxiliar asignado</dt><dd>{selected.assigned_name || 'Sin asignar'}</dd></div></>}
        </dl>
        {canEdit && selected.status === 'confirmed' && selected.event_type === 'appointment' &&
          <div className="calendar-drawer-actions"><button type="button" className="primary"
            onClick={() => { onReschedule(selected.id); setSelectedId(null); }}>Reprogramar</button>
            {canChangeExams(selected.id) && <button type="button" className="secondary" onClick={() => {
              onExams(selected.id); setSelectedId(null); }}>Cambiar exámenes</button>}
            {!confirmAppointment ? <button type="button" className="quiet danger"
              onClick={() => setConfirmAppointment(true)}>Cancelar cita</button> : <div className="stack gap-sm">
              <p>Esta cita se cancelará y se actualizará Google Calendar.</p>
              <button type="button" className="primary" disabled={busy}
                onClick={() => void cancelAppointment()}>Confirmar cancelación</button>
              <button type="button" className="quiet" onClick={() => setConfirmAppointment(false)}>
                Conservar cita</button></div>}</div>}
        {canEdit && selected.status === 'confirmed' && selected.event_type === 'home_visit' &&
          <div className="calendar-drawer-actions"><label>Asignar auxiliar<select disabled={busy}
            value={selected.assigned_to || ''} onChange={event => void assign(event.target.value)}>
            <option value="">Sin asignar</option>{staff.map(person => <option key={person.id}
              value={person.id}>{person.display_name}</option>)}</select></label>
            {!confirmVisit ? <button type="button" className="quiet danger"
              onClick={() => setConfirmVisit(true)}>Cancelar visita</button> : <div className="stack gap-sm">
              <p>Se cancelarán todas las citas de esta visita.</p><label>Motivo<input value={cancelReason}
                onChange={event => setCancelReason(event.target.value)} maxLength={300}/></label>
              <button type="button" className="primary" disabled={busy || !cancelReason.trim()}
                onClick={() => void cancelVisit()}>Confirmar cancelación</button>
              <button type="button" className="quiet" onClick={() => setConfirmVisit(false)}>Conservar visita</button>
            </div>}</div>}
      </aside></div>}
  </section>;
}
