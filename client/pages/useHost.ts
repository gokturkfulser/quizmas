import { useCallback, useEffect, useRef, useState } from 'react';
import type { CategoryInfo, HostView, PlayerPublic, QuestionPublic, Settings } from '../../shared/protocol';
import { call, createSocket, type QSocket } from '../lib/socket';
import { HOST_ROOM_KEY, store } from '../lib/storage';
import { deadlineFrom } from '../lib/time';

export type HostAuth = 'checking' | 'out' | 'in';

export interface HostState {
  auth: HostAuth;
  connected: boolean;
  code: string | null;
  view: HostView | null;
  question: QuestionPublic | null;
  deadline: number | null;
  roster: PlayerPublic[];
  answered: { count: number; total: number };
  categories: CategoryInfo[];
  error: string | null;
  booting: boolean;
  joinOrigin: string;
}

const initial: HostState = {
  auth: 'checking',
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
      if (v.phase === 'reading' || v.phase === 'question') {
        next.question = v.question;
        next.answered = { count: v.phase === 'question' ? v.answered : 0, total: v.players };
      }
      if (v.phase === 'reveal' && v.question) next.question = v.question;
      next.deadline = v.phase === 'question' ? deadlineFrom(v.remainingMs) : null;
      return next;
    });
  }, []);

  // Giriş durumu
  useEffect(() => {
    fetch('/api/host/me', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((r: { ok: boolean; joinOrigin?: string }) => patch({ auth: r.ok ? 'in' : 'out', ...(r.joinOrigin ? { joinOrigin: r.joinOrigin } : {}) }))
      .catch(() => patch({ auth: 'out', error: 'Sunucuya ulaşılamadı.' }));
  }, []);

  // Giriş yapıldıktan sonra socket (cookie handshake'te gönderilir)
  useEffect(() => {
    if (s.auth !== 'in') return;
    const socket = createSocket();
    sock.current = socket;
    fetch('/api/categories', { credentials: 'same-origin' })
      .then((r) => r.json())
      .then((r: { ok: boolean; categories?: CategoryInfo[] }) => r.ok && patch({ categories: r.categories ?? [] }))
      .catch(() => {});

    socket.on('connect', async () => {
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
        store.del(HOST_ROOM_KEY);
        patch({ code: null, view: null, error: r.error === 'room_not_found' ? 'Önceki oda kapanmış.' : r.message });
      }
      patch({ booting: false });
    });
    socket.on('disconnect', () => patch({ connected: false }));
    socket.on('state', (v) => applyView(v as HostView));
    socket.on('roster', (roster) => patch({ roster }));
    socket.on('answered', (answered) => patch({ answered }));
    socket.on('closed', () => {
      store.del(HOST_ROOM_KEY);
      patch({ code: null, view: null, error: 'Oda hareketsizlik nedeniyle kapandı.' });
    });
    return () => {
      socket.disconnect();
    };
  }, [s.auth, applyView]);

  const login = useCallback(async (password: string) => {
    const res = await fetch('/api/host/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ password }),
    }).catch(() => null);
    if (!res) return 'Sunucuya ulaşılamadı.';
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    if (!body.ok) return body.message ?? 'Giriş başarısız.';
    const me = (await fetch('/api/host/me', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => ({}))) as { joinOrigin?: string };
    patch({ auth: 'in', error: null, ...(me.joinOrigin ? { joinOrigin: me.joinOrigin } : {}) });
    return null;
  }, []);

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
    login,
    logout,
    createRoom,
    updateSettings,
    start: () => act('host:start'),
    next: (stepId: number) => act('host:next', { stepId }),
    end: () => act('host:end'),
    again: (restart: boolean) => act('host:again', { restart }),
    kick: (playerId: string) => act('host:kick', { playerId }),
    finalPick: (category: string) => act('host:final-pick', { category }),
    finalOverride: (accept: boolean, stepId: number) => act('host:final-override', { accept, stepId }),
    remote: (playerId: string | null) => act('host:remote', { playerId }),
    clearError: () => patch({ error: null }),
  };
}
