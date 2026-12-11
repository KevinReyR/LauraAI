import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { requireWorkflow, text } from '../security.js';

export const v2KnowledgeRoutes:FastifyPluginAsync=async app=>{
  app.post('/integration/v2/knowledge/retrieve',async request=>{
    requireWorkflow(request);
    const body=request.body as {question?:unknown};
    const question=text(body?.question,500);
    const found=await db.query<{id:string;title:string;body:string;version:number;
      category:string;rank:number;exact:boolean}>(
      `SELECT id,title,body,version,category,
         ts_rank(to_tsvector('spanish',title||' '||body),plainto_tsquery('spanish',$1)) AS rank,
         lower(title)=lower($1) AS exact
       FROM knowledge_documents WHERE status='published'
         AND (valid_until IS NULL OR valid_until>=current_date)
         AND (category<>'preparation' OR clinical_approved=true)
         AND (lower(title)=lower($1) OR
           to_tsvector('spanish',title||' '||body) @@ plainto_tsquery('spanish',$1))
       ORDER BY exact DESC,rank DESC,updated_at DESC LIMIT 5`,[question]
    );
    const sources=found.rows.map(row=>({documentId:row.id,title:row.title,
      version:row.version,category:row.category,
      excerpt:row.body.slice(0,900),score:row.exact?1:Math.min(.85,Number(row.rank))}));
    return {sources,confidence:sources[0]?.score??0,
      needsHandoff:sources.length===0,
      userMessage:sources.length?null:'No tengo información aprobada para responder con certeza. Te comunico con Recepción.'};
  });
};
