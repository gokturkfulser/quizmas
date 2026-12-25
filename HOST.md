# Host rehberi

Yılbaşı gecesi quizmas'ı yönetmek için kısa kılavuz.

## 1. Adresler

- **Host ekranı:** https://quizmas.gokturkfulser.com/host (laptop / TV, yatay ekran)
- **Oyuncular:** https://quizmas.gokturkfulser.com (telefon)

## 2. Host hesabı ve davet şifresi

- İlk seferde `/host` → **Host hesabı oluştur**: davet şifresi, host adı, 4–6 rakamlı PIN ve PIN tekrar. Davet şifresi tek başına odayı açmaz. Ad benzersizdir (`Göktürk`, `gokturk` ve `GÖK TÜRK` aynı hesaptır); tekrarlı ve ardışık PIN'ler kabul edilmez.
- Sonraki cihazda `/host` → **Giriş yap**: host adı ve PIN. Giriş 90 gün hatırlanır. Lobide **Çıkış yap** ya da eski PIN'le **PIN değiştir** kullanılabilir. PIN değişimi bu cihaz dışında hesabın oturumlarını kapatır.
- Hesaplar, oturumlar ve geçmiş kalıcı `/data/hosts.json` dosyasındadır (geliştirmede `.data/hosts.json`). `/data` volume'ünü koru. Ayrı host hesapları farklı odalar açabilir.
- Davet şifresi mevcut `HOST_PASSWORD_FILE` secret'ıdır (ör. `secrets/host_password.txt`); dosyayı güvenli kanaldan güncelle, yeni dosyayı okumak için konteyneri yeniden oluştur. Davet değişikliği hesapları ve girişleri etkilemez; yeniden oluşturma açık **oyun odalarını** kapatır. Oyunda yapma.
- Hesap açma ve giriş işlemlerinde IP ve host adı başına dakikada en fazla 5 deneme yapılabilir.

**PIN unutulduysa:** kullanıcı `PIN’imi unuttum` üzerinden Göktürk'e yazar. Operatör, oyun yokken uygulamayı durdurup aynı Compose servisi/volume ile sıfırlar. Mevcut Compose ek dosyalarını da normalde kullandığın gibi ekle:

```bash
docker compose stop quizmas
read -rs -p 'Yeni PIN: ' QM_PIN; printf '\n'
printf '%s\n' "$QM_PIN" | docker compose run --rm -T quizmas node dist/node/server/admin/reset-pin.js 'Host adı'
unset QM_PIN
docker compose start quizmas
```

Yeni PIN komut argümanı değildir ve terminale yazılmaz. Sıfırlama bu hesabın tüm oturumlarını kapatır, geçmişi silmez. Sunucu açıkken çalıştırma.

## 3. Oda açma

1. `/host`'a git, hesap oluştur ya da host adı ve PIN ile giriş yap.
2. Lobi açılır; 4 haneli oda kodu ve QR kod oluşur.
3. **Kategoriler** üst kategori grupları hâlinde durur. Üst kategoriye (ör. "Spor") tıklamak altındaki tüm alt kategorileri seçer ya da kaldırır; yalnız bir kısmı seçiliyse kutuda "–" görünür. Alt kategoriyi tek tek de seçebilirsin, yanında görülmemiş / toplam soru sayısı yazar. 15'ten az sorusu olan alt kategoriler **"yakında"** satırında görünür, seçilemez. Varsayılan: seçilebilen tüm alt kategoriler.
4. **Zorluk:** Rahat (%60 kolay / %30 orta / %10 zor), **Dengeli** (%40/40/20, varsayılan) Zorlu (%20/40/40) ya da **Orta + Zor** (%0/60/40). Son preset kolay soru almaz; havuz yetmezse lobide mevcut sayı yazılır. Sorular oyun içinde kolaydan zora doğru ilerler.
5. **Soru sayısı** (10 · 15 · 20), **soru başına süre** (15 · 20 · 30 sn veya ∞; süreli zor sorulara +5 sn) ve **Altın soru** anahtarı (varsayılan açık: son soru ×3 puan).
6. Oyuncular katıldıkça listede görünür. "Başlat" en az 1 oyuncu ve en az 1 kategori ister.

**Oda kodu ne zaman değişir?**

- Aynı tarayıcıda sayfayı yenilersen, sekmeyi kapatıp açarsan ve oturumun açıksa **aynı odaya** dönersin; kod, oyuncular ve devam eden oyun korunur. Oyun sunucuda akmaya devam eder, host ekranı kaldığı yerden gelir.
- Kod yalnızca yeni bir oda açınca değişir. Bu da ancak oda kapanmışsa olur: sıralama dışında 3 saat hiç etkinlik olmazsa ya da sunucu yeniden başlatılırsa.
- Oda bilgisi tarayıcıda tutulur: gece boyunca **aynı bilgisayar ve aynı tarayıcıyı** kullan. Başka cihazdan girersen o cihaz yeni bir oda açar; eski odaya oradan geçilemez.
- Başka cihazda aynı PIN ile giriş, geçmişini geri getirir; oda bağlantısı cihazda saklanır.

## 4. Oyuncular nasıl katılır?

- **QR ile:** host ekranındaki QR'ı okutur, kod hazır gelir, yalnız takma adını yazar.
- **Elle:** telefonda **quizmas.gokturkfulser.com** adresini açar → 4 haneli **oda kodunu** girer → **takma ad** yazar (1–16 karakter) → **Katıl**.
- Aynı isim (büyük/küçük harf farkı dahil) ikinci kez alınamaz.
- Oyun başladıktan sonra da katılınabilir; geç gelen 0 puanla, o anki sorudan itibaren oynar.
- Lobide bir oyuncuyu çıkarmak için isminin yanındaki **×** → **Çıkar** (iki adımlı).

## 5. Oyun sırasında

Geri sayım bitince soru ve şıklar birlikte açılır. Süre dolunca veya bağlı oyuncuların tamamı yanıtlayınca doğru cevap gösterilir; yaklaşık 5 saniye sonra sıralama kendiliğinden açılır ve orada bekler. Üst şeritte soru ve doğru cevap kalır. Tek **Devam →** yeni sorunun geri sayımını başlatır. Tur girişleri ve final adımları ayrı onay ister. **Boşluk** veya **Sağ ok**, **Devam** görünen ekranda aynı işi yapar.

- **∞ (süresiz):** Klasik, Eğlenceli ve Sayı tahmini turlarında soru çubuğu yoktur. Bağlı herkes yanıtlayınca veya host **Cevapları kapat** deyince sonuç açılır. Bağlantısı kopuk oyuncular beklenmez.
- **Oyunu bitir** üst barda onay ister. Onaylarsan kalan sorular atlanır ve podyum açılır.
- **Ses** üst bardan açılıp kapatılabilir.

**Telefonu kumanda yapma:** Lobide oyuncu adına tıkla ve **Kumandayı ver** de. Oyun sırasında üst bardaki kumanda menüsüyle de verebilir, başka bir oyuncuya aktarabilir veya geri alabilirsin. Yetki aynı anda bir oyuncudadır ve yeniden bağlanınca korunur. Kumanda sahibi oynamaya devam eder; telefonunun altındaki çubuktan **Devam →** komutunu verebilir. Finalde kumanda sahibi finalistse **Kabul et / Reddet** yalnızca TV'deki host ekranında çalışır.

**Puan:** doğru cevap 1.000 × zorluk (kolay ×1, orta ×1,5, zor ×2). Altın soru zorluk yerine ×3, Doğru/Yanlış bunun üstüne ×0,75. Yanlış veya cevapsız = 0. Seri bonusu üçüncü doğrudan başlayarak +100, +200 … en fazla +500; çarpan uygulanmaz.

**Beraberlik:** puanı eşit olanlar önce doğru sayısı, sonra zor doğru sayısı ile sıralanır. Üç ölçüt de aynıysa sıra paylaşılır. Final çizgisini kesen eşitlikte yalnızca eşit gruba tek sayı sorusu gelir; doğru sayıya en yakın olanlar, puanları değişmeden boş finalist yerlerini alır. Aynı uzaklıkta ya da tahmin gelmezse odaya katılma sırası kullanılır.

**Soru tipleri:** klasik 4 şıklı, Doğru/Yanlış (2 büyük buton), bayrak (bayrak büyük gösterilir) ve emoji (emojilerle anlatılan şeyi bul). Host reveal ekranında bazı soruların altında tek satırlık açıklama çıkar.

## 6. Oyun bitince

- **Tekrar oyna:** aynı ayarlarla (kategori, soru sayısı, süre) **hemen** yeni oyun başlar.
- **Lobiye dön:** lobiye dönersin; kategori ve ayarları değiştirip "Başlat"a basarsın.

İkisinde de puanlar sıfırlanır, oda kodu aynı kalır ve bağlı oyuncular **yeniden katılmaz**, olduğu yerde bekler. O an bağlantısı kopuk olan oyuncular listeden düşer; tekrar oynamak için adres + kodla yeniden katılırlar (isimleri boşa çıkmıştır).

## 7. Oyuncu düşerse ya da sayfayı yenilerse

- Aynı telefon ve aynı tarayıcıdan geri dönünce **otomatik olarak aynı oyuncu** olur. Puanı, serisi ve o soruya verdiği cevap korunur. Ayrıca bir şey yapması gerekmez, sayfayı açması yeter.
- Bağlantısı koptuğu sürece oyun onu beklemez. Kaçırdığı sorulardan 0 puan alır ve serisi sıfırlanır.
- Gizli sekmede oynayan biri sekmeyi kapatırsa oturumu kaybolur; yeni bir isimle yeniden katılması gerekir.
- Oyun bitip "Tekrar oyna / Lobiye dön" basıldığında bağlı değilse listeden düşer (bkz. 6).

## 8. Soru geçmişi

- **Çıkmışları hariç tut** varsayılandır: önce seçili kategorilerdeki görülmemiş sorular kullanılır. Bir kategori yetmezse diğer seçili kategorilerden, hepsi yetmezse en eski gösterilenlerden tamamlanır; lobi kaç sorunun kullanılabilir olduğunu gösterir.
- **Hepsi dahil** geçmiş filtresini kapatır. **Geçmişi sıfırla** iki adımlı onayla yalnız kendi hesabının geçmişini siler.
- Gösterim, soru kimliği ve son görülme tarihiyle hesaba yazılır. Aynı tarayıcıda host oturumun açıkken başka bir odada oyuncu olarak gördüklerin de hesaba yazılır. Geçmiş yeni cihazda, yeni odada ve sunucu yeniden başlatıldığında kalır; test soruları kaydedilmez.
- Otomasyon için oda ayarında `recordGame: false` gönderildiğinde ne geçmiş ne istatistik yazılır.

## 9. Test modu (deneme için)

"🧪 Test" kategorisi her tipten (4 şıklı, Doğru/Yanlış, bayrak, emoji) ve her zorluktan 25 anlamsız soru içerir. Soru metni doğru cevabı söyler (ör. *Test sorusu 7 (zor): doğru şık "B"*), böylece puanı, seriyi, yanlış cevap akışını ve altın soruyu bilerek deneyebilirsin. Test oyunları istatistiğe yazılmaz ve "daha önce soruldu" hafızasını etkilemez. Lobide gerçek kategorilerle birlikte seçilemez: Test'i seçince diğerleri kalkar, gerçek bir kategori seçince Test kalkar.

Varsayılan olarak **kapalıdır**. VPS'te açıp kapatmak için:

```powershell
ssh deploy@77.216.226.196
```

```bash
cd /opt/quizmas
# Aç
TEST_MODE=true docker compose -f compose.yaml -f compose.vps.yaml up -d
# Kapat (varsayılan)
docker compose -f compose.yaml -f compose.vps.yaml up -d
# Kontrol: "true" ya da "false"
docker compose -f compose.yaml -f compose.vps.yaml exec quizmas printenv TEST_MODE
```

- İkisi de konteyneri yeniden oluşturur: **açık odalar kapanır**, oyun yokken yap. Host sayfasını yenileyip yeni oda aç.
- Sonraki her güncellemede (`git pull && … up -d --build`) `TEST_MODE` yazmazsan test modu kendiliğinden kapanır.

## 9b. Arayüz teması (classic / studio)

Tema yalnızca görünümü değiştirir; oyun akışı, puanlar ve odalar aynıdır.

- **Önizleme (sunucuya dokunmadan):** adresin sonuna `?tema=studio` ekle (ör. `https://quizmas.gokturkfulser.com/host?tema=studio`). Seçim o tarayıcıda saklanır; telefonlarda da ayrı ayrı açılır. Sunucunun temasına dönmek için `?tema=sunucu`.
- **Herkes için değiştir:**

```bash
cd /opt/quizmas
UI_THEME=studio TEST_MODE=true docker compose -f compose.yaml -f compose.vps.yaml up -d
# eskiye dön
UI_THEME=classic TEST_MODE=true docker compose -f compose.yaml -f compose.vps.yaml up -d
docker compose -f compose.yaml -f compose.vps.yaml exec quizmas printenv UI_THEME
```

- Konteyner yeniden oluşur: açık odalar kapanır, oyun yokken yap. `UI_THEME` yazılmazsa `classic` olur.

## 10. Turlu oyun ve final

- Lobide üstte **Turlu oyun / Tek tur** seçimi var. Turlu oyunda **Tur akışı** listesinden tur ekle (+ Klasik, + Eğlenceli, + Sayı tahmini, + Final), sırala (↑ ↓), kaldır (×) ve her turun soru sayısını seç. Bir tura tıklayınca altında o turun kategorileri, sağda zorluk preseti ve altın soru anahtarı açılır (altın soru yalnızca son Klasik/Eğlenceli turun son sorusunda geçerli). Her Klasik, Eğlenceli ve Sayı tahmini turunda süre ayrı seçilebilir.
- Her tur bir giriş ekranıyla başlar; **Devam →** ile geç. Tur sonu genel sıralamadan da **Devam →** ile ilerlenir.
- **Sayı tahmini:** oyuncular telefondaki tuş takımıyla sayıyı yazıp onaylar. Herkes onaylayınca ya da süre bitince tahminler sayı doğrusunda isimleriyle belirir, doğru cevap çizgisi düşer, en yakın(lar) puanı alır; tam isabette "TAM İSABET! ×2".
- **Final:** ilk iki kişi finale kalır. Sırası gelen finalist telefonundan kategori seçer (telefonu yoksa host ekranında kategoriye tıkla). Ekranda "🎤 İsim, cevabını SÖYLE!" çıkınca finalist cevabı yüksek sesle söyler, sonra telefonuna yazar. Yazılan cevap harf harf açılır, yeşil (doğru) ya da kırmızı (yanlış) olur. **Kabul et / Reddet** ile kararı değiştirebilirsin; yazma beklenirken **Kabul et** sözlü cevabı doğru sayar, **Reddet** o denemeyi yanlış sayar. Her yanlışta sıra rakibe geçer, harf kutuları ve ipucu harfleri açılır, puan 100 düşer. Kategori seçimi ve yazma beklenirken süre yoktur.
- Final sonunda sıralama ölçütleri eşitse "BERABERE!" ekranı gelir, iki finalist de 1. olur.

## Gece öncesi kontrol listesi

- [ ] Host hesabını oluştur; PIN’i parola yöneticine kaydet.
- [ ] https://quizmas.gokturkfulser.com/host açılıyor, giriş yapılıyor.
- [ ] Bir telefonla deneme odasına katıl, bir soru oyna (istersen test modunda, 9. bölüm).
- [ ] Test modu **kapalı** (lobide "🧪 Test" görünmüyor).
- [ ] Oyundan önce sunucuda güncelleme ya da restart yapma (açık odalar kapanır).
- [ ] TV/laptop'ta ses açık, ekran uyku moduna girmeyecek şekilde ayarlı.
