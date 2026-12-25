import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Headline } from '../../shared/quips';

/** Şablonu yazar: {isim} hardal renkte, {n} Türkçe sayı biçiminde. İsim yalın (ek yok). */
export function HeadlineText({ h, nameClass = 'text-gold-300' }: { h: Headline; nameClass?: string }) {
  const parts = h.tpl.split(/(\{isim\}|\{n\})/);
  return (
    <>
      {parts.map((p, i) =>
        p === '{isim}' ? (
          <span key={i} className={nameClass} data-headline-name>
            {h.name}
          </span>
        ) : p === '{n}' ? (
          <span key={i}>{(h.n ?? 0).toLocaleString('tr-TR')}</span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

/**
 * Sıralama başlığı: yorum varsa yeri boş durur, satırlar yerine oturunca ({delayMs}) yorum gelir; yorum yoksa baştan "Sıralama".
 * Tek satır; sığmazsa yazı küçülür (en küçük minPx).
 */
export function AnnouncerTitle({ h, fallback, delayMs = 1500, maxPx = 64, minPx = 34 }: { h?: Headline; fallback: string; delayMs?: number; maxPx?: number; minPx?: number }) {
  const [on, setOn] = useState(!h || delayMs <= 0);
  const box = useRef<HTMLHeadingElement>(null);
  const [px, setPx] = useState(maxPx);
  useEffect(() => {
    if (!h) return;
    setOn(false);
    const t = setTimeout(() => setOn(true), delayMs);
    return () => clearTimeout(t);
  }, [h?.tpl, h?.name, h?.n, delayMs]);
  const showH = !!h && on;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let size = maxPx;
    el.style.fontSize = `${size}px`;
    while (size > minPx && el.scrollWidth > el.clientWidth + 1) {
      size -= 2;
      el.style.fontSize = `${size}px`;
    }
    setPx(size);
  }, [showH, h?.tpl, h?.name, maxPx, minPx]);
  return (
    <h1
      ref={box}
      className="max-w-full font-display leading-[1.2] font-bold tracking-tight whitespace-nowrap"
      // sabit yükseklik: yazı küçülse ya da yorum gelse de altındaki liste yer değiştirmez
      style={{ fontSize: `${px}px`, height: `${Math.round(maxPx * 1.2)}px`, lineHeight: `${Math.round(maxPx * 1.2)}px` }}
      data-headline={showH ? '' : undefined}
    >
      {showH ? (
        <span key={h!.tpl + h!.name} className="anim-rise inline-block">
          <HeadlineText h={h!} />
        </span>
      ) : h ? (
        // yorum gelecek: yer boş durur (aynı yükseklik), satırlar oturunca yorum gelir
        <span className="invisible" aria-hidden>
          {fallback}
        </span>
      ) : (
        fallback
      )}
    </h1>
  );
}
