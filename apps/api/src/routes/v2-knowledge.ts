import type { FastifyPluginAsync } from 'fastify';
import { createHash } from 'node:crypto';
import { db } from '../db.js';
import { ApiError, requireWorkflow, text, uuid } from '../security.js';

type Row={id:string;title:string;body:string;version:number;category:string;rank:number;
  exact:boolean;embedding:number[]|null;content:string|null};
function vector(value:unknown):number[]|null {
  if (value===undefined||value===null) return null;
  if (!Array.isArray(value)||value.length!==1536||value.some(item=>
    typeof item!=='number'||!Number.isFinite(item))) throw new ApiError(400,'Embedding inválido');
  return value as number[];
}
function similarity(a:number[],b:number[]):number {
  let dot=0,x=0,y=0;
  for(let i=0;i<a.length;i++){dot+=a[i]!*b[i]!;x+=a[i]!*a[i]!;y+=b[i]!*b[i]!;}
  return x>0&&y>0?dot/Math.sqrt(x*y):0;
}
function chunks(value:string):string[] {
  const paragraphs=value.split(/\n\s*\n/).map(item=>item.trim()).filter(Boolean);
  const out:string[]=[];
  let current='';
  for(const paragraph of paragraphs){
    if (current.length+paragraph.length>1200&&current){out.push(current);current='';}
    if (paragraph.length>1200){
      for(let start=0;start<paragraph.length;start+=1000) out.push(paragraph.slice(start,start+1100));
    } else current+=(current?'\n\n':'')+paragraph;
  }
  if(current) out.push(current);
  return out.slice(0,100);
}

export const v2KnowledgeRoutes:FastifyPluginAsync=async app=>{
  app.get('/integration/v2/knowledge/:id/index-source',async request=>{
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const found=await db.query<{id:string;title:string;body:string;version:number;category:string}>(
      `SELECT id,title,body,version,category FROM knowledge_documents WHERE id=$1
       AND status='published' AND (valid_until IS NULL OR valid_until>=current_date)
       AND (category<>'preparation' OR clinical_approved=true)`,[id]);
    if (!found.rowCount) throw new ApiError(404,'Documento publicado no disponible');
    const row=found.rows[0]!;
    const parts=chunks(`${row.title}\n\n${row.body}`);
    const hash=createHash('sha256').update(`${row.version}:${row.title}:${row.body}`).digest('hex');
    return {documentId:id,version:row.version,contentHash:hash,category:row.category,chunks:parts};
  });

  app.post('/integration/v2/knowledge/:id/index',async request=>{
    requireWorkflow(request);
    const id=uuid((request.params as {id:string}).id);
    const body=request.body as {version?:unknown;contentHash?:unknown;chunks?:unknown;embeddings?:unknown};
    const version=body?.version;
    if(!Number.isInteger(version)||Number(version)<1) throw new ApiError(400,'Versión inválida');
    const hash=text(body.contentHash,64);
    if(!/^[a-f0-9]{64}$/.test(hash)) throw new ApiError(400,'Hash inválido');
    if(!Array.isArray(body.chunks)||!Array.isArray(body.embeddings)||
      !body.chunks.length||body.chunks.length>100||body.chunks.length!==body.embeddings.length)
      throw new ApiError(400,'Fragmentos y embeddings no coinciden');
    // Chunk boundaries can end on whitespace. Preserve the exact source bytes
    // for hash/version comparison instead of passing them through text(), which trims.
    const parts=body.chunks.map(item=>{
      if(typeof item!=='string'||item.length>1200||!item.trim())
        throw new ApiError(400,'Fragmento inválido');
      return item;
    });
    const embeddings=body.embeddings.map(item=>vector(item));
    const client=await db.connect();
    try {
      await client.query('BEGIN');
      const found=await client.query<{title:string;body:string;version:number}>(
        `SELECT title,body,version FROM knowledge_documents WHERE id=$1 AND status='published'
          AND (valid_until IS NULL OR valid_until>=current_date)
          AND (category<>'preparation' OR clinical_approved=true) FOR UPDATE`,[id]);
      const document=found.rows[0];
      if(!document||document.version!==version) throw new ApiError(409,'Versión publicada distinta');
      const actual=createHash('sha256').update(`${version}:${document.title}:${document.body}`).digest('hex');
      if(actual!==hash||JSON.stringify(parts)!==JSON.stringify(chunks(`${document.title}\n\n${document.body}`)))
        throw new ApiError(409,'El contenido del documento cambió');
      const active=await client.query(`SELECT 1 FROM v2_knowledge_index WHERE document_id=$1
        AND document_version=$2 AND content_hash=$3 AND active=true LIMIT 1`,[id,version,hash]);
      if(active.rowCount){await client.query('COMMIT');return {success:true,skipped:true,documentId:id,version};}
      await client.query(`DELETE FROM v2_knowledge_index WHERE document_id=$1 AND document_version=$2`,[id,version]);
      for(let i=0;i<parts.length;i++) await client.query(`INSERT INTO v2_knowledge_index
        (document_id,document_version,chunk_index,content,embedding,content_hash)
        VALUES($1,$2,$3,$4,$5,$6)`,[id,version,i,parts[i],embeddings[i],hash]);
      await client.query(`UPDATE v2_knowledge_index SET active=false WHERE document_id=$1`,[id]);
      await client.query(`UPDATE v2_knowledge_index SET active=true WHERE document_id=$1
        AND document_version=$2`,[id,version]);
      await client.query('COMMIT');
      return {success:true,documentId:id,version,chunkCount:parts.length};
    }catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  });

  app.post('/integration/v2/knowledge/retrieve',async request=>{
    requireWorkflow(request);
    const body=request.body as {question?:unknown;embedding?:unknown};
    const question=text(body?.question,500);
    const queryVector=vector(body?.embedding);
    const found=await db.query<Row>(
      `SELECT d.id,d.title,d.body,d.version,d.category,
        ts_rank(to_tsvector('spanish',d.title||' '||d.body),plainto_tsquery('spanish',$1)) AS rank,
        lower(d.title)=lower($1) AS exact,i.embedding,i.content
       FROM knowledge_documents d LEFT JOIN v2_knowledge_index i ON i.document_id=d.id
         AND i.document_version=d.version AND i.active=true
       WHERE d.status='published' AND (d.valid_until IS NULL OR d.valid_until>=current_date)
         AND (d.category<>'preparation' OR d.clinical_approved=true)
         AND (lower(d.title)=lower($1) OR
           to_tsvector('spanish',d.title||' '||d.body) @@ plainto_tsquery('spanish',$1)
           OR $2::boolean)
       LIMIT 500`,[question,Boolean(queryVector)]);
    const ranked=found.rows.map(row=>{
      const lexical=row.exact?1:Math.min(.75,Number(row.rank)*4);
      const semantic=queryVector&&row.embedding?Math.max(0,similarity(queryVector,row.embedding)):0;
      return {row,score:Math.max(lexical,semantic*.85)};
    }).filter(item=>item.score>=.18).sort((a,b)=>b.score-a.score).slice(0,5);
    const sources=ranked.map(({row,score})=>({documentId:row.id,title:row.title,
      version:row.version,category:row.category,excerpt:(row.content??row.body).slice(0,900),score}));
    return {sources,confidence:sources[0]?.score??0,needsHandoff:sources.length===0,
      userMessage:sources.length?null:'No tengo información aprobada para responder con certeza. Te comunico con Recepción.'};
  });
};
