import type {PoolClient} from 'pg';

export type CatalogReference={name:string;documentId:string;kind:'exam'|'service'};
const normalize=(value:string)=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .toLocaleLowerCase('es-CO').replace(/[^a-z0-9]+/g,' ').trim();
const ignored=new Set(['de','del','la','el','los','las','un','una','para','por','en','cuanto',
  'cuesta','vale','precio','costo','tarifa','examen','examenes','prueba','pruebas',
  'paquete','paquetes','quiero','necesito','saber',
  'me','puedes','decir','que','tiene','tienen','hay','quisiera','si','uds','ustedes','hacen',
  'hacer','hacerme','realizan','realizar','ofrecen','ofrecer','se','lo','los','algun','alguno']);
const singular=(word:string)=>word.endsWith('es')&&word.length>6?word.slice(0,-2):
  word.endsWith('s')&&word.length>5?word.slice(0,-1):word;

// Names are read from the published document on every request, so edits in Content
// become visible immediately without creating a priced/bookable service.
export async function catalogReferences(client:Pick<PoolClient,'query'>):Promise<CatalogReference[]> {
  const found=await client.query<{id:string;body:string}>(`SELECT id,body FROM knowledge_documents
    WHERE status='published' AND (valid_until IS NULL OR valid_until>=current_date)
      AND body LIKE '%## Anexo A. Catálogo de exámenes publicado%'
    ORDER BY updated_at DESC LIMIT 1`);
  const source=found.rows[0];
  const exams=source?[...source.body.matchAll(/^\d+\.\s+(.+)$/gm)]
    .map(match=>({name:match[1]!.trim(),documentId:source.id,kind:'exam' as const})):[];
  const services=await client.query<{id:string;body:string}>(`SELECT id,body
    FROM knowledge_documents WHERE status='published'
      AND (valid_until IS NULL OR valid_until>=current_date)
      AND title='Servicios: alcance y límites del catálogo web'
    ORDER BY updated_at DESC LIMIT 1`);
  const serviceDoc=services.rows[0];
  const offerings=['Laboratorio clínico de rutina','Laboratorio clínico especializado',
    'Electrocardiograma'].filter(name=>serviceDoc?.body
      .toLocaleLowerCase('es-CO').includes(name.toLocaleLowerCase('es-CO')))
    .map(name=>({name,documentId:serviceDoc!.id,kind:'service' as const}));
  return [...exams,...offerings];
}

export function searchCatalogReferences(query:string,references:CatalogReference[],limit=10){
  const words=normalize(query).split(' ').filter(word=>word.length>=3&&!ignored.has(word));
  // A time expression alone is not a test name (e.g. segunda orina de la mañana).
  if(!words.length||words.every(word=>/^(manana|pasado|hoy|lunes|martes|miercoles|jueves|viernes|sabado|domingo|proximo|proxima|tarde|noche|\d+)$/.test(word))) return [];
  return references.map(reference=>{
    const name=normalize(reference.name);
    const matched=words.filter(word=>name.split(' ').some(part=>part===word||
      singular(part)===singular(word)||
      (word.length>=5&&part.startsWith(word))));
    return {reference,score:matched.length/words.length};
  }).filter(item=>item.score>=.6).sort((a,b)=>b.score-a.score||
    a.reference.name.length-b.reference.name.length).slice(0,limit);
}
