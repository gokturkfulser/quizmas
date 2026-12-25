# quizmas

> **Yılbaşında host'luk yapacaksan:** [HOST.md](HOST.md). Adresler, şifre, oda açma, butonlar, yeniden bağlanma ve soru tekrarı.

Yılbaşı gecesi arkadaşlarla oynamak için gerçek zamanlı, Kahoot tarzı bilgi yarışması. Host büyük ekranda oda açar, oyuncular telefonlarından oda kodu ve takma adla katılır. Hesap, veritabanı yok; 5–15 kişilik tek sunucu için tasarlandı.

- **Host** (`/host`): davetle hesap açma, host adı ve PIN ile hatırlanan giriş, 4 haneli oda kodu + QR, tur/kategori/süre seçimi ve kalıcı soru geçmişi.
- **Oyuncu** (`/`): kod + takma ad, 4 renkli/şekilli büyük buton, anında "Cevabın alındı", reveal'de doğru/yanlış + puan + sıra + seri. Sayfa yenilense ya da bağlantı kopsa aynı oyuncu olarak döner (token `localStorage`'da).
- **Puan**: doğru cevap `1000 × zorluk çarpanı`; D/Y ×0,75, altın soruda zorluk yerine ×3, 3'lü seriden itibaren +100 … en fazla +500. Doğru cevap sonuç ekranına kadar istemciye gönderilmez.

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
| `HOST_PASSWORD` | — (production'da zorunlu) | Host hesabı açmak için davet şifresi. Geliştirmede boşsa `quizmas`. |
| `HOST_PASSWORD_FILE` | — | Şifreyi dosyadan okur (Docker/Compose secret: `/run/secrets/host_password`). `HOST_PASSWORD`'e göre önceliklidir. |
| `PORT` | `3000` | Sunucu portu. |
| `PUBLIC_URL` | isteğin adresi | QR kodu ve "telefonundan katıl" adresi, örn. `https://quizmas.alanadi.com`. Reverse proxy arkasında mutlaka ayarla. |
| `CLIENT_IP_HEADER` | — | Gerçek istemci IP'sini taşıyan güvenilir başlık (Cloudflare arkasında `cf-connecting-ip`). Host girişi IP başına dakikada 5 denemeyle sınırlıdır (aşınca 429); bu başlık yoksa proxy arkasında herkes aynı IP görünebilir. Yalnızca proxy'nin kendisinin yazdığı bir başlığı ver. |
| `ROUND_WHOSE` · `ROUND_MAJORITY` | `soon` | Sosyal turlar (Kim Yazdı? · Çoğunluk Kazanır): `on` seçilebilir, `soon` lobide "Yakında", `off` görünmez. `TEST_MODE` açıkken `soon` turlar denenebilir. Ayrıntı: `docs/social-rounds.md`. |
| `UI_THEME` | `classic` | Arayüz teması, yalnızca görünüm: `classic` ya da `studio` (QTV yarışma stüdyosu). Bilinmeyen değer `classic`. Önizleme için tarayıcıda `?tema=studio` (geri: `?tema=sunucu`). |
| `TEST_MODE` | `false` | `true` yapınca lobide "🧪 Test" kategorisi görünür (yalnızca deneme için; bkz. HOST.md). |
| `STATS_FILE` | production: `/data/stats.jsonl` · dev: `.data/stats.jsonl` | Soru istatistikleri (JSONL). Boş değer istatistiği kapatır. |
| `SOCKET_TRANSPORTS` | `websocket` | `websocket,polling` yaparsan websocket açılamayan ağlarda HTTP long-polling'e düşer. |

Oyun zamanlamaları (geri sayım 3 sn, cevap toleransı 400 ms, doğru cevap 5 sn gösterilip sıralamaya geçilir; sıralama host'un tek "Devam"ını süresiz bekler) `server/config.ts` içindeki `GAME_TIMINGS`'te. Hareketsiz oda 3 saat sonra kapanır.

## Docker

Çok aşamalı imaj (`node:24-alpine`), root olmayan `node` kullanıcısı, `HEALTHCHECK` (`/api/health`). Şifre imaja gömülmez, çalışma anında verilir.

```bash
docker build -t quizmas .
docker run -d --name quizmas -p 3000:3000 \
  -e HOST_PASSWORD='güçlü-bir-şifre' \
  -e PUBLIC_URL='https://quizmas.alanadi.com' \
  quizmas
```

Compose + secret ile (dosya `.gitignore`'da, repoya girmez; sunucu kurulumu için aşağıdaki "Traefik + Cloudflare Tunnel" bölümüne bak):

```bash
echo -n 'güçlü-bir-şifre' > host_password.txt
PUBLIC_URL=https://quizmas.alanadi.com docker compose up -d --build
```

> **Tek replica çalıştır.** Oda ve oyun state'i süreç belleğinde tutulur; birden fazla kopya ya da yeniden başlatma açık odaları kaybettirir. `compose.yaml` bu yüzden `replicas: 1`. Konteyner salt okunur dosya sistemiyle çalışır.

## Reverse proxy + Cloudflare

Oyun tamamen Socket.IO üzerinden akar ve varsayılan olarak **yalnızca websocket** kullanır. Hangi proxy'yi kullanırsan kullan şu dördü sağlanmalı:

1. **Websocket geçişi:** `Upgrade` ve `Connection: upgrade` başlıkları uygulamaya iletilmeli (HTTP/1.1). Traefik, Caddy ve cloudflared bunu kendiliğinden yapar; Nginx'te açıkça yazılır, Nginx Proxy Manager gibi panellerde "Websockets Support" türü bir seçenek açılır.
2. **Uzun bağlantı:** proxy'nin okuma zaman aşımı oyun süresince bağlantıyı kesmemeli (Nginx varsayılanı 60 sn; Socket.IO 10 sn'de bir ping attığı için genelde yeter, yine de yükseltmek zararsız).
3. **`PUBLIC_URL`:** dışarıdan görünen adres (`https://quizmas.alanadi.com`). QR kodu ve "telefonundan katıl" adresi buradan gelir; ayarlanmazsa proxy'nin iç adresi görünebilir.
4. **Tek kopya:** state bellekte olduğu için yük dengeleyicide birden fazla hedef/replica olmamalı.

**Cloudflare:**

- Kayıt **Proxied** (turuncu bulut) olabilir; Cloudflare websocket'i destekler (**Network → WebSockets** açık olmalı, varsayılan açık).
- SSL/TLS modu **Full (strict)** önerilir. Origin'e doğrudan HTTPS bağlanılıyorsa origin'de geçerli bir sertifika (ör. Cloudflare Origin CA) gerekir. **Cloudflare Tunnel** kullanılıyorsa Cloudflare–`cloudflared` arası ayrı ve şifreli bir bağlantıdır; host'a port açmak ya da A kaydı eklemek gerekmez, tunnel'ın hostname/wildcard rotası yeterlidir.
- Bot korumaları (Super Bot Fight Mode vb.) Socket.IO isteklerini engellememeli.

Örnekler:

**Traefik** (Docker label'ları; bu repodaki `compose.vps.yaml`):

```yaml
labels:
  traefik.enable: "true"
  traefik.http.routers.quizmas.rule: Host(`quizmas.alanadi.com`)
  traefik.http.services.quizmas.loadbalancer.server.port: "3000"
```

**Nginx:**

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

**Caddy:** `quizmas.alanadi.com { reverse_proxy 127.0.0.1:3000 }` (websocket kendiliğinden geçer).

Websocket'e izin vermeyen bir ağ ya da proxy varsa `SOCKET_TRANSPORTS=websocket,polling` ile HTTP long-polling yedeğini aç.

### Traefik + Cloudflare Tunnel arkasında çalıştırma

Host'ta Traefik ve `edge` adında harici bir Docker ağı varsa (Traefik bu ağdaki konteynerleri label'larla yönlendirir):

```bash
git clone https://github.com/gokturkfulser/quizmas.git && cd quizmas
install -d -m 700 secrets && head -c 18 /dev/urandom | base64 > secrets/host_password.txt
chmod 644 secrets/host_password.txt && ln -s secrets/host_password.txt host_password.txt
docker compose -f compose.yaml -f compose.vps.yaml up -d --build
```

`compose.vps.yaml` host portunu kaldırır, konteyneri `edge` ağına bağlar ve Traefik router'ını ekler. Alan adı ve ağ adı `QUIZMAS_HOST`, `TRAEFIK_NETWORK`, `PUBLIC_URL` ile değiştirilebilir. Şifre dosyası konteynerde `node` kullanıcısının (uid 1000) okuyabilmesi için 0644'tür; dışarıdan erişimi 0700 `secrets/` klasörü kapatır.

Güncelleme: `git pull && docker compose -f compose.yaml -f compose.vps.yaml up -d --build` (açık odalar kapanır; oyun yokken yap).

## Host profili ve soru geçmişi

Hesap, scrypt ile saklanan PIN, 90 günlük oturumlar ve son gösterim tarihleri `/data/hosts.json` dosyasındadır. Docker `/data` volume'ünü koru; geliştirmede karşılığı `.data/hosts.json`. Davet şifresi rotasyonu mevcut hesabı/oturumu etkilemez. PIN sıfırlama: [HOST.md](HOST.md#2-host-hesabı-ve-davet-şifresi).

Lobide **görülmemiş / toplam** sayıları ve gerekirse en eski gösterilenlerden kaç soru tamamlanacağı görünür. Host oturumuyla başka bir odada oyuncu olarak görülen sorular da hesaba yazılır. Test soruları kaydedilmez. Botlar `host:settings { recordGame: false }` ile geçmiş ve istatistik yazımından aynı anda çıkabilir.

## Oyun mekaniği

- **Kategoriler** iki seviyeli: üst kategori (Eğlence, Spor, Coğrafya, Tarih, Bilim, Kültür, Özel) ve alt kategoriler. Host lobide üst kategoriye tıklayınca tüm alt kategorileri seçer/kaldırır (kısmi seçimde "–" ara durumu). **15'ten az sorusu olan alt kategori "yakında" görünür ve seçilemez.** Sorular seçilen alt kategoriler arasında eşit dağıtılır.
- **Zorluk çarpanı:** doğru cevap 1000 × kolayda 1, ortada 1,5, zorda 2. Seri bonusu çarpandan bağımsızdır. Süreli zor sorulara **+5 sn**.
- **Doğru/Yanlış soruları:** şans %50 olduğu için zorluk (ya da altın) çarpanından sonra **×0,75**.
- **Akış:** geri sayım, soru ve şıkların açılması, doğru cevabın gösterilmesi ve yaklaşık 5 sn sonra sıralamaya geçiş otomatiktir. Sıralamada soru/cevap şeridi kalır; host veya kumanda bir kez **Devam →** diyene kadar bekler. Tur girişleri ve final adımları ayrı onay ister. **∞** seçildiğinde Klasik/Eğlenceli/Sayı sorusu bağlı herkes yanıtlayınca veya host **Cevapları kapat** deyince kapanır.
- **Beraberlik:** eşit puanda önce doğru sayısı, sonra zor doğru sayısı öne geçer; tam eşitlikte sıra paylaşılır. Final çizgisi tam eşitse yalnızca eşit grup tek sayı sorusuyla elenir: en yakın tahmin(ler) finale girer, puan değişmez.
- **Puan dökümü:** telefonda reveal'de kazanılan puanın altında tek satır, örn. `1.000 × ⭐⭐ 1,5 + Seri 200`; altın soruda `× Altın 3`, D/Y'de `× D/Y 0,75`.
- **Adalet simülasyonu:** `npm run score:sim` dört bot profiliyle kazanma oranlarını raporlar.
- **Zorluk presetleri:** Rahat %60/30/10, **Dengeli %40/40/20**, Zorlu %20/40/40, **Orta + Zor %0/60/40** (kolay/orta/zor). Orta + Zor hiç kolay seçmez; lobi havuz yetersizliğini gösterir.
- **Zorluk eğrisi:** seçilen sorular kolaydan zora sıralanır, komşu zorluklar sınırda hafifçe karışır (ilk üçte bir kolay, son üçte bir zor ağırlıklı). Odada daha önce sorulan sorular, taze sorular bitmeden tekrar gelmez.
- **Altın soru** (lobide aç/kapat, varsayılan açık): son soru orta ya da zor bir sorudan seçilir ve zorluk çarpanı yerine sabit **×3** puan verir (orta da zor da ×3). Öncesinde kısa bir "ALTIN SORU · ×3 puan" giriş ekranı gelir.
- **İstatistik:** gösterilen her soru için `/data/stats.jsonl`'e bir satır eklenir: `{ questionId, shown, correct, avgMs, ts }` (`shown` = odadaki oyuncu, `avgMs` = cevap verenlerin ortalama süresi). Yazma hatası oyunu durdurmaz, yalnızca loglanır. `npm run stats:report -- stats.jsonl` gerçek doğru oranını etiketle yan yana koyar ve etiketi yanlış görünen soruları listeler (≥ %70 kolay · %40–70 orta · < %40 zor, en az 8 gösterim).
- **Test kategorisi** (`TEST_MODE=true`): "🧪 Test" grubu lobide ayrı görünür; gerçek kategorilerle birlikte seçilemez. Soruların metni doğru cevabı söyler ("Test sorusu 7 (zor): doğru şık "B""), puan/seri/yanlış cevap akışını bilerek denemek içindir. Test oyunları istatistiğe yazılmaz ve "daha önce soruldu" hafızasını etkilemez.

## Turlar, sayı tahmini ve final

- **Oyun biçimi** (lobi): **Turlu oyun** (varsayılan) ya da **Tek tur** (eski tek turluk oyun, ayarları aynı). Turlu oyunda host turları ekler, sıralar (↑ ↓), kaldırır ve her turun soru sayısını seçer. Varsayılan akış: **Klasik 10 → Eğlenceli 10 → Sayı tahmini 5 → Final** (havuzunda soru olmayan tur varsayılan akışa girmez, lobide "yakında" görünür). Puanlar turlar boyunca birikir.
- **Klasik** turu bilgi kategorilerini, **Eğlenceli** turu **Eğlence Turu** grubunu (Müzik, Dizi & sinema, Ünlüler, İnternet, Nostalji) kullanır. Kategori seçimi, zorluk preseti ve altın soru ayarı her turda ayrı tutulur; altın soru yalnızca **son normal turun son sorusunda** uygulanır. Üst kategorinin hangi turda kullanıldığı `categories.json`'da `"round": "fun" | "final"` ile belirlenir (yoksa klasik).
- Her turun başında tur giriş ekranı (ad, kural, soru sayısı), turun son sorusundan sonra **genel sıralama** gelir.
- **Sayı tahmini:** telefonda büyük tuş takımı (sil + onay, binlik ayırıcı canlı). Süre tur ayarından gelir (∞ seçilebilir). Tahminler süre bitince ya da herkes onaylayınca aynı anda açılır. Kazanan hepsini alır: soru puanı 1000 × zorluk çarpanı; **tam isabet** (yılda aynı yıl, miktarda ±%1 = `NUMBER_EXACT_TOLERANCE`) yapan herkes 2 katını alır ve başka kimse puan almaz; yoksa mutlak farkı en küçük olan(lar) alır. Cevap vermeyen yarışa katılmaz. Seri ne bozulur ne artar.
- **Final:** sıralama ve gerekirse tek sayı elemesi sonunda ilk iki kişi finale kalır, puanlar taşınır. 10 kategorilik tahtadan finalistler sırayla birer kategori seçer (ilkini lider), 4 tur oynanır; her kategoriden 1 soru. Her soruda en fazla 4 deneme: 1) seçen, ipucu yok · 2) rakip, harf kutuları · 3) seçen, +1 harf · 4) rakip, +1 harf (ilk harf en son açılır). Puan `FINAL_BASE − deneme × FINAL_STEP` (1000 / 900 / 800 / 700; `server/config.ts`). Finalist cevabı önce söyler, sonra telefonuna yazar; kontrol büyük/küçük harf, Türkçe/İngilizce karakter (ı/i, ş/s, ğ/g, ü/u, ö/o, ç/c), baştaki/sondaki boşluk ve noktalamayı yok sayar, `aliases` dışında tolerans yoktur. Host her denemede **Kabul et / Reddet** ile kararı değiştirebilir (yazmadan sözlü cevap da kabul edilebilir). Eşitlikte "BERABERE!" ekranı, iki finalist de 1. olur. Seyirciler telefonda tahtayı, ipuçlarını ve sıradakini izler.
- **Göç:** eski Özel alt kategorileri `scripts/migrate-rounds.ts` ile taşınır (`Emojiyle tahmin → Emojiyle film/dizi`, `2000'ler nostaljisi → 2000'ler çocukluğu`; id'ler korunur). İdempotent; `npm run migrate:rounds -- --dry-run` yalnızca yapılacakları yazar.

## Soru ekleme

Sorular `data/questions/<alt-kategori>.json` dosyalarında. Şema:

```json
{
  "id": "baskentler-021",
  "category": "baskentler",
  "type": "mcq",
  "question": "Hangi ülkenin başkenti Ottava'dır?",
  "options": ["Kanada", "Avustralya", "Yeni Zelanda", "İrlanda"],
  "answerIndex": 0,
  "difficulty": "medium",
  "explanation": "İsteğe bağlı: host reveal ekranında doğru cevabın altında tek satır.",
  "source": "İsteğe bağlı: kaynak notu (oyunda gösterilmez)."
}
```

| `type` | Şıklar | Ek alan | Ekranda |
|---|---|---|---|
| `mcq` | 4 | — | 4 renkli/şekilli buton |
| `tf` | 2: tam olarak `["Doğru", "Yanlış"]` | — | 2 büyük buton (karıştırılmaz) |
| `flag` | 4 | `flag`: ISO 3166-1 alpha-2, küçük harf (`"jp"`) | Bayrak host'ta büyük, telefonda soru alanında |
| `emoji` | 4 | `emoji`: emoji dizisi (`"🚢🧊💔"`) | Emojiler büyük punto, sistem emoji fontu |
| `image` | 4 | `image`: `data/images/` altındaki dosya (`"unluler/x.jpg"`), opsiyonel `imageFocus` (`"50% 20%"`, `"top"`) | Fotoğraf host'ta büyük, telefonda soru alanında; `object-fit: cover`, `imageFocus` = `object-position` |
| `lyric` | 4 | `lyric`: en fazla 2 satır (`\n`), satır başına ≤ 60 karakter | Büyük, italik, tırnak içinde |
| `number` | yok | `answer` (sayı ≥ 0), `kind`: `year` \| `quantity`, opsiyonel `unit` (`"metre"`) | Sayı tahmini turunda tuş takımı |
| `final` | yok | `answer` (metin ≤ 40), opsiyonel `aliases` | Yalnızca final kategorilerinde |

- `category` alt kategori id'si; `answerIndex` şık sayısına göre 0–3 ya da 0–1; `difficulty` `easy` · `medium` · `hard`.
- Soru en fazla 90, şık en fazla 28, açıklama en fazla 110 karakter (tek satır). Zamana bağlı ("şu anki", "en son", rekor, nüfus) ve "hepsi / hiçbiri" ifadeleri reddedilir.
- 4 şıklı sorularda şık sırası oyunda sunucu tarafından karıştırılır; dosyadaki doğru-şık konumu önemli değil.
- Fotoğraflar self-host: build sırasında (`sharp`) ~800 px genişliğe küçültülüp webp'ye çevrilir (hedef ≤ 120 KB, gerekirse kalite düşürülür) ve `dist/client/images/<içerik-hash>.webp` olarak yazılır. Adres dosya adını içermez (cevap sızmaz). İstemci fotoğrafı geri sayımda önden yükler.
- Bayraklar [flag-icons](https://github.com/lipis/flag-icons) (MIT) SVG'lerinden gelir, self-host edilir: build sırasında yalnızca soru bankasında geçen bayraklar `dist/client/flags/` altına kopyalanır, istemci bayrağı geri sayımda önden yükler.

**Yeni alt kategori:** `data/questions/<id>.json` dosyasını oluştur ve `data/categories.json`'a bir satır ekle:

```json
{ "id": "yilbasi", "name": "Yılbaşı özel", "icon": "gift", "parent": "ozel" }
```

Üst kategori aynı biçimde, `parent: null` ile tanımlanır. `icon` değerleri: `globe`, `film`, `tv`, `music`, `gamepad`, `flag`, `scroll`, `palette`, `atom`, `trophy`, `gift`, `star`, `flask` (`client/components/CategoryIcon.tsx`). Dosyası olmayan ya da 15'ten az sorulu alt kategori lobide "yakında" görünür.

Ardından denetle:

```bash
npm run validate:questions   # ağaç + alt kategori sayıları, zorluk ve tip dağılımı, hatalar
npm test                     # bankanın kalite testi de testlerin parçası
```

Denetleyici tipe göre şık sayısını, `tf` şıklarını, bayrak kodunun geçerliliğini ve SVG dosyasının varlığını, emoji alanını, benzersiz id'yi, tüm bankada birebir ya da çok benzer soru tekrarını ve üst kategori başına zorluk payını (≈ %40 / %40 / %20) denetler.

## Scriptler

| Komut | Ne yapar |
|---|---|
| `npm run dev` | Sunucu (tsx watch) + Vite dev server |
| `npm run build` / `npm start` | Production build ve çalıştırma |
| `npm test` | Vitest: puanlama, cevap sızıntısı, geç/çift cevap, reconnect, host yenileme, soru bankası |
| `npm run typecheck` | Sunucu + istemci tip kontrolü |
| `npm run simulate` | 8 sahte oyuncuyla, yalnızca test kategorileriyle 4 turlu uçtan uca oyun (Klasik → Eğlenceli → Sayı tahmini → Final): şıklı puan + seri, sayı tahmini puanı, altın soru yeri, final seçim/deneme sırası, deneme puanı, host override, cevap sızıntısı, reconnect |
| `npm run simulate:single` | Eski tek turluk akışın simülasyonu (`SIM_QUESTIONS=20` ile dört tip de gelir) |
| `npm run migrate:rounds [-- --dry-run]` | Özel → Eğlence Turu soru göçü (idempotent) |
| `npx tsx scripts/screenshots-host-feedback.ts` | Hesap ve yeni akış ekranları (`artifacts/host-feedback`); önce `npm run build:client` |
| `npm run screenshots:rounds` | Turlu oyun ekran görüntüleri (`artifacts/screens-rounds`), yalnızca test kategorileriyle |
| `npm run validate:questions` | Soru bankası denetimi |
| `npm run screenshots` | Playwright ekran görüntüleri (`artifacts/`), yalnızca test kategorisinin sorularıyla |
| `npm run perf` | Yavaşlatılmış mobil CPU'da kare süreleri, CLS, dokunma gecikmesi, reduced-motion |
| `npm run check:reload` | Oyuncu sayfayı yenileyince aynı oyuncu olarak kalıyor mu |
| `npm run stats:report -- <dosya>` | Soru bazında gerçek doğru oranı ve etiketi yanlış görünen sorular |

Playwright scriptleri varsayılan olarak sistemdeki Edge'i kullanır (`PW_CHANNEL=chrome` ile değiştirilebilir).
