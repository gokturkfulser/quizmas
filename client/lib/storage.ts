// localStorage erişimi: gizli sekme / kota hatalarında sessizce düşer.
export const store = {
  get<T>(key: string): T | null {
    try {
      const v = localStorage.getItem(key);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* yok say */
    }
  },
  del(key: string) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* yok say */
    }
  },
};

export interface PlayerSession {
  code: string;
  token: string;
  nickname: string;
}

export const PLAYER_KEY = 'quizmas.player';
export const HOST_ROOM_KEY = 'quizmas.hostRoom';
export const MUTE_KEY = 'quizmas.muted';
export const LAST_NICK_KEY = 'quizmas.nickname';
