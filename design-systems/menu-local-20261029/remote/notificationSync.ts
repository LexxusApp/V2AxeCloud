import { useCallback, useEffect, useRef } from 'react';
import { supabase } from '../../../src/lib/supabase';
import { createRefreshLoop } from '../refreshLoop';
import { previewSession } from './session';
import { isResourceWriting, refreshResource } from './runtime';

export function useHouseNotificationSync() {
  const { userId, tenantId, profile } = previewSession();
  const enabled = profile.is_co_admin !== true;
  const refresh = useRef(() => {});
  useEffect(() => {
    if (!enabled) return;
    const loop = createRefreshLoop({
      available: () => document.visibilityState !== 'hidden' && navigator.onLine !== false,
      refresh: async () => {
        if (!isResourceWriting('notifications')) await refreshResource('notifications');
      },
    });
    const resume = () => loop.resume();
    refresh.current = resume;
    const channel = supabase.channel(`pilot-manager-notifications:${userId}:${tenantId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notificacoes', filter: `tenant_id=eq.${tenantId}` }, payload => {
        resume();
        if ((payload.new as { tipo?: string })?.tipo === 'membro_autocadastro' && !isResourceWriting('members')) void refreshResource('members').catch(() => {});
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notification_read_receipts', filter: `user_id=eq.${userId}` }, resume)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mensalidade_comprovante_eventos', filter: `tenant_id=eq.${tenantId}` }, resume)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'support_tickets', filter: `owner_id=eq.${userId}` }, resume)
      .subscribe(status => { if (status === 'SUBSCRIBED') resume(); });
    const events = ['focus', 'online', 'axecloud:finance-updated', 'axecloud:receipt-review-updated'];
    events.forEach(event => window.addEventListener(event, resume));
    document.addEventListener('visibilitychange', resume);
    loop.resume();
    return () => {
      loop.stop(); refresh.current = () => {};
      void supabase.removeChannel(channel);
      events.forEach(event => window.removeEventListener(event, resume));
      document.removeEventListener('visibilitychange', resume);
    };
  }, [userId, tenantId, enabled]);
  return useCallback(() => refresh.current(), []);
}
