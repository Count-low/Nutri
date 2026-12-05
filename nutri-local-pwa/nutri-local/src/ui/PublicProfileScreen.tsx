import { useEffect, useState } from 'react';
import { supabase } from '../data/supabaseClient.ts';

interface PublicProfile {
  user_id: string;
  pseudonym: string;
  is_friend: boolean;
  created_at: string;
}
interface PublicPost {
  id: string;
  post_type: string;
  content: string;
  image_path: string | null;
  image_url: string | null;
  created_at: string;
}
const postLabels: Record<string,string> = {
  note:'Publication', meal:'Repas', recipe:'Recette', daily_prompt:'Question du jour', milestone:'Petite victoire',
};

export function PublicProfileScreen({userId,onClose}:{userId:string;onClose:()=>void}) {
  const client=supabase;
  const [profile,setProfile]=useState<PublicProfile|null>(null);
  const [posts,setPosts]=useState<PublicPost[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');

  useEffect(()=>{
    let cancelled=false;
    const load=async()=>{
      if(!client){setError('Service de profils indisponible.');setLoading(false);return;}
      setLoading(true);setError('');setProfile(null);setPosts([]);
      try{
        const {data,error:profileError}=await client.rpc('get_nutri_public_profile',{p_user_id:userId});
        if(profileError)throw profileError;
        const row=Array.isArray(data)?data[0]:data;
        if(!row)throw new Error('Ce profil n’est pas disponible.');
        if(cancelled)return;
        setProfile(row as PublicProfile);
        if((row as PublicProfile).is_friend){
          const {data:postRows,error:postsError}=await client
            .from('nutri_social_posts')
            .select('id,post_type,content,image_path,created_at')
            .eq('user_id',userId)
            .order('created_at',{ascending:false})
            .limit(30);
          if(postsError)throw postsError;
          const rows=(postRows??[]) as Omit<PublicPost,'image_url'>[];
          const withImages=await Promise.all(rows.map(async post=>{
            let image_url:string|null=null;
            if(post.image_path){
              const {data:signed}=await client.storage.from('nutri-social').createSignedUrl(post.image_path,900);
              image_url=signed?.signedUrl??null;
            }
            return {...post,image_url};
          }));
          if(!cancelled)setPosts(withImages);
        }
      }catch(e){
        if(!cancelled)setError(e instanceof Error?e.message:String(e));
      }finally{
        if(!cancelled)setLoading(false);
      }
    };
    void load();
    return()=>{cancelled=true;};
  },[userId]);

  return <div className="public-profile-overlay" role="presentation" onClick={onClose}>
    <section className="public-profile-sheet" role="dialog" aria-modal="true" aria-label="Profil du membre" onClick={event=>event.stopPropagation()}>
      <header className="public-profile-header">
        <div><span className="public-profile-overline">NUTRI-LOCAL</span><h2>{profile?.pseudonym??'Profil'}</h2></div>
        <button type="button" className="settings-dialog-close" aria-label="Fermer le profil" onClick={onClose}>×</button>
      </header>
      <div className="public-profile-body">
        {loading?<div className="profile-empty">Chargement du profil…</div>
          :error?<div className="profile-empty"><strong>Profil indisponible</strong><p>{error}</p></div>
          :profile?<>
            <div className="public-profile-identity">
              <div className="public-profile-avatar">{profile.pseudonym.slice(0,1).toUpperCase()}</div>
              <div><strong>{profile.pseudonym}</strong><small>Membre Nutri-Local depuis {new Intl.DateTimeFormat('fr-FR',{month:'long',year:'numeric'}).format(new Date(profile.created_at))}</small></div>
            </div>
            <div className="profile-section-heading"><h3>Publications</h3><span>{profile.is_friend?'Visibles dans ton cercle':'Réservées aux amis'}</span></div>
            {!profile.is_friend
              ?<div className="profile-empty"><strong>Profil privé</strong><p>Les publications de ce membre sont visibles uniquement par ses amis.</p></div>
              :posts.length===0
                ?<div className="profile-empty"><strong>Aucune publication pour le moment</strong><p>Ce membre n’a pas encore partagé de publication.</p></div>
                :<div className="public-profile-posts">{posts.map(post=><article className="public-profile-post" key={post.id}>
                  <div className="public-profile-post-meta"><strong>{postLabels[post.post_type]??'Publication'}</strong><time>{new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium'}).format(new Date(post.created_at))}</time></div>
                  {post.content&&<p>{post.content}</p>}
                  {post.image_url&&<img src={post.image_url} alt="Publication partagée" loading="lazy"/>}
                </article>)}</div>}
          </>:null}
      </div>
    </section>
  </div>;
}
