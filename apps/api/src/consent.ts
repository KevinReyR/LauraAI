import type { PoolClient } from 'pg';
import {randomUUID} from 'node:crypto';

export const version='2026-12-v1';
export function policyUrl(){
  const url=process.env.SAINSA_CONSENT_POLICY_URL;
  return process.env.SAINSA_CONSENT_ENABLED==='true' && url &&
    /^https:\/\/[\w.-]+\/privacidad\.html$/.test(url) ? url : null;
}

export async function requestConsent(db:PoolClient,contact:string,to:string,source:string,reactivate=false,afterConfirmation?:string){
  const url=policyUrl();
  if(!url) return;
  const token=randomUUID();
  const text='¿Autorizas a SALUD INTEGRAL SANTANDER IPS S.A.S. a usar tu nombre, celular y datos sensibles de salud para enviarte por WhatsApp confirmaciones, cambios, cancelaciones, recordatorios, preparaciones, avisos y resultados en PDF protegido de tus citas pendientes y futuras?\n\nEs voluntario. Puedes negarte o no responder sin afectar tu atención. Puedes consultar, corregir o solicitar la eliminación de tus datos y pedir la revocación por este chat o en nuestra sede.\n\nLee la política antes de decidir: '+url;
  const result=await db.query(`UPDATE contacts SET consent_state=CASE WHEN consent_state='revoked' THEN 'revoked' ELSE 'pending' END,consent_request=$1,
    consent_channel='whatsapp',consent_version=$2,consent_actor=NULL,consent_evidence=$3,updated_at=now()
    WHERE id=$4 AND NOT phone_review AND (NOT representation_required OR representative_verified_at IS NOT NULL) AND COALESCE(phone_e164,whatsapp_user_id)=$5
    AND (consent_state IN ('legacy','pending','declined') OR
      (consent_state='revoked' AND $6) OR (consent_state='verify' AND identity_verified_at IS NOT NULL))
    AND (consent_channel IS DISTINCT FROM 'phone' OR identity_verified_at IS NOT NULL)
    AND NOT (consent_state='pending' AND consent_evidence=$3) RETURNING id`,
    [token,version,source,contact,to,reactivate]);
  if(!result.rowCount)return;
  await db.query(`UPDATE consent_history SET prompt=$1 WHERE contact_id=$2 AND request_id=$3`,[text,contact,token]);
  const buttons=[{id:'consent:yes:'+token,title:'Autorizo'},{id:'consent:no:'+token,title:'No Autorizo'}];
  await db.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
    VALUES('whatsapp.assistant.reply',$1,$2,2,10)`,
    ['consent:'+token,JSON.stringify({to,text,buttons,consentRequest:token,contactId:contact,afterConfirmation})]);
}

export async function consentInbound(db:PoolClient,conversation:{id:string;contact_id:string;mode:string},
  to:string,message:string,body:string,button:string){
  const command=body.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
  const revoke=/\b(declinar (mi |la )?(autorizacion|consentimiento)|revocar (mi |la )?(autorizacion|consentimiento)|cancelar (mi |la )?autorizacion|revoco (mi )?(autorizacion|consentimiento)|retirar (mi )?(consentimiento|autorizacion)|desactivar (comunicaciones|recordatorios)|no (quiero|deseo) recibir (mas )?(mensajes|recordatorios|comunicaciones))\b/.test(command);
  const erase=/\b(eliminar|elimina|borrar|borra|suprimir|suprime|supresion de|eliminacion de) (mis |todos mis |los )?(datos|informacion personal|contacto|historial)\b/.test(command);
  const activate=command==='activar comunicaciones';
  if(!erase&&!revoke&&!activate&&!button.startsWith('consent:'))return false;
  const id=conversation.contact_id;
  if(revoke||erase){
    await db.query(`UPDATE contacts SET consent_state='revoking',consent_request=NULL,
      consent_channel='whatsapp',consent_actor=NULL,consent_evidence=$2,updated_at=now()
      WHERE id=$1 AND consent_state<>'revoking' AND (consent_state<>'revoked' OR consent_request IS NOT NULL)`,[id,message]);
    await db.query("UPDATE conversations SET mode='human',updated_at=now() WHERE id=$1",[conversation.id]);
    await db.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
      VALUES('staff.notification',$1,$2,2,20)`,['revoke:'+message,
      JSON.stringify({conversationId:conversation.id,reason:erase?'data_erasure_request':'consent_revocation'})]);
  }else if(activate){
    if(conversation.mode==='human'||!policyUrl())return false;
    const active=await db.query("SELECT consent_state FROM contacts WHERE id=$1 FOR UPDATE",[id]);
    if(active.rows[0].consent_state==='verify')return false;
    if(active.rows[0].consent_state==='accepted'){
      await db.query(`INSERT INTO integration_outbox(kind,dedupe_key,payload,consumer_version,priority)
        VALUES('whatsapp.assistant.reply',$1,$2,2,10)`,['active:'+message,
        JSON.stringify({to,contactId:id,text:'Ya tienes activadas las comunicaciones por WhatsApp.'})]);
    }else await requestConsent(db,id,to,message,true);
  }else{
    const match=/^consent:(yes|no):([0-9a-f-]{36})$/.exec(button);
    if(match&&policyUrl()){
      const yes=match[1]==='yes';
      const saved=await db.query(`UPDATE contacts SET consent_state=CASE WHEN consent_state='revoked' AND $1='declined' THEN 'revoked' ELSE $1 END,consent_request=NULL,
        consent_evidence=$2,updated_at=now() WHERE id=$3 AND consent_state IN ('pending','revoked')
        AND NOT phone_review AND (NOT representation_required OR representative_verified_at IS NOT NULL)
        AND consent_request::text=$4 AND COALESCE(phone_e164,whatsapp_user_id)=$5 AND consent_version=$6`,
        [yes?'accepted':'declined',message,id,match[2],to,version]);
      if(saved.rowCount&&conversation.mode!=='human')await db.query(`INSERT INTO integration_outbox
        (kind,dedupe_key,payload,consumer_version,priority) VALUES('whatsapp.assistant.reply',$1,$2,2,10)`,
        ['consent-reply:'+message,JSON.stringify({to,contactId:id,text:yes?
          'Gracias. Registramos tu autorización. Puedes solicitar su revocación cuando quieras.':
          'Respetamos tu decisión. Tu cita sigue confirmada y los envíos automáticos quedan suspendidos.'})]);
    }
  }
  await db.query("UPDATE messages SET processing_status='processed',processed_at=now() WHERE id=$1",[message]);
  return true;
}
