// Coordinates stay transient and use GeoJSON longitude/latitude order.
type Result = {
  formatted_address:string;
  types:string[];
  partial_match?:boolean;
  address_components:{types:string[];long_name:string}[];
  geometry:{location_type:string;location:{lat:number;lng:number}};
};
export type AddressCheck = {kind:'unavailable'|'incomplete'} | {kind:'exact';point:[number,number]} | {kind:'confirm';label:string};

export function streetInput(text:string){
  // Extract only street nomenclature and municipality, omitting patient details.
  const street=text.match(/\b(?:carrera|cra|kr|calle|cll?|avenida|av|diagonal|dg|transversal|tv)\.?\s*\d{1,4}\s?[a-z]?(?:\s+bis)?(?:\s+(?:norte|sur|este|oeste))?\s*(?:#|n[o°º]\.?)?\s*\d{1,4}[a-z]?\s*[-–]\s*\d{1,4}\b/i);
  const city=text.match(/\b(?:bucaramanga|floridablanca|gir[oó]n|piedecuesta)\b/i);
  return street&&city?street[0].trim()+', '+city[0]+', Santander':null;
}
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();

async function lookup(address:string):Promise<AddressCheck>{
  const key=process.env.GOOGLE_GEOCODING_KEY;
  if(!key)return {kind:'unavailable'};
  const text=streetInput(address);
  if(!text)return {kind:'incomplete'};
  try{
    const q=new URLSearchParams({address:text,language:'es',components:'country:CO',key});
    const res=await fetch('https://maps.googleapis.com/maps/api/geocode/json?'+q,
      {signal:AbortSignal.timeout(3000),redirect:'error'});
    if(!res.ok)return {kind:'unavailable'};
    const data=await res.json() as {status:string;results:Result[]};
    if(data.status!=='OK')return {kind:data.status==='ZERO_RESULTS'?'incomplete':'unavailable'};
    const [item]=data.results;
    if(!item||data.results.length!==1||!item.types.some(t=>['street_address','premise','subpremise'].includes(t)))
      return {kind:'incomplete'};
    const city=item.address_components.find(c=>c.types.includes('locality'))?.long_name;
    const {lat,lng}=item.geometry.location;
    if(!city||fold(city)!==fold(text.split(', ')[1]!)||!Number.isFinite(lat)||!Number.isFinite(lng)||
       !item.address_components.some(c=>c.types.includes('street_number'))||!item.formatted_address)
      return {kind:'incomplete'};
    const number=item.address_components.find(c=>c.types.includes('street_number'))?.long_name;
    const expected=text.match(/(\d+[a-z]?\s*[-–]\s*\d+),/i)?.[1];
    const clean=(v:string)=>fold(v).replace(/\s/g,'').replace('–','-');
    if(Math.abs(lat)>90||Math.abs(lng)>180)return {kind:'incomplete'};
    if(number&&expected&&clean(number)===clean(expected)&&!item.partial_match&&item.geometry.location_type==='ROOFTOP')
      return {kind:'exact',point:[lng,lat]};
    return {kind:'confirm',label:item.formatted_address};
  }catch{return {kind:'unavailable'}}
}

export async function checkAddress(address:string):Promise<AddressCheck>{
  const first=await lookup(address);
  return first.kind==='unavailable'&&process.env.GOOGLE_GEOCODING_KEY?lookup(address):first;
}
