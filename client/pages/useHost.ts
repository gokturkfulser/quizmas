import type { AuthFields } from '../components/HostAccount';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CategoryInfo, HostView, PlayerPublic, QuestionPublic, Settings } from '../../shared/protocol';
import { call, createSocket, type QSocket } from '../lib/socket';
import { HOST_ROOM_KEY, store } from '../lib/storage';
import { deadlineFrom } from '../lib/time';

export type HostAuth = 'checking' | 'out' | 'in';

export interface HostState {
  auth: HostAuth;
  name: string;
  connected: boolean;
  code: string | null;
  view: HostView | null;
  question: QuestionPublic | null;
  deadline: number | null;
  roster: PlayerPublic[];
  answered: { count: number; total: number; ids?: string[] };
  categories: CategoryInfo[];
  error: string | null;
  booting: boolean;
  joinOrigin: string;
}

const initial: HostState = {
  auth: 'checking',
  name: '',
  connected: false,
  code: null,
  view: null,
  question: null,
  deadline: null,
  roster: [],
  answered: { count: 0, total: 0 },
  categories: [],
  error: null,
  booting: true,
  joinOrigin: location.origin,
};

export function useHost() {
  const [s, setS] = useState<HostState>(initial);
  const sock = useRef<QSocket | null>(null);
  const patch = (p: Partial<HostState> | ((s: HostState) => Partial<HostState>)) =>
    setS((prev) => ({ ...prev, ...(typeof p === 'function' ? p(prev) : p) }));

  const applyView = useCallback((v: HostView) => {
    setS((prev) => {
      const next: HostState = { ...prev, view: v, code: v.code, error: null };
      if (v.phase === 'lobby') {
        next.roster = v.roster;
        next.question = null;
      }
      if (v.phase === 'question') {
        next.question = v.question;
        next.answered = { count: v.answered, total: v.eligible, ...(v.guessed ? { ids: v.guessed } : {}) };
      }
      if (v.phase === 'reveal' && v.question) next.question = v.question;
      next.deadline = v.phase === 'question' && v.question.durationMs > 0 ? deadlineFrom(v.remainingMs) : null;
      return next;
    });
  }, []);

  const refreshCategories = useCallback(async () => {
    const r = await fetch('/api/categories', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => null);
    if (r?.ok) patch({ categories: r.categories });
  }, []);

  // Giriş durumu
  useEffect(() => {
    fetch('/api/host/me', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((r: { ok: boolean; name?: string; joinOrigin?: string }) => patch({ auth: r.ok ? 'in' : 'out', name: r.name ?? '', ...(r.joinOrigin ? { joinOrigin: r.joinOrigin } : {}) }))
      .catch(() => patch({ auth: 'out', error: 'Sunucuya ulaşılamadı.' }));
  }, []);

  // Giriş yapıldıktan sonra socket (cookie handshake'te gönderilir)
  useEffect(() => {
    if (s.auth !== 'in') return;
    const socket = createSocket();
    sock.current = socket;
    void refreshCategories();

    const onConnect = async (): Promise<void> => {
      patch({ connected: true });
      const saved = store.get<string>(HOST_ROOM_KEY);
      if (saved) {
        const r = await call<{ code: string; state: HostView }>(socket, 'host:watch', { code: saved });
        if (r.ok) {
          applyView(r.state);
          patch({ booting: false });
          return;
        }
        if (r.error === 'unauthorized') {
          patch({ auth: 'out', booting: false });
          return;
        }
        if (r.error !== 'room_not_found') {
          // Geçici hata (zaman aşımı vb.): odayı silme, yeni oda açma; kısa süre sonra yeniden dene
          patch({ error: 'Bağlantı yavaş, odaya yeniden bağlanılıyor…' });
          setTimeout(() => { if (socket.connected) void onConnect(); }, 2000);
          return;
        }
        store.del(HOST_ROOM_KEY);
        patch({ code: null, view: null, error: 'Önceki oda kapanmış.' });
      }
      const created = await call<{ code: string; state: HostView }>(socket, 'host:create');
      if (created.ok) { store.set(HOST_ROOM_KEY, created.code); applyView(created.state); }
      else patch({ error: created.message, ...(created.error === 'unauthorized' ? { auth: 'out' as const } : {}) });
      patch({ booting: false });
    };
    socket.on('connect', () => void onConnect());
    socket.on('disconnect', () => patch({ connected: false }));
    socket.on('state', (v) => {
      if (v.phase === 'lobby') void refreshCategories();
      applyView(v as HostView);
    });
    socket.on('roster', (roster) => patch({ roster }));
    socket.on('answered', (answered) => patch({ answered }));
    socket.on('closed', () => {
      store.del(HOST_ROOM_KEY);
      patch({ code: null, view: null, error: 'Oda hareketsizlik nedeniyle kapandı.' });
    });
    return () => {
      socket.disconnect();
    };
  }, [s.auth, applyView, refreshCategories]);

  const submitHost = useCallback(async (route: string, fields: object) => {
    const res = await fetch(`/api/host/${route}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(fields),
    }).catch(() => null);
    if (!res) return { ok: false, message: 'Sunucuya ulaşılamadı.' };
    return (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; name?: string; joinOrigin?: string };
  }, []);

  const authenticate = useCallback(async (route: 'login' | 'register' | 'quick', fields: AuthFields) => {
    const body = await submitHost(route, fields);
    if (!body.ok) return body.message ?? 'Giriş başarısız.';
    patch({ auth: 'in', booting: true, error: null, name: body.name ?? '', joinOrigin: body.joinOrigin ?? location.origin });
    return null;
  }, [submitHost]);

  const logout = useCallback(async () => {
    await fetch('/api/host/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    store.del(HOST_ROOM_KEY);
    setS({ ...initial, auth: 'out', booting: false });
  }, []);

  const createRoom = useCallback(async () => {
    const r = await call<{ code: string; state: HostView }>(sock.current!, 'host:create');
    if (r.ok) {
      store.set(HOST_ROOM_KEY, r.code);
      applyView(r.state);
    } else patch({ error: r.message });
  }, [applyView]);

  const act = useCallback(async (event: string, payload?: unknown) => {
    const r = payload === undefined ? await call(sock.current!, event) : await call(sock.current!, event, payload);
    if (!r.ok) patch({ error: r.message });
    return r;
  }, []);

  const updateSettings = useCallback(
    (p: Partial<Settings>) => {
      // Optimistic: lobideki ayar anında değişir, sunucu state'i ile teyit edilir
      setS((prev) => (prev.view?.phase === 'lobby' ? { ...prev, view: { ...prev.view, settings: { ...prev.view.settings, ...p } } } : prev));
      void act('host:settings', p);
    },
    [act],
  );

  return {
    s,
    authenticate,
    changePin: async (fields: { oldPin: string; pin: string; pinRepeat: string }) => {
      const r = await submitHost('pin', fields);
      return r.ok ? null : r.message ?? 'PIN değiştirilemedi.';
    },
    resetHistory: async () => {
      const r = await submitHost('history/reset', {});
      if (!r.ok) patch({ error: r.message ?? 'Geçmiş sıfırlanamadı.' });
      else await refreshCategories();
    },
    logout,
    createRoom,
    updateSettings,
    start: () => act('host:start'),
    next: (stepId: number) => act('host:next', { stepId }),
    closeAnswers: (stepId: number) => act('host:close-answers', { stepId }),
    skipItem: (stepId: number) => act('host:skip-item', { stepId }),
    end: () => act('host:end'),
    again: (restart: boolean) => act('host:again', { restart }),
    kick: (playerId: string) => act('host:kick', { playerId }),
    finalPick: (category: string) => act('host:final-pick', { category }),
    finalOverride: (accept: boolean, stepId: number) => act('host:final-override', { accept, stepId }),
    remote: (playerId: string | null) => act('host:remote', { playerId }),
    clearError: () => patch({ error: null }),
  };
}
