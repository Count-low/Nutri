import { useEffect, useState } from 'react';
import { supabase } from '../data/supabaseClient.ts';

interface OwnPost {
  id:string; post_type:string; content:string; image_path:string|null; created_at:string;
  image_url?:string|null;
}
export function ProfileScreen({profileName,email,mealCount,foodCount,recipeCount}:{profileName:string;email:string;mealCount:number;foodCount:number;recipeCount:number}) {
  const [bio,setBio]=useState('');
  const [editing,setEditing]=useState(false);
  const [draft,setDraft]=useState('');
  const [posts,setPosts]=useState<OwnPost[]>([]);
  const [friends,setFriends]=useState(0);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  useEffect(()=>{
    try { const saved=localStorage.getItem('nutri-profile-bio'); if(saved) setBio(saved); } catch {}
  },[]);
  useEffect(()=>{
    let cancelled=false;
    const load=async()=>{
      const client=supabase;
      if(!client){setLoading(false);return;}
      try{
        const {data:userData,error:userError}=await supabase.auth.getUser();
        if(userError||!userData.user) throw new Error('Reconnecte-toi pour afficher ton profil.');
        const [postResult,friendResult]=await Promise.all([
          client.from('nutri_social_posts').select('id,post_type,content,image_path,created_at').eq('user_id',userData.user.id).order('created_at',{ascending:false}).limit(30),
          client.rpc('get_nutri_social_friends'),
        ]);
        if(postResult.error) throw postResult.error;
        if(friendResult.error) throw friendResult.error;
        const rows=(postResult.data??[]) as OwnPost[];
        const enriched=await Promise.all(rows.map(async post=>{
          if(!post.image_path) return post;
          const {data}=await client.storage.from('nutri-social').createSignedUrl(post.image_path,600);
          return {...post,image_url:data?.signedUrl??null};
        }));
        if(!cancelled){setPosts(enriched);setFriends(Array.isArray(friendResult.data)?friendResult.data.length:0);setError('');}
      }catch(e){if(!cancelled)setError(e instanceof Error?e.message:String(e));}
      finally{if(!cancelled)setLoading(false);}
    };
    void load();
    return ()=>{cancelled=true;};
  },[]);
  const saveBio=()=>{
    const value=draft.trim().slice(0,150);
    setBio(value);
    try{localStorage.setItem('nutri-profile-bio',value);}catch{}
    setEditing(false);
  };
  return <section className="profile-screen">
    <div className="profile-cover"><span>MON ESPACE</span><div className="profile-avatar-large">{profileName.trim().slice(0,1).toUpperCase()||'N'}</div></div>
    <div className="profile-identity">
      <div className="profile-name-row"><div><h1>{profileName}</h1><p>{email}</p></div><button type="button" className="secondary-button compact" onClick={()=>{setDraft(bio);setEditing(true);}}>Modifier le profil</button></div>
      {editing?<div className="profile-bio-editor"><label htmlFor="profile-bio">Ta présentation (150 caractères maximum)</label><textarea id="profile-bio" value={draft} onChange={e=>setDraft(e.target.value)} maxLength={150} placeholder="Quelques mots sur toi, tes objectifs ou ta motivation…"/><div><span>{draft.length}/150</span><button type="button" className="primary-button compact" onClick={saveBio}>Enregistrer</button><button type="button" className="secondary-button compact" onClick={()=>setEditing(false)}>Annuler</button></div></div>:<p className="profile-bio">{bio||'Ajoute quelques mots pour te présenter à tes amis.'}</p>}
    </div>
    <div className="profile-stats">
      <div><strong>{posts.length}</strong><span>Publications</span></div>
      <div><strong>{friends}</strong><span>Amis</span></div>
      <div><strong>{mealCount}</strong><span>Repas · 7 j</span></div>
      <div><strong>{foodCount}</strong><span>Aliments</span></div>
      <div><strong>{recipeCount}</strong><span>Recettes</span></div>
    </div>
    <div className="profile-section-heading"><h2>Mes publications</h2><span>Ton activité dans le fil privé</span></div>
    {error&&<p className="search-error">{error}</p>}
    {loading?<p className="profile-empty">Chargement de ton profil…</p>:posts.length===0?<div className="profile-empty"><strong>Ton espace prend forme</strong><p>Les publications que tu partageras avec tes amis apparaîtront ici.</p></div>:
      <div className="profile-post-grid">{posts.map(post=><article className="profile-post-tile" key={post.id}>
        {post.image_url?<img src={post.image_url} alt="Publication personnelle" loading="lazy"/>:<div className="profile-post-text"><span>{post.post_type==='meal'?'REPAS':post.post_type==='recipe'?'RECETTE':'PUBLICATION'}</span><p>{post.content}</p></div>}
        <small>{new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short'}).format(new Date(post.created_at))}</small>
      </article>)}</div>}
    <div className="profile-private-note">Tes informations nutritionnelles restent privées. Seules les publications que tu choisis de partager sont visibles par tes amis.</div>
  </section>;
}
