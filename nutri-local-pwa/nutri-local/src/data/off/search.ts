export interface OffNutrition { kcal:number|null; protein:number|null; carbs:number|null; fat:number|null; fiber:number|null }
export interface OffProduct {
  code:string; name:string; brand:string|null; quantity:string|null;
  nutrition:OffNutrition; url:string; completeness:number|null;
}
interface SearchResponse {
  hits?:Array<Record<string,unknown>>|{hits?:Array<Record<string,unknown>>};
  count?:number;
}
const cache = new Map<string,OffProduct[]>();
let lastRequestAt = 0;
const numberValue = (value:unknown):number|null => {
  if(typeof value !== 'number' && typeof value !== 'string') return null;
  const n=Number(String(value).replace(',','.'));
  return Number.isFinite(n) && n>=0 ? n : null;
};
function localized(value:unknown):string {
  if(typeof value==='string') return value.trim();
  if(value&&typeof value==='object') {
    const values=value as Record<string,unknown>;
    for(const key of ['fr','en']) if(typeof values[key]==='string'&&values[key]) return String(values[key]).trim();
    const first=Object.values(values).find(x=>typeof x==='string'&&x);
    return typeof first==='string'?first.trim():'';
  }
  return '';
}
function mapProduct(hit:Record<string,unknown>):OffProduct|null {
  const raw=(hit._source&&typeof hit._source==='object'?hit._source:hit) as Record<string,unknown>;
  const code=String(raw.code??raw.id??'').trim();
  const name=localized(raw.product_name_fr??raw.product_name??raw.product_name_en??raw.product_name);
  const brandValue=raw.brands;
  const brands=(Array.isArray(brandValue)?brandValue.map(String):String(brandValue??'').split(','))
    .map(s=>s.trim()).filter(Boolean)[0]??null;
  const nutriments=(raw.nutriments&&typeof raw.nutriments==='object')?raw.nutriments as Record<string,unknown>:{};
  const direct=numberValue(nutriments['energy-kcal_100g']??raw['nutriments.energy-kcal_100g']);
  const kj=numberValue(nutriments['energy_100g']??raw['nutriments.energy_100g']);
  const kcal=direct??(kj===null?null:kj/4.184);
  if(!code||!name||kcal===null) return null;
  return {
    code,name,brand:brands,quantity:raw.quantity?String(raw.quantity):null,
    nutrition:{
      kcal,
      protein:numberValue(nutriments['proteins_100g']??raw['nutriments.proteins_100g']),
      carbs:numberValue(nutriments['carbohydrates_100g']??raw['nutriments.carbohydrates_100g']),
      fat:numberValue(nutriments['fat_100g']??raw['nutriments.fat_100g']),
      fiber:numberValue(nutriments['fiber_100g']??raw['nutriments.fiber_100g']),
    },
    url:'https://world.openfoodfacts.org/product/'+encodeURIComponent(code),
    completeness:numberValue(raw.completeness),
  };
}

/** Recherche plein texte via Search-a-licious, le moteur de recherche actuel d'Open Food Facts. */
export async function searchOpenFoodFacts(query:string):Promise<OffProduct[]> {
  const term=query.trim().replace(/\s+/g,' ');
  if(term.length<3) throw new Error('Saisis au moins 3 caractères.');
  const key=term.toLocaleLowerCase('fr');
  const cached=cache.get(key);
  if(cached) return cached;
  const wait=6500-(Date.now()-lastRequestAt);
  if(lastRequestAt&&wait>0) throw new Error('Pour respecter la limite Open Food Facts, attends encore '+Math.ceil(wait/1000)+' seconde(s) avant une nouvelle recherche.');
  const params=new URLSearchParams({
    q:term,page:'1',page_size:'10',langs:'fr,en',
    fields:'code,product_name,brands,quantity,nutriments,completeness',
  });
  const controller=new AbortController();
  const timeout=window.setTimeout(()=>controller.abort(),12000);
  try {
    lastRequestAt=Date.now();
    const response=await fetch('https://search.openfoodfacts.org/search?'+params.toString(),{
      method:'GET',headers:{Accept:'application/json'},signal:controller.signal,
    });
    if(response.status===429||response.status===503) throw new Error('Le moteur Open Food Facts est momentanément saturé. Réessaie dans une minute.');
    if(!response.ok) throw new Error('Open Food Facts est indisponible (HTTP '+response.status+').');
    let data:SearchResponse;
    try { data=await response.json() as SearchResponse; }
    catch { throw new Error('Open Food Facts a renvoyé une réponse illisible. Réessaie dans un instant.'); }
    const rawHits=Array.isArray(data.hits)?data.hits:
      data.hits&&Array.isArray(data.hits.hits)?data.hits.hits:[];
    const products=rawHits.map(mapProduct).filter((p):p is OffProduct=>p!==null).slice(0,10);
    cache.set(key,products);
    return products;
  } catch(error) {
    if(error instanceof Error&&error.name==='AbortError') throw new Error('La recherche Open Food Facts prend trop de temps. Vérifie ta connexion puis réessaie.');
    if(error instanceof TypeError) throw new Error('Impossible de joindre Open Food Facts. Vérifie ta connexion Internet puis réessaie.');
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}
