export interface OffNutrition { kcal:number|null; protein:number|null; carbs:number|null; fat:number|null; fiber:number|null }
export interface OffProduct {
  code:string; name:string; brand:string|null; quantity:string|null;
  nutrition:OffNutrition; url:string; completeness:number|null;
}
interface OffResponse { products?:Array<Record<string,unknown>>; count?:number }
const cache = new Map<string,OffProduct[]>();
let lastRequestAt = 0;
const numberValue = (value:unknown):number|null => {
  if(typeof value !== 'number' && typeof value !== 'string') return null;
  const n=Number(String(value).replace(',','.'));
  return Number.isFinite(n) && n>=0 ? n : null;
};
function mapProduct(raw:Record<string,unknown>):OffProduct|null {
  const code=String(raw.code??'').trim();
  const name=String(raw.product_name??'').trim();
  const brands=String(raw.brands??'').split(',').map(s=>s.trim()).filter(Boolean)[0]??null;
  const nutriments=(raw.nutriments&&typeof raw.nutriments==='object')?raw.nutriments as Record<string,unknown>:{};
  const direct=numberValue(nutriments['energy-kcal_100g']);
  const kj=numberValue(nutriments['energy_100g']);
  const kcal=direct??(kj===null?null:kj/4.184);
  if(!code||!name||kcal===null) return null;
  return {
    code,name,brand:brands,quantity:raw.quantity?String(raw.quantity):null,
    nutrition:{
      kcal,
      protein:numberValue(nutriments['proteins_100g']),
      carbs:numberValue(nutriments['carbohydrates_100g']),
      fat:numberValue(nutriments['fat_100g']),
      fiber:numberValue(nutriments['fiber_100g']),
    },
    url:'https://world.openfoodfacts.org/product/'+encodeURIComponent(code),
    completeness:numberValue(raw.completeness),
  };
}

/** Open Food Facts : 10 recherches/minute/IP. Recherche sur clic, jamais à chaque frappe. */
export async function searchOpenFoodFacts(query:string):Promise<OffProduct[]> {
  const term=query.trim().replace(/\s+/g,' ');
  if(term.length<3) throw new Error('Saisis au moins 3 caractères.');
  const key=term.toLocaleLowerCase('fr');
  const cached=cache.get(key);
  if(cached) return cached;
  const wait=6500-(Date.now()-lastRequestAt);
  if(lastRequestAt&&wait>0) throw new Error('Pour respecter la limite Open Food Facts, attends encore '+Math.ceil(wait/1000)+' seconde(s) avant une nouvelle recherche.');
  lastRequestAt=Date.now();
  const params=new URLSearchParams({
    search_terms:term,search_simple:'1',action:'process',json:'1',lc:'fr',page_size:'10',
    fields:'code,product_name,brands,quantity,nutriments,completeness',
  });
  const response=await fetch('https://world.openfoodfacts.org/cgi/search.pl?'+params.toString(),{headers:{Accept:'application/json'}});
  if(response.status===429||response.status===503) throw new Error('Open Food Facts limite momentanément les recherches. Réessaie un peu plus tard.');
  if(!response.ok) throw new Error('Open Food Facts est indisponible (HTTP '+response.status+').');
  const data=await response.json() as OffResponse;
  const products=(data.products??[]).map(mapProduct).filter((p):p is OffProduct=>p!==null).slice(0,10);
  cache.set(key,products);
  return products;
}
