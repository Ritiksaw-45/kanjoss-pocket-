import { useState } from 'react';
import { Bot, MessageSquarePlus, Sparkles, Trash2 } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { useToast } from '../contexts/ToastContext';
import { useMayuraChat } from '../hooks/useMayuraChat';
import { languageLabel } from '../utils/constants';
import { describeApiError, errorMessage, formatDateTime } from '../utils/money';
import { Badge, LoadingSpinner } from '../components/Feedback';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { KanjoosMascot } from '../components/KanjoosMascot';
import { ChatComposer, ChatMessages, TranslationBadge } from '../components/MayuraChatParts';

export function MayuraPage() {
  const { language } = useLanguage();
  const { showToast } = useToast();
  const chat = useMayuraChat();
  const [input, setInput] = useState('');

  const clear = async () => {
    try {
      await chat.clearConversation();
      showToast('Conversation cleared.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  const deleteConversation = async (id: number | string) => {
    try {
      await chat.deleteConversation(id);
      if (chat.conversationId === id) chat.newConversation();
      await chat.loadConversations();
      showToast('Conversation deleted.', 'success');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <KanjoosMascot size="md" mood={chat.sending ? 'thinking' : 'celebrate'} />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink">Mayura AI Assistant</h1>
            <p className="mt-1 text-sm text-muted">
              Ask anything about your money in {languageLabel(language)} — answers use your real tracked data and show translation status.
            </p>
          </div>
        </div>
        <Button size="sm" variant="secondary" leftIcon={<MessageSquarePlus className="h-4 w-4" />} onClick={chat.newConversation}>
          New conversation
        </Button>
      </div>

      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <Card title="Conversations" subtitle={`${chat.conversations.length} saved`} padded={false}>
          {chat.conversations.length === 0 ? (
            <p className="px-5 py-6 text-xs text-muted">Your conversations will appear here once you ask Mayura a question.</p>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {chat.conversations.map((c) => (
                <li key={c.id} className={`flex items-center justify-between gap-2 px-4 py-3 ${chat.conversationId === c.id ? 'bg-primary/10' : ''}`}>
                  <button
                    type="button"
                    onClick={() => void chat.openConversation(c.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="truncate text-xs font-semibold text-ink">{c.title}</p>
                    <p className="mt-0.5 text-[10px] text-muted">{formatDateTime(c.created_at)}</p>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete conversation ${c.title}`}
                    onClick={() => void deleteConversation(c.id)}
                    className="rounded-lg p-1.5 text-muted hover:bg-error/15 hover:text-error"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Ask Anything"
          subtitle={`Speaking ${languageLabel(language)} · responses grounded in your notebook`}
          icon={<Bot className="h-5 w-5" />}
          action={<TranslationBadge translation={chat.translation} generationError={chat.generationError} />}
        >
          {chat.loadingHistory ? (
            <LoadingSpinner label="Loading conversation…" />
          ) : (
            <div className="space-y-4">
              {(chat.translation || chat.generationError) && (
                <div className="flex flex-wrap gap-2 rounded-xl bg-surface/60 px-3 py-2 text-[11px] text-muted">
                  {chat.translation?.direction && <Badge tone="neutral">Language: {chat.translation.direction}</Badge>}
                  {chat.translation?.model && <Badge tone="neutral">Model: {chat.translation.model}</Badge>}
                  {chat.translation?.applied && <Badge tone="success">Translation applied</Badge>}
                  {describeApiError(chat.translation?.error) && (
                    <Badge tone="warning">Translation warning: {describeApiError(chat.translation?.error)}</Badge>
                  )}
                  {describeApiError(chat.generationError) && (
                    <Badge tone="warning">Response note: {describeApiError(chat.generationError)}</Badge>
                  )}
                </div>
              )}
              <div className="min-h-[220px] max-h-[52vh] overflow-y-auto rounded-xl border border-white/[0.06] bg-surface/30 p-4">
                <ChatMessages
                  messages={chat.messages}
                  sending={chat.sending}
                  emptyHint={`Ask Mayura in ${languageLabel(language)} — for example “Where did I spend the most this month?”`}
                />
              </div>
              <ChatComposer
                value={input}
                onChange={setInput}
                onSend={(text) => chat.send(text, language)}
                sending={chat.sending}
                error={chat.error}
                language={language}
                onClear={chat.conversationId !== null || chat.messages.length > 0 ? () => void clear() : undefined}
              />
              <p className="flex items-center gap-1.5 text-[11px] text-muted">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Mayura uses computed facts from your wallet, budget and payments — always review before making financial decisions.
              </p>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
