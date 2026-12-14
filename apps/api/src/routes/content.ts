import type { FastifyPluginAsync } from 'fastify';
import { db, audit } from '../db.js';
import { ApiError, requireStaff, text, uuid } from '../security.js';

function optionalText(value: unknown, max: number): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value !== 'string' || value.length > max) throw new ApiError(400, 'Texto inválido');
  return value.trim();
}
function knowledgeCategory(value:unknown):string {
  const category=text(value,30);
  if(!['general','faq','preparation','policy','location'].includes(category))
    throw new ApiError(400,'Categoría de conocimiento inválida');
  return category;
}
function validUntil(value:unknown):string|null {
  if(value===null||value===''||value===undefined) return null;
  const day=text(value,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||Number.isNaN(Date.parse(day))||
    new Date(day).toISOString().slice(0,10)!==day)
    throw new ApiError(400,'Fecha de vigencia inválida');
  return day;
}

function locationHours(value: unknown): Record<string,string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ApiError(400,'Horarios inválidos');
  const days = new Set(['lunes','martes','miércoles','jueves','viernes','sábado','domingo']);
  const hours = value as Record<string,unknown>;
  if (Object.entries(hours).some(([day,entry]) =>
    !days.has(day) || typeof entry !== 'string' || entry.length > 50 || !entry.trim())) {
    throw new ApiError(400,'Cada horario debe indicar un día y una franja');
  }
  return hours as Record<string,string>;
}

export const contentRoutes: FastifyPluginAsync = async (app) => {
  app.get('/services', async (request) => {
    await requireStaff(request);
    const rows = await db.query('SELECT * FROM services ORDER BY category,name');
    return { items: rows.rows };
  });

  app.post('/services', async (request, reply) => {
    const actor = await requireStaff(request, ['administracion']);
    const body = request.body as Record<string,unknown>;
    const category = text(body.category, 32);
    if (!['clinico','especializado','electrocardiograma'].includes(category)) throw new ApiError(400, 'Categoría inválida');
    const price = Number(body.priceCop);
    const duration = Number(body.durationMinutes || 30);
    if (!Number.isFinite(price) || price < 0 || !Number.isInteger(duration) || duration < 5 || duration > 480) {
      throw new ApiError(400, 'Precio o duración inválidos');
    }
    const result = await db.query<{id:string}>(
      `INSERT INTO services (name,category,price_cop,duration_minutes,preparation,is_test)
       VALUES ($1,$2,$3,$4,$5,false) RETURNING id`,
      [text(body.name, 180), category, price, duration, optionalText(body.preparation, 5000)]
    );
    await audit(actor.id, 'service.create', 'service', result.rows[0]!.id);
    return reply.code(201).send({ id: result.rows[0]!.id });
  });

  app.patch('/services/:id', async (request) => {
    const actor = await requireStaff(request, ['administracion']);
    const id = uuid((request.params as {id:string}).id);
    const body = request.body as Record<string,unknown>;
    const fields: string[] = [];
    const values: unknown[] = [];
    if ('name' in body) { values.push(text(body.name, 180)); fields.push(`name=$${values.length}`); }
    if ('priceCop' in body) {
      const price = Number(body.priceCop);
      if (!Number.isFinite(price) || price < 0) throw new ApiError(400, 'Precio inválido');
      values.push(price); fields.push(`price_cop=$${values.length}`);
    }
    if ('preparation' in body) { values.push(optionalText(body.preparation, 5000)); fields.push(`preparation=$${values.length}`); }
    if ('active' in body) { values.push(Boolean(body.active)); fields.push(`active=$${values.length}`); }
    if ('isTest' in body) { values.push(Boolean(body.isTest)); fields.push(`is_test=$${values.length}`); }
    if (!fields.length) throw new ApiError(400, 'No hay cambios');
    values.push(id);
    const result = await db.query(`UPDATE services SET ${fields.join(',')},updated_at=now() WHERE id=$${values.length} RETURNING id`, values);
    if (!result.rowCount) throw new ApiError(404, 'Servicio no encontrado');
    await audit(actor.id, 'service.update', 'service', id, { fields: Object.keys(body) });
    return { ok: true };
  });

  app.get('/locations', async (request) => {
    await requireStaff(request);
    const rows = await db.query('SELECT * FROM locations ORDER BY name');
    return { items: rows.rows };
  });

  app.post('/locations', async (request, reply) => {
    const actor = await requireStaff(request, ['administracion']);
    const body = request.body as Record<string,unknown>;
    const hours = locationHours(body.hours || {});
    const result = await db.query<{id:string}>(
      'INSERT INTO locations (name,address,hours,is_test) VALUES ($1,$2,$3,true) RETURNING id',
      [text(body.name, 150), text(body.address, 300), JSON.stringify(hours)]
    );
    await audit(actor.id, 'location.create', 'location', result.rows[0]!.id);
    return reply.code(201).send({ id: result.rows[0]!.id });
  });

  app.patch('/locations/:id', async (request) => {
    const actor = await requireStaff(request, ['administracion']);
    const id = uuid((request.params as {id:string}).id);
    const body = request.body as Record<string,unknown>;
    const fields: string[] = [];
    const values: unknown[] = [];
    if ('name' in body) { values.push(text(body.name,150)); fields.push(`name=$${values.length}`); }
    if ('address' in body) { values.push(text(body.address,300)); fields.push(`address=$${values.length}`); }
    if ('hours' in body) {
      values.push(JSON.stringify(locationHours(body.hours))); fields.push(`hours=$${values.length}`);
    }
    if ('active' in body) { values.push(Boolean(body.active)); fields.push(`active=$${values.length}`); }
    if (!fields.length) throw new ApiError(400,'No hay cambios');
    values.push(id);
    const result = await db.query(`UPDATE locations SET ${fields.join(',')},updated_at=now() WHERE id=$${values.length} RETURNING id`,values);
    if (!result.rowCount) throw new ApiError(404,'Sede no encontrada');
    await audit(actor.id,'location.update','location',id,{fields:Object.keys(body)});
    return {ok:true};
  });

  app.get('/knowledge', async (request) => {
    await requireStaff(request);
    const rows = await db.query('SELECT * FROM knowledge_documents ORDER BY updated_at DESC');
    return { items: rows.rows };
  });

  app.post('/knowledge', async (request, reply) => {
    const actor = await requireStaff(request, ['administracion']);
    const body = request.body as Record<string,unknown>;
    const result = await db.query<{id:string}>(
      `INSERT INTO knowledge_documents (title,body,status,is_test,category,valid_until)
       VALUES ($1,$2,'draft',true,$3,$4) RETURNING id`,
      [text(body.title, 180), text(body.body, 20000),
        knowledgeCategory(body.category??'general'),validUntil(body.validUntil)]
    );
    await audit(actor.id, 'knowledge.create', 'knowledge_document', result.rows[0]!.id);
    return reply.code(201).send({ id: result.rows[0]!.id });
  });

  app.patch('/knowledge/:id', async (request) => {
    const actor = await requireStaff(request, ['administracion']);
    const id = uuid((request.params as {id:string}).id);
    const body = request.body as Record<string,unknown>;
    const fields: string[] = [];
    const values: unknown[] = [];
    if ('title' in body) { values.push(text(body.title, 180)); fields.push(`title=$${values.length}`); }
    if ('body' in body) { values.push(text(body.body, 20000)); fields.push(`body=$${values.length}`); }
    if ('category' in body) {values.push(knowledgeCategory(body.category));fields.push(`category=$${values.length}`);}
    if ('validUntil' in body) {values.push(validUntil(body.validUntil));fields.push(`valid_until=$${values.length}`);}
    if ('clinicalApproved' in body) {
      if(typeof body.clinicalApproved!=='boolean') throw new ApiError(400,'Aprobación inválida');
      values.push(body.clinicalApproved);fields.push(`clinical_approved=$${values.length}`);
    }
    if (!fields.length) throw new ApiError(400, 'No hay cambios');
    values.push(id);
    const result = await db.query(
      `UPDATE knowledge_documents SET ${fields.join(',')},status='draft',version=version+1,updated_at=now()
       WHERE id=$${values.length} RETURNING id`, values
    );
    if (!result.rowCount) throw new ApiError(404, 'Documento no encontrado');
    await audit(actor.id, 'knowledge.update', 'knowledge_document', id);
    return { ok: true };
  });

  app.post('/knowledge/:id/publish', async (request) => {
    const actor = await requireStaff(request, ['administracion']);
    const id = uuid((request.params as {id:string}).id);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{version:number}>(
        `UPDATE knowledge_documents SET status='published',updated_at=now() WHERE id=$1
          AND (valid_until IS NULL OR valid_until>=current_date)
          AND (category<>'preparation' OR clinical_approved=true)
         RETURNING version`, [id]
      );
      if (!result.rowCount) throw new ApiError(409,
        'Documento inexistente, vencido o preparación sin aprobación clínica');
      await client.query(
        "INSERT INTO integration_outbox (kind,dedupe_key,payload) VALUES ('knowledge.reindex',$1,$2) ON CONFLICT (dedupe_key) DO NOTHING",
        [`knowledge:${id}:${result.rows[0]!.version}`, JSON.stringify({ documentId: id, version: result.rows[0]!.version })]
      );
      await client.query(
        `INSERT INTO integration_outbox (kind,dedupe_key,payload,consumer_version)
         VALUES ('knowledge.reindex',$1,$2,2) ON CONFLICT (dedupe_key) DO NOTHING`,
        [`v2-knowledge:${id}:${result.rows[0]!.version}`,
          JSON.stringify({documentId:id,version:result.rows[0]!.version})]
      );
      await client.query('COMMIT');
      await audit(actor.id, 'knowledge.publish', 'knowledge_document', id);
      return { ok: true };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  });

  app.post('/knowledge/:id/retire',async request=>{
    const actor=await requireStaff(request,['administracion']);
    const id=uuid((request.params as {id:string}).id);
    const changed=await db.query(`UPDATE knowledge_documents SET status='draft',
      version=version+1,updated_at=now() WHERE id=$1 AND status='published' RETURNING id`,[id]);
    if(!changed.rowCount) throw new ApiError(409,'Documento publicado no encontrado');
    await audit(actor.id,'knowledge.retire','knowledge_document',id);
    return {ok:true};
  });

  app.get('/audit', async (request) => {
    await requireStaff(request, ['administracion']);
    const result = await db.query(
      `SELECT a.id,a.action,a.entity_type,a.entity_id,a.detail,a.created_at,u.display_name AS actor
       FROM audit_log a LEFT JOIN staff_users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 200`
    );
    return { items: result.rows };
  });
};

