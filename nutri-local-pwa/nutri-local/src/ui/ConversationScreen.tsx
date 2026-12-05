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
interface MessageRow {
  message_id: string;
  sender_id: string;
  pseudonym: string;
  body: string;
  created_at: string;
}
const dateTime = (value: string) => new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
}).format(new Date(value));

function describeChatError(error: unknown): string {
  const value = error as { code?: string; message?: string; details?: string; hint?: string };
  const code = value?.code ?? '';
  const message = value?.message ?? (error instanceof Error ? error.message : String(error));
  if (['PGRST202', 'PGRST203', '42883', '42P01'].includes(code)) {
    return `La messagerie n’est pas installée complètement sur Supabase (erreur ${code}). Applique la migration SQL 20261205170000_private_messaging.sql depuis le dépôt GitHub, dans Supabase > SQL Editor, puis actualise l’application. Détail : ${message}`;
  }
  if (code === '42501') {
    return `Supabase refuse cette opération (droits insuffisants, ${code}). Vérifie que la migration de messagerie a été exécutée entièrement. Détail : ${message}`;
  }
  return [message, value?.details, value?.hint].filter(Boolean).join(' — ');
}

export function ConversationScreen() {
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
  const endRef = useRef<HTMLDivElement | null>(null);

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
    setMessages((data ?? []) as unknown as MessageRow[]);
  }, [client]);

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
      // RLS returns only messages from conversations this account belongs to.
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
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  const activeConversation = useMemo(
    () => conversations.find(conversation => conversation.conversation_id === activeId) ?? null,
    [conversations, activeId],
  );
  const activeTitle = useMemo(() => {
    if (!activeConversation) return 'Conversation';
    if (activeConversation.conversation_type === 'group') return activeConversation.title ?? 'Groupe';
    return activeConversation.members.find(member => member.account_id !== userId)?.pseudonym ?? 'Conversation privée';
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
      try {
        await loadConversations();
      } catch (refreshError) {
        setError(describeChatError(refreshError));
      }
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
      try {
        await loadConversations();
      } catch (refreshError) {
        setError(describeChatError(refreshError));
      }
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
      try {
        await loadMessages(activeId);
      } catch (refreshError) {
        setError('Message envoyé, mais son actualisation a échoué. ' + describeChatError(refreshError));
      }
      try {
        await loadConversations();
      } catch (refreshError) {
        setError('Message envoyé, mais la liste des conversations ne s’actualise pas. ' + describeChatError(refreshError));
      }
    } catch (e) {
      setError(describeChatError(e));
    } finally {
      setSending(false);
    }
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

  if (!client) {
    return <section className="conversation-screen"><div className="conversation-empty"><strong>Messagerie indisponible</strong><p>La connexion à Supabase n’est pas configurée.</p></div></section>;
  }

  return (
    <section className="conversation-screen">
      <div className="page-heading conversation-heading">
        <div><h1>Conversations</h1><p>Échange en privé avec tes amis ou les autres membres de Nutri-Local.</p></div>
        {!activeId && <button type="button" className="primary-button" onClick={() => { setNewConversationOpen(value => !value); setError(''); setNotice(''); }}>
          {newConversationOpen ? 'Fermer' : '+ Nouveau message'}
        </button>}
      </div>

      {error && <div className="app-error conversation-feedback" role="alert">{error}<button type="button" onClick={() => setError('')}>×</button></div>}
      {notice && <p className="conversation-notice" role="status">{notice}</p>}

      {activeId ? (
        <div className="chat-window">
          <div className="chat-window-header">
            <button type="button" className="secondary-button compact" onClick={() => { setActiveId(null); setMessages([]); setError(''); }}>← Conversations</button>
            <div className="chat-window-title"><strong>{activeTitle}</strong><small>{activeConversation?.conversation_type === 'group'
              ? activeConversation.members.length + ' participants'
              : 'Conversation privée'}</small></div>
            <button type="button" className="secondary-button compact" onClick={() => void refreshActive()}>Actualiser</button>
          </div>
          <div className="chat-message-list" role="log" aria-live="polite" aria-label="Messages de la conversation">
            {messages.length === 0 && <div className="conversation-empty"><strong>La conversation commence ici</strong><p>Envoie le premier message.</p></div>}
            {messages.map(message => {
              const own = message.sender_id === userId;
              return <article className={own ? 'chat-message own' : 'chat-message'} key={message.message_id}>
                {!own && <span className="chat-message-author">{message.pseudonym}</span>}
                <p>{message.body}</p>
                <time dateTime={message.created_at}>{dateTime(message.created_at)}</time>
              </article>;
            })}
            <div ref={endRef}/>
          </div>
          <form className="chat-composer" onSubmit={event => { event.preventDefault(); void sendMessage(); }}>
            <textarea value={messageDraft} onChange={event => setMessageDraft(event.target.value)} maxLength={3000} rows={2} placeholder="Écris ton message…" aria-label="Ton message"/>
            <button type="submit" className="primary-button" disabled={sending || !messageDraft.trim()}>{sending ? 'Envoi…' : 'Envoyer'}</button>
          </form>
          <p className="chat-privacy-note">Seuls les membres de cette conversation peuvent lire ses messages.</p>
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
                  <div className="chat-person-copy"><strong>{person.pseudonym}</strong><small>Membre Nutri-Local</small></div>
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
            <p className="chat-privacy-note">Ne partage pas d’informations sensibles dans une conversation. Les e-mails et les données du journal nutritionnel ne sont pas inclus.</p>
          </section>}

          <div className="conversation-list-heading"><h2>Mes conversations</h2><button type="button" className="secondary-button compact" onClick={() => void loadConversations()}>Actualiser</button></div>
          {loading ? <div className="conversation-empty">Chargement des conversations…</div>
            : conversations.length === 0 ? <div className="conversation-empty"><strong>Aucune conversation pour le moment</strong><p>Utilise « Nouveau message » pour contacter un membre ou créer un groupe.</p></div>
            : <div className="conversation-list">
              {conversations.map(conversation => {
                const otherMembers = conversation.members.filter(member => member.account_id !== userId);
                const title = conversation.conversation_type === 'group'
                  ? conversation.title ?? 'Groupe'
                  : otherMembers.map(member => member.pseudonym).join(', ') || 'Conversation privée';
                return <button type="button" className="conversation-list-row" key={conversation.conversation_id} onClick={() => setActiveId(conversation.conversation_id)}>
                  <span className={conversation.conversation_type === 'group' ? 'conversation-avatar group' : 'conversation-avatar'}>
                    {conversation.conversation_type === 'group' ? '♧' : (title.slice(0, 1).toUpperCase() || 'N')}
                  </span>
                  <span className="conversation-list-copy"><strong>{title}</strong><small>{conversation.last_message ?? 'Aucun message pour le moment'}</small></span>
                  <time>{dateTime(conversation.last_message_at)}</time>
                </button>;
              })}
            </div>}
        </>
      )}
    </section>
  );
}
