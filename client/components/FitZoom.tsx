import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** İçerik kutuya sığmazsa orantılı küçültür (CSS zoom); hiçbir isim kesilmez, kaydırma yok. */
export function FitZoom({ children, className = '', deps }: { children: ReactNode; className?: string; deps: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    const fit = () => {
      i.style.zoom = '1';
      const z = Math.max(0.3, Math.min(1, (o.clientHeight - 2) / Math.max(1, i.scrollHeight)));
      i.style.zoom = String(z);
      setZoom(z);
    };
    fit();
    const ro = new ResizeObserver(() => requestAnimationFrame(fit));
    ro.observe(o);
    ro.observe(i);
    const t = setTimeout(fit, 700);
    const t2 = setTimeout(fit, 1500);
    return () => {
      ro.disconnect();
      clearTimeout(t);
      clearTimeout(t2);
    };
  }, [deps]);
  return (
    <div ref={outer} className={className}>
      <div ref={inner} style={{ zoom }} data-fit-zoom={zoom.toFixed(2)}>
        {children}
      </div>
    </div>
  );
}
