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
const DEFAULT_WALL_COLOR='#285b43';
const PROFILE_WALL_PALETTE=['#285b43','#24445f','#533b68','#654330','#3f4855','#73504c'];

async function cropAndCompressAvatar(file:File,zoom:number):Promise<Blob>{
  const bitmap=await createImageBitmap(file);
  try{
    const side=Math.min(bitmap.width,bitmap.height)/Math.max(1,zoom);
    const sx=(bitmap.width-side)/2;
    const sy=(bitmap.height-side)/2;
    const canvas=document.createElement('canvas');
    canvas.width=512;canvas.height=512;
    const context=canvas.getContext('2d');
    if(!context) throw new Error('Impossible de préparer la photo sur cet appareil.');
    context.imageSmoothingEnabled=true;
    context.imageSmoothingQuality='high';
    context.drawImage(bitmap,sx,sy,side,side,0,0,512,512);
    return await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('La compression de la photo a échoué.')),'image/webp',0.84));
  }finally{bitmap.close();}
}
const sum=(items:LogRow[],key:'kcal'|'protein'|'carbs'|'fat')=>{
  const field={kcal:'snap_kcal_100',protein:'snap_protein_100',carbs:'snap_carbs_100',fat:'snap_fat_100'}[key] as 'snap_kcal_100'|'snap_protein_100'|'snap_carbs_100'|'snap_fat_100';
  if(items.some(item=>item[field]===null)) return null;
  return items.reduce((total,item)=>total+(item[field]??0)*item.quantity/100,0);
};
export function ProfileScreen({profileName,mealCount,foodCount,recipeCount,db,onOpenProfile}:{profileName:string;mealCount:number;foodCount:number;recipeCount:number;db:IDBDatabase;onOpenProfile?:(userId:string)=>void}) {
  const [bio,setBio]=useState('');
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState('');
  const [posts,setPosts]=useState<OwnPost[]>([]);
  const [friends,setFriends]=useState(0);
  const [userId,setUserId]=useState('');
  const [loading,setLoading]=useState(true);
  const [profileAppearanceReady,setProfileAppearanceReady]=useState(false);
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
  const [avatarPath,setAvatarPath]=useState<string|null>(null);
  const [avatarUrl,setAvatarUrl]=useState<string|null>(null);
  const [avatarFile,setAvatarFile]=useState<File|null>(null);
  const [avatarPreview,setAvatarPreview]=useState<string|null>(null);
  const [avatarZoom,setAvatarZoom]=useState(1);
  const [wallColor,setWallColor]=useState(DEFAULT_WALL_COLOR);
  const [savedWallColor,setSavedWallColor]=useState(DEFAULT_WALL_COLOR);
  const [savingProfile,setSavingProfile]=useState(false);
  const [savingAvatar,setSavingAvatar]=useState(false);
  const [profileNotice,setProfileNotice]=useState('');
  const refreshFriends=useCallback(async()=>{
    if(!supabase)return;
    const {data,error:friendsError}=await supabase.rpc('get_nutri_social_friends');
    if(friendsError)throw friendsError;
    setFriends(Array.isArray(data)?data.length:0);
  },[]);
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
    if(!avatarFile){setAvatarPreview(null);return;}
    const url=URL.createObjectURL(avatarFile);
    setAvatarPreview(url);
    return ()=>URL.revokeObjectURL(url);
  },[avatarFile]);
  useEffect(()=>{
    if(!userId)return;
    try{setBio(localStorage.getItem('nutri-profile-bio:'+userId)??'');}catch{}
  },[userId]);
  useEffect(()=>{
    let cancelled=false;
    setProfileAppearanceReady(false);
    setAvatarUrl(null);
    setAvatarPath(null);
    const load=async()=>{
      const client=supabase;
      if(!client){setLoading(false);setError('Service de profil indisponible.');setProfileAppearanceReady(true);return;}
      try{
        const {data:userData,error:userError}=await client.auth.getUser();
        if(userError||!userData.user) throw new Error('Reconnecte-toi pour afficher ton profil.');
        const id=userData.user.id;
        setUserId(id);

        // Charger la personnalisation en parallèle des autres données évite
        // d'afficher la couleur par défaut avant la vraie couleur du compte.
        const [postResult,friendResult,profileResult]=await Promise.all([
          client.from('nutri_social_posts').select('id,post_type,content,image_path,created_at').eq('user_id',id).order('created_at',{ascending:false}).limit(60),
          client.rpc('get_nutri_social_friends'),
          client.from('profiles').select('avatar_path,wall_color').eq('user_id',id).maybeSingle(),
        ]);
        if(postResult.error) throw postResult.error;
        if(friendResult.error) throw friendResult.error;
        if(cancelled)return;

        const rows=(postResult.data??[]) as OwnPost[];
        const enriched=await Promise.all(rows.map(async post=>{
          if(!post.image_path)return post;
          const {data}=await client.storage.from('nutri-social').createSignedUrl(post.image_path,600);
          return {...post,image_url:data?.signedUrl??null};
        }));
        if(cancelled)return;
        setPosts(enriched);
        setFriends(Array.isArray(friendResult.data)?friendResult.data.length:0);
        setError('');

        if(profileResult.error){
          setProfileNotice('Pour activer la photo et la couleur du profil, applique la migration de personnalisation dans Supabase.');
          setAvatarPath(null);
          setAvatarUrl(null);
          setWallColor(DEFAULT_WALL_COLOR);
          setSavedWallColor(DEFAULT_WALL_COLOR);
        }else{
          const profileData=profileResult.data;
          const nextAvatarPath=(profileData?.avatar_path as string|null)??null;
          const nextWallColor=(profileData?.wall_color as string|null)??DEFAULT_WALL_COLOR;
          const safeWallColor=/^#[0-9A-Fa-f]{6}$/.test(nextWallColor)?nextWallColor:DEFAULT_WALL_COLOR;
          setAvatarPath(nextAvatarPath);
          setWallColor(safeWallColor);
          setSavedWallColor(safeWallColor);
          if(nextAvatarPath){
            const {data:avatarData}=await client.storage.from('nutri-profile-assets').createSignedUrl(nextAvatarPath,3600);
            if(!cancelled)setAvatarUrl(avatarData?.signedUrl??null);
          }else if(!cancelled)setAvatarUrl(null);
        }
      }catch(e){if(!cancelled)setError(e instanceof Error?e.message:String(e));}
      finally{
        if(!cancelled){
          setProfileAppearanceReady(true);
          setLoading(false);
        }
      }
    };
    void load();void loadMeals().catch(e=>{if(!cancelled)setError(e instanceof Error?e.message:String(e));});
    return()=>{cancelled=true;};
  },[loadMeals,refreshKey]);
  useEffect(()=>{
    if(!userId)return;
    try{setLiked(JSON.parse(localStorage.getItem('nutri-meal-likes:'+userId)??'[]'));setArchived(JSON.parse(localStorage.getItem('nutri-meal-archive:'+userId)??'[]'));}catch{}
  },[userId]);
  const saveProfile=async()=>{
    if(!supabase||!userId)return;
    setSavingProfile(true);setError('');setProfileNotice('');
    const value=draft.trim().slice(0,150);
    try{
      const {data:savedProfile,error:saveError}=await supabase.from('profiles')
        .update({wall_color:wallColor})
        .eq('user_id',userId)
        .select('user_id')
        .maybeSingle();
      if(saveError)throw new Error('Impossible d’enregistrer la couleur. Vérifie que la migration de personnalisation a été exécutée dans Supabase. Détail : '+saveError.message);
      if(!savedProfile)throw new Error('Le profil n’a pas été mis à jour. Actualise la page puis réessaie.');
      setBio(value);
      try{localStorage.setItem('nutri-profile-bio:'+userId,value);}catch{}
      setSavedWallColor(wallColor);
      setEditing(false);
      setProfileNotice('Les modifications du profil ont été enregistrées.');
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setSavingProfile(false);}
  };
  const saveAvatar=async()=>{
    if(!supabase||!userId||!avatarFile)return;
    setSavingAvatar(true);setError('');setProfileNotice('');
    let uploadedPath:string|null=null;
    try{
      const blob=await cropAndCompressAvatar(avatarFile,avatarZoom);
      const path=userId+'/avatar-'+Date.now()+'.webp';
      const {error:uploadError}=await supabase.storage.from('nutri-profile-assets').upload(path,blob,{
        cacheControl:'3600',upsert:false,contentType:'image/webp',
      });
      if(uploadError)throw uploadError;
      uploadedPath=path;
      const {data:signedData,error:signedError}=await supabase.storage.from('nutri-profile-assets').createSignedUrl(path,3600);
      if(signedError)throw signedError;
      const {data:avatarProfile,error:updateError}=await supabase.from('profiles')
        .update({avatar_path:path})
        .eq('user_id',userId)
        .select('user_id')
        .maybeSingle();
      if(updateError)throw new Error('Impossible d’enregistrer la photo. Vérifie que la migration de personnalisation a été exécutée dans Supabase. Détail : '+updateError.message);
      if(!avatarProfile)throw new Error('Le profil n’a pas été mis à jour. Actualise la page puis réessaie.');
      if(avatarPath&&avatarPath!==path) await supabase.storage.from('nutri-profile-assets').remove([avatarPath]);
      setAvatarPath(path);setAvatarUrl(signedData.signedUrl);setAvatarFile(null);setAvatarZoom(1);
      setProfileNotice('Ta photo de profil a été mise à jour.');
    }catch(e){
      if(uploadedPath) await supabase.storage.from('nutri-profile-assets').remove([uploadedPath]);
      setError(e instanceof Error?e.message:String(e));
    }finally{setSavingAvatar(false);}
  };
  const selectAvatar=(file:File|null)=>{
    if(!file)return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)){
      setError('Choisis une image JPG, PNG ou WebP.');return;
    }
    if(file.size>12*1024*1024){
      setError('La photo d’origine doit peser 12 Mo maximum. Elle sera ensuite compressée.');
      return;
    }
    setError('');setAvatarFile(file);setAvatarZoom(1);
  };
  const toggleStored=(id:string,type:'like'|'archive')=>{
    const current=type==='like'?liked:archived;
    const next=current.includes(id)?current.filter(x=>x!==id):[...current,id];
    if(type==='like'){setLiked(next);try{localStorage.setItem('nutri-meal-likes:'+userId,JSON.stringify(next));}catch{}}
    else{setArchived(next);try{localStorage.setItem('nutri-meal-archive:'+userId,JSON.stringify(next));}catch{}}
  };
  const filteredMeals=useMemo(()=>meals.filter(meal=>(categoryFilter==='all'||meal.categoryId===categoryFilter)&&(mealFilter==='liked'?liked.includes(meal.id):mealFilter==='archived'?archived.includes(meal.id):!archived.includes(meal.id))),[meals,categoryFilter,mealFilter,liked,archived]);
  const categoriesInMeals=useMemo(()=>categories.filter(cat=>meals.some(meal=>meal.categoryId===cat.id)),[categories,meals]);
  return <section className="profile-screen">
    <div className="profile-cover" aria-hidden={!profileAppearanceReady} style={{background:profileAppearanceReady?wallColor:'transparent',opacity:profileAppearanceReady?1:0}}><span>MON PROFIL · NUTRI</span><div className="profile-avatar-large">{avatarPreview||avatarUrl?<img src={avatarPreview??avatarUrl??''} alt="Avatar du profil" style={{transform:avatarPreview? 'scale('+avatarZoom+')':undefined}}/>:profileName.trim().slice(0,1).toUpperCase()||'N'}</div></div>
    <div className="profile-identity">
      <div className="profile-name-row"><div><h1>{profileName}</h1></div><button type="button" className="secondary-button compact" onClick={()=>{if(editing){setWallColor(savedWallColor);setDraft(bio);setEditing(false);}else{setDraft(bio);setEditing(true);}}}>Modifier le profil</button></div>
      {editing?<div className="profile-customisation-editor">
        <label htmlFor="profile-bio">Ta présentation (150 caractères maximum)</label>
        <textarea id="profile-bio" value={draft} onChange={e=>setDraft(e.target.value)} maxLength={150} placeholder="Quelques mots sur toi, tes objectifs ou ta motivation…"/>
        <div className="profile-avatar-editor">
          <div className="profile-avatar-preview">{avatarPreview?<img src={avatarPreview} alt="Aperçu recadré de ton avatar" style={{transform:'scale('+avatarZoom+')'}}/>:avatarUrl?<img src={avatarUrl} alt="Avatar actuel"/>:profileName.trim().slice(0,1).toUpperCase()||'N'}</div>
          <div className="profile-avatar-edit-controls">
            <label className="profile-upload-button">Changer la photo
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={event=>{selectAvatar(event.target.files?.[0]??null);event.currentTarget.value="";}}/>
            </label>
            {avatarFile&&<>
              <label className="profile-zoom-control">Ajuster le recadrage
                <input type="range" min="1" max="2.4" step="0.05" value={avatarZoom} onChange={event=>setAvatarZoom(Number(event.target.value))}/>
              </label>
              <small>Le cadrage circulaire est centré. La photo est redimensionnée et compressée en WebP avant l’envoi.</small>
              <div className="profile-editor-actions">
                <button type="button" className="primary-button compact" disabled={savingAvatar} onClick={()=>void saveAvatar()}>{savingAvatar?'Envoi…':'Enregistrer la photo'}</button>
                <button type="button" className="secondary-button compact" onClick={()=>{setAvatarFile(null);setAvatarZoom(1);}}>Annuler</button>
              </div>
            </>}
          </div>
        </div>
        <div className="profile-wall-editor">
          <strong>Couleur du mur de profil</strong>
          <div className="profile-wall-palette">{PROFILE_WALL_PALETTE.map(color=><button type="button" key={color} className={wallColor.toLowerCase()===color.toLowerCase()?'selected':''} style={{background:color}} aria-label={'Choisir la couleur '+color} aria-pressed={wallColor.toLowerCase()===color.toLowerCase()} onClick={()=>setWallColor(color)}/>)}</div>
          <label className="profile-custom-color">Couleur personnalisée<input type="color" value={wallColor} onChange={event=>setWallColor(event.target.value)}/></label>
        </div>
        <div className="profile-editor-actions profile-save-row">
          <button type="button" className="primary-button compact" disabled={savingProfile} onClick={()=>void saveProfile()}>{savingProfile?'Enregistrement…':'Enregistrer les modifications'}</button>
          <button type="button" className="secondary-button compact" onClick={()=>{setWallColor(savedWallColor);setDraft(bio);setEditing(false);}}>Fermer</button>
        </div>
      </div>:<p className="profile-bio">{bio||'Ajoute quelques mots pour te présenter à tes amis.'}</p>}
      {profileNotice&&<p className="profile-customisation-notice" role="status">{profileNotice}</p>}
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
    </div>}
    {section==='friends'&&<div className="profile-content-section profile-friends-section"><div className="profile-section-heading"><div><h2>Mon cercle</h2><span>Ajoute, retrouve ou retire des amis</span></div></div><SocialScreen profileName={profileName} settingsOnly onOpenProfile={onOpenProfile} onFriendsChanged={()=>{void refreshFriends().catch(e=>setError(e instanceof Error?e.message:String(e)));}}/></div>}
    <div className="profile-private-note">Tes informations nutritionnelles restent privées. Seules les publications que tu choisis de partager sont visibles par tes amis.</div>
  </section>;
}
