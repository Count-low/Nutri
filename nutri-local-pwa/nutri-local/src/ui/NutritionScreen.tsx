import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, useRef } from 'react';
import type { Runtime } from '../runtime.ts';
import { DataScreen } from './DataScreen.tsx';
import {
  addCategory, addFoodLog, deleteLogEntry, goalsForDate, listCategories, listFoods, listLogForDate,
  archiveFood, nutritionFor, recipeNutrition, saveIngredient, saveRecipe, setGoals, today,
  type CategoryRow, type FoodRow, type LogRow, type Nutrition, type IngredientSnapshot,
} from '../domain/journal.ts';
import { FoodAutocomplete } from './FoodAutocomplete.tsx';
import { getOpenFoodFactsByCode, searchOpenFoodFacts, type OffProduct } from '../data/off/search.ts';
import { read, req } from '../data/idb/writer.ts';
import { StatsDashboard } from './StatsDashboard.tsx';
import { CloudSyncPill } from './CloudSyncPill.tsx';
import { cloudSyncStatus } from '../data/cloudSync.ts';
import { AccountSettings } from './AccountSettings.tsx';
import { SocialScreen } from './SocialScreen.tsx';
import { ProfileScreen } from './ProfileScreen.tsx';
import { ConversationScreen } from './ConversationScreen.tsx';
import { PublicProfileScreen } from './PublicProfileScreen.tsx';
import { BarcodeScanner } from './FoodScanners.tsx';

type Tab = 'social' | 'conversations' | 'nutrition' | 'stats' | 'profile';
type Modal = 'log' | 'category' | null;
const nowTime = () => new Date().toTimeString().slice(0,5);
const num = (v: string) => v.trim() === '' ? null : Number(v.replace(',', '.'));
const f = (v: number | null, digits = 0) => v === null || !Number.isFinite(v) ? '—' : new Intl.NumberFormat('fr-FR',{maximumFractionDigits:digits,minimumFractionDigits:digits}).format(v);
const dayLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
const totals = (items: LogRow[]): Nutrition => {
  const keys = ['kcal','protein','carbs','fat','fiber'] as const;
  const out: Nutrition = {kcal:0,protein:0,carbs:0,fat:0,fiber:0};
  for (const k of keys) {
    const source = items.map(i => ({
      kcal:i.snap_kcal_100,protein:i.snap_protein_100,carbs:i.snap_carbs_100,fat:i.snap_fat_100,fiber:i.snap_fiber_100
    })[k]);
    out[k] = source.every(x => x !== null) ? items.reduce((a,i) => a + ((i as unknown as Record<string,number|null>)[`snap_${k}_100`] ?? 0) * i.quantity / 100,0) : null;
  }
  return out;
};
const fromFood = (food: FoodRow): Nutrition => ({kcal:food.kcal_100,protein:food.protein_100,carbs:food.carbs_100,fat:food.fat_100,fiber:food.fiber_100});
const blankN = () => ({kcal:'',protein:'',carbs:'',fat:'',fiber:''});
const normalizeName = (s:string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').trim();
interface CiqualFood { c:string; n:string; g:string|null; k:number|null; p:number|null; h:number|null; l:number|null; f:number|null; s:number|null; sf:number|null; sa:number|null; ca:number|null; fe:number|null; na:number|null; }

function MacroLine({n, compact=false}:{n:Nutrition;compact?:boolean}) {
  return <div className={compact?'macroline compact':'macroline'}>
    <span><b>{f(n.kcal)}</b><small>kcal</small></span>
    <span><b>{f(n.protein,1)} g</b><small>Protéines</small></span>
    <span><b>{f(n.carbs,1)} g</b><small>Glucides</small></span>
    <span><b>{f(n.fat,1)} g</b><small>Lipides</small></span>
  </div>;
}

export function NutritionScreen({rt,profileName,email,onUpdatePseudonym,onSignOut}:{rt:Runtime;profileName:string;email:string;onUpdatePseudonym:(name:string)=>Promise<void>;onSignOut:()=>void}) {
  const [tab,setTab]=useState<Tab>('social');
  const [nutritionSection,setNutritionSection]=useState<'journal'|'foods'>('journal');
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [publicProfileId,setPublicProfileId]=useState<string|null>(null);
  const [theme,setTheme]=useState<'dark'|'light'>(()=>{try{return (localStorage.getItem('nutri-theme') as 'dark'|'light')||'dark';}catch{return 'dark';}});
  const [socialDraft,setSocialDraft]=useState<{content:string;type:'meal'}|null>(null);
  const [date,setDate]=useState(today());
  const [foods,setFoods]=useState<FoodRow[]>([]);
  const [categories,setCategories]=useState<CategoryRow[]>([]);
  const [entries,setEntries]=useState<LogRow[]>([]);
  const [goal,setGoal]=useState<Awaited<ReturnType<typeof goalsForDate>>>(null);
  const [modal,setModal]=useState<Modal>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [refreshing,setRefreshing]=useState(false);
  const [foodSearch,setFoodSearch]=useState('');
  const [logFood,setLogFood]=useState('');
  const [logGrams,setLogGrams]=useState('100');
  const [logCategory,setLogCategory]=useState('cat_lunch');
  const [logTime,setLogTime]=useState(nowTime());
  const [categoryName,setCategoryName]=useState('');
  const [newFoodName,setNewFoodName]=useState('');
  const [newFoodN,setNewFoodN]=useState(blankN());
  const [recipeName,setRecipeName]=useState('');
  const [recipeLines,setRecipeLines]=useState<Array<{foodId:string;grams:string}>>([{foodId:'',grams:'100'}]);
  const [goalCalories,setGoalCalories]=useState('');
  const [goalProtein,setGoalProtein]=useState('');
  const [goalCarbs,setGoalCarbs]=useState('');
  const [goalFat,setGoalFat]=useState('');
  const [history,setHistory]=useState<Array<{date:string; n:Nutrition; count:number}>>([]);
  const [ciqualFoods,setCiqualFoods]=useState<CiqualFood[]>([]);
  const [ciqualQuery,setCiqualQuery]=useState('');
  const [ciqualError,setCiqualError]=useState('');
  const [offQuery,setOffQuery]=useState('');
  const [offProducts,setOffProducts]=useState<OffProduct[]>([]);
  const [offError,setOffError]=useState('');
  const [offLoading,setOffLoading]=useState(false);
  const [recipeSearch,setRecipeSearch]=useState('');
  const [manualFormOpen,setManualFormOpen]=useState(false);
  const manualFormRef=useRef<HTMLDetailsElement|null>(null);
  const [barcodeLoading,setBarcodeLoading]=useState(false);
  const [barcodeError,setBarcodeError]=useState('');
  const [scannedProduct,setScannedProduct]=useState<OffProduct|null>(null);
  const [draftSource,setDraftSource]=useState<'manual'|'off'>('manual');
  const [draftProduct,setDraftProduct]=useState<OffProduct|null>(null);
  const cloudState = useSyncExternalStore(cloudSyncStatus.subscribe, cloudSyncStatus.getSnapshot);
  useEffect(()=>{document.documentElement.dataset.theme=theme;try{localStorage.setItem('nutri-theme',theme);}catch{}},[theme]);
  const shareMeal=(cat:CategoryRow, group:LogRow[], n:Nutrition)=>{
    const lines=group.map(item=>`• ${item.snap_name} — ${f(item.quantity,0)} g`).join('\\n');
    const content=`Mon repas · ${cat.name}\\n${lines}\\n\\n${f(n.kcal)} kcal · Protéines ${f(n.protein,1)} g · Glucides ${f(n.carbs,1)} g · Lipides ${f(n.fat,1)} g`;
    setSocialDraft({content,type:'meal'});setTab('social');
  };

  const refresh = useCallback(async () => {
    const started=performance.now();
    setRefreshing(true);
    try {
      const [fs,cs,es,g] = await Promise.all([listFoods(rt.db),listCategories(rt.db),listLogForDate(rt.db,date),goalsForDate(rt.db,date)]);
      setFoods(fs); setCategories(cs); setEntries(es); setGoal(g);
      setLogCategory(cs.some(c=>c.id===logCategory)?logCategory:(cs[0]?.id ?? ''));
      setGoalCalories(g?.calories_kcal == null ? '' : String(g.calories_kcal));
      setGoalProtein(g?.protein_g == null ? '' : String(g.protein_g));
      setGoalCarbs(g?.carbs_g == null ? '' : String(g.carbs_g));
      setGoalFat(g?.fat_g == null ? '' : String(g.fat_g));
      const all = await read(rt.db,['food_log_entries'],async tx => await req(tx.objectStore('food_log_entries').getAll()) as LogRow[]);
      const rows: Array<{date:string;n:Nutrition;count:number}> = [];
      for(let i=6;i>=0;i--){
        const d=new Date(`${date}T12:00:00`); d.setDate(d.getDate()-i);
        const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
        const day=all.filter(x=>x.log_date===key&&!x.deleted_at);
        if(day.length) rows.push({date:key,n:totals(day),count:day.length});
      }
      setHistory(rows);
    } finally {
      const remaining=180-(performance.now()-started);
      if(remaining>0) await new Promise(resolve=>window.setTimeout(resolve,remaining));
      setRefreshing(false);
    }
  },[rt.db,date,logCategory]);

  useEffect(()=>{void refresh().catch(e=>setError(e instanceof Error?e.message:String(e)));},[refresh]);
  useEffect(()=>{ if(cloudState.kind==='synced') void refresh().catch(e=>setError(e instanceof Error?e.message:String(e))); },[cloudState,refresh]);
  useEffect(()=>{
    let cancelled=false;
    fetch(import.meta.env.BASE_URL+'ciqual-2025.json')
      .then(response=>{if(!response.ok) throw new Error('La base Ciqual locale est indisponible.'); return response.json();})
      .then(data=>{if(!cancelled) setCiqualFoods(Array.isArray(data.foods)?data.foods:[]);})
      .catch(e=>{if(!cancelled) setCiqualError(e instanceof Error?e.message:String(e));});
    return ()=>{cancelled=true;};
  },[]);

  const daily=useMemo(()=>totals(entries),[entries]);
  const activeFoods=useMemo(()=>foods.filter(x=>x.kind==='ingredient'),[foods]);
  const savedRecipes=useMemo(()=>foods.filter(x=>x.kind==='recipe'),[foods]);
  const filtered=useMemo(()=>activeFoods.filter(x=>normalizeName(x.name).includes(normalizeName(foodSearch))).slice(0,10),[activeFoods,foodSearch]);
  const filteredRecipes=useMemo(()=>savedRecipes.filter(x=>normalizeName(x.name).includes(normalizeName(recipeSearch))).slice(0,10),[savedRecipes,recipeSearch]);
  const ciqualMatches=useMemo(()=>{
    const q=normalizeName(ciqualQuery);
    if(q.length<3) return [];
    return ciqualFoods.filter(x=>x.k!==null&&normalizeName(x.n).includes(q))
      .sort((a,b)=>Number(normalizeName(b.n).startsWith(q))-Number(normalizeName(a.n).startsWith(q))||a.n.localeCompare(b.n,'fr')).slice(0,10);
  },[ciqualFoods,ciqualQuery]);
  const selectedFood=foods.find(x=>x.id===logFood) ?? null;
  const selectedN=selectedFood ? nutritionFor(fromFood(selectedFood),Number(logGrams)||0) : null;

  const run = async (fn:()=>Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); await refresh(); }
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  };
  const submitLog = () => {
    if(!selectedFood){setError('Choisis un aliment ou une recette.');return;}
    if(!logCategory){setError('Aucune catégorie de repas disponible.');return;}
    void run(async()=>{await addFoodLog(rt.writer,selectedFood,logCategory,date,logTime,Number(logGrams));setModal(null);setLogGrams('100');});
  };
  const openIngredientForm = () => {
    setManualFormOpen(true);
    window.setTimeout(()=>manualFormRef.current?.scrollIntoView({behavior:'smooth',block:'center'}),100);
  };
  const submitFood = () => {
    const nutrition: Nutrition={kcal:num(newFoodN.kcal),protein:num(newFoodN.protein),carbs:num(newFoodN.carbs),fat:num(newFoodN.fat),fiber:num(newFoodN.fiber)};
    if(!newFoodName.trim()){setError('Donne un nom à cet ingrédient.');openIngredientForm();return;}
    if(['kcal','protein','carbs','fat'].some(k=>newFoodN[k as keyof typeof newFoodN].trim()==='')){setError('Renseigne les kcal, protéines, glucides et lipides pour 100 g.');openIngredientForm();return;}
    void run(async()=>{
      await saveIngredient(rt.writer,{
        name:newFoodName,brand:draftProduct?.brand??undefined,basis:'g',nutrition,
        origin:draftSource==='off'?'off_copy':'manual',
        originRef:draftSource==='off'&&draftProduct?'off:'+draftProduct.code:null,
        notes:draftSource==='off'&&draftProduct
          ? 'Source : Open Food Facts (fiche '+draftProduct.url+'). Valeurs à vérifier sur l’emballage.'
          : null,
      });
      setNewFoodName('');setNewFoodN(blankN());setDraftSource('manual');setDraftProduct(null);setScannedProduct(null);setManualFormOpen(false);
    });
  };
  const addCiqualFood = (item:CiqualFood) => void run(async()=>{
    await saveIngredient(rt.writer,{name:item.n,basis:'g',nutrition:{kcal:item.k,protein:item.p,carbs:item.h,fat:item.l,fiber:item.f},origin:'reference_copy',originRef:'ciqual:'+item.c,notes:'Source : Anses, Table Ciqual 2025 (DOI 10.57745/RDMHWY). Valeurs pour 100 g.'});
  });
  const runOffSearch = async () => {
    if(offQuery.trim().length<3){setOffError('Saisis au moins 3 caractères.');return;}
    setOffLoading(true);setOffError('');setOffProducts([]);
    try { setOffProducts(await searchOpenFoodFacts(offQuery)); }
    catch(e){setOffError(e instanceof Error?e.message:String(e));}
    finally {setOffLoading(false);}
  };
  const lookupBarcode = async (code:string) => {
    setBarcodeLoading(true);setBarcodeError('');setScannedProduct(null);
    try {
      const product=await getOpenFoodFactsByCode(code);
      setScannedProduct(product);setDraftProduct(product);setDraftSource('off');setNewFoodName(product.name);
      setNewFoodN({
        kcal:product.nutrition.kcal===null?'':String(Math.round(product.nutrition.kcal*10)/10),
        protein:product.nutrition.protein===null?'':String(product.nutrition.protein),
        carbs:product.nutrition.carbs===null?'':String(product.nutrition.carbs),
        fat:product.nutrition.fat===null?'':String(product.nutrition.fat),
        fiber:product.nutrition.fiber===null?'':String(product.nutrition.fiber),
      });
      openIngredientForm();
    } catch(e) {setBarcodeError(e instanceof Error?e.message:String(e));}
    finally {setBarcodeLoading(false);}
  };
  const addOffFood = (product:OffProduct) => void run(async()=>{
    await saveIngredient(rt.writer,{name:product.name,brand:product.brand??undefined,basis:'g',nutrition:product.nutrition,origin:'off_copy',originRef:'off:'+product.code,notes:'Source : Open Food Facts (fiche '+product.url+'). Valeurs déclarées par la communauté, à vérifier sur l’emballage.'});
  });
  const removeFood = (food:FoodRow) => {
    if(!window.confirm('Retirer « '+food.name+' » de tes aliments enregistrés ? Les repas déjà inscrits et les recettes conserveront leurs valeurs historiques.')) return;
    void run(()=>archiveFood(rt.writer,food.id));
  };
  const recipeSnapshots = (): IngredientSnapshot[] => recipeLines.map(line=>{
    const food=foods.find(x=>x.id===line.foodId);
    if(!food) throw new Error('Choisis un aliment pour chaque ligne de la recette.');
    const grams=Number(line.grams);
    if(!Number.isFinite(grams)||grams<=0) throw new Error('Chaque ingrédient doit avoir une quantité positive.');
    return {foodId:food.id,name:food.name,quantity_g:grams,nutrition:fromFood(food)};
  });
  const previewIngredients = useMemo(()=>recipeLines.flatMap(line=>{
    const food=foods.find(x=>x.id===line.foodId); const grams=Number(line.grams);
    return food&&grams>0?[{foodId:food.id,name:food.name,quantity_g:grams,nutrition:fromFood(food)}]:[];
  }),[recipeLines,foods]);
  const recipeWeight=previewIngredients.reduce((a,x)=>a+x.quantity_g,0);
  const recipePreview=recipeWeight?recipeNutrition(previewIngredients,recipeWeight):null;
  const submitRecipe=()=>{try{const ingredients=recipeSnapshots();void run(async()=>{await saveRecipe(rt.writer,recipeName,ingredients);setRecipeName('');setRecipeLines([{foodId:'',grams:'100'}]);setTab('nutrition');setNutritionSection('foods');});}catch(e){setError(e instanceof Error?e.message:String(e));}};
  const saveCategory=()=>void run(async()=>{const row=await addCategory(rt.writer,categoryName);setCategoryName('');setLogCategory(row.id);setModal(null);});
  const saveGoal=()=>void run(async()=>{await setGoals(rt.writer,date,{calories:Number(goalCalories),kcal:null,protein:num(goalProtein),carbs:num(goalCarbs),fat:num(goalFat),fiber:null});});

  const shiftDate=(delta:number)=>{const d=new Date(`${date}T12:00:00`);d.setDate(d.getDate()+delta);setDate(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`);};
  const progress=goal?.calories_kcal && goal.calories_kcal>0 ? Math.min(100,(daily.kcal??0)/goal.calories_kcal*100):null;

  return <div className={tab === 'nutrition' ? 'nutrition-shell has-journal-subnav' : 'nutrition-shell'}>
    <header className="appbar"><div className="appbar-inner"><div className="brand">Nutri-Local</div><div className="appbar-actions"><button type="button" className="settings-gear-button" title="Ouvrir les réglages" aria-label="Ouvrir les réglages" aria-expanded={settingsOpen} onClick={()=>setSettingsOpen(true)}>⚙</button><button className="profile-lock-button" title="Se déconnecter du compte Nutri-Local" onClick={onSignOut}>Déconnexion</button></div></div></header>
    {tab === 'nutrition' && <nav className="journal-food-nav" aria-label="Navigation Nutri : Journal et Aliments">
      <div className="journal-food-nav-inner">
        <button type="button" className={nutritionSection==='journal'?'active':''} aria-current={nutritionSection==='journal'?'page':undefined} onClick={()=>setNutritionSection('journal')}><span>⌂</span>Journal</button>
        <button type="button" className={nutritionSection==='foods'?'active':''} aria-current={nutritionSection==='foods'?'page':undefined} onClick={()=>setNutritionSection('foods')}><span>▤</span>Aliments</button>
      </div>
    </nav>}
    <div className={`refresh-progress ${refreshing?'active':''}`} aria-hidden="true"><span/></div>
    {error&&<div className="app-error" role="alert">{error}<button onClick={()=>setError('')}>×</button></div>}
    {publicProfileId&&<PublicProfileScreen userId={publicProfileId} onClose={()=>setPublicProfileId(null)}/>}
    {settingsOpen&&<div className="settings-overlay" role="presentation" onClick={()=>setSettingsOpen(false)}>
      <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-dialog-title" onClick={event=>event.stopPropagation()}>
        <div className="settings-dialog-header"><div><h1 id="settings-dialog-title">Réglages</h1><p>Compte, apparence, synchronisation et sauvegardes</p></div><button type="button" className="settings-dialog-close" aria-label="Fermer les réglages" onClick={()=>setSettingsOpen(false)}>×</button></div>
        <div className="settings-dialog-content">
          <AccountSettings email={email} pseudonym={profileName} onSave={onUpdatePseudonym}/>
          <section className="panel appearance-settings"><h2>Apparence</h2><p className="hint">Choisis le thème utilisé sur cet appareil.</p><div className="theme-switch" role="group" aria-label="Thème de l’application"><button type="button" className={theme==='light'?'selected':''} onClick={()=>setTheme('light')}>☀ Clair</button><button type="button" className={theme==='dark'?'selected':''} onClick={()=>setTheme('dark')}>☾ Sombre</button></div></section>
          <section className="settings-sync-card">
            <div><b>Synchronisation du compte</b><p>Les données sont enregistrées sur cet appareil puis envoyées vers ton compte lorsque le réseau est disponible.</p></div>
            <CloudSyncPill/>
          </section>
          <DataScreen rt={rt}/>
          <button type="button" className="settings-signout-button" onClick={onSignOut}>Se déconnecter de ce compte sur cet appareil</button>
        </div>
      </section>
    </div>}
    {tab==='nutrition' && nutritionSection==='journal' && <>
      <section className="datebar"><button onClick={()=>shiftDate(-1)} aria-label="Jour précédent">‹</button><div><b>{dayLabel(date)}</b><small>{date===today()?'Aujourd’hui':'Historique'}</small></div><button onClick={()=>shiftDate(1)} aria-label="Jour suivant">›</button><input aria-label="Choisir une date" type="date" value={date} onChange={e=>setDate(e.target.value)}/></section>
      <section className="hero-card"><div className="hero-head"><div><small>ÉNERGIE CONSOMMÉE</small><div className="energy"><b>{f(daily.kcal)}</b><span>kcal</span></div></div><div className="goal-chip">{goal?.calories_kcal? `Objectif ${f(goal.calories_kcal)} kcal`:'Objectif non défini'}</div></div>
        {progress!==null&&<div className="progress-track"><div style={{width:`${progress}%`}}/></div>}
        <MacroLine n={daily}/>
        {goal?.calories_kcal&&<p className="remaining">{(goal.calories_kcal-(daily.kcal??0))>=0? `Il reste ${f(goal.calories_kcal-(daily.kcal??0))} kcal`:`${f((daily.kcal??0)-goal.calories_kcal)} kcal au-dessus de l’objectif`}</p>}
      </section>
      <div className="section-title"><div><h2>Mes repas</h2><p>{entries.length} élément{entries.length>1?'s':''} enregistré{entries.length>1?'s':''}</p></div><button className="primary-button" onClick={()=>{setLogFood(foods[0]?.id??'');setLogTime(nowTime());setModal('log');}}>+ Ajouter</button></div>
      {categories.filter(cat=>entries.some(entry=>entry.category_id===cat.id)).map(cat=>{
        const group=entries.filter(e=>e.category_id===cat.id);
        const g=totals(group);
        return <section className="meal-card" key={cat.id}><div className="meal-head"><div><b>{cat.name}</b><small>{group.length? `${group.length} aliment(s)`:'Aucun aliment'}</small></div><b>{group.length?`${f(g.kcal)} kcal`:'—'}</b></div>
          {group.map(entry=><div className="entry-row" key={entry.id}><div className="entry-time">{entry.eaten_at||'--:--'}</div><div className="entry-info"><b>{entry.snap_name}</b><small>{f(entry.quantity,0)} g · {f(entry.snap_kcal_100===null?null:entry.snap_kcal_100*entry.quantity/100)} kcal</small></div><button className="delete-button" title="Retirer du journal" onClick={()=>void run(()=>deleteLogEntry(rt.writer,entry))}>×</button></div>)}
          <div className="meal-foot"><span>P {f(g.protein,1)} g</span><span>G {f(g.carbs,1)} g</span><span>L {f(g.fat,1)} g</span></div>
          <button type="button" className="meal-share-button" onClick={()=>shareMeal(cat,group,g)}>↗ Partager ce repas</button>
        </section>;
      })}
      <button className="text-button" onClick={()=>setModal('category')}>+ Créer une catégorie de repas</button>
    </>}
    {tab==='social'&&<SocialScreen profileName={profileName} draftFromJournal={socialDraft} onDraftConsumed={()=>setSocialDraft(null)} onOpenProfile={id=>setPublicProfileId(id)}/>}
    {tab==='nutrition' && nutritionSection==='foods' && <>
      <div className="page-heading"><h1>Aliments & recettes</h1><p>Retrouve tes ingrédients, tes produits scannés, les bases nutritionnelles et tes recettes dans une seule bibliothèque.</p></div>
      <div className="library-sections">
        <details className="library-main-accordion" open>
          <summary><span className="library-section-icon">▤</span><span className="library-summary-copy"><strong>Aliments</strong><small>Créer, scanner, rechercher et gérer tes ingrédients</small></span><span className="library-chevron">⌄</span></summary>
          <div className="library-main-content">
            <details className="library-sub-accordion" ref={manualFormRef} open={manualFormOpen} onToggle={event=>setManualFormOpen(event.currentTarget.open)}>
              <summary><span className="library-mini-icon">＋</span><span><strong>Créer un ingrédient personnalisé</strong><small>Ajouter un aliment ou un complément avec ses valeurs pour 100 g</small></span><span className="library-chevron">⌄</span></summary>
              <div className="library-sub-content">
                {draftSource==='off'&&<p className="scanner-success">Données récupérées depuis Open Food Facts. Vérifie et complète les champs avant l’enregistrement.</p>}
                <label>Nom de l’aliment ou du complément<input value={newFoodName} onChange={e=>setNewFoodName(e.target.value)} placeholder="Ex. Whey vanille, créatine, magnésium"/></label>
                {draftProduct?.brand&&<p className="hint">Marque récupérée : {draftProduct.brand}</p>}
                <div className="nutrient-grid">
                  <label>Énergie (kcal)<input type="number" min="0" step="0.1" value={newFoodN.kcal} onChange={e=>setNewFoodN({...newFoodN,kcal:e.target.value})} placeholder="360"/></label>
                  <label>Protéines (g)<input type="number" min="0" step="0.1" value={newFoodN.protein} onChange={e=>setNewFoodN({...newFoodN,protein:e.target.value})} placeholder="7"/></label>
                  <label>Glucides (g)<input type="number" min="0" step="0.1" value={newFoodN.carbs} onChange={e=>setNewFoodN({...newFoodN,carbs:e.target.value})} placeholder="78"/></label>
                  <label>Lipides (g)<input type="number" min="0" step="0.1" value={newFoodN.fat} onChange={e=>setNewFoodN({...newFoodN,fat:e.target.value})} placeholder="1.5"/></label>
                  <label>Fibres (g) · facultatif<input type="number" min="0" step="0.1" value={newFoodN.fiber} onChange={e=>setNewFoodN({...newFoodN,fiber:e.target.value})} placeholder="—"/></label>
                </div>
                <p className="source-note">Toutes les valeurs doivent être exprimées pour 100 g (ou 100 ml selon le produit). Les champs restent modifiables.</p>
                <button className="primary-button wide" disabled={busy} onClick={submitFood}>Enregistrer mon ingrédient</button>
              </div>
            </details>
            <details className="library-sub-accordion">
              <summary><span className="library-mini-icon">▦</span><span><strong>Scanner un code-barres</strong><small>Lire le code produit puis interroger Open Food Facts</small></span><span className="library-chevron">⌄</span></summary>
              <div className="library-sub-content">
                <p className="hint">Autorise l’accès à la caméra, cadre le code-barres du paquet ou saisis son numéro. Aucune photo du produit n’est envoyée par le scanner.</p>
                <BarcodeScanner onCode={code=>void lookupBarcode(code)} onError={setBarcodeError}/>
                {barcodeLoading&&<p className="scanner-progress">Recherche du produit dans Open Food Facts…</p>}
                {barcodeError&&<p className="search-error">{barcodeError}</p>}
                {scannedProduct&&<div className="scan-result-card">
                  <span className="scan-result-tag">PRODUIT IDENTIFIÉ</span><strong>{scannedProduct.name}</strong>
                  <small>{scannedProduct.brand??'Marque non renseignée'}{scannedProduct.quantity?' · '+scannedProduct.quantity:''} · Code {scannedProduct.code}</small>
                  <div className="scan-result-macros"><span>{f(scannedProduct.nutrition.kcal)} kcal</span><span>P {f(scannedProduct.nutrition.protein,1)} g</span><span>G {f(scannedProduct.nutrition.carbs,1)} g</span><span>L {f(scannedProduct.nutrition.fat,1)} g</span></div>
                  <button type="button" className="secondary-button" onClick={openIngredientForm}>Vérifier les données préremplies</button>
                  <a className="product-source" href={scannedProduct.url} target="_blank" rel="noreferrer">Consulter la fiche Open Food Facts</a>
                </div>}
              </div>
            </details>
            <details className="library-sub-accordion">
              <summary><span className="library-mini-icon">⌕</span><span><strong>Rechercher dans Open Food Facts</strong><small>Retrouver un produit par son nom ou sa marque</small></span><span className="library-chevron">⌄</span></summary>
              <div className="library-sub-content">
                <p className="hint">Pour les yaourts de marque, céréales, barres protéinées, boissons, compléments alimentaires, etc.</p>
                <form className="off-search" onSubmit={e=>{e.preventDefault();void runOffSearch();}}>
                  <input type="search" value={offQuery} onChange={e=>{setOffQuery(e.target.value);setOffProducts([]);setOffError("");}} placeholder="Ex. skyr, Danone, whey…" />
                  <button type="submit" className="secondary-button" disabled={offLoading||offQuery.trim().length<3}>{offLoading?'Recherche…':'Rechercher'}</button>
                </form>
                {offError&&<p className="search-error">{offError}</p>}
                {offProducts.length>0&&<div className="food-list">
                  {offProducts.map(product=>{
                    const saved=activeFoods.some(food=>food.origin_ref==='off:'+product.code);
                    return <div className="food-row database-row" key={product.code}>
                      <div><b>{product.name}</b><small>{product.brand??'Marque non indiquée'}{product.quantity?' · '+product.quantity:''}</small><small>{f(product.nutrition.kcal)} kcal / 100 g · P {f(product.nutrition.protein,1)} g · G {f(product.nutrition.carbs,1)} g · L {f(product.nutrition.fat,1)} g</small><a className="product-source" href={product.url} target="_blank" rel="noreferrer">Voir la fiche produit</a></div>
                      <button className={saved?'added-button':'mini-add-button'} disabled={saved||busy} onClick={()=>addOffFood(product)}>{saved?'Ajouté':'Ajouter'}</button>
                    </div>;
                  })}
                </div>}
                <p className="source-note">Open Food Facts est une base collaborative : les informations peuvent être incomplètes ou erronées. Vérifie toujours l’étiquette. Les recherches sont lancées uniquement lorsque tu appuies sur « Rechercher ».</p>
              </div>
            </details>
            <details className="library-sub-accordion">
              <summary><span className="library-mini-icon">⌕</span><span><strong>Base officielle Ciqual 2025</strong><small>3 484 aliments français · recherche hors ligne</small></span><span className="library-chevron">⌄</span></summary>
              <div className="library-sub-content">
                <div className="database-heading"><div><h2>Base officielle Ciqual 2025</h2><p className="hint">3 339 aliments avec une valeur énergétique</p></div><span className="database-count">3 484</span></div>
                <input type="search" value={ciqualQuery} onChange={e=>setCiqualQuery(e.target.value)} placeholder="Rechercher : poulet, riz, banane…" />
                {ciqualError&&<p className="search-error">{ciqualError}</p>}
                {ciqualQuery.trim().length<3&&<p className="hint">Saisis au moins 3 caractères. Les 10 premiers résultats les plus pertinents s’affichent.</p>}
                {ciqualQuery.trim().length>=3&&ciqualMatches.length===0&&<p className="empty-state">Aucun aliment trouvé dans Ciqual. Tu peux essayer un autre terme ou créer ton aliment manuellement.</p>}
                <div className="food-list">{ciqualMatches.map(item=>{
                  const saved=activeFoods.some(food=>food.origin_ref==='ciqual:'+item.c);
                  return <div className="food-row database-row" key={item.c}>
                    <div><b>{item.n}</b><small>{item.g??'Aliment Ciqual'} · {f(item.k)} kcal / 100 g</small><small>P {f(item.p,1)} g · G {f(item.h,1)} g · L {f(item.l,1)} g</small></div>
                    <button className={saved?'added-button':'mini-add-button'} disabled={saved||busy} onClick={()=>addCiqualFood(item)}>{saved?'Ajouté':'Ajouter'}</button>
                  </div>;
                })}</div>
                <p className="source-note">Source : Anses, Table Ciqual 2025, licence ouverte. Certaines valeurs absentes restent indiquées « — » et ne sont pas estimées. <a href="https://ciqual.anses.fr/cms/fr/node/19" target="_blank" rel="noreferrer">Consulter la source officielle</a>.</p>
              </div>
            </details>
            <details className="library-sub-accordion">
              <summary><span className="library-mini-icon">▣</span><span><strong>Ma bibliothèque d’ingrédients</strong><small>{activeFoods.length} ingrédient(s) sauvegardé(s)</small></span><span className="library-chevron">⌄</span></summary>
              <div className="library-sub-content">
                <input type="search" value={foodSearch} onChange={e=>setFoodSearch(e.target.value)} placeholder="Filtrer mes ingrédients…" />
                {filtered.length===0?<p className="empty-state">{activeFoods.length?'Aucun ingrédient correspondant.':'Tes ingrédients ajoutés apparaîtront ici.'}</p>:<div className="food-list">
                  {filtered.map(food=><div className="food-row" key={food.id}>
                    <div><b>{food.name}</b><small>{food.origin==='manual'?'Personnalisé':food.origin==='off_copy'?'Open Food Facts':'Ciqual 2025'} · {f(food.kcal_100)} kcal / 100 g</small></div>
                    <button type="button" className="delete-button" title="Supprimer de ma bibliothèque" aria-label={'Supprimer '+food.name} onClick={()=>removeFood(food)}>×</button>
                  </div>)}
                </div>}
                <p className="source-note">La suppression retire l’aliment de la bibliothèque, sans effacer les anciens repas ni les recettes déjà enregistrées.</p>
              </div>
            </details>
          </div>
        </details>
        <details className="library-main-accordion">
          <summary><span className="library-section-icon">✚</span><span className="library-summary-copy"><strong>Recettes</strong><small>Créer une recette et gérer ta bibliothèque</small></span><span className="library-chevron">⌄</span></summary>
          <div className="library-main-content">
            <details className="library-sub-accordion">
              <summary><span className="library-mini-icon">＋</span><span><strong>Créer une recette</strong><small>Assembler des ingrédients et calculer les valeurs pour 100 g</small></span><span className="library-chevron">⌄</span></summary>
              <div className="library-sub-content">
                <label>Nom de la recette<input value={recipeName} onChange={e=>setRecipeName(e.target.value)} placeholder="Ex. Poulet, riz et légumes"/></label>
                {recipeLines.map((line,i)=><div className="recipe-line" key={i}>
                  <label>Ingrédient<FoodAutocomplete foods={activeFoods} selectedId={line.foodId} onSelect={food=>setRecipeLines(lines=>lines.map((l,j)=>j===i?{...l,foodId:food?.id??''}:l))} placeholder="Saisis 3 caractères ou plus…"/></label>
                  <label>Quantité (g)<input type="number" min="1" value={line.grams} onChange={e=>setRecipeLines(lines=>lines.map((l,j)=>j===i?{...l,grams:e.target.value}:l))}/></label>
                  <button type="button" className="delete-button" aria-label="Retirer cet ingrédient" onClick={()=>setRecipeLines(lines=>lines.filter((_,j)=>j!==i))} disabled={recipeLines.length===1}>×</button>
                </div>)}
                <button type="button" className="secondary-button wide" onClick={()=>setRecipeLines([...recipeLines,{foodId:'',grams:'100'}])}>+ Ajouter un ingrédient</button>
                <div className="recipe-preview"><div className="preview-title">Valeurs nutritionnelles calculées pour 100 g</div><div className="preview-weight">Poids total de la recette : {f(recipeWeight)} g</div>{recipePreview&&<MacroLine n={recipePreview} compact/>}</div>
                <button className="primary-button wide" disabled={busy||activeFoods.length===0} onClick={submitRecipe}>Enregistrer la recette</button>
                {activeFoods.length===0&&<p className="hint">Ajoute d’abord des ingrédients depuis la rubrique « Aliments ».</p>}
              </div>
            </details>
            <details className="library-sub-accordion">
              <summary><span className="library-mini-icon">▦</span><span><strong>Ma bibliothèque de recettes</strong><small>{savedRecipes.length} recette(s) sauvegardée(s)</small></span><span className="library-chevron">⌄</span></summary>
              <div className="library-sub-content">
                <input type="search" value={recipeSearch} onChange={e=>setRecipeSearch(e.target.value)} placeholder="Rechercher une recette…" />
                {filteredRecipes.length===0?<p className="empty-state">{savedRecipes.length?'Aucune recette correspondante.':'Tes recettes créées apparaîtront ici.'}</p>:<div className="food-list">
                  {filteredRecipes.map(recipe=><div className="food-row" key={recipe.id}>
                    <div><b>{recipe.name}</b><small>Recette personnelle · {f(recipe.kcal_100)} kcal / 100 g · poids initial {f(recipe.total_weight_g??null)} g</small><small>{recipe.ingredients?.length??0} ingrédient(s) · P {f(recipe.protein_100,1)} g · G {f(recipe.carbs_100,1)} g · L {f(recipe.fat_100,1)} g</small></div>
                    <button type="button" className="delete-button" title="Supprimer de ma bibliothèque" aria-label={'Supprimer '+recipe.name} onClick={()=>removeFood(recipe)}>×</button>
                  </div>)}
                </div>}
                <p className="source-note">Les 10 dernières recettes sont affichées, ou les 10 premiers résultats après recherche. Supprimer une recette ne retire pas les portions déjà inscrites dans ton journal.</p>
              </div>
            </details>
          </div>
        </details>
      </div>
    </>}
    {tab==='profile'&&<ProfileScreen profileName={profileName} mealCount={history.reduce((sum,day)=>sum+day.count,0)} foodCount={activeFoods.length} recipeCount={savedRecipes.length} db={rt.db} onOpenProfile={id=>setPublicProfileId(id)}/> }
    {tab==='conversations'&&<ConversationScreen onOpenProfile={id=>setPublicProfileId(id)}/>}
    {tab==='stats'&&<>
      <div className="page-heading"><h1>Statistiques</h1><p>Récapitulatif des journées renseignées. Les jours sans saisie ne sont pas inclus dans la moyenne.</p></div>
      <details className="stats-goals-accordion">
        <summary>
          <span><strong>Objectifs quotidiens</strong><small>{goalCalories ? 'Objectif actuel : '+f(Number(goalCalories))+' kcal' : 'À configurer une première fois'}</small></span>
          <span className="stats-goals-chevron" aria-hidden="true">⌄</span>
        </summary>
        <div className="stats-goals-content"><div className="panel">
          <label>Calories (kcal)<input type="number" min="0" value={goalCalories} onChange={e=>setGoalCalories(e.target.value)} placeholder="Ex. 2200"/></label>
          <div className="nutrient-grid">
            <label>Protéines (g)<input type="number" min="0" value={goalProtein} onChange={e=>setGoalProtein(e.target.value)} placeholder="150"/></label>
            <label>Glucides (g)<input type="number" min="0" value={goalCarbs} onChange={e=>setGoalCarbs(e.target.value)} placeholder="250"/></label>
            <label>Lipides (g)<input type="number" min="0" value={goalFat} onChange={e=>setGoalFat(e.target.value)} placeholder="70"/></label>
          </div>
          <button className="primary-button wide" disabled={busy||!goalCalories} onClick={saveGoal}>Enregistrer les objectifs à partir de cette date</button>
          <p className="hint">Les objectifs sont datés : modifier un objectif aujourd’hui ne change pas les journées précédentes.</p>
        </div></div>
      </details>
      <StatsDashboard db={rt.db}/>
    </>}
    <nav className="bottom-nav" aria-label="Navigation principale">
      {([['social','Actualité','◉'],['conversations','Conversations','✉'],['nutrition','Nutri','▦'],['stats','Stats','▥'],['profile','Profil','●']] as [Tab,string,string][]).map(([id,label,icon])=><button key={id} className={tab===id?'active':''} aria-current={tab===id?'page':undefined} onClick={()=>{setTab(id);setSettingsOpen(false);}}><span>{icon}</span><small>{label}</small></button>)}
    </nav>
    {modal==='log'&&<div className="modal-backdrop" onClick={()=>setModal(null)}><div className="modal-card" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>Ajouter au journal</h2><button onClick={()=>setModal(null)}>×</button></div>
      <label>Aliment ou recette<FoodAutocomplete foods={foods} selectedId={logFood} onSelect={food=>setLogFood(food?.id??'')} placeholder="Saisis 3 caractères ou plus…" /></label>
      <div className="form-two"><label>Quantité (g)<input type="number" min="1" value={logGrams} onChange={e=>setLogGrams(e.target.value)}/></label><label>Heure du repas<input type="time" value={logTime} onChange={e=>setLogTime(e.target.value)}/></label></div>
      <label>Repas<select value={logCategory} onChange={e=>setLogCategory(e.target.value)}>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      {selectedFood&&selectedN&&<div className="recipe-preview"><div className="preview-title">Apport pour {f(Number(logGrams)||0)} g</div><MacroLine n={selectedN} compact/></div>}
      {foods.length===0&&<p className="hint">Aucun aliment enregistré. Crée d’abord un ingrédient ou une recette.</p>}
      <button className="primary-button wide" disabled={busy||!selectedFood||!logCategory} onClick={submitLog}>Ajouter à {dayLabel(date)}</button>
    </div></div>}
    {modal==='category'&&<div className="modal-backdrop" onClick={()=>setModal(null)}><div className="modal-card" onClick={e=>e.stopPropagation()}><div className="modal-head"><h2>Nouvelle catégorie</h2><button onClick={()=>setModal(null)}>×</button></div><label>Nom de la catégorie<input value={categoryName} onChange={e=>setCategoryName(e.target.value)} placeholder="Ex. Avant le sport"/></label><button className="primary-button wide" disabled={busy} onClick={saveCategory}>Créer la catégorie</button></div></div>}
  </div>;
}
