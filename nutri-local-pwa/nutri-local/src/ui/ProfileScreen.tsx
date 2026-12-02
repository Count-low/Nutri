import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../data/supabaseClient.ts';
import { read, req } from '../data/idb/writer.ts';
import type { CategoryRow, LogRow } from '../domain/journal.ts';
import { SocialScreen } from './SocialScreen.tsx';

interface OwnPost {
  id:string; post_type:string; content:string; image_path:string|null; created_at:string;
  image_url?:string|null;
}
interface MealGroup {
  id:string; date:string; time:string; categoryId:string; categoryName:string;
  items:LogRow[]; kcal:number|null; protein:number|null; carbs:number|null; fat:number|null;
}
type ProfileSection='posts'|'meals'|'friends';
type MealFilter='all'|'liked'|'archived';
const dateLabel=(value:string)=>new Intl.DateTimeFormat('fr-FR',{weekday:'short',day:'numeric',month:'short',year:'numeric'}).format(new Date(value+'T12:00:00'));
const numberLabel=(value:number|null)=>value===null?'—':new Intl.NumberFormat('fr-FR',{maximumFractionDigits:0}).format(value);
const sum=(items:LogRow[],key:'kcal'|'protein'|'carbs'|'fat')=>{
  const field={kcal:'snap_kcal_100',protein:'snap_protein_100',carbs:'snap_carbs_100',fat:'snap_fat_100'}[key] as 'snap_kcal_100'|'snap_protein_100'|'snap_carbs_100'|'snap_fat_100';
  if(items.some(item=>item[field]===null)) return null;
  return items.reduce((total,item)=>total+(item[field]??0)*item.quantity/100,0);
};
export function ProfileScreen({profileName,email,mealCount,foodCount,recipeCount,db}:{profileName:string;email:string;mealCount:number;foodCount:number;recipeCount:number;db:IDBDatabase}) {
  const [bio,setBio]=useState('');
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState('');
  const [posts,setPosts]=useState<OwnPost[]>([]);
  const [friends,setFriends]=useState(0);
  const [userId,setUserId]=useState('');
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [section,setSection]=useState<ProfileSection>('posts');
  const [meals,setMeals]=useState<MealGroup[]>([]);
  const [categories,setCategories]=useState<CategoryRow[]>([]);
  const [categoryFilter,setCategoryFilter]=useState('all');
  const [mealFilter,setMealFilter]=useState<MealFilter>('all');
  const [liked,setLiked]=useState<string[]>([]);
  const [archived,setArchived]=useState<string[]>([]);
  const [expandedMeal,setExpandedMeal]=useState<string|null>(null);
  const [refreshKey,setRefreshKey]=useState(0);
  const loadMeals=useCallback(async()=>{
    const [rows,cats]=await read(db,['food_log_entries','meal_categories'],async tx=>Promise.all([
      req(tx.objectStore('food_log_entries').getAll()) as Promise<LogRow[]>,
      req(tx.objectStore('meal_categories').getAll()) as Promise<CategoryRow[]>,
    ]));
    const active=rows.filter(row=>!row.deleted_at).sort((a,b)=>b.log_date.localeCompare(a.log_date)||b.eaten_at.localeCompare(a.eaten_at)||b.created_at.localeCompare(a.created_at));
    const catMap=new Map(cats.map(cat=>[cat.id,cat.name]));
    const grouped=new Map<string,LogRow[]>();
    for(const row of active){
      const key=row.log_date+'_'+row.category_id;
      const group=grouped.get(key)??[];group.push(row);grouped.set(key,group);
    }
    const result=Array.from(grouped.entries()).flatMap(([id,items])=>{
      const first=items[0];
      if(!first)return [];
      return [{id,date:first.log_date,time:items.map(x=>x.eaten_at).sort()[0]??'',categoryId:first.category_id,categoryName:catMap.get(first.category_id)??'Catégorie supprimée',items,kcal:sum(items,'kcal'),protein:sum(items,'protein'),carbs:sum(items,'carbs'),fat:sum(items,'fat')} as MealGroup];
    }).sort((a,b)=>b.date.localeCompare(a.date)||b.time.localeCompare(a.time)).slice(0,30);
    setMeals(result);setCategories(cats);
  },[db]);
  useEffect(()=>{
    try{setBio(localStorage.getItem('nutri-profile-bio')??'');}catch{}
  },[]);
  useEffect(()=>{
    let cancelled=false;
    const load=async()=>{
      const client=supabase;
      if(!client){setLoading(false);setError('Service de profil indisponible.');return;}
      try{
        const {data:userData,error:userError}=await client.auth.getUser();
        if(userError||!userData.user) throw new Error('Reconnecte-toi pour afficher ton profil.');
        const id=userData.user.id;
        const [postResult,friendResult]=await Promise.all([
          client.from('nutri_social_posts').select('id,post_type,content,image_path,created_at').eq('user_id',id).order('created_at',{ascending:false}).limit(60),
          client.rpc('get_nutri_social_friends'),
        ]);
        if(postResult.error) throw postResult.error;
        if(friendResult.error) throw friendResult.error;
        const rows=(postResult.data??[]) as OwnPost[];
        const enriched=await Promise.all(rows.map(async post=>{
          if(!post.image_path)return post;
          const {data}=await client.storage.from('nutri-social').createSignedUrl(post.image_path,600);
          return {...post,image_url:data?.signedUrl??null};
        }));
        if(!cancelled){setUserId(id);setPosts(enriched);setFriends(Array.isArray(friendResult.data)?friendResult.data.length:0);setError('');}
      }catch(e){if(!cancelled)setError(e instanceof Error?e.message:String(e));}
      finally{if(!cancelled)setLoading(false);}
    };
    void load();void loadMeals().catch(e=>{if(!cancelled)setError(e instanceof Error?e.message:String(e));});
    return()=>{cancelled=true;};
  },[loadMeals,refreshKey]);
  useEffect(()=>{
    if(!userId)return;
    try{setLiked(JSON.parse(localStorage.getItem('nutri-meal-likes:'+userId)??'[]'));setArchived(JSON.parse(localStorage.getItem('nutri-meal-archive:'+userId)??'[]'));}catch{}
  },[userId]);
  const saveBio=()=>{const value=draft.trim().slice(0,150);setBio(value);try{localStorage.setItem('nutri-profile-bio',value);}catch{}setEditing(false);};
  const toggleStored=(id:string,type:'like'|'archive')=>{
    const current=type==='like'?liked:archived;
    const next=current.includes(id)?current.filter(x=>x!==id):[...current,id];
    if(type==='like'){setLiked(next);try{localStorage.setItem('nutri-meal-likes:'+userId,JSON.stringify(next));}catch{}}
    else{setArchived(next);try{localStorage.setItem('nutri-meal-archive:'+userId,JSON.stringify(next));}catch{}}
  };
  const filteredMeals=useMemo(()=>meals.filter(meal=>(categoryFilter==='all'||meal.categoryId===categoryFilter)&&(mealFilter==='liked'?liked.includes(meal.id):mealFilter==='archived'?archived.includes(meal.id):!archived.includes(meal.id))),[meals,categoryFilter,mealFilter,liked,archived]);
  const categoriesInMeals=useMemo(()=>categories.filter(cat=>meals.some(meal=>meal.categoryId===cat.id)),[categories,meals]);
  return <section className="profile-screen">
    <div className="profile-cover"><span>TON ESPACE · NUTRI</span><div className="profile-avatar-large">{profileName.trim().slice(0,1).toUpperCase()||'N'}</div></div>
    <div className="profile-identity">
      <div className="profile-name-row"><div><h1>{profileName}</h1><p>{email}</p></div><button type="button" className="secondary-button compact" onClick={()=>{setDraft(bio);setEditing(true);}}>Modifier le profil</button></div>
      {editing?<div className="profile-bio-editor"><label htmlFor="profile-bio">Ta présentation (150 caractères maximum)</label><textarea id="profile-bio" value={draft} onChange={e=>setDraft(e.target.value)} maxLength={150} placeholder="Quelques mots sur toi, tes objectifs ou ta motivation…"/><div><span>{draft.length}/150</span><button type="button" className="primary-button compact" onClick={saveBio}>Enregistrer</button><button type="button" className="secondary-button compact" onClick={()=>setEditing(false)}>Annuler</button></div></div>:<p className="profile-bio">{bio||'Ajoute quelques mots pour te présenter à tes amis.'}</p>}
      <div className="profile-stats"><div><strong>{posts.length}</strong><span>Publications</span></div><div><strong>{friends}</strong><span>Amis</span></div><div><strong>{meals.length}</strong><span>Repas récents</span></div></div>
    </div>
    <div className="profile-quick-stats"><span>{foodCount} aliments</span><span>{recipeCount} recettes</span><span>{mealCount} éléments cette semaine</span></div>
    <div className="profile-tabs" role="tablist" aria-label="Contenu du profil">
      <button type="button" className={section==='posts'?'active':''} onClick={()=>setSection('posts')}>▦ Publications</button>
      <button type="button" className={section==='meals'?'active':''} onClick={()=>setSection('meals')}>♨ Mes repas</button>
      <button type="button" className={section==='friends'?'active':''} onClick={()=>setSection('friends')}>♧ Amis</button>
    </div>
    {error&&<p className="search-error">{error}</p>}
    {section==='posts'&&<div className="profile-content-section">
      <div className="profile-section-heading"><h2>Mes publications</h2><span>Ton espace personnel</span></div>
      {loading?<p className="profile-empty">Chargement de tes publications…</p>:posts.length===0?<div className="profile-empty"><strong>Pas encore de publication</strong><p>Partage un moment dans le fil : tes publications apparaîtront ici.</p></div>:<div className="profile-post-grid">{posts.map(post=><article className="profile-post-tile" key={post.id}>{post.image_url?<img src={post.image_url} alt="Publication personnelle" loading="lazy"/>:<div className="profile-post-text"><span>{post.post_type==='meal'?'REPAS':post.post_type==='recipe'?'RECETTE':'PUBLICATION'}</span><p>{post.content}</p></div>}<small>{new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short'}).format(new Date(post.created_at))}</small></article>)}</div>}
    </div>}
    {section==='meals'&&<div className="profile-content-section">
      <div className="profile-section-heading"><div><h2>Mes 30 derniers repas</h2><span>Classement par date et catégorie</span></div><button type="button" className="secondary-button compact" onClick={()=>setRefreshKey(x=>x+1)}>Actualiser</button></div>
      <div className="profile-meal-filters"><div className="profile-filter-pills"><button className={mealFilter==='all'?'active':''} onClick={()=>setMealFilter('all')}>Récents</button><button className={mealFilter==='liked'?'active':''} onClick={()=>setMealFilter('liked')}>♥ Aimés</button><button className={mealFilter==='archived'?'active':''} onClick={()=>setMealFilter('archived')}>▣ Archivés</button></div>
        <select aria-label="Filtrer par catégorie" value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}><option value="all">Toutes les catégories</option>{categoriesInMeals.map(cat=><option key={cat.id} value={cat.id}>{cat.name}</option>)}</select>
      </div>
      {filteredMeals.length===0?<div className="profile-empty"><strong>Aucun repas dans cette sélection</strong><p>Modifie le filtre ou ajoute des repas depuis ton journal.</p></div>:<div className="profile-meal-list">{filteredMeals.map(meal=><article className="profile-meal-card" key={meal.id}>
        <button type="button" className="profile-meal-main" onClick={()=>setExpandedMeal(expandedMeal===meal.id?null:meal.id)}><div className="profile-meal-title"><span className="profile-meal-category">{meal.categoryName}</span><strong>{dateLabel(meal.date)} · {meal.time||'heure non précisée'}</strong></div><div className="profile-meal-summary"><b>{numberLabel(meal.kcal)} kcal</b><span>{meal.items.length} aliment(s)</span><span>P {numberLabel(meal.protein)} g · G {numberLabel(meal.carbs)} g · L {numberLabel(meal.fat)} g</span></div><span className="profile-meal-chevron">{expandedMeal===meal.id?'−':'＋'}</span></button>
        {expandedMeal===meal.id&&<div className="profile-meal-details">{meal.items.map(item=><div key={item.id}><span>{item.snap_name}</span><small>{numberLabel(item.quantity)} g</small></div>)}</div>}
        <div className="profile-meal-actions"><button type="button" className={liked.includes(meal.id)?'is-liked':''} onClick={()=>toggleStored(meal.id,'like')}>{liked.includes(meal.id)?'♥ Aimé':'♡ J’aime'}</button><button type="button" className={archived.includes(meal.id)?'is-archived':''} onClick={()=>toggleStored(meal.id,'archive')}>{archived.includes(meal.id)?'↶ Désarchiver':'▣ Archiver'}</button></div>
      </article>)}</div>}
      <p className="profile-meal-note">Les mentions « Aimé » et « Archivé » sont privées et enregistrées sur cet appareil. Elles ne modifient pas ton journal ni les données partagées avec tes amis.</p>
    </div>}
    {section==='friends'&&<div className="profile-content-section profile-friends-section"><div className="profile-section-heading"><div><h2>Mon cercle</h2><span>Ajoute, retrouve ou retire des amis</span></div></div><SocialScreen profileName={profileName} settingsOnly/></div>}
    <div className="profile-private-note">Tes informations nutritionnelles restent privées. Seules les publications que tu choisis de partager sont visibles par tes amis.</div>
  </section>;
}
