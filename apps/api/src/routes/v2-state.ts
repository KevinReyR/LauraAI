import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { ApiError, requireWorkflow, uuid } from '../security.js';

const writable=new Set(['currentIntent','pendingIntents','conversationStage','selectedServices',
  'selectedPackages','selectedPatientId','quoteId','appointmentId','selectedModality',
  'selectedLocation','requestedDate','requestedTime','coverageStatus',
  'pendingConfirmation','missingFields']);
const columns:Record<string,string>={currentIntent:'current_intent',pendingIntents:'pending_intents',
  conversationStage:'conversation_stage',selectedServices:'selected_services',
  selectedPackages:'selected_packages',selectedPatientId:'selected_patient_id',
  quoteId:'quote_id',appointmentId:'appointment_id',selectedModality:'selected_modality',
  selectedLocation:'selected_location',requestedDate:'requested_date',
  requestedTime:'requested_time',coverageStatus:'coverage_status',
  pendingConfirmation:'pending_confirmation',missingFields:'missing_fields'};
function validate(key:string,value:unknown):unknown{
  if(['selectedServices','selectedPackages'].includes(key)){
    if(!Array.isArray(value)||value.length>30) throw new ApiError(400,'Lista inválida');
    return value.map(uuid);
  }
  if(['pendingIntents','missingFields'].includes(key)){
    if(!Array.isArray(value)||value.length>20||value.some(x=>typeof x!=='string'||x.length>80))
      throw new ApiError(400,'Lista inválida');
    return value;
  }
  if(key==='pendingConfirmation'){
    if(value!==null && (typeof value!=='object'||Array.isArray(value)||
      JSON.stringify(value).length>2000)) throw new ApiError(400,'Confirmación inválida');
    return JSON.stringify(value);
  }
  if(['selectedPatientId','quoteId','appointmentId','selectedLocation'].includes(key))
    return value===null?null:uuid(value);
  if(key==='selectedModality' && value!==null && !['sede','domicilio'].includes(String(value)))
    throw new ApiError(400,'Modalidad inválida');
  if(value!==null && (typeof value!=='string'||value.length>100))
    throw new ApiError(400,'Valor inválido');
  return value;
}

export const v2StateRoutes:FastifyPluginAsync=async app=>{
  app.get('/integration/v2/conversations/:id/state',async request=>{
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const found=await db.query(
      `SELECT s.*,v.id AS conversation_id,v.contact_id,v.mode AS conversation_mode,
         COALESCE(s.state_version,1) AS state_version
       FROM conversations v LEFT JOIN conversation_state s ON s.conversation_id=v.id
       WHERE v.id=$1`,[id]
    );
    if(!found.rowCount) throw new ApiError(404,'Conversación no encontrada');
    return {state:found.rows[0]};
  });

  app.patch('/integration/v2/conversations/:id/state',async request=>{
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {expectedVersion?:unknown;changes?:unknown};
    if(!Number.isSafeInteger(body?.expectedVersion)||Number(body.expectedVersion)<1)
      throw new ApiError(400,'Versión esperada inválida');
    const changes=body.changes;
    if(!changes||typeof changes!=='object'||Array.isArray(changes))
      throw new ApiError(400,'Cambios inválidos');
    const entries=Object.entries(changes);
    if(!entries.length||entries.some(([key])=>!writable.has(key)))
      throw new ApiError(400,'Campo de estado no permitido');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const conversation=await client.query<{contact_id:string;mode:string}>(
        'SELECT contact_id,mode FROM conversations WHERE id=$1 FOR UPDATE',[id]
      );
      if(!conversation.rowCount) throw new ApiError(404,'Conversación no encontrada');
      if(conversation.rows[0]!.mode!=='bot') throw new ApiError(409,'Conversación en atención humana');
      await client.query(
        `INSERT INTO conversation_state(conversation_id,contact_id,conversation_mode)
         VALUES($1,$2,$3) ON CONFLICT(conversation_id) DO NOTHING`,
        [id,conversation.rows[0]!.contact_id,conversation.rows[0]!.mode]
      );
      const assignments:string[]=[];
      const values:unknown[]=[id,body.expectedVersion];
      for(const [key,value] of entries){
        values.push(validate(key,value));
        assignments.push(`${columns[key]}=$${values.length}`);
      }
      const updated=await client.query(
        `UPDATE conversation_state SET ${assignments.join(',')},
           state_version=state_version+1,last_interaction=now(),updated_at=now()
         WHERE conversation_id=$1 AND state_version=$2 RETURNING *`,values
      );
      if(!updated.rowCount) throw new ApiError(409,'Estado modificado por otro mensaje');
      await client.query('COMMIT');
      return {state:updated.rows[0]};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });
};
