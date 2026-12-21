# quizmas

Yılbaşı gecesi arkadaşlarla oynamak için gerçek zamanlı, Kahoot tarzı bilgi yarışması. Host büyük ekranda oda açar, oyuncular telefonlarından oda kodu ve takma adla katılır. Hesap, veritabanı yok; 5–15 kişilik tek sunucu için tasarlandı.

- **Host** (`/host`): tek şifreyle giriş, 4 haneli oda kodu + QR, kategori / soru sayısı (10·15·20) / süre (15·20·30 sn) seçimi, canlı soru ekranı, sıralama, podyum, "Tekrar oyna" ve "Lobiye dön".
- **Oyuncu** (`/`): kod + takma ad, 4 renkli/şekilli büyük buton, anında "Cevabın alındı", reveal'de doğru/yanlış + puan + sıra + seri. Sayfa yenilense ya da bağlantı kopsa aynı oyuncu olarak döner (token `localStorage`'da).
- **Puan**: doğruysa `1000 × (1 − (geçen/toplam)/2)` (anında 1000, süre sonunda 500); 3'lü seride +100, 4'lüde +200 … en fazla +500. Süreyi yalnızca sunucu ölçer; doğru cevap reveal'e kadar istemciye gönderilmez.

## Stack

Node.js 24 + TypeScript · Express 5 + Socket.IO 4 · Vite + React 19 + Tailwind CSS 4 · Vitest · Playwright (ekran görüntüsü ve performans scriptleri).

```
server/          HTTP + Socket.IO, host girişi, oda state machine (game/)
shared/          istemci-sunucu ortak tipler ve olaylar
client/          Vite kökü: pages/ (Host, Play), components/, lib/ (socket, fx, format…)
data/            categories.json + questions/<kategori>.json
scripts/         simulate, validate-questions, screenshots, perf, check-reload
tests/           vitest (birim + gerçek socket entegrasyon)
```

## Kurulum

```bash
npm install
cp .env.example .env        # HOST_PASSWORD'ü değiştir
npm run dev                 # sunucu :3000 + Vite :5173 → http://localhost:5173/host
```

Telefonla aynı ağdan denemek için Vite'ın yazdığı LAN adresini (`http://192.168.x.x:5173`) kullan ya da `PUBLIC_URL`'i ona ayarla; QR kodu bu adresi gösterir.

Production:

```bash
npm run build && npm start  # derlenmiş frontend'i backend sunar → http://localhost:3000
```

## Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `HOST_PASSWORD` | — (production'da zorunlu) | Host giriş şifresi. Geliştirmede boşsa `quizmas`. |
| `HOST_PASSWORD_FILE` | — | Şifreyi dosyadan okur (Docker/Compose secret: `/run/secrets/host_password`). `HOST_PASSWORD`'e göre önceliklidir. |
| `PORT` | `3000` | Sunucu portu. |
| `PUBLIC_URL` | isteğin adresi | QR kodu ve "telefonundan katıl" adresi, örn. `https://quizmas.alanadi.com`. Reverse proxy arkasında mutlaka ayarla. |
| `SOCKET_TRANSPORTS` | `websocket` | `websocket,polling` yaparsan websocket açılamayan ağlarda HTTP long-polling'e düşer. |

Oyun zamanlamaları (geri sayım 3 sn, cevap toleransı 400 ms, reveal 4,5 sn, sıralama 9 sn) `server/config.ts` içindeki `GAME_TIMINGS`'te. Hareketsiz oda 3 saat sonra kapanır.

## Docker

Çok aşamalı imaj (`node:24-alpine`), root olmayan `node` kullanıcısı, `HEALTHCHECK` (`/api/health`). Şifre imaja gömülmez, çalışma anında verilir.

```bash
docker build -t quizmas .
docker run -d --name quizmas -p 3000:3000 \
  -e HOST_PASSWORD='güçlü-bir-şifre' \
  -e PUBLIC_URL='https://quizmas.alanadi.com' \
  quizmas
```

Compose + secret ile (dosya `.gitignore`'da, repoya girmez):

```bash
echo -n 'güçlü-bir-şifre' > host_password.txt
PUBLIC_URL=https://quizmas.alanadi.com docker compose up -d --build
```

> **Tek replica çalıştır.** Oda ve oyun state'i süreç belleğinde tutulur; birden fazla kopya ya da yeniden başlatma açık odaları kaybettirir. `compose.yaml` bu yüzden `replicas: 1`. Konteyner salt okunur dosya sistemiyle çalışır.

## Reverse proxy (Nginx Proxy Manager)

Oyun tamamen Socket.IO üzerinden akar ve varsayılan olarak **yalnızca websocket** kullanır. Nginx Proxy Manager'da proxy host'u oluştururken:

1. **Details** sekmesinde **Websockets Support** kutusunu **açık** işaretle. Kapalıysa oyuncular bağlanamaz ve ekranda "Bağlantı koptu" bandı kalır.
2. Forward hostname/IP: konteyner, port: `3000`, scheme: `http`.
3. **SSL** sekmesinde sertifika al ve **Force SSL**'i aç (Screen Wake Lock ve bazı tarayıcı özellikleri HTTPS ister).
4. Konteynerde `PUBLIC_URL`'i proxy'deki alan adına ayarla, yoksa QR kodu iç adresi gösterir.

Uzun süren bağlantılar için gerekirse **Advanced** sekmesine:

```nginx
proxy_read_timeout 3600s;
proxy_send_timeout 3600s;
```

Websocket'e izin vermeyen bir ağ ya da proxy varsa `SOCKET_TRANSPORTS=websocket,polling` ile polling yedeğini aç.

Çıplak Nginx kullanıyorsan aynı ayarın karşılığı:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_read_timeout 3600s;
}
```

## Soru ekleme

Sorular `data/questions/<kategori>.json` dosyalarında:

```json
{
  "id": "tarih-043",
  "category": "tarih",
  "question": "İstanbul hangi yılda fethedilmiştir?",
  "options": ["1071", "1299", "1453", "1517"],
  "answerIndex": 2,
  "difficulty": "easy"
}
```

- `options` tam 4 benzersiz şık, `answerIndex` 0–3, `difficulty` `easy` · `medium` · `hard`.
- Soru en fazla 90, şık en fazla 28 karakter (telefonda okunabilsin). Zamana bağlı ("şu anki", "en son", rekor, nüfus) ve "hepsi / hiçbiri" şıkları reddedilir.
- Şık sırası oyunda sunucu tarafından karıştırılır; dosyadaki doğru-şık konumu önemli değil.

**Yeni kategori** (örneğin Yılbaşı): `data/questions/yilbasi.json` dosyasını oluştur ve `data/categories.json`'a bir satır ekle:

```json
{ "id": "yilbasi", "name": "Yılbaşı", "icon": "gift" }
```

`icon` değerleri: `globe`, `film`, `scroll`, `palette`, `atom`, `trophy`, `gift`, `star` (`client/components/CategoryIcon.tsx`).

Ardından denetle:

```bash
npm run validate:questions   # dağılım raporu + hatalar
npm test                     # bankanın kalite testi de testlerin parçası
```

Denetleyici her kategoride ≥40 soru, zorluk payı (≈ %40 kolay / %40 orta / %20 zor), benzersiz id ve kategori içi/arası birebir ya da çok benzer soru tekrarı da arar.

## Scriptler

| Komut | Ne yapar |
|---|---|
| `npm run dev` | Sunucu (tsx watch) + Vite dev server |
| `npm run build` / `npm start` | Production build ve çalıştırma |
| `npm test` | Vitest: puanlama, cevap sızıntısı, geç/çift cevap, reconnect, host yenileme, soru bankası |
| `npm run typecheck` | Sunucu + istemci tip kontrolü |
| `npm run simulate` | 8 sahte oyuncuyla uçtan uca oyun ve puan/reconnect doğrulaması |
| `npm run validate:questions` | Soru bankası denetimi |
| `npm run screenshots` | Tüm ekranların Playwright görüntüleri (`artifacts/`) |
| `npm run perf` | Yavaşlatılmış mobil CPU'da kare süreleri, CLS, dokunma gecikmesi, reduced-motion |
| `npm run check:reload` | Oyuncu sayfayı yenileyince aynı oyuncu olarak kalıyor mu |

Playwright scriptleri varsayılan olarak sistemdeki Edge'i kullanır (`PW_CHANNEL=chrome` ile değiştirilebilir).
