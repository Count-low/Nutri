import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { supabase } from '../data/supabaseClient.ts';
import { goalsForDate, listLogForDate, today, type LogRow } from '../domain/journal.ts';

type ChatRole = 'user' | 'assistant';
interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
}
interface DayContext {
  date: string;
  entryCount: number;
  consumed: {
    kcal: number | null;
    protein: number | null;
    carbs: number | null;
    fat: number | null;
    fiber: number | null;
  };
  goal: {
    kcal: number | null;
    protein: number | null;
    carbs: number | null;
    fat: number | null;
    fiber: number | null;
  } | null;
}

const QUICK_PROMPTS = [
  'Fais le point sur ma journée',
  'Propose-moi un repas équilibré',
  'Comment utiliser mes statistiques ?',
];

const roundValue = (value: number): number => Math.round(value * 10) / 10;

function sumLoggedValue(
  entries: LogRow[],
  field: 'snap_kcal_100' | 'snap_protein_100' | 'snap_carbs_100' | 'snap_fat_100' | 'snap_fiber_100',
): number | null {
  if (entries.length === 0) return 0;
  if (entries.some(entry => entry[field] === null)) return null;
  return roundValue(entries.reduce((total, entry) => {
    return total + (entry[field] ?? 0) * entry.quantity / 100;
  }, 0));
}

async function readDayContext(db: IDBDatabase): Promise<DayContext> {
  const date = today();
  const [entries, goal] = await Promise.all([
    listLogForDate(db, date),
    goalsForDate(db, date),
  ]);

  return {
    date,
    entryCount: entries.length,
    consumed: {
      kcal: sumLoggedValue(entries, 'snap_kcal_100'),
      protein: sumLoggedValue(entries, 'snap_protein_100'),
      carbs: sumLoggedValue(entries, 'snap_carbs_100'),
      fat: sumLoggedValue(entries, 'snap_fat_100'),
      fiber: sumLoggedValue(entries, 'snap_fiber_100'),
    },
    goal: goal ? {
      kcal: goal.calories_kcal,
      protein: goal.protein_g,
      carbs: goal.carbs_g,
      fat: goal.fat_g,
      fiber: goal.fiber_g,
    } : null,
  };
}

function makeMessageId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function NutriAssistant({ db }: { db: IDBDatabase }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (open) messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [open, messages, sending]);

  const sendMessage = async (rawMessage: string) => {
    const message = rawMessage.trim();
    if (!message || sending) return;

    const client = supabase;
    const userMessage: ChatMessage = { id: makeMessageId(), role: 'user', content: message };
    const recentHistory = messages.slice(-8).map(item => ({
      role: item.role,
      content: item.content.slice(0, 900),
    }));

    setMessages(previous => [...previous, userMessage]);
    setDraft('');
    setError('');
    setSending(true);

    try {
      if (!client) throw new Error('La connexion au service de comptes est indisponible.');
      const context = await readDayContext(db);
      const { data, error: invokeError } = await client.functions.invoke('nutri-assistant', {
        body: { message, history: recentHistory, context },
      });

      if (invokeError) {
        throw new Error('Le service IA n’est pas encore prêt. Vérifie que la fonction Nutri Assistant est déployée et que la clé OpenAI est configurée dans Supabase.');
      }
      if (!data || typeof data.reply !== 'string' || !data.reply.trim()) {
        throw new Error('Le coach n’a pas renvoyé de réponse. Réessaie dans un instant.');
      }

      setMessages(previous => [
        ...previous,
        { id: makeMessageId(), role: 'assistant', content: data.reply.trim() },
      ]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Une erreur est survenue pendant la réponse du coach.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(draft);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendMessage(draft);
    }
  };

  const startNewChat = () => {
    if (sending) return;
    setMessages([]);
    setError('');
    setDraft('');
    inputRef.current?.focus();
  };

  return (
    <div className="nutri-assistant">
      {open && <section
        className="nutri-assistant-panel"
        role="dialog"
        aria-label="Assistant nutrition Nutri-Local"
        aria-modal="false"
        onKeyDown={event => {
          if (event.key === 'Escape') setOpen(false);
        }}
      >
        <header className="nutri-assistant-header">
          <div className="nutri-assistant-brand">
            <span className="nutri-assistant-avatar" aria-hidden="true">N</span>
            <span>
              <strong>Coach Nutri</strong>
              <small><i aria-hidden="true"/> Assistant nutrition</small>
            </span>
          </div>
          <div className="nutri-assistant-header-actions">
            <button type="button" className="nutri-assistant-icon-button" onClick={startNewChat} disabled={sending} aria-label="Nouvelle conversation" title="Nouvelle conversation">↻</button>
            <button type="button" className="nutri-assistant-icon-button" onClick={() => setOpen(false)} aria-label="Fermer le chat" title="Fermer">×</button>
          </div>
        </header>

        <div className="nutri-assistant-conversation" role="log" aria-live="polite" aria-relevant="additions text">
          {messages.length === 0 && <div className="nutri-assistant-welcome">
            <span className="nutri-assistant-welcome-mark" aria-hidden="true">✦</span>
            <h2>Bonjour !</h2>
            <p>Je suis ton coach nutrition. Je peux t’aider à faire le point sur ta journée, trouver des idées de repas ou comprendre les outils de Nutri-Local.</p>
            <div className="nutri-assistant-suggestions">
              {QUICK_PROMPTS.map(prompt => <button key={prompt} type="button" onClick={() => void sendMessage(prompt)} disabled={sending}>{prompt}<span aria-hidden="true">↗</span></button>)}
            </div>
          </div>}

          {messages.map(item => <div key={item.id} className={`nutri-chat-message ${item.role === 'user' ? 'from-user' : 'from-assistant'}`}>
            {item.role === 'assistant' && <span className="nutri-chat-message-avatar" aria-hidden="true">N</span>}
            <div className="nutri-chat-bubble">{item.content}</div>
          </div>)}

          {sending && <div className="nutri-chat-message from-assistant">
            <span className="nutri-chat-message-avatar" aria-hidden="true">N</span>
            <div className="nutri-chat-bubble nutri-chat-typing" aria-label="Le coach rédige une réponse"><i/><i/><i/></div>
          </div>}
          <div ref={messagesEndRef}/>
        </div>

        {error && <p className="nutri-assistant-error" role="alert">{error}</p>}

        <form className="nutri-assistant-compose" onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor="nutri-assistant-input">Écris ton message au coach nutrition</label>
          <textarea
            id="nutri-assistant-input"
            ref={inputRef}
            value={draft}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Pose ta question…"
            rows={1}
            maxLength={1500}
            disabled={sending}
          />
          <button type="submit" disabled={sending || !draft.trim()} aria-label="Envoyer le message" title="Envoyer">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12 20 4.5 14 20l-2.6-6.1L4.5 12Z"/><path d="m11.4 13.9 4.1-4.1"/></svg>
          </button>
        </form>
        <div className="nutri-assistant-footer">
          <span>Entrée pour envoyer · Maj + Entrée pour aller à la ligne</span>
          <span>Les réponses IA peuvent contenir des erreurs.</span>
        </div>
        <p className="nutri-assistant-privacy">Ton résumé nutritionnel du jour et tes messages sont transmis au service IA pour générer la réponse. Aucune adresse e-mail ni liste d’aliments n’est envoyée par Nutri-Local. Évite les informations personnelles ou médicales identifiantes.</p>
      </section>}

      <button
        type="button"
        className={`nutri-assistant-launcher ${open ? 'is-open' : ''}`}
        onClick={() => setOpen(value => !value)}
        aria-expanded={open}
        aria-label={open ? 'Fermer le coach nutrition' : 'Ouvrir le coach nutrition'}
        title="Coach Nutri"
      >
        {open
          ? <span aria-hidden="true">×</span>
          : <><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6a7.5 7.5 0 1 1 17-3.5Z"/><path d="M8 11h8M8 14h5"/></svg><i aria-hidden="true">✦</i></>}
      </button>
    </div>
  );
}
