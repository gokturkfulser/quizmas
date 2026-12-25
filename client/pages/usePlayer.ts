import { useCallback, useEffect, useRef, useState } from 'react';
import type { JoinOk, PlayerPublic, PlayerView, QuestionPublic } from '../../shared/protocol';
import { call, createSocket, restorePlayer, type QSocket } from '../lib/socket';
import { LAST_NICK_KEY, PLAYER_KEY, store, type PlayerSession } from '../lib/storage';
import { deadlineFrom } from '../lib/time';
import { preloadFlag } from '../components/QuestionBits';
import { preloadImage } from '../components/RoundBits';

export type PlayerStatus = 'boot' | 'form' | 'in' | 'kicked' | 'closed';

export interface PlayerState {
  status: PlayerStatus;
  connected: boolean;
  view: PlayerView | null;
  question: QuestionPublic | null;
  deadline: number | null;
  roster: PlayerPublic[];
  answered: { count: number; total: number };
  /** Optimistic: butona basıldığı an set edilir, sunucu onayı beklenmez. */
  myChoice: number | null;
  /** Sayı tahmini: onaylanan tahmin (optimistic). */
  myGuess: number | null;
  notice: string | null;
  error: string | null;
}

const initial: PlayerState = {
  status: 'boot',
  connected: false,
  view: null,
  question: null,
  deadline: null,
  roster: [],
  answered: { count: 0, total: 0 },
  myChoice: null,
  myGuess: null,
  notice: null,
  error: null,
};

export function usePlayer() {
  const [s, setS] = useState<PlayerState>(initial);
  const sock = useRef<QSocket | null>(null);
  const ref = useRef(s);
  ref.current = s;
  const lockedIndex = useRef<number | null>(null);
  const patch = (p: Partial<PlayerState> | ((s: PlayerState) => Partial<PlayerState>)) =>
    setS((prev) => ({ ...prev, ...(typeof p === 'function' ? p(prev) : p) }));

  const applyView = useCallback((v: PlayerView) => {
    setS((prev) => {
      const next: PlayerState = { ...prev, view: v, status: 'in', deadline: v.phase === 'question' && v.question.durationMs > 0 ? deadlineFrom(v.remainingMs) : null };
      if (v.phase === 'question') {
        const isNew = prev.question?.index !== v.question.index || prev.view?.phase !== 'question';
        next.question = v.question;
        next.myChoice = v.me.answered ?? (isNew ? null : prev.myChoice);
        next.myGuess = v.me.guess ?? (isNew ? null : prev.myGuess);
        next.answered = { count: v.answered, total: v.eligible };
        next.notice = isNew ? null : prev.notice;
      } else if (v.phase === 'reveal') {
        if (v.question) next.question = v.question;
      } else if (v.phase === 'golden') {
        next.myChoice = null;
      } else if (v.phase === 'countdown') {
        lockedIndex.current = null;
        preloadFlag(v.preload?.flag);
        preloadImage(v.preload?.image);
        next.myChoice = null;
        next.myGuess = null;
        next.notice = null;
      } else if (v.phase === 'round' || v.phase.startsWith('final-')) {
        next.notice = prev.view?.phase === v.phase ? prev.notice : null;
      } else if (v.phase === 'lobby') {
        lockedIndex.current = null;
        next.roster = v.roster;
        next.question = null;
        next.myChoice = null;
      }
      return next;
    });
  }, []);

  const onJoined = useCallback(
    (r: JoinOk, code: string, nickname: string) => {
      store.set(PLAYER_KEY, { code, token: r.token, nickname } satisfies PlayerSession);
      applyView(r.state);
    },
    [applyView],
  );

  useEffect(() => {
    const socket = createSocket();
    sock.current = socket;
    let resumeAttempt: AbortController | undefined;

    const resume = async (signal: AbortSignal) => {
      const sess = store.get<PlayerSession>(PLAYER_KEY);
      if (!sess) {
        patch((p) => (p.status === 'boot' ? { connected: true, status: 'form' } : { connected: true }));
        return;
      }
      const r = await restorePlayer(socket, { code: sess.code, token: sess.token }, signal);
      if (!r || signal.aborted) return;
      patch({ connected: true });
      if (r.ok) onJoined(r, sess.code, sess.nickname);
      else if (r.error === 'invalid_token' || r.error === 'room_not_found') {
        store.del(PLAYER_KEY);
        patch({ status: 'form', view: null, error: r.error === 'room_not_found' ? 'Oda kapanmış. Yeni bir kodla katılabilirsin.' : 'Oturumun sona ermiş, yeniden katıl.' });
      }
    };

    socket.on('connect', () => {
      patch({ connected: true });
      // Önceki deneme (eski bağlantı) iptal; ack kaybolursa restorePlayer yeniden dener
      resumeAttempt?.abort();
      resumeAttempt = new AbortController();
      void resume(resumeAttempt.signal);
    });
    socket.on('disconnect', () => {
      resumeAttempt?.abort();
      patch({ connected: false });
    });
    socket.on('state', (v) => applyView(v as PlayerView));
    socket.on('roster', (roster) => patch({ roster }));
    socket.on('answered', (answered) => patch({ answered }));
    socket.on('kicked', () => {
      store.del(PLAYER_KEY);
      patch({ status: 'kicked', view: null });
    });
    socket.on('closed', () => {
      store.del(PLAYER_KEY);
      patch({ status: 'closed', view: null });
    });
    // Sunucuya hiç ulaşılamazsa formu yine göster
    const t = setTimeout(() => patch((p) => (p.status === 'boot' && !store.get(PLAYER_KEY) ? { status: 'form' } : {})), 1500);
    return () => {
      clearTimeout(t);
      resumeAttempt?.abort();
      socket.disconnect();
    };
  }, [applyView, onJoined]);

  const join = useCallback(
    async (code: string, nickname: string) => {
      const socket = sock.current!;
      patch({ error: null });
      const r = await call<JoinOk>(socket, 'player:join', { code, nickname });
      if (r.ok) {
        store.set(LAST_NICK_KEY, nickname.trim());
        onJoined(r, code, nickname.trim());
      } else patch({ error: r.message });
      return r.ok;
    },
    [onJoined],
  );

  const answer = useCallback((choice: number) => {
    const prev = ref.current;
    const v = prev.view;
    if (!v || v.phase !== 'question' || prev.myChoice !== null) return;
    const index = v.question.index;
    if (lockedIndex.current === index) return; // çift tıklama: render beklenmeden kilit
    lockedIndex.current = index;
    patch({ myChoice: choice }); // optimistic
    void call(sock.current!, 'player:answer', { index, choice }).then((r) => {
      if (r.ok) return;
      if (r.error === 'already_answered') {
        // Ack kaybolup ikinci kez basıldıysa sunucudaki ilk cevap geçerli: ekranda onu göster
        patch((p) => (p.question?.index === index && typeof p.view?.me?.answered === 'number' ? { myChoice: p.view.me.answered } : {}));
        return;
      }
      if (r.error === 'too_late' || r.error === 'wrong_phase') {
        patch((p) => (p.question?.index === index ? { notice: 'Cevaplar kapandı, cevabın sayılmadı.' } : {}));
        return;
      }
      // Ağ hatası: kilidi aç, tekrar basabilsin
      lockedIndex.current = null;
      patch((p) => (p.question?.index === index ? { myChoice: null, notice: r.message } : {}));
    });
  }, []);

  /** Sayı tahmini: tek onay; tuş takımındaki değer. */
  const guess = useCallback((value: number) => {
    const prev = ref.current;
    const v = prev.view;
    if (!v || v.phase !== 'question' || prev.myGuess !== null) return;
    const index = v.question.index;
    if (lockedIndex.current === index) return;
    lockedIndex.current = index;
    patch({ myGuess: value });
    void call(sock.current!, 'player:guess', { index, value }).then((r) => {
      if (r.ok || r.error === 'already_answered') return;
      if (r.error === 'too_late' || r.error === 'wrong_phase') {
        patch((p) => (p.question?.index === index ? { notice: 'Cevaplar kapandı, tahminin sayılmadı.' } : {}));
        return;
      }
      lockedIndex.current = null;
      patch((p) => (p.question?.index === index ? { myGuess: null, notice: r.message } : {}));
    });
  }, []);

  const finalPick = useCallback(async (category: string) => {
    const r = await call(sock.current!, 'player:final-pick', { category });
    if (!r.ok) patch({ notice: r.message });
    return r.ok;
  }, []);

  const finalAnswer = useCallback(async (text: string) => {
    const r = await call(sock.current!, 'player:final-answer', { text });
    if (!r.ok) patch({ notice: r.message });
    return r.ok;
  }, []);

  /** Kumanda sahibi telefonundan host yerine ilerletir (aynı adımı iki kez ilerletmez: stepId). */
  const remoteNext = useCallback(async (stepId: number) => {
    const r = await call(sock.current!, 'player:remote-next', { stepId });
    if (!r.ok) patch({ notice: r.error === 'unauthorized' ? 'Kumanda artık sende değil.' : r.message });
  }, []);

  /** Kumanda sahibi telefonundan final kararını değiştirir (final-say/final-judge; finalist olamaz). */
  const remoteOverride = useCallback(async (accept: boolean, stepId: number) => {
    const r = await call(sock.current!, 'player:remote-override', { accept, stepId });
    if (!r.ok) patch({ notice: r.error === 'unauthorized' ? 'Bu kararı kumandayla veremezsin.' : r.message });
  }, []);

  /** Kim Yazdı?: kişisel cevap (boş = sil) ve soru değiştirme. */
  const whoseAnswer = useCallback(async (slot: number, text: string) => {
    const r = await call(sock.current!, 'player:whose-answer', { slot, text });
    if (!r.ok) patch({ notice: r.message });
    return r.ok;
  }, []);
  const whoseSwap = useCallback(async (slot: number) => {
    const r = await call(sock.current!, 'player:whose-swap', { slot });
    if (!r.ok) patch({ notice: r.message });
    return r.ok;
  }, []);
  /** Kumanda: "Bu cevabı geç". */
  const remoteSkip = useCallback(async (stepId: number) => {
    const r = await call(sock.current!, 'player:remote-skip', { stepId });
    if (!r.ok) patch({ notice: r.error === 'unauthorized' ? 'Kumanda artık sende değil.' : r.message });
  }, []);

  const leave = useCallback(async () => {
    await call(sock.current!, 'player:leave');
    store.del(PLAYER_KEY);
    setS({ ...initial, status: 'form', connected: true });
  }, []);

  const reset = useCallback(() => setS({ ...initial, status: 'form', connected: sock.current?.connected ?? false }), []);

  return { s, join, answer, guess, finalPick, finalAnswer, remoteNext, remoteOverride, whoseAnswer, whoseSwap, remoteSkip, leave, reset };
}
