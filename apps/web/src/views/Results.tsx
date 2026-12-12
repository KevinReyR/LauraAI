import { useEffect, useState, type FormEvent } from 'react';
import type { Api } from '../api';

type Contact = {id:string;full_name:string;phone_e164:string;email:string|null;
  consent_form_date:string|null;identity_verified_at:string|null;consent_verified_at:string|null};
type ResultFile = {id:string;original_name:string;bytes:number;created_at:string};
type Notice = {id:string;contact_id:string;full_name:string;phone_e164:string;state:string;file_count:number;created_at:string};

export default function Results({api}:{api:Api}) {
  const [contacts,setContacts] = useState<Contact[]>([]);
  const [contactId,setContactId] = useState('');
  const [files,setFiles] = useState<ResultFile[]>([]);
  const [notices,setNotices] = useState<Notice[]>([]);
  const [chosen,setChosen] = useState<string[]>([]);
  const [file,setFile] = useState<File|null>(null);
  const [protectedConfirmed,setProtectedConfirmed] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const contact=contacts.find(item=>item.id===contactId);
  const v2ResultsEnabled=import.meta.env.VITE_SAINSA_V2_RESULTS_ENABLED==='true';

  async function load() {
    const [c,n] = await Promise.all([
      api.get<{items:Contact[]}>('/contacts'),api.get<{items:Notice[]}>('/results/notices')
    ]);
    setContacts(c.items);setNotices(n.items);
  }
  async function loadFiles(id:string) {
    if(!id){setFiles([]);return;}
    const result=await api.get<{items:ResultFile[]}>(`/results/files?contactId=${id}`);
    setFiles(result.items);
  }
  useEffect(()=>{void load().catch(cause=>setError((cause as Error).message));},[api]);
  useEffect(()=>{void loadFiles(contactId).catch(cause=>setError((cause as Error).message));setChosen([]);},[api,contactId]);

  async function upload(event:FormEvent) {
    event.preventDefault();if(!file||!contactId)return;
    setBusy(true);setError('');setNotice('');
    try {
      await api.upload(`/results/files?contactId=${contactId}&protectedConfirmed=${protectedConfirmed}`,file);
      setFile(null);setProtectedConfirmed(false);
      const input=document.getElementById('result-file') as HTMLInputElement|null;
      if(input)input.value='';
      await loadFiles(contactId);setNotice('PDF cargado. Selecciónalo para preparar un aviso.');
    } catch(cause){setError((cause as Error).message);}
    finally{setBusy(false);}
  }

  async function openFile(id:string) {
    setError('');
    try {
      const blob=await api.file(`/results/files/${id}/open`);
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),60000);
    } catch(cause){setError((cause as Error).message);}
  }

  async function createNotice() {
    setBusy(true);setError('');setNotice('');
    try {
      await api.post(v2ResultsEnabled?'/v2/results/notices':'/results/notices',
        {contactId,fileIds:chosen});
      setChosen([]);await load();setNotice('Aviso preparado. El flujo de WhatsApp lo enviará desde la cola de integración.');
    } catch(cause){setError((cause as Error).message);}
    finally{setBusy(false);}
  }

  return <div className="stack gap-lg">
    <div className="intro-row"><p>SAINSA carga archivos ya protegidos con contraseña. El asistente enviará los PDF del aviso cuando el paciente los solicite por WhatsApp.</p><span className="subtle-badge">Acceso restringido</span></div>
    <div className="two-column">
      <section className="panel padded">
        <div className="panel-heading"><div><p className="eyebrow">Paciente</p><h2>Preparar resultados</h2></div></div>
        <label>Contacto<select value={contactId} onChange={e=>setContactId(e.target.value)}><option value="">Selecciona un paciente</option>{contacts.map(item=><option key={item.id} value={item.id}>{item.full_name} · {item.phone_e164}</option>)}</select></label>
        {contact&&<div className="verification-row"><span className={`tiny-status ${contact.identity_verified_at?'ok':'pending'}`}>{contact.identity_verified_at?'Identidad confirmada':'Identidad pendiente'}</span><span className={`tiny-status ${contact.consent_verified_at&&contact.consent_form_date?'ok':'pending'}`}>{contact.consent_verified_at&&contact.consent_form_date?'Formulario registrado':'Formulario pendiente'}</span>{v2ResultsEnabled&&<span className={`tiny-status ${contact.email?'ok':'pending'}`}>{contact.email?'Correo confirmado':'Correo pendiente'}</span>}</div>}
        <form className="stack gap-md upload-form" onSubmit={upload}>
          <label>PDF protegido<input id="result-file" type="file" accept="application/pdf,.pdf" onChange={e=>setFile(e.target.files?.[0]||null)} disabled={!contactId} /></label>
          <label className="checkline"><input type="checkbox" checked={protectedConfirmed} onChange={e=>setProtectedConfirmed(e.target.checked)} /> Confirmo que SAINSA ya protegió este PDF con contraseña.</label>
          <button className="primary" disabled={!file||!contact?.identity_verified_at||!protectedConfirmed||busy}>Cargar PDF</button>
        </form>
      </section>
      <section className="panel padded">
        <div className="panel-heading"><div><p className="eyebrow">Aviso de disponibilidad</p><h2>Documentos del envío</h2></div><span className="count">{chosen.length}</span></div>
        {!contactId?<p className="muted">Selecciona un paciente para ver sus PDF.</p>:<>
          <div className="file-list">{files.map(item=><div className="file-row" key={item.id}><label className="checkline"><input type="checkbox" checked={chosen.includes(item.id)} onChange={e=>setChosen(e.target.checked?[...chosen,item.id]:chosen.filter(id=>id!==item.id))} /><span><strong>{item.original_name}</strong><small>{(item.bytes/1024).toFixed(0)} KB · {new Date(item.created_at).toLocaleDateString('es-CO')}</small></span></label><button className="text-button" onClick={()=>openFile(item.id)}>Abrir</button></div>)}{!files.length&&<p className="muted">Aún no hay PDF para este paciente.</p>}</div>
          <button className="secondary" disabled={!contact?.identity_verified_at||!contact.consent_verified_at||
            (v2ResultsEnabled&&(!contact.email||!contact.consent_form_date))||chosen.length===0||busy}
            onClick={createNotice}>Crear aviso con {chosen.length} PDF</button>
          <p className="field-note">El aviso no contiene datos clínicos. El sistema registra quién lo preparó y cuándo se entregó cada archivo.</p>
        </>}
      </section>
    </div>
    <section className="panel padded"><div className="panel-heading"><div><p className="eyebrow">Seguimiento</p><h2>Avisos recientes</h2></div></div><div className="table-wrap"><table><thead><tr><th>Paciente</th><th>PDF</th><th>Estado</th><th>Creado</th></tr></thead><tbody>{notices.map(item=><tr key={item.id}><td><strong>{item.full_name}</strong><small>{item.phone_e164}</small></td><td>{item.file_count}</td><td><span className={`tiny-status ${item.state==='sent'?'ok':'pending'}`}>{stateLabel(item.state)}</span></td><td>{new Date(item.created_at).toLocaleString('es-CO')}</td></tr>)}{!notices.length&&<tr><td className="empty-cell" colSpan={4}>No hay avisos todavía.</td></tr>}</tbody></table></div></section>
    {notice&&<p className="success" role="status">{notice}</p>}{error&&<p className="error" role="alert">{error}</p>}
  </div>;
}

function stateLabel(state:string):string {
  return ({pending:'Pendiente',notified:'Avisado',requested:'Solicitado',sent:'Entregado',failed:'Revisar envío'} as Record<string,string>)[state]||state;
}

