/** İsimden türetilen renkli harf avatarı (oyuncu ve host ekranında aynı). */
export function Avatar({ name, className = 'size-12 text-xl' }: { name: string; className?: string }) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-full font-display font-bold text-night-950 ${className}`}
      style={{ background: `linear-gradient(160deg, hsl(${hue} 80% 78%), hsl(${(hue + 40) % 360} 70% 58%))` }}
      aria-hidden
    >
      {[...name][0]?.toLocaleUpperCase('tr')}
    </span>
  );
}
