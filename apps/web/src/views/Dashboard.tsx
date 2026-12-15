import { useEffect, useState } from 'react';
import { CalendarBlank, CalendarCheck, ChartLineUp, ChatCircleDots, Clock,
  Robot, Stethoscope, TrendUp, UserCircle, Users } from '@phosphor-icons/react';
import type { Api } from '../api';

type DashboardData = {
  period: { days: number; from: string; until: string; timeZone: string };
  metrics: { conversations: number; newPatients: number; appointments: number;
    conversionPercent: number | null; activeBot: number; activeHuman: number;
    medianResponseSeconds: number | null; pendingSync: number };
  daily: Array<{ date: string; count: number }>;
  upcoming: Array<{ id: string; full_name: string; service_name: string | null;
    kind: 'sede' | 'domicilio'; starts_at: string }>;
  topExams: Array<{ serviceId: string; name: string; count: number }>;
};

const number = new Intl.NumberFormat('es-CO');
const dateLabel = (value: string) => new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota', day: 'numeric', month: 'short'
}).format(new Date(`${value}T12:00:00Z`));
const appointmentDate = (value: string) => new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota', weekday: 'short', day: 'numeric', month: 'short',
  hour: 'numeric', minute: '2-digit', hour12: true
}).format(new Date(value));
const duration = (seconds: number | null) => seconds === null ? '—'
  : seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;

function ConversationChart({ items }: { items: DashboardData['daily'] }) {
  const width = 640, height = 210, left = 34, top = 16, bottom = 32;
  const plotWidth = width - left - 10, plotHeight = height - top - bottom;
  const max = Math.max(1, ...items.map(item => item.count));
  const points = items.map((item, index) => ({
    x: left + (items.length === 1 ? 0 : index * plotWidth / (items.length - 1)),
    y: top + plotHeight - item.count / max * plotHeight
  }));
  const line = points.map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join(' ');
  const area = `${line} L${points.at(-1)?.x ?? left},${top + plotHeight} L${left},${top + plotHeight} Z`;
  const labelStep = items.length > 7 ? 7 : 1;
  return <div className="dash-chart-wrap">
    <svg className="dash-line-chart" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`Conversaciones por día: ${items.map(item => `${dateLabel(item.date)}, ${item.count}`).join('; ')}`}>
      <defs><linearGradient id="dash-area" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#16b996" stopOpacity=".28" />
        <stop offset="1" stopColor="#16b996" stopOpacity=".015" />
      </linearGradient></defs>
      {[0, .5, 1].map(fraction => {
        const y = top + plotHeight * (1 - fraction);
        return <g key={fraction}><line x1={left} x2={width - 10} y1={y} y2={y}
          stroke="#e5edf3" /><text x={left - 8} y={y + 4} textAnchor="end"
          className="dash-axis-label">{number.format(Math.round(max * fraction))}</text></g>;
      })}
      {items.some(item => item.count > 0) && <>
        <path d={area} fill="url(#dash-area)" />
        <path d={line} fill="none" stroke="#0ba987" strokeWidth="3"
          strokeLinecap="round" strokeLinejoin="round" />
        {points.filter((_, index) => items.length <= 7 || index % 7 === 0 || index === items.length - 1)
          .map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="4"
            fill="#fff" stroke="#0ba987" strokeWidth="2.5" />)}
      </>}
      {items.map((item, index) => (index % labelStep === 0 || index === items.length - 1)
        && <text key={item.date} x={points[index]!.x} y={height - 7}
          textAnchor={index === 0 ? 'start' : index === items.length - 1 ? 'end' : 'middle'}
          className="dash-axis-label">{dateLabel(item.date)}</text>)}
    </svg>
    {!items.some(item => item.count > 0) && <p className="dash-chart-empty">Aún no hay conversaciones en este período.</p>}
  </div>;
}

export default function Dashboard({ api }: { api: Api }) {
  const [days, setDays] = useState<7 | 30>(7);
  const [reloadKey, setReloadKey] = useState(0);
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [allUpcoming, setAllUpcoming] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    void api.get<DashboardData>(`/dashboard?days=${days}`).then(result => {
      if (!cancelled) { setData(result); setLoading(false); }
    }).catch(cause => { if (!cancelled) { setError((cause as Error).message); setLoading(false); } });
    return () => { cancelled = true; };
  }, [api, days, reloadKey]);

  const metrics = data?.metrics;
  const activeTotal = (metrics?.activeBot ?? 0) + (metrics?.activeHuman ?? 0);
  const botPercent = activeTotal ? Math.round(100 * (metrics?.activeBot ?? 0) / activeTotal) : null;
  const humanPercent = botPercent === null ? null : 100 - botPercent;
  const percent = (value: number | null | undefined) => value == null ? '—' : `${number.format(value)} %`;
  const cards = [
    { label: 'Conversaciones', value: metrics ? number.format(metrics.conversations) : '—', icon: ChatCircleDots, color: 'blue', hint: 'Con mensajes recibidos' },
    { label: 'Pacientes nuevos', value: metrics ? number.format(metrics.newPatients) : '—', icon: Users, color: 'mint', hint: 'Contactos registrados' },
    { label: 'Citas agendadas', value: metrics ? number.format(metrics.appointments) : '—', icon: CalendarBlank, color: 'blue', hint: 'Citas confirmadas' },
    { label: 'Tasa de conversión', value: percent(metrics?.conversionPercent), icon: TrendUp, color: 'mint', hint: 'Pacientes que escribieron y reservaron' },
    { label: 'Atención automatizada', value: percent(botPercent), icon: Robot, color: 'mint', hint: 'Conversaciones abiertas del período' },
    { label: 'Atención humana', value: percent(humanPercent), icon: UserCircle, color: 'blue', hint: 'Conversaciones abiertas del período' },
    { label: 'Tiempo de respuesta', value: duration(metrics?.medianResponseSeconds ?? null), icon: Clock, color: 'mint', hint: 'Mediana hasta la primera respuesta' },
    { label: 'Citas por sincronizar', value: metrics ? number.format(metrics.pendingSync) : '—', icon: CalendarCheck, color: 'blue', hint: 'Confirmadas, pendientes de Calendar' }
  ] as const;

  return <section className="dashboard" aria-label="Resumen de operación">
    <div className="dash-intro">
      <div className="dash-intro-title"><span className="dash-heart" aria-hidden="true"><ChartLineUp size={28} weight="duotone" /></span>
        <div><h2>Dashboard</h2><p>Gestión del asistente virtual y CRM del laboratorio clínico</p></div></div>
      <div className="dash-period" role="group" aria-label="Período del tablero">
        <button className={days === 7 ? 'active' : ''} aria-pressed={days === 7} onClick={() => setDays(7)}>7 días</button>
        <button className={days === 30 ? 'active' : ''} aria-pressed={days === 30} onClick={() => setDays(30)}>30 días</button>
      </div>
    </div>
    {error && <div className="error" role="alert">No se pudo cargar el tablero: {error}
      <button className="text-button" onClick={() => setReloadKey(value => value + 1)}>Reintentar</button></div>}
    {loading && <p className="dash-loading" role="status">Cargando indicadores…</p>}
    {!loading && data && <>
      <p className="dash-period-caption">Del {dateLabel(data.period.from)} al {dateLabel(data.period.until)} · Hora de Bogotá</p>
      <div className="dash-metrics">{cards.map(card => {
        const Icon = card.icon;
        return <article className={`dash-metric ${card.color}`} key={card.label}>
          <span className="dash-metric-icon" aria-hidden="true"><Icon size={30} weight="duotone" /></span>
          <div><p>{card.label}</p><strong>{card.value}</strong><small>{card.hint}</small></div>
        </article>;
      })}</div>
      <div className="dash-grid">
        <section className="dash-panel"><div className="dash-panel-heading"><ChatCircleDots size={23} weight="duotone" /><h3>Conversaciones por día</h3></div>
          <ConversationChart items={data.daily} /></section>
        <section className="dash-panel"><div className="dash-panel-heading"><ChartLineUp size={23} weight="duotone" /><h3>Atención IA vs. humana</h3></div>
          {activeTotal ? <div className="dash-mode-body">
            <div className="dash-donut" role="img" aria-label={`${metrics?.activeBot} conversaciones en atención automática y ${metrics?.activeHuman} en atención humana`}
              style={{ '--bot-share': `${botPercent}%` } as React.CSSProperties}>
              <div><strong>{number.format(activeTotal)}</strong><span>En curso</span></div>
            </div>
            <div className="dash-legend"><p><span className="dash-legend-dot bot" /> <strong>IA ({botPercent} %)</strong><small>{number.format(metrics!.activeBot)} conversaciones</small></p>
              <p><span className="dash-legend-dot human" /> <strong>Humanos ({humanPercent} %)</strong><small>{number.format(metrics!.activeHuman)} conversaciones</small></p></div>
          </div> : <p className="dash-empty">No hay conversaciones abiertas con actividad en este período.</p>}
        </section>
        <section className="dash-panel"><div className="dash-panel-heading"><CalendarBlank size={23} weight="duotone" /><h3>Próximas citas</h3>
          {data.upcoming.length > 5 && <button className="dash-see-all" onClick={() => setAllUpcoming(!allUpcoming)}>{allUpcoming ? 'Ver menos' : 'Ver todas'}</button>}</div>
          {data.upcoming.length ? <div className="dash-table-wrap"><table className="dash-table"><thead><tr><th>Paciente</th><th>Servicio / examen</th><th>Fecha y hora</th><th>Modalidad</th></tr></thead>
            <tbody>{data.upcoming.slice(0, allUpcoming ? 20 : 5).map(item => <tr key={item.id}><td>{item.full_name}</td><td>{item.service_name || 'Servicio sin nombre'}</td>
              <td>{appointmentDate(item.starts_at)}</td><td><span className="dash-kind">{item.kind === 'sede' ? 'Sede' : 'Domicilio'}</span></td></tr>)}</tbody></table></div>
            : <p className="dash-empty">No hay citas futuras confirmadas.</p>}
        </section>
        <section className="dash-panel"><div className="dash-panel-heading"><Stethoscope size={23} weight="duotone" /><h3>Exámenes más consultados</h3></div>
          {data.topExams.length ? <div className="dash-exams">{data.topExams.map(item => {
            const max = data.topExams[0]!.count;
            return <div className="dash-exam" key={item.serviceId}><span title={item.name}>{item.name}</span>
              <div className="dash-bar-track"><span style={{ width: `${100 * item.count / max}%` }} /></div>
              <strong>{number.format(item.count)}</strong></div>;
          })}</div> : <p className="dash-empty">Aún no hay exámenes consultados en este período.</p>}
        </section>
      </div>
    </>}
  </section>;
}
