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
