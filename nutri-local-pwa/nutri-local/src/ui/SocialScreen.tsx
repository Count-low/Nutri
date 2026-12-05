import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../data/supabaseClient.ts';

interface SocialProfile {
  account_id: string;
  pseudonym: string;
}
interface FriendSearchResult {
  account_id: string;
  pseudonym: string;
}
interface FriendRow {
  friend_user_id: string;
  pseudonym: string;
  created_at: string;
}
interface IncomingRequest {
  request_id: string;
  sender_id: string;
  sender_name: string;
  created_at: string;
}
interface SocialComment {
  id: string;
  post_id: string;
  user_id: string;
  author_name: string;
  content: string;
  created_at: string;
}
interface SocialPost {
  id: string;
  user_id: string;
  author_name: string;
  post_type: 'note' | 'meal' | 'recipe' | 'daily_prompt' | 'milestone';
  content: string;
  image_path: string | null;
  created_at: string;
  image_url?: string | null;
  reaction_count?: number;
  liked?: boolean;
  comments: SocialComment[];
}
type PostType = SocialPost['post_type'];

const postLabels: Record<PostType, string> = {
  note: 'Publication',
  meal: 'Repas',
  recipe: 'Recette',
  daily_prompt: 'Question du jour',
  milestone: 'Petite victoire',
};

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error ?? 'Une erreur est survenue.');

const dateLabel = (value: string) =>
  new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

export function SocialScreen({ profileName, settingsOnly=false, draftFromJournal=null, onDraftConsumed, onFriendsChanged, onOpenProfile }: { profileName: string; settingsOnly?: boolean; draftFromJournal?: {content:string;type:'meal'}|null; onDraftConsumed?:()=>void; onFriendsChanged?:()=>void; onOpenProfile?:(userId:string)=>void }) {
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [friends, setFriends] = useState<FriendRow[]>([]);
  const [incoming, setIncoming] = useState<IncomingRequest[]>([]);
  const [posts, setPosts] = useState<SocialPost[]>([]);
  const [friendPseudonym, setFriendPseudonym] = useState('');
  const [foundFriend, setFoundFriend] = useState<FriendSearchResult | null>(null);
  const [friendSearchMessage, setFriendSearchMessage] = useState('');
  const [friendSection, setFriendSection] = useState<'list'|'add'>('add');
  const [friendFilter, setFriendFilter] = useState('');
  const [postText, setPostText] = useState('');
  const [postType, setPostType] = useState<PostType>('note');
  const [selectedImage, setSelectedImage] = useState<File | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [composeOpen,setComposeOpen]=useState(false);
  useEffect(()=>{if(draftFromJournal){setPostText(draftFromJournal.content);setPostType(draftFromJournal.type);setComposeOpen(true);onDraftConsumed?.();}},[draftFromJournal,onDraftConsumed]);

  const refresh = useCallback(async () => {
    if (!supabase) {
      setError('La connexion au service de comptes n’est pas configurée.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [meResult, friendsResult, incomingResult, postResult, userResult] = await Promise.all([
        supabase.rpc('get_nutri_social_me'),
        supabase.rpc('get_nutri_social_friends'),
        supabase.rpc('get_nutri_social_incoming_requests'),
        supabase.from('nutri_social_posts')
          .select('id,user_id,author_name,post_type,content,image_path,created_at')
          .order('created_at', { ascending: false })
          .limit(40),
        supabase.auth.getUser(),
      ]);
      if (meResult.error) throw meResult.error;
      if (friendsResult.error) throw friendsResult.error;
      if (incomingResult.error) throw incomingResult.error;
      if (postResult.error) throw postResult.error;
      if (userResult.error) throw userResult.error;

      const me = Array.isArray(meResult.data) ? meResult.data[0] : null;
      if (!me) throw new Error('Ton profil social n’est pas encore initialisé. Vérifie que la migration Social V1 a été appliquée dans Supabase.');
      const currentUserId = userResult.data.user.id;
      const basePosts = (postResult.data ?? []) as unknown as Omit<SocialPost, 'comments'>[];
      const ids = basePosts.map((post) => post.id);
      let comments: SocialComment[] = [];
      let reactions: Array<{ post_id: string; user_id: string }> = [];
      if (ids.length) {
        const [commentResult, reactionResult] = await Promise.all([
          supabase.from('nutri_social_comments')
            .select('id,post_id,user_id,author_name,content,created_at')
            .in('post_id', ids)
            .order('created_at', { ascending: true }),
          supabase.from('nutri_social_reactions')
            .select('post_id,user_id')
            .in('post_id', ids),
        ]);
        if (commentResult.error) throw commentResult.error;
        if (reactionResult.error) throw reactionResult.error;
        comments = (commentResult.data ?? []) as unknown as SocialComment[];
        reactions = (reactionResult.data ?? []) as unknown as Array<{ post_id: string; user_id: string }>;
      }
      const storageClient = supabase;
      const enriched = await Promise.all(basePosts.map(async (post) => {
        let imageUrl: string | null = null;
        if (post.image_path && storageClient) {
          const { data } = await storageClient.storage.from('nutri-social').createSignedUrl(post.image_path, 600);
          imageUrl = data?.signedUrl ?? null;
        }
        const postComments = comments.filter((comment) => comment.post_id === post.id);
        const postReactions = reactions.filter((reaction) => reaction.post_id === post.id);
        return {
          ...post,
          image_url: imageUrl,
          reaction_count: postReactions.length,
          liked: postReactions.some((reaction) => reaction.user_id === currentUserId),
          comments: postComments,
        } as SocialPost;
      }));

      setProfile(me as SocialProfile);
      setFriends((friendsResult.data ?? []) as unknown as FriendRow[]);
      setIncoming((incomingResult.data ?? []) as unknown as IncomingRequest[]);
      setPosts(enriched);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  const visibleFriends = useMemo(() => friends.filter(friend => friend.pseudonym.toLocaleLowerCase('fr').includes(friendFilter.trim().toLocaleLowerCase('fr'))), [friends, friendFilter]);

  const withBusy = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const searchFriend = () => void withBusy(async () => {
    if (!supabase) throw new Error('Service indisponible.');
    const pseudonym = friendPseudonym.trim();
    if (pseudonym.length < 2 || pseudonym.length > 32) {
      throw new Error('Le pseudonyme doit contenir entre 2 et 32 caractères.');
    }
    setFoundFriend(null);
    setFriendSearchMessage('');
    const { data, error: searchError } = await supabase.rpc('find_nutri_friend_by_pseudonym', {
      p_pseudonym: pseudonym,
    });
    if (searchError) throw searchError;
    const matches = (data ?? []) as unknown as FriendSearchResult[];
    if (matches.length === 0) {
      setFriendSearchMessage('Aucun compte ne correspond à ce pseudonyme. Vérifie son orthographe.');
      return;
    }
    setFoundFriend(matches[0] ?? null);
    setFriendSearchMessage('Compte trouvé. Vérifie le pseudonyme avant d’envoyer ton invitation.');
  });

  const sendInvitation = () => void withBusy(async () => {
    if (!supabase || !foundFriend) throw new Error('Choisis d’abord un compte à inviter.');
    const { error: requestError } = await supabase.rpc('send_nutri_friend_request', {
      p_pseudonym: foundFriend.pseudonym,
    });
    if (requestError) throw requestError;
    setFriendPseudonym('');
    setFoundFriend(null);
    setFriendSearchMessage('');
    setNotice('Invitation envoyée. Elle apparaîtra chez ton ami.');
    await refresh();
  });

  const respondInvitation = (requestId: string, accepted: boolean) => void withBusy(async () => {
    if (!supabase) throw new Error('Service indisponible.');
    const { error: responseError } = await supabase.rpc('respond_nutri_friend_request', {
      p_request_id: requestId,
      p_accept: accepted,
    });
    if (responseError) throw responseError;
    setNotice(accepted ? 'Vous êtes maintenant amis.' : 'Invitation refusée.');
    await refresh();
    onFriendsChanged?.();
  });

  const removeFriend = (friend: FriendRow) => {
    if (!window.confirm('Retirer ' + friend.pseudonym + ' de tes amis ? Ses publications ne seront plus visibles.')) return;
    void withBusy(async () => {
      if (!supabase) throw new Error('Service indisponible.');
      const { error: removeError } = await supabase.rpc('remove_nutri_friend', { p_friend_id: friend.friend_user_id });
      if (removeError) throw removeError;
      setNotice(friend.pseudonym + ' a été retiré de tes amis.');
      await refresh();
      onFriendsChanged?.();
    });
  };

  const publish = () => void withBusy(async () => {
    if (!supabase || !profile) throw new Error('Profil social indisponible.');
    const text = postText.trim();
    if (!text && !selectedImage) throw new Error('Ajoute un texte ou une photo pour publier.');
    if (text.length > 1200) throw new Error('La publication est limitée à 1 200 caractères.');
    if (selectedImage && !['image/jpeg', 'image/png', 'image/webp'].includes(selectedImage.type)) {
      throw new Error('Choisis une image JPG, PNG ou WebP.');
    }
    if (selectedImage && selectedImage.size > 5 * 1024 * 1024) {
      throw new Error('La photo doit peser 5 Mo maximum.');
    }
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) throw new Error('Reconnecte-toi pour publier.');
    let imagePath: string | null = null;
    if (selectedImage) {
      const extension = selectedImage.type === 'image/png' ? 'png' : selectedImage.type === 'image/webp' ? 'webp' : 'jpg';
      imagePath = authData.user.id + '/' + crypto.randomUUID() + '.' + extension;
      const { error: uploadError } = await supabase.storage.from('nutri-social').upload(imagePath, selectedImage, {
        cacheControl: '3600',
        upsert: false,
        contentType: selectedImage.type,
      });
      if (uploadError) throw uploadError;
    }
    const { error: postError } = await supabase.from('nutri_social_posts').insert({
      user_id: authData.user.id,
      author_name: profile.pseudonym || profileName,
      post_type: postType,
      content: text,
      image_path: imagePath,
    });
    if (postError) {
      if (imagePath) await supabase.storage.from('nutri-social').remove([imagePath]);
      throw postError;
    }
    setPostText('');
    setSelectedImage(null);
    const fileInput = document.getElementById('social-photo') as HTMLInputElement | null;
    if (fileInput) fileInput.value = '';
    setNotice('Publication partagée avec tes amis.');
    await refresh();
  });

  const toggleLike = (post: SocialPost) => void withBusy(async () => {
    if (!supabase || !profile) throw new Error('Profil social indisponible.');
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) throw new Error('Reconnecte-toi pour réagir.');
    const query = supabase.from('nutri_social_reactions');
    const result = post.liked
      ? await query.delete().eq('post_id', post.id).eq('user_id', authData.user.id)
      : await query.insert({ post_id: post.id, user_id: authData.user.id, reaction: 'like' });
    if (result.error) throw result.error;
    await refresh();
  });

  const addComment = (post: SocialPost) => void withBusy(async () => {
    if (!supabase || !profile) throw new Error('Profil social indisponible.');
    const content = (commentDrafts[post.id] ?? '').trim();
    if (!content) throw new Error('Écris un commentaire avant de l’envoyer.');
    if (content.length > 600) throw new Error('Un commentaire est limité à 600 caractères.');
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData.user) throw new Error('Reconnecte-toi pour commenter.');
    const { error: commentError } = await supabase.from('nutri_social_comments').insert({
      post_id: post.id,
      user_id: authData.user.id,
      author_name: profile.pseudonym || profileName,
      content,
    });
    if (commentError) throw commentError;
    setCommentDrafts((drafts) => ({ ...drafts, [post.id]: '' }));
    await refresh();
  });

  const deletePost = (post: SocialPost) => {
    if (!window.confirm('Supprimer définitivement cette publication ?')) return;
    void withBusy(async () => {
      if (!supabase) throw new Error('Service indisponible.');
      const { error: deleteError } = await supabase.from('nutri_social_posts').delete().eq('id', post.id);
      if (deleteError) throw deleteError;
      if (post.image_path) await supabase.storage.from('nutri-social').remove([post.image_path]);
      await refresh();
    });
  };

  const reportPost = (post: SocialPost) => {
    if (!window.confirm('Signaler cette publication ?')) return;
    void withBusy(async () => {
      if (!supabase || !profile) throw new Error('Service indisponible.');
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError || !authData.user) throw new Error('Reconnecte-toi.');
      const { error: reportError } = await supabase.from('nutri_social_reports').insert({
        reporter_id: authData.user.id,
        post_id: post.id,
        reason: 'Publication signalée par un membre',
      });
      if (reportError) throw reportError;
      setNotice('Signalement enregistré. Merci de contribuer à garder un espace respectueux.');
    });
  };

  const blockMember = (post: SocialPost) => {
    if (!window.confirm('Bloquer ' + post.author_name + ' ? Cette personne sera retirée de tes amis et ses publications ne seront plus visibles.')) return;
    void withBusy(async () => {
      if (!supabase) throw new Error('Service indisponible.');
      const { error: blockError } = await supabase.rpc('block_nutri_user', { p_blocked_id: post.user_id });
      if (blockError) throw blockError;
      setNotice(post.author_name + ' a été bloqué.');
      await refresh();
    });
  };

  return <section className="social-screen">
    {settingsOnly && <div className="page-heading social-heading">
      <div><h1>Mes amis</h1><p>Retrouve les personnes de ton cercle et gère tes invitations.</p></div>
    </div>}

    {error && <div className="app-error social-message" role="alert">{error}</div>}
    {notice && <div className="social-notice" role="status">{notice}</div>}

    {settingsOnly && <>
      <div className="profile-friend-tabs" role="tablist" aria-label="Gestion des amis">
        <button type="button" role="tab" aria-selected={friendSection==='list'} className={friendSection==='list'?'active':''} onClick={()=>setFriendSection('list')}>Mes amis <span>{friends.length}</span></button>
        <button type="button" role="tab" aria-selected={friendSection==='add'} className={friendSection==='add'?'active':''} onClick={()=>setFriendSection('add')}>Ajouter un ami{incoming.length>0&&<span className="friend-pending-count">{incoming.length}</span>}</button>
      </div>
      {friendSection==='list' && <section className="social-panel friend-list-panel">
        <div className="social-card-heading"><div><h2>Mon cercle</h2><p>{friends.length} ami{friends.length>1?'s':''} dans ton réseau</p></div></div>
        <label className="friends-search-field" htmlFor="social-friend-filter">
          <span>Rechercher un ami</span>
          <input id="social-friend-filter" type="search" value={friendFilter} onChange={event=>setFriendFilter(event.target.value)} placeholder="Saisis un pseudonyme…"/>
        </label>
        {friends.length===0
          ? <p className="social-empty">Ton cercle est encore vide. Utilise l’onglet « Ajouter un ami » pour rechercher un pseudonyme.</p>
          : visibleFriends.length===0
            ? <p className="social-empty">Aucun ami ne correspond à cette recherche.</p>
            : <div className="social-friends-list">
              {visibleFriends.map(friend=><div className="social-friend-row" key={friend.friend_user_id}>
                <div className="social-avatar">{friend.pseudonym.slice(0,1).toUpperCase()}</div>
                <div className="social-friend-copy"><button type="button" className="profile-link-button" onClick={()=>onOpenProfile?.(friend.friend_user_id)}>{friend.pseudonym}</button><small>Ami depuis le {new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium'}).format(new Date(friend.created_at))}</small></div>
                <button type="button" className="secondary-button compact" disabled={busy} onClick={()=>removeFriend(friend)}>Retirer</button>
              </div>)}
            </div>}
      </section>}
      {friendSection==='add' && <>
        <section className="social-invite-card">
          <div className="social-card-heading">
            <div><h2>Ajouter un ami</h2><p>Recherche son pseudonyme unique. Son adresse e-mail n’est jamais demandée.</p></div>
            <span className="social-symbol">⌕</span>
          </div>
          <div className="social-invite-form">
            <label htmlFor="social-friend-pseudonym">Pseudonyme de ton ami</label>
            <form onSubmit={(event)=>{event.preventDefault();searchFriend();}}>
              <div>
                <input id="social-friend-pseudonym" value={friendPseudonym} onChange={(event)=>{setFriendPseudonym(event.target.value.slice(0,32));setFoundFriend(null);setFriendSearchMessage('');}} placeholder="Saisis son pseudonyme exact" maxLength={32} autoComplete="off"/>
                <button type="submit" className="primary-button" disabled={busy || friendPseudonym.trim().length<2}>Rechercher</button>
              </div>
            </form>
            {friendSearchMessage && <p className="hint" role="status">{friendSearchMessage}</p>}
            {foundFriend && <div className="social-friend-row">
              <div className="social-avatar">{foundFriend.pseudonym.slice(0,1).toUpperCase()}</div>
              <div className="social-friend-copy"><button type="button" className="profile-link-button" onClick={()=>onOpenProfile?.(foundFriend.account_id)}>{foundFriend.pseudonym}</button><small>Compte Nutri-Local trouvé</small></div>
              <button type="button" className="primary-button compact" disabled={busy} onClick={sendInvitation}>Inviter</button>
            </div>}
          </div>
        </section>
        {incoming.length>0 && <section className="social-panel">
          <div className="social-card-heading"><div><h2>Invitations reçues</h2><p>{incoming.length} demande{incoming.length>1?'s':''} en attente</p></div><span className="social-count">{incoming.length}</span></div>
          {incoming.map((request)=><div className="social-friend-row" key={request.request_id}>
            <div className="social-avatar">{request.sender_name.slice(0,1).toUpperCase()}</div>
            <div className="social-friend-copy"><button type="button" className="profile-link-button" onClick={()=>onOpenProfile?.(request.sender_id)}>{request.sender_name}</button><small>Souhaiterait rejoindre ton cercle</small></div>
            <div className="social-friend-actions"><button type="button" className="primary-button compact" disabled={busy} onClick={()=>respondInvitation(request.request_id,true)}>Accepter</button><button type="button" className="secondary-button compact" disabled={busy} onClick={()=>respondInvitation(request.request_id,false)}>Refuser</button></div>
          </div>)}
        </section>}
      </>}
    </>}
    {!settingsOnly && <>
    <div className="social-feed-heading"><div><h2>Actualité</h2><p>Les dernières publications de ton cercle</p></div><button type="button" className="secondary-button compact" disabled={loading||busy} onClick={()=>void refresh()}>Actualiser</button></div>
    {loading ? <div className="social-empty">Chargement du fil…</div> :
      posts.length===0 ? <div className="social-empty social-feed-empty"><strong>Ton fil commence ici</strong><p>Quand tes amis auront accepté ton invitation et publié quelque chose, leurs publications apparaîtront ici.</p></div> :
      <div className="social-feed-list">
        {posts.map((post)=><article className="social-post-card" key={post.id}>
          <div className="social-post-top">
            <div className="social-avatar">{post.author_name.slice(0,1).toUpperCase()}</div>
            <div className="social-post-author"><button type="button" className="profile-link-button" onClick={()=>onOpenProfile?.(post.user_id)}>{post.author_name}</button><small>{dateLabel(post.created_at)} · {postLabels[post.post_type]??'Publication'}</small></div>
            {profile?.account_id===post.user_id ?
              <button type="button" className="social-post-menu" title="Supprimer la publication" disabled={busy} onClick={()=>deletePost(post)}>Supprimer</button> :
              <div className="social-post-actions"><button type="button" className="social-post-menu" disabled={busy} onClick={()=>reportPost(post)}>Signaler</button><button type="button" className="social-post-menu" disabled={busy} onClick={()=>blockMember(post)}>Bloquer</button></div>}
          </div>
          {post.content && <p className="social-post-content">{post.content}</p>}
          {post.image_url && <img className="social-post-image" src={post.image_url} alt="Photo partagée dans le fil" loading="lazy"/>}
          <div className="social-post-interactions">
            <button type="button" className={post.liked?'social-liked':'social-like'} disabled={busy} onClick={()=>toggleLike(post)}>{post.liked?'♥':'♡'} J’aime · {post.reaction_count??0}</button>
            <span>{post.comments.length} commentaire{post.comments.length>1?'s':''}</span>
          </div>
          {post.comments.length>0 && <div className="social-comments">
            {post.comments.slice(-4).map((comment)=><div className="social-comment" key={comment.id}><button type="button" className="profile-link-button" onClick={()=>onOpenProfile?.(comment.user_id)}>{comment.author_name}</button><span>{comment.content}</span></div>)}
          </div>}
          <div className="social-comment-form">
            <input aria-label="Écrire un commentaire" value={commentDrafts[post.id]??''} onChange={(event)=>setCommentDrafts((drafts)=>({...drafts,[post.id]:event.target.value}))} maxLength={600} placeholder="Ajouter un commentaire…"/>
            <button type="button" className="secondary-button compact" disabled={busy||!(commentDrafts[post.id]??'').trim()} onClick={()=>addComment(post)}>Envoyer</button>
          </div>
        </article>)}
      </div>}
    </>}
    {!settingsOnly && <button type="button" className="social-floating-compose" onClick={()=>setComposeOpen(true)} aria-label="Créer une publication">＋ <span>Publier</span></button>}
    {composeOpen && !settingsOnly && <div className="social-compose-overlay" onClick={()=>setComposeOpen(false)}><div className="social-compose-dialog" onClick={event=>event.stopPropagation()}><div className="social-dialog-head"><div><strong>Créer une publication</strong><small>Partagée uniquement avec tes amis</small></div><button type="button" onClick={()=>setComposeOpen(false)} aria-label="Fermer">×</button></div>
      <label htmlFor="social-post-type">Type de publication</label><select id="social-post-type" value={postType} onChange={(event)=>setPostType(event.target.value as PostType)}><option value="note">Publication</option><option value="meal">Repas</option><option value="recipe">Recette</option><option value="daily_prompt">Question du jour</option><option value="milestone">Petite victoire</option></select>
      <label htmlFor="social-post-text">Ton message</label><textarea id="social-post-text" value={postText} onChange={(event)=>setPostText(event.target.value)} maxLength={1200} placeholder="Qu’as-tu envie de partager avec tes amis ?"/>
      <div className="social-compose-footer"><label htmlFor="social-photo" className="social-file-label">＋ Ajouter une photo</label><input id="social-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event)=>setSelectedImage(event.target.files?.[0]??null)}/><span>{postText.length}/1200 · photo max. 5 Mo</span></div>
      {selectedImage && <p className="social-selected-file">Photo sélectionnée : {selectedImage.name}</p>}
      <button type="button" className="primary-button social-publish-button" disabled={busy || (!postText.trim()&&!selectedImage)} onClick={()=>{void publish();setComposeOpen(false);}}>{busy?'Publication…':'Partager dans le fil'}</button>
      <p className="social-private-note">Aucune donnée du journal, aucun poids et aucune statistique ne seront publiés automatiquement.</p>
    </div></div>}
  </section>;
}
