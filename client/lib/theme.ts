// Arayüz teması: sunucu UI_THEME'i <html data-theme> olarak yazar.
// Önizleme: ?tema=studio | classic bu tarayıcıda saklanır, ?tema=sunucu sunucunun temasına döner.
export type Theme = 'classic' | 'studio';
const KEY = 'quizmas.theme';
const THEMES: readonly Theme[] = ['classic', 'studio'];

function pick(): Theme {
  const root = document.documentElement;
  const server = (THEMES as readonly string[]).includes(root.dataset.theme ?? '') ? (root.dataset.theme as Theme) : 'classic';
  try {
    const q = new URLSearchParams(location.search).get('tema');
    if (q === 'sunucu') localStorage.removeItem(KEY);
    else if (q && (THEMES as readonly string[]).includes(q)) localStorage.setItem(KEY, q);
    const saved = localStorage.getItem(KEY);
    if (saved && (THEMES as readonly string[]).includes(saved)) return saved as Theme;
  } catch {
    // localStorage kapalı (gizli sekme): sunucu teması
  }
  return server;
}

export const theme: Theme = pick();
export const studio = theme === 'studio';
document.documentElement.dataset.theme = theme;

// Stüdyo paleti (renkler theme-studio.css'teki tek blokta). Önizleme: ?palet=petrol | krem | bordo (bu tarayıcıda saklanır).
export type Palette = 'petrol' | 'krem' | 'bordo';
const PKEY = 'quizmas.palette';
const PALETTES: readonly Palette[] = ['petrol', 'krem', 'bordo'];
function pickPalette(): Palette {
  try {
    const q = new URLSearchParams(location.search).get('palet');
    if (q && (PALETTES as readonly string[]).includes(q)) localStorage.setItem(PKEY, q);
    const saved = localStorage.getItem(PKEY);
    if (saved && (PALETTES as readonly string[]).includes(saved)) return saved as Palette;
  } catch {
    // localStorage kapalı: varsayılan
  }
  return 'petrol';
}
export const palette: Palette = pickPalette();
document.documentElement.dataset.palette = palette;
