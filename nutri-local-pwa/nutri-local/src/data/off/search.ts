export interface OffNutrition { kcal:number|null; protein:number|null; carbs:number|null; fat:number|null; fiber:number|null }
export interface OffProduct {
  code:string; name:string; brand:string|null; quantity:string|null;
  nutrition:OffNutrition; url:string; completeness:number|null;
}
type RawProduct=Record<string,unknown>;
const cache=new Map<string,OffProduct[]>();
const barcodeCache=new Map<string,OffProduct>();
let lastRequestAt=0;
let lastBarcodeRequestAt=0;
const numberValue=(value:unknown):number|null=>{
  if(typeof value!=='number'&&typeof value!=='string') return null;
  const n=Number(String(value).replace(',','.'));
  return Number.isFinite(n)&&n>=0?n:null;
};
function mapProduct(hit:RawProduct, requireKcal = true):OffProduct|null {
  const raw=(hit._source&&typeof hit._source==='object'?hit._source:hit) as RawProduct;
  const code=String(raw.code??raw.id??'').trim();
  const name=String(raw.product_name_fr??raw.product_name??raw.product_name_en??'').trim();
  const brands=String(raw.brands??'').split(',').map(s=>s.trim()).filter(Boolean)[0]??null;
  const n=(raw.nutriments&&typeof raw.nutriments==='object'?raw.nutriments:{}) as RawProduct;
  const direct=numberValue(n['energy-kcal_100g']??raw['nutriments.energy-kcal_100g']);
  const kj=numberValue(n['energy_100g']??raw['nutriments.energy_100g']);
  const kcal=direct??(kj===null?null:kj/4.184);
  if(!code||!name||(requireKcal&&kcal===null)) return null;
  return {code,name,brand:brands,quantity:raw.quantity?String(raw.quantity):null,
    nutrition:{kcal,protein:numberValue(n.proteins_100g??raw['nutriments.proteins_100g']),carbs:numberValue(n.carbohydrates_100g??raw['nutriments.carbohydrates_100g']),fat:numberValue(n.fat_100g??raw['nutriments.fat_100g']),fiber:numberValue(n.fiber_100g??raw['nutriments.fiber_100g'])},
    url:'https://world.openfoodfacts.org/product/'+encodeURIComponent(code),completeness:numberValue(raw.completeness)};
}
async function requestJson(url:string):Promise<unknown>{
  const controller=new AbortController();
  const timeout=window.setTimeout(()=>controller.abort(),12000);
  try{
    const response=await fetch(url,{headers:{Accept:'application/json'},signal:controller.signal});
    if(!response.ok) throw new Error('HTTP '+response.status);
    return await response.json();
  }finally{window.clearTimeout(timeout);}
}
function extractProducts(data:unknown):RawProduct[]{
  if(!data||typeof data!=='object') return [];
  const obj=data as Record<string,unknown>;
  if(Array.isArray(obj.products)) return obj.products as RawProduct[];
  if(Array.isArray(obj.hits)) return (obj.hits as RawProduct[]).map(hit=>(hit._source&&typeof hit._source==='object'?hit._source:hit) as RawProduct);
  return [];
}
/** Recherche produits avec Search-a-licious puis repli sur l'API historique officielle. */
export async function searchOpenFoodFacts(query:string):Promise<OffProduct[]>{
  const term=query.trim().replace(/\s+/g,' ');
  if(term.length<3) throw new Error('Saisis au moins 3 caractères.');
  const key=term.toLocaleLowerCase('fr');
  if(cache.has(key)) return cache.get(key)!;
  const wait=6500-(Date.now()-lastRequestAt);
  if(lastRequestAt&&wait>0) throw new Error('Patiente encore '+Math.ceil(wait/1000)+' seconde(s) avant une nouvelle recherche Open Food Facts.');
  lastRequestAt=Date.now();
  const fields='code,product_name,product_name_fr,brands,quantity,nutriments,completeness';
  const modern=new URLSearchParams({q:term,page:'1',page_size:'10',langs:'fr,en',fields});
  const legacy=new URLSearchParams({search_terms:term,search_simple:'1',action:'process',json:'1',page:'1',page_size:'10',fields,lc:'fr'});
  let firstError:unknown=null;
  try{
    const data=await requestJson('https://search.openfoodfacts.org/search?'+modern.toString());
    const products=extractProducts(data).map(hit=>mapProduct(hit)).filter((p):p is OffProduct=>p!==null).slice(0,10);
    if(products.length){cache.set(key,products);return products;}
    firstError=new Error('Le moteur récent n’a renvoyé aucun produit exploitable.');
  }catch(error){firstError=error;}
  try{
    const data=await requestJson('https://world.openfoodfacts.org/cgi/search.pl?'+legacy.toString());
    const products=extractProducts(data).map(hit=>mapProduct(hit)).filter((p):p is OffProduct=>p!==null).slice(0,10);
    if(products.length){cache.set(key,products);return products;}
    if(!firstError) firstError=new Error('Aucun produit correspondant avec des valeurs nutritionnelles complètes.');
    throw firstError;
  }catch(error){
    if(error instanceof Error&&error.name==='AbortError') throw new Error('La recherche Open Food Facts prend trop de temps. Vérifie ta connexion puis réessaie.');
    if(error instanceof TypeError) throw new Error('Impossible de joindre Open Food Facts. Vérifie ta connexion Internet puis réessaie.');
    if(error instanceof Error&&error.message.includes('HTTP')) throw new Error('Open Food Facts est momentanément indisponible. Réessaie dans un instant.');
    if(error instanceof Error) throw error;
    throw new Error('La recherche Open Food Facts a échoué. Réessaie dans un instant.');
  }
}


/** Normalize GTINs returned by barcode readers or typed with visual separators. */
export function normalizeBarcodeInput(input: string): string {
  let value = input.trim();
  // Some readers prepend GS1 symbology identifiers such as ]E0 or ]C1.
  if (value.startsWith(']E0') || value.startsWith(']C1') || value.startsWith(']d2') || value.startsWith(']Q3')) value = value.slice(3);
  value = value.replace(/[\s-]/g, '');
  return /^\d{8,14}$/.test(value) ? value : '';
}

/** Retrieve one food by its EAN/UPC barcode using the official Open Food Facts product API. */
export async function getOpenFoodFactsByCode(input: string): Promise<OffProduct> {
  const code = normalizeBarcodeInput(input);
  if (!code) throw new Error('Code invalide : saisis un code EAN/UPC composé de 8 à 14 chiffres. Les espaces et tirets sont acceptés.');
  const cached = barcodeCache.get(code);
  if (cached) return cached;
  const wait = 4000 - (Date.now() - lastBarcodeRequestAt);
  if (lastBarcodeRequestAt && wait > 0) {
    throw new Error('Pour respecter les limites gratuites d’Open Food Facts, patiente encore ' + Math.ceil(wait / 1000) + ' seconde(s) avant un autre scan.');
  }
  lastBarcodeRequestAt = Date.now();
  const fields = 'code,product_name,product_name_fr,brands,quantity,nutriments,completeness';
  const url = 'https://world.openfoodfacts.org/api/v3/product/' + encodeURIComponent(code) +
    '.json?' + new URLSearchParams({fields, lc: 'fr', cc: 'fr'}).toString();
  try {
    const data = await requestJson(url);
    if (!data || typeof data !== 'object') throw new Error('Réponse Open Food Facts invalide.');
    const payload = data as Record<string, unknown>;
    const raw = payload.product && typeof payload.product === 'object' ? payload.product as RawProduct : null;
    if (!raw) throw new Error('Ce produit n’a pas été trouvé dans Open Food Facts.');
    const product = mapProduct({...raw, code: String(raw.code ?? raw._id ?? code)}, false);
    if (!product) throw new Error('La fiche existe, mais son nom ou ses informations principales ne sont pas exploitables.');
    barcodeCache.set(code, product);
    return product;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new Error('La consultation Open Food Facts a pris trop de temps. Vérifie ta connexion puis réessaie.');
    if (error instanceof TypeError) throw new Error('Impossible de joindre Open Food Facts. Vérifie ta connexion Internet.');
    if (error instanceof Error && error.message.includes('HTTP')) throw new Error('Open Food Facts est momentanément indisponible. Réessaie dans un instant.');
    if (error instanceof Error) throw error;
    throw new Error('La recherche par code-barres a échoué.');
  }
}
