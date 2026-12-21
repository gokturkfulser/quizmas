import { useEffect } from 'react';

/** Oyuncu ekranı uyanık kalsın. Desteklenmiyorsa ya da reddedilirse sessizce geçer. */
export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (document.visibilityState !== 'visible' || sentinel) return;
      try {
        const s = await navigator.wakeLock.request('screen');
        if (cancelled) void s.release();
        else {
          sentinel = s;
          s.addEventListener('release', () => {
            if (sentinel === s) sentinel = null;
          });
        }
      } catch {
        /* desteklenmiyor / izin yok: yok say */
      }
    };
    // Sekmeye geri dönünce kilit tarayıcı tarafından bırakılmış olur, yeniden al
    const onVis = () => void acquire();
    document.addEventListener('visibilitychange', onVis);
    void acquire();
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void sentinel?.release().catch(() => {});
      sentinel = null;
    };
  }, [enabled]);
}
