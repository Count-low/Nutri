import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../data/supabaseClient.ts';

interface ChatPerson {
  account_id: string;
  pseudonym: string;
}
interface ChatMember extends ChatPerson {
  role?: 'admin' | 'member';
}
interface ConversationRow {
  conversation_id: string;
  conversation_type: 'direct' | 'group';
  title: string | null;
  last_message_at: string;
  created_at: string;
  members: ChatMember[];
  last_message: string | null;
  last_sender_id: string | null;
}
type MessageType = 'text'|'photo'|'video'|'voice'|'expired';
interface MessageRow {
  message_id: string;
  sender_id: string;
  pseudonym: string;
  body: string;
  created_at: string;
  message_type: MessageType;
  media_path: string | null;
  media_mime: string | null;
  media_size: number | null;
  media_view_count: number;
  media_expires_at: string;
}
interface MediaPreview {
  messageId: string;
  type: 'photo'|'video';
  url: string;
  viewCount: number;
}
const dateTime = (value: string) => new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(value));

function describeChatError(error: unknown): string {
  const value = error as { code?: string; message?: string; details?: string; hint?: string };
  const code = value?.code ?? '';
  const message = value?.message ?? (error instanceof Error ? error.message : String(error));
  if (['PGRST202', 'PGRST203', '42883', '42P01'].includes(code)) {
    return `La messagerie n’est pas installée complètement sur Supabase (erreur ${code}). Vérifie les migrations de messagerie. Détail : ${message}`;
  }
  if (code === '42501') {
    return `Supabase refuse cette opération (droits insuffisants, ${code}). Détail : ${message}`;
  }
  return [message, value?.details, value?.hint].filter(Boolean).join(' — ');
}

const fileExtension = (mime: string, type: 'photo'|'video'|'voice') => {
  const normalized=mime.split(';')[0]?.toLowerCase()??'';
  const known:Record<string,string>={
    'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif',
    'video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm',
    'audio/mp4':'m4a','audio/webm':'webm','audio/ogg':'ogg','audio/aac':'aac','audio/mpeg':'mp3','audio/wav':'wav',
  };
  return known[normalized]??(type==='photo'?'jpg':type==='video'?'mp4':'m4a');
};

export function ConversationScreen({onOpenProfile}:{onOpenProfile?:(userId:string)=>void}) {
  const client = supabase;
  const [userId, setUserId] = useState('');
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [peopleQuery, setPeopleQuery] = useState('');
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [selectedPeople, setSelectedPeople] = useState<ChatPerson[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [newConversationOpen, setNewConversationOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [sending, setSending] = useState(false);
  const [messageDraft, setMessageDraft] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [voiceUrls,setVoiceUrls]=useState<Record<string,string>>({});
  const [previewMedia,setPreviewMedia]=useState<MediaPreview|null>(null);
  const [videoPaused,setVideoPaused]=useState(false);
  const [recording,setRecording]=useState(false);
  const [recordingSeconds,setRecordingSeconds]=useState(0);
  const endRef = useRef<HTMLDivElement | null>(null);
  const messageListRef=useRef<HTMLDivElement|null>(null);
  const photoInputRef=useRef<HTMLInputElement|null>(null);
  const videoInputRef=useRef<HTMLInputElement|null>(null);
  const recorderRef=useRef<MediaRecorder|null>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const voiceChunksRef=useRef<BlobPart[]>([]);
  const voiceMimeRef=useRef('audio/mp4');
  const recordingStartedAt=useRef(0);
  const videoRef=useRef<HTMLVideoElement|null>(null);

  const cleanupMediaIfFinished = useCallback(async (messageId:string) => {
    if(!client)return;
    const {data:path,error:cleanupError}=await client.rpc('cleanup_nutri_message_media',{p_message_id:messageId});
    if(cleanupError||typeof path!=='string'||!path)return;
    const {error:removeError}=await client.storage.from('nutri-chat-media').remove([path]);
    if(removeError)return;
    await client.rpc('finalize_nutri_message_media_delete',{p_message_id:messageId});
  },[client]);

  const loadConversations = useCallback(async () => {
    if (!client) return;
    const { data, error: loadError } = await client.rpc('list_nutri_conversations');
    if (loadError) throw loadError;
    const rows = (data ?? []) as unknown as ConversationRow[];
    setConversations(rows);
    return rows;
  }, [client]);

  const loadMessages = useCallback(async (conversationId: string) => {
    if (!client) return;
    const { data, error: loadError } = await client.rpc('get_nutri_conversation_messages', {
      p_conversation_id: conversationId,
      p_limit: 150,
    });
    if (loadError) throw loadError;
    const rows=(data ?? []) as unknown as MessageRow[];
    setMessages(rows);
    // Expired or fully viewed images/videos are removed from private Storage on the next conversation refresh.
    for(const message of rows){
      if((message.message_type==='photo'||message.message_type==='video')&&message.media_path){
        const expired=Date.now()>=new Date(message.media_expires_at).getTime();
        if(expired||message.media_view_count>=2)void cleanupMediaIfFinished(message.message_id);
      }
    }
  }, [client,cleanupMediaIfFinished]);

  useEffect(() => {
    let cancelled = false;
    const initialise = async () => {
      if (!client) {
        setError('La connexion à Supabase n’est pas configurée.');
        setLoading(false);
        return;
      }
      try {
        const { data: authData, error: authError } = await client.auth.getUser();
        if (authError || !authData.user) throw new Error('Reconnecte-toi pour ouvrir tes conversations.');
        if (cancelled) return;
        setUserId(authData.user.id);
        await loadConversations();
      } catch (e) {
        if (!cancelled) setError(describeChatError(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void initialise();
    return () => { cancelled = true; };
  }, [client, loadConversations]);

  // Follow the actual visible Safari viewport. iOS shrinks VisualViewport when its keyboard opens.
  useEffect(()=>{
    if(!activeId)return;
    const viewport=window.visualViewport;
    const syncViewport=()=>{
      const height=viewport?.height??window.innerHeight;
      const offset=viewport?.offsetTop??0;
      document.documentElement.style.setProperty('--nutri-chat-viewport-height',Math.round(height)+'px');
      document.documentElement.style.setProperty('--nutri-chat-viewport-offset-top',Math.round(offset)+'px');
    };
    syncViewport();
    viewport?.addEventListener('resize',syncViewport);
    viewport?.addEventListener('scroll',syncViewport);
    window.addEventListener('resize',syncViewport);
    return()=>{
      viewport?.removeEventListener('resize',syncViewport);
      viewport?.removeEventListener('scroll',syncViewport);
      window.removeEventListener('resize',syncViewport);
      document.documentElement.style.removeProperty('--nutri-chat-viewport-height');
      document.documentElement.style.removeProperty('--nutri-chat-viewport-offset-top');
    };
  },[activeId]);

  useEffect(() => {
    if (!client || !userId) return;
    const channel = client.channel('nutri-conversation-members-' + userId)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'nutri_conversation_members',
        filter: 'user_id=eq.' + userId,
      }, () => {
        void loadConversations().catch(e => setError(describeChatError(e)));
      })
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'nutri_messages',
      }, () => {
        void loadConversations().catch(e => setError(describeChatError(e)));
      })
      .subscribe();
    return () => { void client.removeChannel(channel); };
  }, [client, userId, loadConversations]);

  useEffect(() => {
    let cancelled = false;
    if (!activeId) {
      setMessages([]);
      setVoiceUrls({});
      return;
    }
    const load = async () => {
      try {
        await loadMessages(activeId);
      } catch (e) {
        if (!cancelled) setError(describeChatError(e));
      }
    };
    void load();
    const channel = client?.channel('nutri-messages-' + activeId)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'nutri_messages',
        filter: 'conversation_id=eq.' + activeId,
      }, () => {
        void loadMessages(activeId).catch(e => {
          if (!cancelled) setError(describeChatError(e));
        });
        void loadConversations().catch(e => {
          if (!cancelled) setError(describeChatError(e));
        });
      })
      .subscribe();
    return () => {
      cancelled = true;
      if (channel && client) void client.removeChannel(channel);
    };
  }, [activeId, client, loadMessages, loadConversations]);

  useEffect(() => {
    if(!activeId)return;
    const pending=messages.filter(message=>
      (message.message_type==='photo'||message.message_type==='video')
      && Boolean(message.media_path)
      && new Date(message.media_expires_at).getTime()>Date.now()
    );
    if(!pending.length)return;
    const nextExpiry=Math.min(...pending.map(message=>new Date(message.media_expires_at).getTime()));
    const timer=window.setTimeout(async()=>{
      const now=Date.now();
      for(const message of pending){
        if(new Date(message.media_expires_at).getTime()<=now){
          await cleanupMediaIfFinished(message.message_id);
        }
      }
      try{await loadMessages(activeId);}catch(e){setError(describeChatError(e));}
    },Math.max(0,nextExpiry-Date.now())+500);
    return()=>window.clearTimeout(timer);
  },[activeId,messages,cleanupMediaIfFinished,loadMessages]);

  useEffect(() => {
    const list=messageListRef.current;
    if(list)list.scrollTop=list.scrollHeight;
  }, [messages]);

  useEffect(()=>{
    if(!recording)return;
    const update=()=>setRecordingSeconds(Math.max(0,Math.floor((Date.now()-recordingStartedAt.current)/1000)));
    update();
    const id=window.setInterval(update,500);
    return()=>window.clearInterval(id);
  },[recording]);

  useEffect(()=>()=> {
    const recorder=recorderRef.current;
    if(recorder&&recorder.state==='recording')recorder.stop();
    streamRef.current?.getTracks().forEach(track=>track.stop());
  },[]);

  const activeConversation = useMemo(
    () => conversations.find(conversation => conversation.conversation_id === activeId) ?? null,
    [conversations, activeId],
  );
  const directMember=activeConversation?.conversation_type==='direct'
    ? activeConversation.members.find(member=>member.account_id!==userId)??null
    : null;
  const activeTitle = useMemo(() => {
    if (!activeConversation) return 'Conversation';
    if (activeConversation.conversation_type === 'group') return activeConversation.title ?? 'Groupe';
    return activeConversation.members.find(member => member.account_id !== userId)?.pseudonym ?? 'Conversation';
  }, [activeConversation, userId]);

  const searchPeople = async () => {
    if (!client) return;
    const query = peopleQuery.trim();
    if (query.length < 2) {
      setError('Saisis au moins deux caractères du pseudonyme.');
      return;
    }
    setSearching(true);
    setError('');
    setNotice('');
    setPeople([]);
    try {
      const { data, error: searchError } = await client.rpc('search_nutri_people_for_chat', { p_query: query });
      if (searchError) throw searchError;
      setPeople((data ?? []) as unknown as ChatPerson[]);
      if (!data?.length) setNotice('Aucun compte correspondant à cette recherche.');
    } catch (e) {
      setError(describeChatError(e));
    } finally {
      setSearching(false);
    }
  };

  const startDirectConversation = async (person: ChatPerson) => {
    if (!client) return;
    setError('');
    setNotice('');
    try {
      const { data, error: createError } = await client.rpc('create_or_get_nutri_direct_conversation', {
        p_target_user_id: person.account_id,
      });
      if (createError) throw createError;
      if (!data) throw new Error('Supabase n’a pas retourné d’identifiant de conversation.');
      const conversationId = String(data);
      setActiveId(conversationId);
      setMessages([]);
      setNewConversationOpen(false);
      setPeople([]);
      setPeopleQuery('');
      setSelectedPeople([]);
      try { await loadConversations(); } catch (refreshError) { setError(describeChatError(refreshError)); }
    } catch (e) {
      setError(describeChatError(e));
    }
  };

  const toggleGroupPerson = (person: ChatPerson) => {
    setSelectedPeople(current => current.some(item => item.account_id === person.account_id)
      ? current.filter(item => item.account_id !== person.account_id)
      : [...current, person]);
  };

  const createGroup = async () => {
    if (!client) return;
    if (selectedPeople.length < 2) {
      setError('Sélectionne au moins deux personnes pour créer un groupe.');
      return;
    }
    setError('');
    try {
      const { data, error: createError } = await client.rpc('create_nutri_group_conversation', {
        p_title: groupTitle.trim(),
        p_member_ids: selectedPeople.map(person => person.account_id),
      });
      if (createError) throw createError;
      if (!data) throw new Error('Supabase n’a pas retourné d’identifiant de groupe.');
      const conversationId = String(data);
      setActiveId(conversationId);
      setMessages([]);
      setNewConversationOpen(false);
      setPeople([]);
      setPeopleQuery('');
      setGroupTitle('');
      setSelectedPeople([]);
      setNotice('Le groupe a été créé.');
      try { await loadConversations(); } catch (refreshError) { setError(describeChatError(refreshError)); }
    } catch (e) {
      setError(describeChatError(e));
    }
  };

  const sendMessage = async () => {
    if (!client || !activeId || !messageDraft.trim() || sending) return;
    setSending(true);
    setError('');
    try {
      const body = messageDraft.trim();
      const { error: sendError } = await client.rpc('send_nutri_message', {
        p_conversation_id: activeId,
        p_body: body,
      });
      if (sendError) throw sendError;
      setMessageDraft('');
      try { await loadMessages(activeId); } catch (refreshError) { setError('Message envoyé, mais son actualisation a échoué. '+describeChatError(refreshError)); }
      try { await loadConversations(); } catch (refreshError) { setError('Message envoyé, mais la liste ne s’actualise pas. '+describeChatError(refreshError)); }
    } catch (e) {
      setError(describeChatError(e));
    } finally {
      setSending(false);
    }
  };

  const uploadMedia = async(file:File,type:'photo'|'video'|'voice')=>{
    if(!client||!activeId||!userId||sending)return;
    const mime=(file.type.split(';')[0]??'').toLowerCase();
    const allowed:Record<string,string[]> = {
      photo:['image/jpeg','image/png','image/webp','image/heic','image/heif'],
      video:['video/mp4','video/quicktime','video/webm'],
      voice:['audio/mp4','audio/webm','audio/ogg','audio/aac','audio/mpeg','audio/wav'],
    };
    const limits={photo:8*1024*1024,video:25*1024*1024,voice:10*1024*1024};
    if(!allowed[type]?.includes(mime)){
      setError(type==='photo'?'Choisis une photo JPG, PNG, WebP ou HEIC.':type==='video'?'Choisis une vidéo MP4, MOV ou WebM.':'Le format de cet enregistrement vocal n’est pas pris en charge.');
      return;
    }
    const maxSize=type==='photo'?limits.photo:type==='video'?limits.video:limits.voice;
    if(file.size<1||file.size>maxSize){
      setError(type==='photo'?'La photo doit peser 8 Mo maximum.':type==='video'?'La vidéo doit peser 25 Mo maximum.':'Le message vocal doit peser 10 Mo maximum.');
      return;
    }
    setSending(true);setError('');setNotice('');
    const path=userId+'/'+activeId+'/'+crypto.randomUUID()+'.'+fileExtension(mime,type);
    try{
      const {error:uploadError}=await client.storage.from('nutri-chat-media').upload(path,file,{cacheControl:'60',upsert:false,contentType:mime});
      if(uploadError)throw uploadError;
      const {error:messageError}=await client.rpc('send_nutri_media_message',{
        p_conversation_id:activeId,
        p_message_type:type,
        p_media_path:path,
        p_media_mime:mime,
        p_media_size:file.size,
      });
      if(messageError){
        await client.storage.from('nutri-chat-media').remove([path]);
        throw messageError;
      }
      if(type==='voice')setNotice('Message vocal envoyé.');
      await Promise.all([loadMessages(activeId),loadConversations()]);
    }catch(e){setError(describeChatError(e));}
    finally{setSending(false);}
  };

  const onMediaFileSelected=(event:React.ChangeEvent<HTMLInputElement>,type:'photo'|'video')=>{
    const file=event.target.files?.[0];
    event.target.value='';
    if(file)void uploadMedia(file,type);
  };

  const toggleVoiceRecording=async()=>{
    if(recording){
      if(recorderRef.current?.state==='recording')recorderRef.current.stop();
      return;
    }
    if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){
      setError('Cet appareil ou ce navigateur ne permet pas l’enregistrement vocal.');
      return;
    }
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      const choices=['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg;codecs=opus'];
      const selected=choices.find(type=>MediaRecorder.isTypeSupported(type));
      const recorder=selected?new MediaRecorder(stream,{mimeType:selected}):new MediaRecorder(stream);
      streamRef.current=stream;voiceChunksRef.current=[];
      voiceMimeRef.current=recorder.mimeType||selected||'audio/mp4';
      recorder.ondataavailable=event=>{if(event.data.size>0)voiceChunksRef.current.push(event.data);};
      recorder.onstop=()=>{
        stream.getTracks().forEach(track=>track.stop());
        streamRef.current=null;recorderRef.current=null;setRecording(false);setRecordingSeconds(0);
        const mime=((recorder.mimeType||voiceMimeRef.current).split(';')[0]??'audio/mp4');
        const blob=new Blob(voiceChunksRef.current,{type:mime});
        voiceChunksRef.current=[];
        if(blob.size<1000){setError('Message vocal trop court. Maintiens le micro un peu plus longtemps.');return;}
        const file=new File([blob],'message-vocal.'+fileExtension(mime,'voice'),{type:mime});
        void uploadMedia(file,'voice');
      };
      recorder.onerror=()=>{setError('L’enregistrement vocal a échoué.');setRecording(false);stream.getTracks().forEach(track=>track.stop());};
      recorderRef.current=recorder;recordingStartedAt.current=Date.now();setRecordingSeconds(0);setRecording(true);
      recorder.start();
    }catch(e){setError(e instanceof Error?e.message:'Impossible d’accéder au microphone.');setRecording(false);}
  };

  const playVoice=async(message:MessageRow)=>{
    if(!client||!message.media_path)return;
    try{
      const {data,error:signError}=await client.storage.from('nutri-chat-media').createSignedUrl(message.media_path,3600);
      if(signError)throw signError;
      if(data?.signedUrl)setVoiceUrls(current=>({...current,[message.message_id]:data.signedUrl}));
    }catch(e){setError(describeChatError(e));}
  };

  const openEphemeralMedia=async(message:MessageRow)=>{
    if(!client||!message.media_path||sending)return;
    const remainingSeconds=Math.floor((new Date(message.media_expires_at).getTime()-Date.now())/1000)-3;
    if(remainingSeconds<1){
      setError('Ce média a expiré cinq minutes après son envoi.');
      void cleanupMediaIfFinished(message.message_id);
      return;
    }
    try{
      const {data:viewCount,error:viewError}=await client.rpc('record_nutri_message_media_view',{p_message_id:message.message_id});
      if(viewError)throw viewError;
      const signedLifetime=Math.min(30,remainingSeconds);
      const {data:signature,error:signError}=await client.storage.from('nutri-chat-media').createSignedUrl(message.media_path,signedLifetime);
      if(signError)throw signError;
      if(!signature?.signedUrl)throw new Error('Impossible d’ouvrir ce média.');
      setMessages(current=>current.map(row=>row.message_id===message.message_id?{...row,media_view_count:Number(viewCount)}:row));
      setVideoPaused(false);
      setPreviewMedia({messageId:message.message_id,type:message.message_type as 'photo'|'video',url:signature.signedUrl,viewCount:Number(viewCount)});
    }catch(e){
      setError(describeChatError(e));
      void loadMessages(activeId??'');
    }
  };

  const closeMediaPreview=()=>{
    const current=previewMedia;
    setPreviewMedia(null);
    if(current&&current.viewCount>=2)void cleanupMediaIfFinished(current.messageId).then(()=>activeId?loadMessages(activeId):undefined);
  };

  const refreshActive = async () => {
    if (!activeId) return;
    setError('');
    try {
      await Promise.all([loadMessages(activeId), loadConversations()]);
    } catch (e) {
      setError(describeChatError(e));
    }
  };

  const openDirectTitle=()=>{
    if(directMember)onOpenProfile?.(directMember.account_id);
  };

  if (!client) {
    return <section className="conversation-screen"><div className="conversation-empty"><strong>Messagerie indisponible</strong><p>La connexion à Supabase n’est pas configurée.</p></div></section>;
  }

  return (
    <section className={activeId ? "conversation-screen is-chat-active" : "conversation-screen"}>
      {!activeId && <div className="page-heading conversation-heading">
        <div><h1>Conversations</h1></div>
        <button type="button" className="primary-button" onClick={() => { setNewConversationOpen(value => !value); setError(''); setNotice(''); }}>
          {newConversationOpen ? 'Fermer' : '+ Nouveau message'}
        </button>
      </div>}

      {error && <div className="app-error conversation-feedback" role="alert">{error}<button type="button" onClick={() => setError('')}>×</button></div>}
      {notice && <p className="conversation-notice" role="status">{notice}</p>}

      {activeId ? (
        <div className="chat-window">
          <div className="chat-window-header">
            <button type="button" className="secondary-button compact" onClick={() => { setActiveId(null); setMessages([]); setError('');setPreviewMedia(null); }}>←</button>
            <div className="chat-window-title">
              {directMember
                ? <button type="button" className="profile-link-button" onClick={openDirectTitle}>{activeTitle}</button>
                : <strong>{activeTitle}</strong>}
              {activeConversation?.conversation_type === 'group' && <small>{activeConversation.members.length} participants</small>}
            </div>
            <button type="button" className="secondary-button compact chat-refresh-button" onClick={() => void refreshActive()} aria-label="Actualiser">↻</button>
          </div>
          <div className="chat-message-list" ref={messageListRef} role="log" aria-live="polite" aria-label="Messages de la conversation">
            {messages.length === 0 && <div className="conversation-empty"><strong>La conversation commence ici</strong><p>Envoie le premier message.</p></div>}
            {messages.map(message => {
              const own = message.sender_id === userId;
              const ephemeral=message.message_type==='photo'||message.message_type==='video';
              const expired=message.message_type==='expired'||!message.media_path&&ephemeral||ephemeral&&Date.now()>=new Date(message.media_expires_at).getTime();
              return <article className={own ? 'chat-message own' : 'chat-message'} key={message.message_id}>
                {!own && activeConversation?.conversation_type==='group' && <button type="button" className="chat-message-author profile-link-button" onClick={()=>onOpenProfile?.(message.sender_id)}>{message.pseudonym}</button>}
                {message.message_type==='text'&&<p>{message.body}</p>}
                {ephemeral&&<div className="chat-media-message">
                  <span>{message.message_type==='photo'?'📷 Photo':'▶ Vidéo'}</span>
                  {expired
                    ?<small className="chat-media-status">Média expiré</small>
                    :message.media_view_count>=2
                      ?<small className="chat-media-status">Deux lectures utilisées</small>
                      :<button type="button" className="chat-media-open-button" onClick={()=>void openEphemeralMedia(message)} disabled={sending}>
                        {message.media_view_count===0?'Ouvrir une fois':'Revoir une fois'}
                      </button>}
                  <small className="chat-media-expiry">Disponible 5 min après l’envoi · 2 lectures max.</small>
                </div>}
                {message.message_type==='voice'&&<div className="chat-voice-message">
                  <span>🎙 Message vocal</span>
                  {voiceUrls[message.message_id]
                    ?<audio controls preload="none" src={voiceUrls[message.message_id]}>Lecture audio non prise en charge.</audio>
                    :<button type="button" className="chat-media-open-button" onClick={()=>void playVoice(message)}>Écouter</button>}
                </div>}
                {message.message_type==='expired'&&<p className="chat-media-status">{message.body||'Média expiré'}</p>}
                <time dateTime={message.created_at}>{dateTime(message.created_at)}</time>
              </article>;
            })}
            <div ref={endRef}/>
          </div>
          <form className="chat-composer" onSubmit={event => { event.preventDefault(); void sendMessage(); }}>
            <input ref={photoInputRef} className="chat-hidden-file" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={event=>onMediaFileSelected(event,'photo')}/>
            <input ref={videoInputRef} className="chat-hidden-file" type="file" accept="video/mp4,video/quicktime,video/webm" onChange={event=>onMediaFileSelected(event,'video')}/>
            <div className="chat-attachment-tools">
              <button type="button" className="chat-tool-button" onClick={()=>photoInputRef.current?.click()} disabled={sending||recording} aria-label="Envoyer une photo" title="Photo">▧</button>
              <button type="button" className="chat-tool-button" onClick={()=>videoInputRef.current?.click()} disabled={sending||recording} aria-label="Envoyer une vidéo" title="Vidéo">▶</button>
              <button type="button" className={recording?'chat-tool-button recording':'chat-tool-button'} onClick={()=>void toggleVoiceRecording()} disabled={sending} aria-label={recording?'Arrêter le message vocal':'Enregistrer un message vocal'} title={recording?'Arrêter le vocal':'Message vocal'}>{recording?'■':'🎙'}</button>
            </div>
            <textarea value={messageDraft} onChange={event => setMessageDraft(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void sendMessage();}}} maxLength={3000} rows={1} placeholder={recording?'Enregistrement vocal…':'Écrire un message…'} aria-label="Ton message" enterKeyHint="send"/>
            {recording
              ?<span className="chat-recording-timer">{recordingSeconds}s</span>
              :<button type="submit" className="primary-button chat-send-button" disabled={sending || !messageDraft.trim()} aria-label="Envoyer le message" title="Envoyer">{sending?'…':'➤'}</button>}
          </form>
        </div>
      ) : (
        <>
          {newConversationOpen && <section className="chat-new-panel">
            <div className="chat-new-heading"><div><h2>Nouveau message</h2><p>Recherche une personne par son pseudonyme unique, même si vous n’êtes pas encore amis.</p></div></div>
            <form className="chat-people-search" onSubmit={event => { event.preventDefault(); void searchPeople(); }}>
              <input type="search" value={peopleQuery} onChange={event => setPeopleQuery(event.target.value)} placeholder="Rechercher un pseudonyme…" minLength={2} aria-label="Rechercher une personne par pseudonyme"/>
              <button type="submit" className="secondary-button" disabled={searching || peopleQuery.trim().length < 2}>{searching ? 'Recherche…' : 'Rechercher'}</button>
            </form>
            {people.length > 0 && <div className="chat-people-results">
              {people.map(person => {
                const selected = selectedPeople.some(item => item.account_id === person.account_id);
                return <div className="chat-person-row" key={person.account_id}>
                  <span className="chat-person-avatar">{person.pseudonym.slice(0, 1).toUpperCase()}</span>
                  <div className="chat-person-copy"><button type="button" className="profile-link-button" onClick={()=>onOpenProfile?.(person.account_id)}>{person.pseudonym}</button><small>Membre Nutri-Local</small></div>
                  <button type="button" className="secondary-button compact" onClick={() => void startDirectConversation(person)}>Message</button>
                  <button type="button" className={selected ? 'primary-button compact' : 'secondary-button compact'} onClick={() => toggleGroupPerson(person)}>{selected ? 'Sélectionné' : 'Groupe +'}</button>
                </div>;
              })}
            </div>}
            {selectedPeople.length > 0 && <div className="chat-group-create">
              <label>Nom du groupe<input type="text" value={groupTitle} onChange={event => setGroupTitle(event.target.value)} maxLength={48} placeholder="Ex. Motivation, équipe sport…"/></label>
              <p>{selectedPeople.length} personne(s) sélectionnée(s) · 2 minimum</p>
              <div className="chat-selected-people">{selectedPeople.map(person => <span key={person.account_id}>{person.pseudonym}<button type="button" onClick={() => toggleGroupPerson(person)} aria-label={'Retirer '+person.pseudonym}>×</button></span>)}</div>
              <button type="button" className="primary-button" disabled={selectedPeople.length < 2 || groupTitle.trim().length < 2} onClick={() => void createGroup()}>Créer le groupe</button>
            </div>}
            <p className="chat-privacy-note">Les photos et vidéos ne sont disponibles que cinq minutes et deux lectures par destinataire. Les messages vocaux restent accessibles aux membres de la conversation.</p>
          </section>}

          <div className="conversation-list-heading"><h2>Mes conversations</h2><button type="button" className="secondary-button compact" onClick={() => void loadConversations()}>Actualiser</button></div>
          {loading ? <div className="conversation-empty">Chargement des conversations…</div>
            : conversations.length === 0 ? <div className="conversation-empty"><strong>Aucune conversation pour le moment</strong><p>Utilise « Nouveau message » pour contacter un membre ou créer un groupe.</p></div>
            : <div className="conversation-list">
              {conversations.map(conversation => {
                const otherMembers = conversation.members.filter(member => member.account_id !== userId);
                const direct=conversation.conversation_type==='direct'?otherMembers[0]??null:null;
                const title = conversation.conversation_type === 'group'
                  ? conversation.title ?? 'Groupe'
                  : direct?.pseudonym ?? 'Conversation';
                return <div className="conversation-list-row" key={conversation.conversation_id}>
                  <button type="button" className="conversation-open-avatar" onClick={()=>setActiveId(conversation.conversation_id)} aria-label="Ouvrir la conversation">
                    <span className={conversation.conversation_type === 'group' ? 'conversation-avatar group' : 'conversation-avatar'}>
                      {conversation.conversation_type === 'group' ? '♧' : (title.slice(0, 1).toUpperCase() || 'N')}
                    </span>
                  </button>
                  <span className="conversation-list-copy">
                    {direct
                      ?<button type="button" className="profile-link-button" onClick={()=>onOpenProfile?.(direct.account_id)}>{title}</button>
                      :<strong>{title}</strong>}
                    <button type="button" className="conversation-preview-button" onClick={()=>setActiveId(conversation.conversation_id)}>{conversation.last_message ?? 'Aucun message pour le moment'}</button>
                  </span>
                  <time>{dateTime(conversation.last_message_at)}</time>
                </div>;
              })}
            </div>}
        </>
      )}

      {previewMedia&&<div className="chat-media-preview" role="dialog" aria-modal="true" aria-label={previewMedia.type==='photo'?'Photo temporaire':'Vidéo temporaire'} onClick={closeMediaPreview}>
        <button type="button" className="chat-media-preview-close" aria-label="Fermer le média" onClick={closeMediaPreview}>×</button>
        {previewMedia.type==='photo'
          ?<img src={previewMedia.url} alt="Photo temporaire" draggable={false} onClick={event=>event.stopPropagation()}/>
          :<div className="chat-video-preview" onClick={event=>event.stopPropagation()}>
            <video ref={videoRef} src={previewMedia.url} autoPlay playsInline onEnded={closeMediaPreview}/>
            <button type="button" className="chat-video-toggle" onClick={()=>{const video=videoRef.current;if(!video)return;if(video.paused){void video.play();setVideoPaused(false);}else{video.pause();setVideoPaused(true);}}}>{videoPaused?'Lire':'Pause'}</button>
          </div>}
        <div className="chat-media-preview-footer">
          <span>{previewMedia.viewCount===1?'Première lecture · une relecture possible':'Dernière lecture · le média sera supprimé'}</span>
          <button type="button" className="secondary-button compact" onClick={closeMediaPreview}>Fermer</button>
        </div>
      </div>}
    </section>
  );
}
