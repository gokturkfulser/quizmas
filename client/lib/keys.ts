// Bilgisayardan oynayan için klavye: kısayollar dokunmayla aynı işlevi çağırır.
// Kurallar: basılı tutma (e.repeat) tekrar göndermez; yazı alanındayken kısayollar çalışmaz.
import { useEffect, useRef, useState, type RefObject } from 'react';

/** Odak bir yazı alanında mı (input, textarea, contenteditable)? */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const t = (el as HTMLInputElement).type;
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'range'].includes(t);
  }
  return false;
}

/**
 * Pencere düzeyinde kısayol. handler true dönerse tuş "kullanıldı" sayılır (preventDefault).
 * Basılı tutma ve yazı alanı yok sayılır; Ctrl/Alt/Meta kombinasyonları tarayıcıya kalır.
 */
export function useKeys(handler: (e: KeyboardEvent) => boolean | void, enabled = true): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled) return;
    const on = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      if (isTyping(e.target)) return;
      if (ref.current(e) === true) e.preventDefault();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [enabled]);
}

/** Türkçe klavyede de doğru harf: "ı"→"i" değil; yalnız küçük harfe indirir. */
export const keyOf = (e: KeyboardEvent): string => e.key.toLocaleLowerCase('tr');

/** Şık kısayolu: a/b/c/d ve 1/2/3/4 (6 şıka kadar e/f ve 5/6). */
export function choiceFromKey(e: KeyboardEvent, count: number): number | null {
  const k = keyOf(e);
  const letters = ['a', 'b', 'c', 'd', 'e', 'f'];
  let i = letters.indexOf(k);
  if (i < 0 && /^[1-9]$/.test(k)) i = Number(k) - 1;
  if (i < 0 && /^Digit[1-9]$/.test(e.code)) i = Number(e.code.slice(5)) - 1;
  return i >= 0 && i < count ? i : null;
}

/** Fareli (ince işaretçili, hover destekli) cihaz: tuş ipucu yalnız burada görünür. */
export function useFinePointer(): boolean {
  const q = '(hover: hover) and (pointer: fine)';
  const [fine, setFine] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setFine(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return fine;
}

/**
 * Ok tuşlarıyla bir kapsayıcıdaki etkin butonlar arasında gezinme; Enter odaklı butona basar.
 * Odak kapsayıcıda değilse ilk ok tuşu ilk butona odaklanır. Basılı tutulan Enter tekrar basmaz.
 */
export function useArrowNav(container: RefObject<HTMLElement | null>, enabled = true, columns?: number): void {
  useKeys((e) => {
    const root = container.current;
    if (!root) return;
    const items = [...root.querySelectorAll<HTMLButtonElement>('button:not([disabled]),[role="button"]:not([aria-disabled="true"])')].filter((b) => b.offsetParent !== null);
    if (!items.length) return;
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    const cols = columns ?? gridColumns(items);
    const move = (d: number) => {
      const next = cur < 0 ? 0 : Math.max(0, Math.min(items.length - 1, cur + d));
      items[next]!.focus();
      return true;
    };
    switch (e.key) {
      case 'ArrowRight': return move(1);
      case 'ArrowLeft': return move(-1);
      case 'ArrowDown': return move(cols);
      case 'ArrowUp': return move(-cols);
      case 'Enter':
        if (cur >= 0) {
          items[cur]!.click();
          return true;
        }
        return;
    }
  }, enabled);
}

/** Aynı satırdaki (aynı üst kenar) buton sayısı = sütun sayısı. */
function gridColumns(items: HTMLElement[]): number {
  const top = items[0]!.getBoundingClientRect().top;
  const n = items.filter((b) => Math.abs(b.getBoundingClientRect().top - top) < 4).length;
  return Math.max(1, n);
}

/** Küçük tuş ipucu (yalnız fareli cihazda). */
export function keyHintClass(): string {
  return 'kbd-hint mt-2 text-center text-xs font-semibold text-ink-400';
}
