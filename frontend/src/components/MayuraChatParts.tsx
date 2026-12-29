import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Bot, Languages, Mic, Send, Sparkles, Trash2, UserRound } from 'lucide-react';
import type { ApiError, ChatMessage, ChatTranslation, LanguageCode } from '../types';
import { SUGGESTED_QUESTIONS, languageLabel } from '../utils/constants';
import { Button } from './Button';
import { Badge } from './Feedback';
import { LanguageSelector } from './LanguageSelector';

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function speechRecognition(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function TranslationBadge({
  translation,
  generationError,
}: {
  translation: ChatTranslation | null;
  generationError?: ApiError;
}) {
  if (!translation && !generationError) return null;
  const apiError = translation?.error;
  const codeOf = (e: ApiError) => (typeof e === 'object' && e !== null ? e.code : undefined);
  if (codeOf(apiError) === 'assistant_error' || codeOf(generationError) === 'assistant_error') {
    return <Badge tone="warning">Assistant unavailable — your message was saved</Badge>;
  }
  if (apiError) {
    return <Badge tone="warning">Translation unavailable — original response shown</Badge>;
  }
  if (!translation) return null;
  if (!translation.applied) return <Badge tone="neutral">Answered in {languageLabel('en-IN')}</Badge>;
  return (
    <Badge tone="success">
      <Languages className="h-3 w-3" />
      Translated {translation.direction || 'to your language'}
      {translation.model ? ` · ${translation.model}` : ''}
    </Badge>
  );
}

export function ChatMessages({
  messages,
  sending,
  emptyHint = 'Ask Mayura about your spending, budget, payments or savings.',
}: {
  messages: ChatMessage[];
  sending: boolean;
  emptyHint?: string;
}) {
  const bottomRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, sending]);

  if (messages.length === 0 && !sending) {
    return (
      <div className="rounded-xl border border-dashed border-white/10 bg-surface/40 px-4 py-7 text-center">
        <span className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <Sparkles className="h-5 w-5" />
        </span>
        <p className="text-xs text-muted">{emptyHint}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3" aria-live="polite">
      {messages.map((msg, idx) => (
        <div
          key={msg.id ?? `${msg.role}-${idx}`}
          className={`flex items-start gap-2.5 ${msg.role === 'user' ? 'justify-end' : ''}`}
        >
          {msg.role === 'assistant' && (
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <Bot className="h-4 w-4" />
            </span>
          )}
          <div
            className={`max-w-[82%] whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
              msg.role === 'user'
                ? 'bg-primary text-background font-medium'
                : 'border border-white/[0.06] bg-surface text-ink'
            }`}
          >
            {msg.content}
          </div>
          {msg.role === 'user' && (
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.08] text-muted">
              <UserRound className="h-4 w-4" />
            </span>
          )}
        </div>
      ))}
      {sending && (
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <Bot className="h-4 w-4" />
          </span>
          <div className="flex items-center gap-1 rounded-xl border border-white/[0.06] bg-surface px-3.5 py-3" aria-label="Mayura is typing">
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:0ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:300ms]" />
          </div>
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
}

export function ChatComposer({
  value,
  onChange,
  onSend,
  sending,
  error,
  language,
  onClear,
  showSuggestions = true,
  placeholder = 'Ask Anything…',
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => Promise<boolean>;
  sending: boolean;
  error: string | null;
  language: LanguageCode;
  onClear?: () => void;
  showSuggestions?: boolean;
  placeholder?: string;
}) {
  const [listening, setListening] = useState(false);
  const [micUnavailable, setMicUnavailable] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!value.trim() || sending) return;
    const text = value;
    const ok = await onSend(text);
    // Error preserves typed message so the user can retry or edit it.
    if (ok) onChange('');
  };

  const toggleMic = () => {
    const Ctor = speechRecognition();
    if (!Ctor) {
      setMicUnavailable(true);
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const recognition = new Ctor();
    recognition.lang = language;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (transcript) onChange(value ? `${value} ${transcript}` : transcript);
    };
    recognition.onerror = () => {
      setListening(false);
      setMicUnavailable(true);
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
      setMicUnavailable(false);
    } catch {
      setMicUnavailable(true);
    }
  };

  return (
    <div className="space-y-3">
      {showSuggestions && (
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={sending}
              onClick={() => {
                onChange(q);
                void onSend(q).then((ok) => ok && onChange(''));
              }}
              className="rounded-full border border-white/10 bg-surface px-2.5 py-1 text-[11px] text-muted transition hover:border-primary/50 hover:text-ink disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-error/40 bg-error/10 px-3 py-2.5 text-xs text-error">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}{value.trim() ? ' — your message is still in the input box.' : ''}</span>
        </div>
      )}

      <form onSubmit={submit} className="space-y-2">
        <div className="flex items-end gap-2">
          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void submit();
              }
            }}
            rows={2}
            placeholder={placeholder}
            aria-label="Ask Mayura anything"
            className="input-base min-h-[62px] flex-1 resize-none"
          />
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={toggleMic}
              aria-label={listening ? 'Stop voice input' : 'Voice input'}
              title={micUnavailable ? 'Microphone not available in this browser' : 'Voice input'}
              className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
                listening
                  ? 'border-error bg-error/20 text-error'
                  : 'border-white/10 bg-surface text-muted hover:text-ink'
              }`}
            >
              <Mic className="h-4 w-4" />
            </button>
            <Button type="submit" size="sm" loading={sending} disabled={!value.trim()} aria-label="Send message" className="h-9 w-9 px-0">
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <LanguageSelector compact />
            {micUnavailable && <span className="text-[11px] text-muted">Voice input unavailable</span>}
          </div>
          {onClear && (
            <Button variant="ghost" size="sm" onClick={onClear} leftIcon={<Trash2 className="h-3.5 w-3.5" />}>
              Clear conversation
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
