import { useCallback, useEffect, useState } from 'react';
import { api, notificationItems } from '../services/api';
import type { ApiError, ChatMessage, ChatTranslation, Conversation, LanguageCode, Notification } from '../types';
import { errorMessage } from '../utils/money';
import { useLanguage } from '../contexts/LanguageContext';

export function useMayuraChat() {
  const { language } = useLanguage();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<number | string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [translation, setTranslation] = useState<ChatTranslation | null>(null);
  const [generationSource, setGenerationSource] = useState<string | null>(null);
  const [generationError, setGenerationError] = useState<ApiError | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const loadConversations = useCallback(async () => {
    try {
      const data = await api.getConversations();
      setConversations(data.items ?? []);
    } catch {
      // History is optional; chat remains usable.
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  const openConversation = useCallback(async (id: number | string) => {
    setLoadingHistory(true);
    setError(null);
    try {
      const detail = await api.getConversation(id);
      setConversationId(detail.id);
      setMessages(detail.messages ?? []);
      setTranslation(null);
      setGenerationSource(null);
      setGenerationError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  const newConversation = useCallback(() => {
    setConversationId(null);
    setMessages([]);
    setTranslation(null);
    setGenerationSource(null);
    setGenerationError(null);
    setError(null);
  }, []);

  const clearConversation = useCallback(async () => {
    setError(null);
    if (conversationId !== null) {
      try {
        await api.deleteConversation(conversationId);
      } catch (err) {
        setError(errorMessage(err));
        return false;
      }
    }
    setConversationId(null);
    setMessages([]);
    setTranslation(null);
    await loadConversations();
    return true;
  }, [conversationId, loadConversations]);

  const deleteConversation = useCallback(
    async (id: number | string) => {
      await api.deleteConversation(id);
      if (conversationId === id) {
        setConversationId(null);
        setMessages([]);
        setTranslation(null);
      }
      await loadConversations();
    },
    [conversationId, loadConversations],
  );

  /** Returns true on success; on failure the caller must keep the typed message. */
  const send = useCallback(
    async (text: string, overrideLanguage?: LanguageCode): Promise<boolean> => {
      const trimmed = text.trim();
      if (!trimmed || sending) return false;
      setSending(true);
      setError(null);
      try {
        const response = await api.chat({
          message: trimmed,
          language: overrideLanguage ?? language,
          conversation_id: conversationId ?? undefined,
        });
        const answer = (response.assistant_message ?? '').trim();
        setConversationId(response.conversation_id);
        setTranslation(response.translation ?? null);
        setGenerationSource(response.generation_source ?? null);
        setGenerationError(response.generation_error ?? null);
        setMessages((prev) => [
          ...prev,
          { role: 'user', content: response.user_message ?? trimmed },
          {
            role: 'assistant',
            content: answer || 'I could not generate a response right now. Please try again.',
          },
        ]);
        void loadConversations();
        return true;
      } catch (err) {
        setError(errorMessage(err));
        return false;
      } finally {
        setSending(false);
      }
    },
    [conversationId, language, loadConversations, sending],
  );

  return {
    messages,
    conversationId,
    conversations,
    sending,
    error,
    translation,
    generationSource,
    generationError,
    loadingHistory,
    setError,
    send,
    loadConversations,
    openConversation,
    newConversation,
    clearConversation,
    deleteConversation,
  };
}

export function useNotifications() {
  const [items, setItems] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(notificationItems(await api.getNotifications()));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = useCallback(async (id: number | string) => {
    await api.markNotificationRead(id);
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
  }, []);

  const markAllRead = useCallback(async () => {
    await api.markAllNotificationsRead();
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
  }, []);

  return { items, loading, error, reload: load, markRead, markAllRead };
}
