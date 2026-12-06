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
type MessageType = 'text'|'photo'|'video'|'voice'|'file'|'expired';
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
  media_name: string | null;
  media_view_count: number;
  media_expires_at: string;
}
interface MediaPreview {
  messageId: string;
  type: 'photo'|'video';
  url: string;
  viewCount: number;
}
interface CameraCapturePreview {
  type: 'photo'|'video';
  file: File;
  url: string;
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

const fileExtension = (mime: string, type: 'photo'|'video'|'voice'|'file') => {
  const normalized=mime.split(';')[0]?.toLowerCase()??'';
  const known:Record<string,string>={
    'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif',
    'video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm',
    'audio/mp4':'m4a','audio/webm':'webm','audio/ogg':'ogg','audio/aac':'aac','audio/mpeg':'mp3','audio/wav':'wav',
    'application/pdf':'pdf','text/plain':'txt','text/csv':'csv','application/rtf':'rtf',
    'application/msword':'doc','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx',
    'application/vnd.ms-excel':'xls','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx',
    'application/vnd.ms-powerpoint':'ppt','application/vnd.openxmlformats-officedocument.presentationml.presentation':'pptx',
    'application/zip':'zip','application/x-zip-compressed':'zip','application/epub+zip':'epub',
  };
  return known[normalized]??(type==='photo'?'jpg':type==='video'?'mp4':type==='voice'?'m4a':'bin');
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
  const [cameraRecording,setCameraRecording]=useState(false);
  const [cameraRecordingSeconds,setCameraRecordingSeconds]=useState(0);
  const [cameraOpen,setCameraOpen]=useState(false);
  const [cameraReady,setCameraReady]=useState(false);
  const [cameraSensorLandscape,setCameraSensorLandscape]=useState(false);
  const [cameraZoomRange,setCameraZoomRange]=useState<{min:number;max:number;step:number}|null>(null);
  const [cameraZoom,setCameraZoom]=useState(1);
  const [cameraFlashSupported,setCameraFlashSupported]=useState(false);
  const [cameraFlashEnabled,setCameraFlashEnabled]=useState(false);
  const [cameraGridEnabled,setCameraGridEnabled]=useState(false);
  const [cameraLevelEnabled,setCameraLevelEnabled]=useState(false);
  const [cameraLevelAngle,setCameraLevelAngle]=useState(0);
  const [cameraFilter,setCameraFilter]=useState('original');
  const [cameraFilterMenuOpen,setCameraFilterMenuOpen]=useState(false);
  const [cameraFacing,setCameraFacing]=useState<'environment'|'user'>('environment');
  const [cameraCapturePreview,setCameraCapturePreview]=useState<CameraCapturePreview|null>(null);
  const [cameraMessage,setCameraMessage]=useState('');
  const [attachmentMenuOpen,setAttachmentMenuOpen]=useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const messageListRef=useRef<HTMLDivElement|null>(null);
  const galleryInputRef=useRef<HTMLInputElement|null>(null);
  const fileInputRef=useRef<HTMLInputElement|null>(null);
  const cameraCaptureVideoRef=useRef<HTMLVideoElement|null>(null);
  const cameraStreamRef=useRef<MediaStream|null>(null);
  const cameraStreamReadyRef=useRef(false);
  const cameraNativeZoomMinRef=useRef(1);
  const cameraNativeZoomMaxRef=useRef(1);
  const cameraPinchStartDistanceRef=useRef(0);
  const cameraPinchStartZoomRef=useRef(1);
  const cameraZoomUpdateAtRef=useRef(0);
  const cameraRecorderRef=useRef<MediaRecorder|null>(null);
  const cameraChunksRef=useRef<BlobPart[]>([]);
  const cameraChunkBytesRef=useRef(0);
  const cameraHoldTimerRef=useRef<number|null>(null);
  const cameraPointerActiveRef=useRef(false);
  const cameraLongPressRef=useRef(false);
  const cameraTooLargeRef=useRef(false);
  const cameraCancelledRef=useRef(false);
  const cameraMimeRef=useRef('video/mp4');
  const cameraRecordingStartedAt=useRef(0);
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

  // The camera is opened only inside the visible full-screen viewfinder.
  useEffect(()=>{
    if(!cameraOpen||cameraCapturePreview)return;
    let cancelled=false;
    let stream:MediaStream|null=null;
    const constraints:MediaStreamConstraints={
      video:{
        facingMode:{ideal:cameraFacing},
        width:{ideal:1080},
        height:{ideal:1920}
      },
      audio:true
    };
    const open=async()=>{
      try{
        if(!navigator.mediaDevices?.getUserMedia)throw new Error('La caméra nécessite Safari récent et une connexion HTTPS.');
        try{
          stream=await navigator.mediaDevices.getUserMedia(constraints);
        }catch(audioError){
          // A denied microphone should not prevent taking photos or silent videos.
          stream=await navigator.mediaDevices.getUserMedia({...constraints,audio:false});
          if(!cancelled)setCameraMessage('Microphone indisponible : la vidéo sera enregistrée sans son.');
        }
        if(cancelled){
          stream.getTracks().forEach(track=>track.stop());
          return;
        }
        cameraStreamRef.current=stream;
        const video=cameraCaptureVideoRef.current;
        if(!video)throw new Error('Aperçu caméra indisponible.');
        video.srcObject=stream;
        video.muted=true;
        video.playsInline=true;
        await video.play();
        // Some iPhone/Safari camera tracks expose a landscape sensor frame even
        // while the phone is held upright. Rotate the preview, not the pixels by cropping.
        setCameraSensorLandscape(video.videoWidth>video.videoHeight);

        const videoTrack=stream.getVideoTracks()[0];
        let torchSupported=false;
        if(videoTrack&&typeof videoTrack.getCapabilities==='function'){
          const capabilities=videoTrack.getCapabilities() as MediaTrackCapabilities & {torch?:boolean};
          torchSupported=capabilities.torch===true;
        }
        let supportedZoom:{min:number;max:number;step:number}|null={min:0.5,max:4,step:0.05};
        cameraNativeZoomMinRef.current=1;cameraNativeZoomMaxRef.current=1;
        if(videoTrack&&typeof videoTrack.getCapabilities==='function'){
          const capabilities=videoTrack.getCapabilities() as MediaTrackCapabilities & {zoom?:{min:number;max:number;step?:number}};
          const zoom=capabilities.zoom;
          if(zoom&&Number.isFinite(zoom.min)&&Number.isFinite(zoom.max)&&zoom.max>zoom.min){
            supportedZoom={min:0.5,max:zoom.max,step:zoom.step&&zoom.step>0?zoom.step:0.05};
            cameraNativeZoomMinRef.current=zoom.min;cameraNativeZoomMaxRef.current=zoom.max;
            const initialZoom=Math.min(zoom.max,Math.max(zoom.min,1));
            try{
              await videoTrack.applyConstraints({advanced:[{zoom:initialZoom} as MediaTrackConstraintSet]});
              if(!cancelled)setCameraZoom(initialZoom);
            }catch{cameraNativeZoomMaxRef.current=1;}
          }
        }
        if(!cancelled){
          setCameraZoomRange(supportedZoom);
          setCameraFlashSupported(torchSupported);
          setCameraFlashEnabled(false);
          cameraStreamReadyRef.current=true;
          setCameraReady(true);
        }
      }catch(e){
        if(!cancelled){
          setCameraReady(false);
          setCameraMessage(e instanceof Error?e.message:'Impossible d’ouvrir la caméra.');
        }
      }
    };
    setCameraReady(false);
    setCameraZoomRange(null);
    cameraNativeZoomMinRef.current=1;cameraNativeZoomMaxRef.current=1;
    setCameraZoom(1);
    setCameraFlashSupported(false);
    setCameraFlashEnabled(false);
    cameraStreamReadyRef.current=false;
    void open();
    return()=>{
      cancelled=true;
      stream?.getTracks().forEach(track=>track.stop());
      if(cameraStreamRef.current===stream)cameraStreamRef.current=null;
      cameraStreamReadyRef.current=false;
      setCameraZoomRange(null);
      const video=cameraCaptureVideoRef.current;
      if(video?.srcObject===stream)video.srcObject=null;
      setCameraReady(false);
    };
  },[cameraOpen,cameraFacing,cameraCapturePreview?.url]);

  useEffect(()=>{
    if(!cameraLevelEnabled)return;
    const onOrientation=(event:DeviceOrientationEvent)=>{
      const angle=typeof event.gamma==='number'?event.gamma:0;
      setCameraLevelAngle(Math.max(-45,Math.min(45,angle)));
    };
    window.addEventListener('deviceorientation',onOrientation);
    return()=>window.removeEventListener('deviceorientation',onOrientation);
  },[cameraLevelEnabled]);

  useEffect(()=>{
    if(!cameraRecording)return;
    const update=()=>{
      const seconds=Math.max(0,Math.floor((Date.now()-cameraRecordingStartedAt.current)/1000));
      setCameraRecordingSeconds(seconds);
      if(seconds>=45&&cameraRecorderRef.current?.state==='recording')cameraRecorderRef.current.stop();
    };
    update();
    const id=window.setInterval(update,500);
    return()=>window.clearInterval(id);
  },[cameraRecording]);

  useEffect(()=>{
    if(!cameraCapturePreview)return;
    return()=>URL.revokeObjectURL(cameraCapturePreview.url);
  },[cameraCapturePreview?.url]);

  useEffect(()=>()=> {
    const recorder=recorderRef.current;
    if(recorder&&recorder.state==='recording')recorder.stop();
    streamRef.current?.getTracks().forEach(track=>track.stop());
    if(cameraHoldTimerRef.current!==null)window.clearTimeout(cameraHoldTimerRef.current);
    cameraCancelledRef.current=true;
    if(cameraRecorderRef.current?.state==='recording')cameraRecorderRef.current.stop();
    cameraStreamRef.current?.getTracks().forEach(track=>track.stop());
    cameraStreamReadyRef.current=false;
    if(cameraCapturePreview)URL.revokeObjectURL(cameraCapturePreview.url);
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

  const uploadMedia = async(file:File,type:'photo'|'video'|'voice'|'file'):Promise<boolean>=>{
    if(!client||!activeId||!userId||sending)return false;
    const mime=(file.type.split(';')[0]??'').toLowerCase()||(type==='file'?'application/octet-stream':'');
    const allowed:Record<'photo'|'video'|'voice'|'file',string[]> = {
      photo:['image/jpeg','image/png','image/webp','image/heic','image/heif'],
      video:['video/mp4','video/quicktime','video/webm'],
      voice:['audio/mp4','audio/webm','audio/ogg','audio/aac','audio/mpeg','audio/wav'],
      file:[
        'application/pdf','text/plain','text/csv','application/rtf','application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/zip','application/x-zip-compressed','application/octet-stream','application/epub+zip',
        'application/vnd.oasis.opendocument.text','application/vnd.oasis.opendocument.spreadsheet',
        'application/vnd.oasis.opendocument.presentation'
      ],
    };
    const limits={photo:8*1024*1024,video:25*1024*1024,voice:10*1024*1024,file:25*1024*1024};
    const maxSize=limits[type];
    if(!allowed[type].includes(mime)){
      setError(type==='photo'?'Format photo non pris en charge.':type==='video'?'Format vidéo non pris en charge.':type==='voice'?'Format audio non pris en charge.':'Ce type de fichier n’est pas pris en charge.');
      return false;
    }
    if(file.size<1||file.size>maxSize){
      setError(type==='photo'?'La photo doit peser 8 Mo maximum.':type==='video'?'La vidéo doit peser 25 Mo maximum.':type==='voice'?'Le message vocal doit peser 10 Mo maximum.':'Le fichier doit peser 25 Mo maximum.');
      return false;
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
        p_media_name:file.name||('piece-jointe.'+fileExtension(mime,type)),
      });
      if(messageError){
        await client.storage.from('nutri-chat-media').remove([path]);
        throw messageError;
      }
      if(type==='voice')setNotice('Message vocal envoyé.');
      if(type==='file')setNotice('Pièce jointe envoyée.');
      setAttachmentMenuOpen(false);
      await Promise.all([loadMessages(activeId),loadConversations()]);
      return true;
    }catch(e){setError(describeChatError(e));return false;}
    finally{setSending(false);}
  };

  const onGalleryFileSelected=(event:React.ChangeEvent<HTMLInputElement>)=>{
    const file=event.target.files?.[0];
    event.target.value='';
    if(!file)return;
    if(file.type.startsWith('video/'))void uploadMedia(file,'video');
    else void uploadMedia(file,'photo');
  };

  const onGenericFileSelected=(event:React.ChangeEvent<HTMLInputElement>)=>{
    const file=event.target.files?.[0];
    event.target.value='';
    if(file)void uploadMedia(file,'file');
  };

  const openCamera=()=>{
    setCameraMessage('');
    setCameraCapturePreview(null);
    setCameraFacing('environment');
    setCameraOpen(true);
  };

  const releaseCameraStream=()=>{
    cameraStreamRef.current?.getTracks().forEach(track=>track.stop());
    cameraStreamRef.current=null;
    cameraStreamReadyRef.current=false;
    setCameraReady(false);
    const video=cameraCaptureVideoRef.current;
    if(video)video.srcObject=null;
  };

  const closeCamera=()=>{
    cameraCancelledRef.current=true;
    cameraPointerActiveRef.current=false;
    if(cameraHoldTimerRef.current!==null)window.clearTimeout(cameraHoldTimerRef.current);
    cameraHoldTimerRef.current=null;
    if(cameraRecorderRef.current?.state==='recording')cameraRecorderRef.current.stop();
    releaseCameraStream();
    if(cameraCapturePreview)URL.revokeObjectURL(cameraCapturePreview.url);
    setCameraCapturePreview(null);
    setCameraRecording(false);
    setCameraRecordingSeconds(0);
    setCameraOpen(false);
  };

  const changeCameraZoom=async(value:number)=>{
    const range=cameraZoomRange;if(!range)return;
    const next=Math.min(range.max,Math.max(range.min,value));
    const track=cameraStreamRef.current?.getVideoTracks()[0];
    if(track&&cameraNativeZoomMaxRef.current>1){
      const hardwareZoom=Math.min(cameraNativeZoomMaxRef.current,Math.max(cameraNativeZoomMinRef.current,next));
      try{await track.applyConstraints({advanced:[{zoom:hardwareZoom} as MediaTrackConstraintSet]});}catch{/* CSS zoom fallback */}
    }
    setCameraZoom(next);
  };
  const cameraTouchDistance=(touches:React.TouchList)=>{
    if(touches.length<2)return 0;
    const first=touches.item(0),second=touches.item(1);
    if(!first||!second)return 0;
    return Math.hypot(first.clientX-second.clientX,first.clientY-second.clientY);
  };
  const handleCameraTouchStart=(event:React.TouchEvent<HTMLDivElement>)=>{
    if(event.touches.length===2){cameraPinchStartDistanceRef.current=cameraTouchDistance(event.touches);cameraPinchStartZoomRef.current=cameraZoom;}
  };
  const handleCameraTouchMove=(event:React.TouchEvent<HTMLDivElement>)=>{
    if(event.touches.length!==2||!cameraPinchStartDistanceRef.current||cameraRecording)return;
    event.preventDefault();
    const now=Date.now();if(now-cameraZoomUpdateAtRef.current<45)return;cameraZoomUpdateAtRef.current=now;
    void changeCameraZoom(cameraPinchStartZoomRef.current*cameraTouchDistance(event.touches)/cameraPinchStartDistanceRef.current);
  };
  const handleCameraTouchEnd=(event:React.TouchEvent<HTMLDivElement>)=>{if(event.touches.length<2)cameraPinchStartDistanceRef.current=0;};
  const toggleCameraLevel=async()=>{
    if(!cameraLevelEnabled){
      try{
        const orientation=DeviceOrientationEvent as unknown as {requestPermission?:()=>Promise<string>};
        if(typeof orientation.requestPermission==='function'&&await orientation.requestPermission()!=='granted'){setCameraMessage('Autorise l’accès aux mouvements pour utiliser le niveau.');return;}
      }catch{setCameraMessage('Le niveau n’est pas disponible sur cet appareil.');return;}
    }
    setCameraLevelEnabled(v=>!v);
  };

  const toggleCameraFlash=async()=>{
    const track=cameraStreamRef.current?.getVideoTracks()[0];
    if(!track||!cameraFlashSupported)return;
    const next=!cameraFlashEnabled;
    try{
      await track.applyConstraints({advanced:[{torch:next} as MediaTrackConstraintSet]});
      setCameraFlashEnabled(next);
    }catch{
      setCameraFlashSupported(false);
      setCameraMessage('Le flash continu n’est pas disponible sur cet appareil.');
    }
  };

  const takeCameraPhoto=async()=>{
    const video=cameraCaptureVideoRef.current;
    if(!cameraReady||!video||video.videoWidth===0||video.videoHeight===0){
      setCameraMessage('La caméra n’est pas encore prête. Réessaie dans un instant.');
      return;
    }
    const sensorLandscape=video.videoWidth>video.videoHeight;
    const canvas=document.createElement('canvas');
    canvas.width=sensorLandscape?video.videoHeight:video.videoWidth;
    canvas.height=sensorLandscape?video.videoWidth:video.videoHeight;
    const context=canvas.getContext('2d');
    if(!context){
      setCameraMessage('Impossible de préparer la photo.');
      return;
    }
    // Apply the selected look to the captured photo, matching the live viewfinder.
    const filterMap:Record<string,string>={original:'none',warm:'sepia(.22) saturate(1.2)',mono:'grayscale(1)',vivid:'saturate(1.55) contrast(1.08)',fade:'contrast(.88) brightness(1.08) saturate(.72)'};
    // Rotate landscape sensor output into portrait without cropping or enlarging it.
    if(sensorLandscape){
      context.translate(canvas.width,0);
      context.rotate(Math.PI/2);
      context.drawImage(video,0,0,video.videoWidth,video.videoHeight);
    }else{
      context.drawImage(video,0,0,canvas.width,canvas.height);
    }
    // Reset the canvas transform before mirroring the final portrait image.
    context.setTransform(1,0,0,1,0,0);
    // Mirror the selfie photo in its final portrait coordinate space.
    if(cameraFacing==='user'){
      const mirror=document.createElement('canvas');mirror.width=canvas.width;mirror.height=canvas.height;
      const mirrorContext=mirror.getContext('2d');
      if(mirrorContext){mirrorContext.translate(canvas.width,0);mirrorContext.scale(-1,1);mirrorContext.drawImage(canvas,0,0);context.clearRect(0,0,canvas.width,canvas.height);context.drawImage(mirror,0,0);}
    }
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.9));
    if(!blob){
      setCameraMessage('La capture photo a échoué.');
      return;
    }
    const file=new File([blob],'photo.jpg',{type:'image/jpeg'});
    setCameraCapturePreview({type:'photo',file,url:URL.createObjectURL(blob)});
    setCameraReady(false);
  };

  const startCameraVideoRecording=()=>{
    const stream=cameraStreamRef.current;
    if(!stream||!cameraReady||cameraRecorderRef.current?.state==='recording')return;
    if(typeof MediaRecorder==='undefined'){
      setCameraMessage('Cet appareil ne permet pas l’enregistrement vidéo ici. Choisis une vidéo dans la galerie.');
      return;
    }
    const choices=['video/mp4','video/webm;codecs=vp8','video/webm'];
    const selected=choices.find(type=>MediaRecorder.isTypeSupported(type));
    try{
      const recorder=selected?new MediaRecorder(stream,{mimeType:selected}):new MediaRecorder(stream);
      cameraRecorderRef.current=recorder;
      cameraChunksRef.current=[];
      cameraChunkBytesRef.current=0;
      cameraTooLargeRef.current=false;
      cameraCancelledRef.current=false;
      cameraMimeRef.current=recorder.mimeType||selected||'video/mp4';
      recorder.ondataavailable=event=>{
        if(event.data.size>0){
          cameraChunksRef.current.push(event.data);
          cameraChunkBytesRef.current+=event.data.size;
          if(cameraChunkBytesRef.current>25*1024*1024&&recorder.state==='recording'){
            cameraTooLargeRef.current=true;
            recorder.stop();
          }
        }
      };
      recorder.onstop=()=>{
        const mime=(recorder.mimeType||cameraMimeRef.current).split(';')[0]||'video/mp4';
        const blob=new Blob(cameraChunksRef.current,{type:mime});
        cameraChunksRef.current=[];
        cameraRecorderRef.current=null;
        setCameraRecording(false);
        setCameraRecordingSeconds(0);
        if(cameraCancelledRef.current)return;
        if(cameraTooLargeRef.current||blob.size>25*1024*1024){
          setCameraMessage('La vidéo dépasse 25 Mo. Maintiens moins longtemps.');
          return;
        }
        if(blob.size<1000){
          setCameraMessage('La vidéo est trop courte. Maintiens le bouton un peu plus longtemps.');
          return;
        }
        const file=new File([blob],'video.'+fileExtension(mime,'video'),{type:mime});
        setCameraCapturePreview({type:'video',file,url:URL.createObjectURL(blob)});
        setCameraReady(false);
      };
      recorder.onerror=()=>{
        setCameraMessage('L’enregistrement vidéo a échoué.');
        setCameraRecording(false);
        cameraRecorderRef.current=null;
      };
      cameraRecordingStartedAt.current=Date.now();
      setCameraRecordingSeconds(0);
      setCameraRecording(true);
      recorder.start(250);
    }catch(e){
      setCameraMessage(e instanceof Error?e.message:'Impossible de démarrer la vidéo.');
    }
  };

  const startCameraShutter=(event:React.PointerEvent<HTMLButtonElement>)=>{
    if(!cameraReady||sending||recording||cameraRecording||cameraCapturePreview)return;
    if(event.pointerType==='mouse'&&event.button!==0)return;
    event.preventDefault();
    cameraPointerActiveRef.current=true;
    cameraLongPressRef.current=false;
    cameraCancelledRef.current=false;
    try{event.currentTarget.setPointerCapture(event.pointerId);}catch{}
    if(cameraHoldTimerRef.current!==null)window.clearTimeout(cameraHoldTimerRef.current);
    cameraHoldTimerRef.current=window.setTimeout(()=>{
      if(!cameraPointerActiveRef.current)return;
      cameraLongPressRef.current=true;
      startCameraVideoRecording();
    },320);
  };

  const finishCameraShutter=()=>{
    if(!cameraPointerActiveRef.current)return;
    cameraPointerActiveRef.current=false;
    if(cameraHoldTimerRef.current!==null)window.clearTimeout(cameraHoldTimerRef.current);
    cameraHoldTimerRef.current=null;
    if(cameraRecorderRef.current?.state==='recording'){
      cameraRecorderRef.current.stop();
      return;
    }
    if(!cameraLongPressRef.current)void takeCameraPhoto();
  };

  const cancelCameraShutter=()=>{
    cameraPointerActiveRef.current=false;
    cameraCancelledRef.current=true;
    if(cameraHoldTimerRef.current!==null)window.clearTimeout(cameraHoldTimerRef.current);
    cameraHoldTimerRef.current=null;
    if(cameraRecorderRef.current?.state==='recording')cameraRecorderRef.current.stop();
  };

  const retakeCameraMedia=()=>{
    if(cameraCapturePreview)URL.revokeObjectURL(cameraCapturePreview.url);
    setCameraCapturePreview(null);
    setCameraMessage('');
    cameraCancelledRef.current=false;
  };

  const sendCameraMedia=async()=>{
    const captured=cameraCapturePreview;if(!captured||sending)return;
    let fileToSend=captured.file;
    if(captured.type==='photo'&&cameraFilter!=='original'){
      try{
        const image=new Image();image.src=captured.url;
        await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error('Impossible de préparer le filtre.'));});
        const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
        const context=canvas.getContext('2d');if(!context)throw new Error('Filtre indisponible.');
        const map:Record<string,string>={warm:'sepia(.22) saturate(1.2)',mono:'grayscale(1)',vivid:'saturate(1.55) contrast(1.08)',fade:'contrast(.88) brightness(1.08) saturate(.72)'};
        context.filter=map[cameraFilter]||'none';context.drawImage(image,0,0,canvas.width,canvas.height);
        const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.92));if(!blob)throw new Error('Impossible d’appliquer le filtre.');
        fileToSend=new File([blob],'photo-filtre.jpg',{type:'image/jpeg'});
      }catch(e){setCameraMessage(e instanceof Error?e.message:'Impossible d’appliquer le filtre.');return;}
    }
    const success=await uploadMedia(fileToSend,captured.type);
    if(success){
      URL.revokeObjectURL(captured.url);
      setCameraCapturePreview(null);
      setCameraOpen(false);
      setCameraMessage('');
    }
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

  const downloadChatFile=async(message:MessageRow)=>{
    if(!client||!message.media_path)return;
    try{
      const {data,error:signError}=await client.storage.from('nutri-chat-media')
        .createSignedUrl(message.media_path,300,{download:message.media_name||true});
      if(signError)throw signError;
      if(!data?.signedUrl)throw new Error('Impossible de préparer le téléchargement.');
      window.open(data.signedUrl,'_blank','noopener,noreferrer');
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
                  {own
                    ?<small className="chat-media-status">Envoyé · seul le destinataire peut ouvrir ce média</small>
                    :expired
                      ?<small className="chat-media-status">Média expiré</small>
                      :message.media_view_count>=2
                        ?<small className="chat-media-status">Deux lectures utilisées</small>
                        :<button type="button" className="chat-media-open-button" onClick={()=>void openEphemeralMedia(message)} disabled={sending}>
                          {message.media_view_count===0?'Ouvrir':'Revoir une dernière fois'}
                        </button>}
                  <small className="chat-media-expiry">5 minutes · 2 lectures maximum</small>
                </div>}
                {message.message_type==='file'&&<div className="chat-file-message">
                  <span className="chat-file-icon">▤</span>
                  <div className="chat-file-copy"><strong>{message.media_name||'Fichier joint'}</strong><small>{message.media_size?new Intl.NumberFormat('fr-FR',{maximumFractionDigits:1}).format(message.media_size/1024)+' Ko':'Pièce jointe'}</small></div>
                  <button type="button" className="chat-file-download" onClick={()=>void downloadChatFile(message)} aria-label={'Télécharger '+(message.media_name||'le fichier')}>Télécharger</button>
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
          {attachmentMenuOpen&&<div className="chat-attachment-menu" role="group" aria-label="Options de pièce jointe">
            <button type="button" onClick={()=>{setAttachmentMenuOpen(false);galleryInputRef.current?.click();}}>
              <span>▧</span><span><strong>Photos et vidéos</strong><small>Choisir dans la galerie</small></span>
            </button>
            <button type="button" onClick={()=>{setAttachmentMenuOpen(false);fileInputRef.current?.click();}}>
              <span>＋</span><span><strong>Joindre un fichier</strong><small>PDF, documents, tableaux, archives…</small></span>
            </button>
          </div>}
          <form className="chat-composer" onSubmit={event => { event.preventDefault(); void sendMessage(); }}>
            <input ref={galleryInputRef} className="chat-hidden-file" type="file" accept="image/*,video/*" onChange={onGalleryFileSelected}/>
            <input ref={fileInputRef} className="chat-hidden-file" type="file" accept=".pdf,.txt,.csv,.rtf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.epub,.odt,.ods,.odp,application/octet-stream" onChange={onGenericFileSelected}/>
            <div className="chat-attachment-tools">
              <button
                type="button"
                className={cameraRecording?'chat-camera-button is-recording':'chat-camera-button'}
                onClick={openCamera}
                disabled={sending||recording||cameraOpen}
                aria-label="Ouvrir la caméra"
                title="Ouvrir la caméra"
              >
                <span className="chat-camera-symbol">📷</span>
                <span className="chat-camera-label">Caméra</span>
              </button>
              <button type="button" className={attachmentMenuOpen?'chat-tool-button is-active':'chat-tool-button'} onClick={()=>setAttachmentMenuOpen(value=>!value)} disabled={sending||recording||cameraRecording} aria-label="Joindre une photo de la galerie ou un fichier" aria-expanded={attachmentMenuOpen} title="Joindre">＋</button>
              <button type="button" className={recording?'chat-tool-button recording':'chat-tool-button'} onClick={()=>void toggleVoiceRecording()} disabled={sending||cameraRecording} aria-label={recording?'Arrêter le message vocal':'Enregistrer un message vocal'} title={recording?'Arrêter le vocal':'Message vocal'}>{recording?'■':'🎙'}</button>
            </div>
            <textarea value={messageDraft} onChange={event => setMessageDraft(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();void sendMessage();}}} maxLength={3000} rows={1} placeholder={recording?'Enregistrement vocal…':cameraRecording?'Enregistrement vidéo…':'Écrire un message…'} aria-label="Ton message" enterKeyHint="send"/>
            {recording
              ?<span className="chat-recording-timer">{recordingSeconds}s</span>
              :<button type="submit" className="primary-button chat-send-button" disabled={sending || !messageDraft.trim() || cameraRecording} aria-label="Envoyer le message" title="Envoyer">{sending?'…':'➤'}</button>}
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
                return <div
                  className="conversation-list-row"
                  key={conversation.conversation_id}
                  role="button"
                  tabIndex={0}
                  aria-label={'Ouvrir la conversation '+title}
                  onClick={()=>setActiveId(conversation.conversation_id)}
                  onKeyDown={event=>{
                    if(event.target!==event.currentTarget)return;
                    if(event.key==='Enter'||event.key===' '){event.preventDefault();setActiveId(conversation.conversation_id);}
                  }}
                >
                  <span className="conversation-open-avatar" aria-hidden="true">
                    <span className={conversation.conversation_type === 'group' ? 'conversation-avatar group' : 'conversation-avatar'}>
                      {conversation.conversation_type === 'group' ? '♧' : (title.slice(0, 1).toUpperCase() || 'N')}
                    </span>
                  </span>
                  <span className="conversation-list-copy">
                    {direct
                      ?<button type="button" className="profile-link-button" onClick={event=>{event.stopPropagation();onOpenProfile?.(direct.account_id);}} onKeyDown={event=>event.stopPropagation()}>{title}</button>
                      :<strong>{title}</strong>}
                    <span className="conversation-preview-button">{conversation.last_message ?? 'Aucun message pour le moment'}</span>
                  </span>
                  <time>{dateTime(conversation.last_message_at)}</time>
                  <span className="conversation-row-chevron" aria-hidden="true">›</span>
                </div>;
              })}
            </div>}
        </>
      )}

      {cameraOpen&&<div className="chat-camera-overlay" role="dialog" aria-modal="true" aria-label="Caméra Nutri-Local">
        <div className={cameraCapturePreview?"chat-camera-stage is-review":"chat-camera-stage"} onTouchStart={handleCameraTouchStart} onTouchMove={handleCameraTouchMove} onTouchEnd={handleCameraTouchEnd} onTouchCancel={handleCameraTouchEnd}>
          {cameraCapturePreview
            ?cameraCapturePreview.type==='photo'
              ?<img className="chat-camera-captured-image" src={cameraCapturePreview.url} alt="Photo prise avec la caméra" style={{filter:({original:"none",warm:"sepia(.22) saturate(1.2)",mono:"grayscale(1)",vivid:"saturate(1.55) contrast(1.08)",fade:"contrast(.88) brightness(1.08) saturate(.72)"} as Record<string,string>)[cameraFilter]||"none"}}/>
              :<video className="chat-camera-captured-video" src={cameraCapturePreview.url} autoPlay muted loop playsInline/>
            :<video
              ref={cameraCaptureVideoRef}
              className={'chat-camera-live'+(cameraFacing==='user'?' is-selfie':'')+(cameraSensorLandscape?' is-sensor-landscape':'')} style={{transform:(cameraSensorLandscape?'translate(-50%,-50%) rotate(90deg) ':'')+(cameraFacing==='user'?'scaleX(-1) ':'')+'scale('+String(cameraNativeZoomMaxRef.current>1?(cameraZoom<cameraNativeZoomMinRef.current?cameraZoom/cameraNativeZoomMinRef.current:cameraZoom/Math.min(cameraZoom,cameraNativeZoomMaxRef.current)):cameraZoom)+')'}}
              autoPlay
              muted
              playsInline
            />}
          {!cameraCapturePreview&&!cameraReady&&!cameraMessage&&<div className="chat-camera-loading"><span className="chat-camera-spinner"/><strong>Ouverture de la caméra…</strong></div>}
          {!cameraCapturePreview&&<>
            <div className="chat-camera-topbar camera-topbar-snap">
              <button type="button" className="chat-camera-close" onClick={closeCamera} aria-label="Fermer la caméra">×</button>
              <span className="camera-topbar-title">NUTRI CAM</span>
              <div className="camera-topbar-tools">
                {cameraFlashSupported&&<button type="button" className={cameraFlashEnabled?'camera-tool-button is-active':'camera-tool-button'} onClick={()=>void toggleCameraFlash()} aria-label={cameraFlashEnabled?'Désactiver le flash':'Activer le flash'}>ϟ</button>}
                <button type="button" className={cameraGridEnabled?'camera-tool-button is-active':'camera-tool-button'} onClick={()=>setCameraGridEnabled(v=>!v)} aria-label="Afficher la grille">▦</button>
                <button type="button" className={cameraLevelEnabled?'camera-tool-button is-active':'camera-tool-button'} onClick={()=>void toggleCameraLevel()} aria-label="Afficher le niveau">⌁</button>
              </div>
            </div>
            {cameraMessage&&<div className="chat-camera-message" role="status">{cameraMessage}</div>}
            {cameraGridEnabled&&<div className="camera-composition-grid" aria-hidden="true">{Array.from({length:9},(_,i)=><i key={i}/>)}</div>}
            {cameraLevelEnabled&&<div className={Math.abs(cameraLevelAngle)<=1.5?"camera-level-indicator is-level":"camera-level-indicator"} aria-hidden="true"><span style={{transform:"rotate("+cameraLevelAngle+"deg)"}}/><i/></div>}
            {cameraRecording&&<div className="camera-recording-indicator" role="status"><i/> REC <strong>{String(Math.floor(cameraRecordingSeconds/60)).padStart(2,"0")}:{String(cameraRecordingSeconds%60).padStart(2,"0")}</strong></div>}
            <div className="camera-side-tools camera-zoom-presets">
              <button type="button" className={Math.abs(cameraZoom-0.5)<0.08?"camera-zoom-preset is-active":"camera-zoom-preset"} onClick={()=>void changeCameraZoom(0.5)} disabled={!cameraReady||cameraRecording}>0.5×</button>
              <button type="button" className={Math.abs(cameraZoom-1)<0.08?"camera-zoom-preset is-active":"camera-zoom-preset"} onClick={()=>void changeCameraZoom(1)} disabled={!cameraReady||cameraRecording}>1×</button>
              <button type="button" className={Math.abs(cameraZoom-(cameraZoomRange?.max??1))<0.08?"camera-zoom-preset is-active":"camera-zoom-preset"} onClick={()=>void changeCameraZoom(cameraZoomRange?.max??1)} disabled={!cameraReady||cameraRecording}>MAX</button>
            </div>
          </>}
          {cameraCapturePreview
            ?<>
            <div className="chat-camera-review-actions">
              {cameraCapturePreview.type==='photo'&&<button type="button" className="camera-review-filter-toggle" onClick={()=>setCameraFilterMenuOpen(v=>!v)} disabled={sending}>Filtres</button>}
              <button type="button" className="chat-camera-retake" onClick={retakeCameraMedia} disabled={sending}>Reprendre</button>
              <button type="button" className="chat-camera-send" onClick={()=>void sendCameraMedia()} disabled={sending}>
                {sending?'Envoi…':cameraCapturePreview.type==='photo'?'Envoyer':'Envoyer'}
              </button>
            </div>
            {cameraCapturePreview.type==='photo'&&cameraFilterMenuOpen&&<div className="camera-review-filter-panel" role="group" aria-label="Choisir un filtre">
              {[
                {id:'original',label:'Original',css:'none'},{id:'warm',label:'Chaud',css:'sepia(.22) saturate(1.2)'},{id:'mono',label:'N&B',css:'grayscale(1)'},{id:'vivid',label:'Vif',css:'saturate(1.55) contrast(1.08)'},{id:'fade',label:'Doux',css:'contrast(.88) brightness(1.08) saturate(.72)'}
              ].map(item=><button type="button" key={item.id} className={cameraFilter===item.id?'camera-filter-chip is-selected':'camera-filter-chip'} onClick={()=>setCameraFilter(item.id)}><span className="camera-filter-swatch" style={{filter:item.css}}/><small>{item.label}</small></button>)}
            </div>}
            </>
            :<div className="chat-camera-controls camera-controls-snap">
              <div className="camera-bottom-row">
                <button type="button" className="chat-camera-gallery camera-gallery-snap" onClick={()=>{closeCamera();galleryInputRef.current?.click();}} disabled={!cameraReady||cameraRecording} aria-label="Ouvrir la galerie">
                  <span>▧</span><small>Galerie</small>
                </button>
                <button
                  type="button"
                  className={cameraRecording?'chat-camera-shutter is-recording':'chat-camera-shutter'}
                  onPointerDown={startCameraShutter}
                  onPointerUp={finishCameraShutter}
                  onPointerCancel={cancelCameraShutter}
                  onContextMenu={event=>event.preventDefault()}
                  onClick={event=>{if(event.detail===0&&cameraReady&&!cameraRecording)void takeCameraPhoto();}}
                  disabled={!cameraReady&&!cameraRecording}
                  aria-label="Appui court pour prendre une photo, maintien pour enregistrer une vidéo"
                  title="Appuie pour une photo · Maintiens pour une vidéo"
                ><span/></button>
                <button type="button" className="chat-camera-switch-bottom camera-switch-snap" onClick={()=>{setCameraReady(false);setCameraMessage('');setCameraFacing(v=>v==='environment'?'user':'environment');}} disabled={!cameraReady||cameraRecording} aria-label="Retourner la caméra">
                  <span>↻</span><small>Retourner</small>
                </button>
              </div>
              <div className="camera-mode-caption">PHOTO <span>•</span> Maintiens le déclencheur pour filmer</div>
            </div>}
        </div>
      </div>}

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
