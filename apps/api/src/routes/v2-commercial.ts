import {live,locate,match} from './maps.js';
import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { ApiError, whatsappRecipient, requireStaff, requireWorkflow, text, uuid } from '../security.js';
import {catalogReferences,searchCatalogReferences} from './v2-catalog-reference.js';

const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .toLocaleLowerCase('es-CO').replace(/[^a-z0-9]+/g,' ').trim();
function distance(a:string,b:string):number {
  let previous=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    const next=[i];
    for(let j=1;j<=b.length;j++) next[j]=Math.min(
      next[j-1]!+1,previous[j]!+1,previous[j-1]!+(a[i-1]===b[j-1]?0:1)
    );
    previous=next;
  }
  return previous[b.length]!;
}
export function catalogScore(query:string,candidate:string):number {
  const q=normalize(query),c=normalize(candidate);
  if(!q||!c) return 0;
  if(q===c) return 1;
  if(c.includes(q)) return .86;
  if(c.length>=4&&q.includes(c)) return .95;
  const words=c.split(' '),queries=q.split(' ');
  const best=Math.max(...words.flatMap(word=>queries.map(part=>
    1-distance(part,word)/Math.max(part.length,word.length))));
  return best>=.7 ? Math.round(best*80)/100 : 0;
}
const cents=(value:unknown):number=>{
  const result=Number(value);
  if(!Number.isSafeInteger(result)||result<0) throw new ApiError(500,'Importe fuera de rango');
  return result;
};

type Exam={id:string;name:string;code:string;price_cents:string;home_eligible:boolean;
  delivery_hours:number|null;preparation:string;preparation_approved:boolean;synonyms:string[];
  is_test:boolean};

async function quoteSummary(id:string){
  const quote=await db.query<{id:string;modality:string;expires_at:Date;status:string;
    version:number;fee_cents:string|null;coverage_zone_id:string|null}>(
    `SELECT q.id,q.modality,q.expires_at,q.status,q.version,q.coverage_zone_id,
       z.fee_cents::text FROM v2_quotes q LEFT JOIN v2_coverage_zones z
       ON z.id=q.coverage_zone_id AND z.active=true WHERE q.id=$1`,[id]
  );
  if(!quote.rowCount) throw new ApiError(404,'Cotización no encontrada');
  const items=await db.query<{service_id:string;name:string;quantity:number;unit_price_cents:string;
    preparation:string;preparation_approved:boolean;home_eligible:boolean}>(
    `SELECT i.service_id,s.name,i.quantity,i.unit_price_cents,s.preparation,
       e.preparation_approved,e.home_eligible
     FROM v2_quote_items i JOIN services s ON s.id=i.service_id
     JOIN v2_exams e ON e.service_id=i.service_id WHERE i.quote_id=$1 ORDER BY s.name`,[id]
  );
  const individualTotal=items.rows.reduce((sum,item)=>sum+cents(item.unit_price_cents)*item.quantity,0);
  const packages=await db.query<{id:string;name:string;price_cents:string;components:string[]}>(
    `SELECT p.service_id AS id,s.name,(s.price_cop*100)::bigint::text AS price_cents,
       array_agg(pc.exam_id::text) AS components
     FROM v2_packages p JOIN services s ON s.id=p.service_id
     JOIN v2_package_components pc ON pc.package_id=p.service_id
     WHERE s.active=true GROUP BY p.service_id,s.name,s.price_cop`,[]
  );
  const selected=new Set(items.rows.map(item=>item.service_id));
  const alternatives=packages.rows.filter(pkg=>selected.size>0 &&
    [...selected].every(serviceId=>pkg.components.includes(serviceId)))
    .map(pkg=>({id:pkg.id,name:pkg.name,priceCents:cents(pkg.price_cents),
      savingsCents:Math.max(0,individualTotal-cents(pkg.price_cents)),
      includesAdditionalExams:pkg.components.some(component=>!selected.has(component))}))
    .sort((a,b)=>a.priceCents-b.priceCents);
  const modality=quote.rows[0]!.modality;
  const allHomeEligible=items.rows.length>0&&items.rows.every(item=>item.home_eligible);
  const homeFee=quote.rows[0]!.fee_cents===null?null:cents(quote.rows[0]!.fee_cents);
  const homeTotal=modality==='domicilio'&&allHomeEligible&&homeFee!==null
    ? individualTotal+homeFee:null;
  return {quoteId:id,items:items.rows.map(item=>({serviceId:item.service_id,name:item.name,
      quantity:item.quantity,unitPriceCents:cents(item.unit_price_cents),
      preparation:item.preparation_approved?item.preparation:null,
      homeEligible:item.home_eligible})),
    packages:alternatives,individualTotalCents:individualTotal,discountTotalCents:0,
    homeServiceFeeCents:modality==='domicilio'?homeFee:0,
    totalCents:modality==='domicilio'?homeTotal:individualTotal,currency:'COP',
    expiresAt:quote.rows[0]!.expires_at,status:quote.rows[0]!.status,
    version:quote.rows[0]!.version,
    nextAction:modality==='domicilio'&&homeTotal===null?'validate_coverage':'confirm_or_book'};
}

export const v2CommercialRoutes:FastifyPluginAsync=async app=>{
  app.get('/integration/v2/catalog/packages',async request=>{
    requireWorkflow(request);
    const found=await db.query(`SELECT p.service_id AS id,s.name,s.category,
      (s.price_cop*100)::bigint::text AS price_cents,s.is_test,
      COALESCE(jsonb_agg(jsonb_build_object('serviceId',c.exam_id,
        'name',component.name,'quantity',c.quantity))
        FILTER(WHERE c.exam_id IS NOT NULL),'[]'::jsonb) AS components
      FROM v2_packages p JOIN services s ON s.id=p.service_id
      LEFT JOIN v2_package_components c ON c.package_id=p.service_id
      LEFT JOIN services component ON component.id=c.exam_id
      WHERE s.active=true GROUP BY p.service_id,s.name,s.category,s.price_cop,s.is_test
      ORDER BY s.name`);
    const descriptions=await db.query<{body:string}>(`SELECT body FROM knowledge_documents
      WHERE status='published' AND (valid_until IS NULL OR valid_until>=current_date)
        AND title='Paquetes de salud: componentes publicados'
      ORDER BY updated_at DESC LIMIT 1`);
    const lines=new Map((descriptions.rows[0]?.body??'').split('\n').filter(line=>line.includes(': '))
      .map(line=>[line.slice(0,line.indexOf(': ')).trim(),line.slice(line.indexOf(': ')+2).trim()]));
    return {items:found.rows.map(row=>({...row,priceCents:Number(row.price_cents),
      currency:'COP',priceApproved:row.is_test===false,
      publishedComponents:lines.get(row.name)??null}))};
  });
  app.get('/integration/v2/catalog/locations',async request=>{
    requireWorkflow(request);
    const found=await db.query(`SELECT id,name,address,hours,is_test FROM locations
      WHERE active=true ORDER BY name`);
    return {items:found.rows};
  });
  app.get('/v2/content/catalog-metadata',async request=>{
    await requireStaff(request);
    const [exams,packages,zones]=await Promise.all([
      db.query(`SELECT e.service_id,e.code,e.home_eligible,e.delivery_hours,
        e.medical_order_required,e.preparation_approved,
        COALESCE(array_agg(y.synonym) FILTER(WHERE y.synonym IS NOT NULL),'{}') AS synonyms
        FROM v2_exams e LEFT JOIN v2_exam_synonyms y ON y.exam_id=e.service_id
        GROUP BY e.service_id`),
      db.query(`SELECT p.service_id,COALESCE(array_agg(c.exam_id::text)
        FILTER(WHERE c.exam_id IS NOT NULL),'{}') AS exam_ids
        FROM v2_packages p LEFT JOIN v2_package_components c ON c.package_id=p.service_id
        GROUP BY p.service_id`),
      db.query(`SELECT id,municipality,neighborhood,fee_cents::text,active
        FROM v2_coverage_zones ORDER BY municipality,neighborhood`)
    ]);
    return {exams:exams.rows,packages:packages.rows,zones:zones.rows};
  });

  app.put('/v2/content/coverage-zones',async request=>{
    const actor=await requireStaff(request,['administracion']);
    if(await live()) throw new ApiError(409,"Usa el mapa de Cobertura");
    const body=request.body as {municipality?:unknown;neighborhood?:unknown;
      feeCents?:unknown;active?:unknown};
    const municipality=text(body?.municipality,100),neighborhood=text(body?.neighborhood,100);
    if(!Number.isSafeInteger(body.feeCents)||Number(body.feeCents)<0)
      throw new ApiError(400,'Tarifa inválida');
    const saved=await db.query<{id:string}>(
      `INSERT INTO v2_coverage_zones(municipality,neighborhood,fee_cents,active)
       VALUES($1,$2,$3,$4) ON CONFLICT(lower(municipality),lower(neighborhood))
       DO UPDATE SET fee_cents=EXCLUDED.fee_cents,active=EXCLUDED.active,updated_at=now()
       RETURNING id`,[municipality,neighborhood,body.feeCents,body.active===true]
    );
    await db.query(
      `INSERT INTO audit_log(actor_id,action,entity_type,entity_id)
       VALUES($1,'v2.coverage.upsert','coverage_zone',$2)`,[actor.id,saved.rows[0]!.id]
    );
    return {id:saved.rows[0]!.id};
  });

  app.post('/integration/v2/coverage/check',async request=>{
    requireWorkflow(request);
    const body=request.body as {quoteId?:unknown;phone?:unknown;municipality?:unknown;
      neighborhood?:unknown;address?:unknown};
    const quoteId=uuid(body?.quoteId),mobile=whatsappRecipient(body?.phone);
    const plan=await live();
    const municipality=text(body?.municipality,100),neighborhood=plan?'':text(body?.neighborhood,100);
    const address=text(body?.address,300);
    const point=plan?await locate(address+', '+municipality):null;
    const resolved=plan&&point?match(plan,point):null;
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const quote=await client.query(
        `SELECT q.id FROM v2_quotes q JOIN contacts c ON c.id=q.contact_id
         WHERE q.id=$1 AND (c.phone_e164=$2 OR c.whatsapp_user_id=$2) AND q.modality='domicilio'
           AND q.status='draft' AND q.expires_at>now() FOR UPDATE OF q`,
        [quoteId,mobile]
      );
      if(!quote.rowCount) throw new ApiError(409,'Cotización domiciliaria no disponible');
      const zone=await client.query<{id:string;fee_cents:string}>(
        `SELECT id,fee_cents::text FROM v2_coverage_zones
         WHERE (($3 AND id=$4) OR (NOT $3 AND lower(municipality)=lower($1) AND lower(neighborhood)=lower($2)))
           AND active=true`,[municipality,neighborhood,!!plan,resolved?.zoneId??null]
      );
      if(!zone.rowCount) {
        await client.query(
          `UPDATE v2_quotes SET coverage_zone_id=NULL,home_address=NULL,version=version+1,
             updated_at=now() WHERE id=$1`,[quoteId]
        );
        await client.query('COMMIT');
        return {covered:false,message:'El domicilio está fuera de cobertura; podemos atenderte en sede.'};
      }
      const ineligible=await client.query<{name:string}>(
        `SELECT s.name FROM v2_quote_items i JOIN v2_exams e ON e.service_id=i.service_id
         JOIN services s ON s.id=i.service_id
         WHERE i.quote_id=$1 AND e.home_eligible=false`,[quoteId]
      );
      if(ineligible.rowCount) throw new ApiError(409,
        'La cotización incluye exámenes no habilitados a domicilio');
      await client.query(
        `UPDATE v2_quotes SET coverage_zone_id=$2,home_address=$3,
           version=version+1,updated_at=now() WHERE id=$1`,[quoteId,zone.rows[0]!.id,address]
      );
      await client.query('COMMIT');
      return {covered:true,feeCents:cents(zone.rows[0]!.fee_cents),quote:await quoteSummary(quoteId)};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.put('/v2/content/exams/:id',async request=>{
    const actor=await requireStaff(request,['administracion']);
    const serviceId=uuid((request.params as {id:string}).id);
    const body=request.body as {code?:unknown;homeEligible?:unknown;deliveryHours?:unknown;
      medicalOrderRequired?:unknown;preparationApproved?:unknown;synonyms?:unknown};
    const code=text(body?.code,40).toUpperCase();
    if(!/^[A-Z0-9_-]+$/.test(code)) throw new ApiError(400,'Código inválido');
    const delivery=body.deliveryHours===null||body.deliveryHours===undefined?null:body.deliveryHours;
    if(delivery!==null&&(!Number.isInteger(delivery)||Number(delivery)<1||Number(delivery)>8760))
      throw new ApiError(400,'Tiempo de entrega inválido');
    if(!Array.isArray(body.synonyms)||body.synonyms.length>20)
      throw new ApiError(400,'Sinónimos inválidos');
    const synonyms=[...new Set(body.synonyms.map(value=>text(value,100)))];
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const service=await client.query('SELECT id FROM services WHERE id=$1 FOR UPDATE',[serviceId]);
      if(!service.rowCount) throw new ApiError(404,'Servicio no encontrado');
      await client.query(
        `INSERT INTO v2_exams(service_id,code,home_eligible,delivery_hours,
           medical_order_required,preparation_approved)
         VALUES($1,$2,$3,$4,$5,$6)
         ON CONFLICT(service_id) DO UPDATE SET code=EXCLUDED.code,
           home_eligible=EXCLUDED.home_eligible,delivery_hours=EXCLUDED.delivery_hours,
           medical_order_required=EXCLUDED.medical_order_required,
           preparation_approved=EXCLUDED.preparation_approved,updated_at=now()`,
        [serviceId,code,body.homeEligible===true,delivery,
          body.medicalOrderRequired===true,body.preparationApproved===true]
      );
      await client.query('DELETE FROM v2_exam_synonyms WHERE exam_id=$1',[serviceId]);
      for(const synonym of synonyms) await client.query(
        'INSERT INTO v2_exam_synonyms(exam_id,synonym) VALUES($1,$2)',[serviceId,synonym]
      );
      await client.query(
        `INSERT INTO audit_log(actor_id,action,entity_type,entity_id)
         VALUES($1,'v2.exam.upsert','service',$2)`,[actor.id,serviceId]
      );
      await client.query('COMMIT');
      return {ok:true};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.put('/v2/content/packages/:id',async request=>{
    const actor=await requireStaff(request,['administracion']);
    const serviceId=uuid((request.params as {id:string}).id);
    const body=request.body as {examIds?:unknown};
    if(!Array.isArray(body?.examIds)||body.examIds.length<1||body.examIds.length>50)
      throw new ApiError(400,'Componentes inválidos');
    const examIds=[...new Set(body.examIds.map(uuid))];
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const service=await client.query('SELECT id FROM services WHERE id=$1 FOR UPDATE',[serviceId]);
      if(!service.rowCount) throw new ApiError(404,'Paquete no encontrado');
      const exams=await client.query<{service_id:string}>(
        'SELECT service_id FROM v2_exams WHERE service_id=ANY($1::uuid[])',[examIds]
      );
      if(exams.rowCount!==examIds.length) throw new ApiError(400,'Examen no registrado');
      await client.query(
        'INSERT INTO v2_packages(service_id) VALUES($1) ON CONFLICT(service_id) DO UPDATE SET updated_at=now()',
        [serviceId]
      );
      await client.query('DELETE FROM v2_package_components WHERE package_id=$1',[serviceId]);
      for(const examId of examIds) await client.query(
        'INSERT INTO v2_package_components(package_id,exam_id) VALUES($1,$2)',[serviceId,examId]
      );
      await client.query(
        `INSERT INTO audit_log(actor_id,action,entity_type,entity_id,detail)
         VALUES($1,'v2.package.upsert','service',$2,$3)`,
        [actor.id,serviceId,JSON.stringify({componentCount:examIds.length})]
      );
      await client.query('COMMIT');
      return {ok:true,componentCount:examIds.length};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.get('/integration/v2/catalog/search',async request=>{
    requireWorkflow(request);
    const q=text((request.query as {q?:unknown}).q,120);
    const exams=await db.query<Exam>(
      `SELECT s.id,s.name,e.code,(s.price_cop*100)::bigint::text AS price_cents,
         e.home_eligible,e.delivery_hours,s.preparation,e.preparation_approved,s.is_test,
         COALESCE(array_agg(y.synonym) FILTER(WHERE y.synonym IS NOT NULL),'{}') AS synonyms
       FROM v2_exams e JOIN services s ON s.id=e.service_id
       LEFT JOIN v2_exam_synonyms y ON y.exam_id=e.service_id
       WHERE s.active=true GROUP BY s.id,e.service_id ORDER BY s.name LIMIT 500`
    );
    const matches=exams.rows.map(exam=>({exam,score:Math.max(
      catalogScore(q,exam.name),catalogScore(q,exam.code),
      ...exam.synonyms.map(synonym=>catalogScore(q,synonym)))}))
      .filter(result=>result.score>=.55).sort((a,b)=>b.score-a.score).slice(0,10);
    const priced=matches.map(({exam,score})=>({id:exam.id,name:exam.name,code:exam.code as string|null,
      priceCents:cents(exam.price_cents),currency:'COP',homeEligible:exam.home_eligible,
      deliveryHours:exam.delivery_hours,preparation:exam.preparation_approved?exam.preparation:null,
      priceApproved:!exam.is_test,source:'service',score}));
    const serviceRows=await db.query<{id:string;name:string;price_cents:string;is_test:boolean}>(
      `SELECT s.id,s.name,(s.price_cop*100)::bigint::text AS price_cents,s.is_test
       FROM services s WHERE s.active=true
         AND NOT EXISTS(SELECT 1 FROM v2_exams e WHERE e.service_id=s.id)
         AND NOT EXISTS(SELECT 1 FROM v2_packages p WHERE p.service_id=s.id)
       ORDER BY s.name LIMIT 500`);
    const basicServices=serviceRows.rows.map(service=>({service,
      score:catalogScore(q,service.name)})).filter(item=>item.score>=.55)
      .map(({service,score})=>({id:service.id,name:service.name,code:null,
        priceCents:cents(service.price_cents),currency:'COP',homeEligible:false,
        deliveryHours:null,preparation:null,priceApproved:!service.is_test,
        source:'service',score}));
    const packageRows=await db.query<{id:string;name:string;price_cents:string;is_test:boolean}>(
      `SELECT s.id,s.name,(s.price_cop*100)::bigint::text AS price_cents,s.is_test
       FROM v2_packages p JOIN services s ON s.id=p.service_id
       WHERE s.active=true ORDER BY s.name LIMIT 500`);
    const packages=packageRows.rows.map(pkg=>({pkg,score:catalogScore(q,pkg.name)}))
      .filter(item=>item.score>=.85).map(({pkg,score})=>({id:pkg.id,name:pkg.name,
        code:null,priceCents:cents(pkg.price_cents),currency:'COP',homeEligible:false,
        deliveryHours:null,preparation:null,priceApproved:!pkg.is_test,
        source:'package',score}));
    const catalogItems=[...priced,...basicServices,...packages]
      .sort((a,b)=>b.score-a.score).slice(0,10);
    const references=searchCatalogReferences(q,await catalogReferences(db));
    const informational=references.map(({reference,score})=>({id:null,name:reference.name,
      code:null,priceCents:null,currency:'COP',homeEligible:false,deliveryHours:null,
      preparation:null,priceApproved:false,
      source:reference.kind==='service'?'published_service':'published_name',score}));
    return {items:catalogItems.length?catalogItems:informational,
      ambiguous:catalogItems.length>1&&catalogItems[0]!.score-catalogItems[1]!.score<.1};
  });

  app.post('/integration/v2/quotes',async request=>{
    requireWorkflow(request);
    const body=request.body as {phone?:unknown;conversationId?:unknown;modality?:unknown};
    const mobile=whatsappRecipient(body?.phone);
    const modality=body.modality??'sede';
    if(!['sede','domicilio'].includes(String(modality))) throw new ApiError(400,'Modalidad inválida');
    const conversationId=body.conversationId?uuid(body.conversationId):null;
    const created=await db.query<{id:string}>(
      `INSERT INTO v2_quotes(contact_id,conversation_id,modality)
       SELECT c.id,$2,$3 FROM contacts c WHERE (c.phone_e164=$1 OR c.whatsapp_user_id=$1)
         AND ($2::uuid IS NULL OR EXISTS(SELECT 1 FROM conversations v
           WHERE v.id=$2 AND v.contact_id=c.id)) RETURNING id`,
      [mobile,conversationId,modality]
    );
    if(!created.rowCount) throw new ApiError(404,'Contacto o conversación no encontrada');
    return quoteSummary(created.rows[0]!.id);
  });

  app.get('/integration/v2/quotes/:id',async request=>{
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const mobile=whatsappRecipient((request.query as {phone?:unknown}).phone);
    const found=await db.query(
      `SELECT 1 FROM v2_quotes q JOIN contacts c ON c.id=q.contact_id
       WHERE q.id=$1 AND (c.phone_e164=$2 OR c.whatsapp_user_id=$2)`,[id,mobile]
    );
    if(!found.rowCount) throw new ApiError(404,'Cotización no encontrada');
    return quoteSummary(id);
  });

  app.post('/integration/v2/quotes/:id/items',async request=>{
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {phone?:unknown;serviceId?:unknown;action?:unknown};
    const mobile=whatsappRecipient(body?.phone),serviceId=uuid(body?.serviceId);
    if(!['add','remove'].includes(String(body?.action))) throw new ApiError(400,'Acción inválida');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const quote=await client.query(
        `SELECT q.id FROM v2_quotes q JOIN contacts c ON c.id=q.contact_id
         WHERE q.id=$1 AND (c.phone_e164=$2 OR c.whatsapp_user_id=$2) AND q.status='draft' AND q.expires_at>now()
         FOR UPDATE OF q`,[id,mobile]
      );
      if(!quote.rowCount) throw new ApiError(409,'Cotización vencida o no encontrada');
      if(body.action==='add'){
        const exam=await client.query<{price_cents:string}>(
          `SELECT (s.price_cop*100)::bigint::text AS price_cents FROM services s
           JOIN v2_exams e ON e.service_id=s.id WHERE s.id=$1 AND s.active=true`,[serviceId]
        );
        if(!exam.rowCount) throw new ApiError(404,'Examen activo no encontrado');
        await client.query(
          `INSERT INTO v2_quote_items(quote_id,service_id,unit_price_cents)
           VALUES($1,$2,$3) ON CONFLICT(quote_id,service_id) DO NOTHING`,
          [id,serviceId,cents(exam.rows[0]!.price_cents)]
        );
      } else {
        await client.query('DELETE FROM v2_quote_items WHERE quote_id=$1 AND service_id=$2',
          [id,serviceId]);
      }
      await client.query('UPDATE v2_quotes SET version=version+1,updated_at=now() WHERE id=$1',[id]);
      await client.query('COMMIT');
      return quoteSummary(id);
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });
};
