import { useState } from 'react';
import { Bot, MessageSquarePlus, Sparkles, X } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { useMayuraChat } from '../hooks/useMayuraChat';
import { formatDate } from '../utils/money';
import { Button } from './Button';
import { ChatComposer, ChatMessages, TranslationBadge } from './MayuraChatParts';

export function MayuraDrawer() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const { language } = useLanguage();
  const chat = useMayuraChat();

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Mayura AI Assistant"
        className="fixed bottom-20 right-4 z-40 flex items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-background shadow-glow transition hover:bg-primary-soft md:bottom-6 md:right-6"
      >
        <Bot className="h-5 w-5" />
        <span className="hidden sm:inline">Ask Mayura</span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[60] flex justify-end bg-background/70 backdrop-blur-sm"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Mayura AI Assistant"
            className="flex h-full w-full max-w-md flex-col border-l border-white/10 bg-card shadow-card"
          >
            <header className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
                  <Sparkles className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-ink">Mayura AI Assistant</h2>
                  <p className="text-[11px] text-muted">Your multilingual money companion</p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={chat.newConversation}
                  leftIcon={<MessageSquarePlus className="h-4 w-4" />}
                  aria-label="New conversation"
                />
                <button
                  type="button"
                  aria-label="Close Mayura assistant"
                  onClick={() => setOpen(false)}
                  className="rounded-lg p-1.5 text-muted hover:bg-white/10 hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            <div className="border-b border-white/[0.06] px-4 py-2">
              <TranslationBadge translation={chat.translation} generationError={chat.generationError} />
              {chat.conversations.length > 0 && (
                <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
                  {chat.conversations.slice(0, 8).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => void chat.openConversation(c.id)}
                      className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] transition ${
                        chat.conversationId === c.id
                          ? 'border-primary/60 bg-primary/15 text-primary-soft'
                          : 'border-white/10 bg-surface text-muted hover:text-ink'
                      }`}
                    >
                      <span className="block max-w-[140px] truncate">{c.title}</span>
                      <span className="text-[10px] opacity-70">{formatDate(c.created_at)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4">
              <ChatMessages messages={chat.messages} sending={chat.sending} />
            </div>

            <div className="border-t border-white/[0.06] px-4 py-3">
              <ChatComposer
                value={input}
                onChange={setInput}
                onSend={(text) => chat.send(text, language)}
                sending={chat.sending}
                error={chat.error}
                language={language}
                onClear={chat.conversationId !== null ? () => void chat.clearConversation() : undefined}
              />
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
