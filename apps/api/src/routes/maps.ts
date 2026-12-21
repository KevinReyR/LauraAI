import type {FastifyPluginAsync} from 'fastify';
import {polygon,booleanPointInPolygon,intersect,featureCollection,kinks,area} from '@turf/turf';
import {streetInput,checkAddress} from './address-check.js';
import {db,redis} from '../db.js';
import {ApiError,requireStaff,sha256} from '../security.js';
import type {PoolClient} from 'pg';
type Rate={id:string;color:string;name:string;price:number};
type Zone={id:string;name:string;rate:string;ring:number[][];zoneId?:string};
type Plan={rates:Rate[];zones:Zone[]};
const shape=(z:Zone)=>polygon([z.ring]);
const invalid=(msg:string)=>{throw new ApiError(400,msg)};
export function validate(p:Plan){
 if(!Array.isArray(p?.rates)||!Array.isArray(p?.zones)||p.zones.length>500) return invalid('Mapa inválido');
 const colors=new Set(),ids=new Set();
 for(const t of p.rates){
  if(!t.name?.trim()||!t.id||ids.has(t.id)||!/^#[a-f0-9]{6}$/i.test(t.color)||colors.has(t.color.toLowerCase())||!Number.isSafeInteger(t.price*100)||!Number.isInteger(t.price)||t.price<0)invalid('Revisa tarifas y colores repetidos');
  colors.add(t.color.toLowerCase());ids.add(t.id);
 }
 const shapes=p.zones.map(z=>{
  if(!z.name?.trim()||!ids.has(z.rate)||!z.id||!Array.isArray(z.ring)||z.ring.some(a=>a.length!==2||!a.every(Number.isFinite)||Math.abs(a[0]!)>180||Math.abs(a[1]!)>90))invalid('Zona inválida');
  try{const poly=shape(z);if(area(poly)>0&&!kinks(poly).features.length)return poly}catch{}
  return invalid('Revisa el contorno de '+z.name);
 });
 if(new Set(p.zones.map(z=>z.id)).size!==p.zones.length) invalid('Zona duplicada');
 for(const [i,a] of shapes.entries())for(let j=0;j<i;j++)
  if(intersect(featureCollection([a,shapes[j]!])) )invalid('Superposición entre '+p.zones[i]!.name+' y '+p.zones[j]!.name);
}
export function match(p:Plan,pt:number[]){
 return p.zones.filter(z=>booleanPointInPolygon(pt,shape(z))).map(z=>({zoneId:z.zoneId,name:z.name,rate:p.rates.find(t=>t.id===z.rate)!})).sort((a,b)=>a.rate.price-b.rate.price)[0]??null;
}
export async function live(c:Pick<PoolClient,'query'>=db):Promise<Plan|null>{
 return (await c.query('SELECT content FROM coverage_maps WHERE published ORDER BY revision DESC LIMIT 1')).rows[0]?.content??null;
}
export async function locate(address:string,point?:number[]):Promise<number[]|null>{
 if(point)return Array.isArray(point)&&point.length===2&&point.every(Number.isFinite)&&Math.abs(point[0]!)<=180&&Math.abs(point[1]!)<=90?point:null;
 if(!process.env.GEOAPIFY_KEY||!address.trim())return null;
 const search=streetInput(address)??address.trim();
 const key='geo2:'+sha256(search.toLowerCase());
 try{
 const cached=redis.status==='ready'?await redis.get(key):null;
 if(cached)return JSON.parse(cached);
 const params=new URLSearchParams({text:search,filter:'countrycode:co',limit:'3',format:'json',apiKey:process.env.GEOAPIFY_KEY});
 const res=await fetch('https://api.geoapify.com/v1/geocode/search?'+params,{signal:AbortSignal.timeout(5000)});
 if(!res.ok)return null;
 const {results}=await res.json() as {results:Array<{lon:number;lat:number;result_type:string;city?:string;housenumber?:string;rank:{confidence:number}}>};
 const a=results.filter(x=>x.result_type==='building'&&x.rank.confidence>=0.85);
 if(a.length!==1)return null;
 const parsed=streetInput(address);
 if(parsed){
   const simplify=(v:string)=>v.normalize('NFD').replace(/\p{M}|\s/gu,'').toLowerCase();
   const number=parsed.match(/(\d+[a-z]?\s*[-–]\s*\d+),/i)?.[1];
   if(!number||simplify(a[0]!.city??'')!==simplify(parsed.split(', ')[1]!)||
     simplify(a[0]!.housenumber??'')!==simplify(number.replace('–','-')))return null;
 }
 const pt=[a[0]!.lon,a[0]!.lat];
 if(!pt.every(Number.isFinite)||Math.abs(pt[0]!)>180||Math.abs(pt[1]!)>90)return null;
 if(redis.status==='ready')await redis.setex(key,3600,JSON.stringify(pt));
 return pt;
 }catch{return null}
}
export const mapRoutes:FastifyPluginAsync=async app=>{
 app.get('/coverage',async req=>{
 const actor=await requireStaff(req,['administracion','recepcion','auxiliar']);
 const admin=actor.role==='administracion';
 const history=admin?(await db.query('SELECT revision,content,published,created_at FROM coverage_maps ORDER BY revision DESC LIMIT 30')).rows:[];
 return {history,current:await live(),configured:Boolean(process.env.GEOAPIFY_KEY),canCheck:Boolean(process.env.GOOGLE_GEOCODING_KEY)};
 });
 app.post('/coverage/check-address',async req=>{
   await requireStaff(req,['administracion','recepcion']);
   const address=(req.body as {address?:unknown})?.address;
   if(typeof address!=='string'||address.length>300)throw new ApiError(400,'Revisa la dirección');
   return checkAddress(address);
 });
 app.post('/coverage/resolve',async req=>{
 await requireStaff(req,['administracion','recepcion','auxiliar']);
 const {address,point}=req.body as {address:string;point?:number[]};
 const pt=await locate(address||'',point),p=await live();
 return {point:pt,current:p&&pt?match(p,pt):null,source:point?'Punto manual':'Geoapify',precision:point?'Seleccionado':'Inmueble'};
 });
 app.post('/coverage/preview',async req=>{
 await requireStaff(req,['administracion']);
 const {plan,point}=req.body as {plan:Plan;point?:number[]};
 validate(plan);return {draft:point?match(plan,point):null};
 });
 app.post('/coverage',async req=>{
 const actor=await requireStaff(req,['administracion']);
 const {plan,revision,publish}=req.body as {plan:Plan;revision:number;publish:boolean};
 validate(plan);
 if(publish&&!plan.zones.length)invalid('Dibuja una zona');
 const c=await db.connect();
 try{
 await c.query('BEGIN');
 await c.query('LOCK TABLE coverage_maps IN EXCLUSIVE MODE');
 if((await c.query('SELECT coalesce(max(revision),0) AS n FROM coverage_maps')).rows[0].n!==revision)throw new ApiError(409,'El mapa cambió. Recarga antes de guardar');
 const id=(await c.query('INSERT INTO coverage_maps(content,published,author) VALUES($1,$2,$3) RETURNING revision',[plan,publish,actor.id])).rows[0].revision;
 if(publish){
 await c.query('UPDATE v2_coverage_zones SET active=false WHERE active');
 for(const zone of plan.zones){
 const rate=plan.rates.find(t=>t.id===zone.rate)!;
 zone.zoneId=(await c.query("INSERT INTO v2_coverage_zones(municipality,neighborhood,fee_cents,active,map_revision) VALUES($1,$2,$3,true,$4) RETURNING id",['Mapa '+id,zone.name+' · '+zone.id,rate.price*100,id])).rows[0].id;
 }
 await c.query('UPDATE coverage_maps SET content=$1 WHERE revision=$2',[plan,id]);
 }
 await c.query('COMMIT');return {revision:id};
 }catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
 });
};

export async function resolveZone(address:string,c:Pick<PoolClient,'query'>=db){
 const plan=await live(c);if(!plan)return null;
 const pt=await locate(address);
 if(!pt)throw new ApiError(409,'Indica dirección completa y municipio o verifica la ubicación en Cobertura');
 const hit=match(plan,pt);
 if(!hit)throw new ApiError(409,'Dirección fuera de cobertura');
 return hit;
}
