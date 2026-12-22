# Host rehberi

Yılbaşı gecesi quizmas'ı yönetmek için kısa kılavuz.

## 1. Adresler

- **Host ekranı:** https://quizmas.gokturkfulser.com/host (laptop / TV, yatay ekran)
- **Oyuncular:** https://quizmas.gokturkfulser.com (telefon)

## 2. Host şifresi

Şifre sunucuda `/opt/quizmas/secrets/host_password.txt` dosyasında. Bu bilgisayarda SSH anahtarın kurulu olduğu için Windows'ta PowerShell ya da Terminal'den tek komutla görebilirsin:

```powershell
ssh deploy@77.216.226.196 cat /opt/quizmas/secrets/host_password.txt
```

Bunu bir kez yapıp şifreyi parola yöneticine kaydetmen en pratik yol.

**Kendi şifreni belirlemek için:**

```powershell
ssh deploy@77.216.226.196
```

Sunucuya bağlanınca:

```bash
read -rs -p "Yeni host şifresi: " P && printf '%s' "$P" > /opt/quizmas/secrets/host_password.txt && unset P; echo
cd /opt/quizmas && docker compose -f compose.yaml -f compose.vps.yaml restart
exit
```

- `read -rs` şifreyi ekrana ve komut geçmişine yazmadan alır.
- Uygulama şifreyi açılışta okur, bu yüzden `restart` şart. Restart **açık odaları kapatır**: şifreyi oyundan önce değiştir.
- Şifre değişince eski host girişleri geçersiz olur, `/host`'ta yeniden giriş yaparsın.
- Giriş IP başına dakikada en fazla 5 deneme. Aşarsan 1 dakika beklemen gerekir.

## 3. Oda açma

1. `/host`'a git, şifreyle giriş yap.
2. Oda **otomatik açılmaz**: "Oda aç" butonuna bas. 4 haneli kod ve QR kod oluşur.
3. **Kategoriler** üst kategori grupları hâlinde durur. Üst kategoriye (ör. "Spor") tıklamak altındaki tüm alt kategorileri seçer ya da kaldırır; yalnız bir kısmı seçiliyse kutuda "–" görünür. Alt kategoriyi tek tek de seçebilirsin, yanında soru sayısı yazar. 15'ten az sorusu olan alt kategoriler **"yakında"** satırında görünür, seçilemez. Varsayılan: seçilebilen tüm alt kategoriler.
4. **Zorluk:** Rahat (%60 kolay / %30 orta / %10 zor), **Dengeli** (%40/40/20, varsayılan) ya da Zorlu (%20/40/40). Sorular oyun içinde kolaydan zora doğru ilerler.
5. **Soru sayısı** (10 · 15 · 20), **soru başına süre** (15 · 20 · 30 sn; zor sorulara otomatik +5 sn) ve **Altın soru** anahtarı (varsayılan açık: son soru ×3 puan).
6. Oyuncular katıldıkça listede görünür. "Başlat" en az 1 oyuncu ve en az 1 kategori ister.

**Oda kodu ne zaman değişir?**

- Aynı tarayıcıda sayfayı yenilersen, sekmeyi kapatıp açarsan ya da yeniden giriş yaparsan **aynı odaya** dönersin; kod, oyuncular ve devam eden oyun korunur. Oyun sunucuda akmaya devam eder, host ekranı kaldığı yerden gelir.
- Kod yalnızca yeni bir oda açınca değişir. Bu da ancak oda kapanmışsa olur: 3 saat hiç etkinlik olmazsa ya da sunucu yeniden başlatılırsa.
- Oda bilgisi tarayıcıda tutulur: gece boyunca **aynı bilgisayar ve aynı tarayıcıyı** kullan. Başka cihazdan girersen o cihaz yeni bir oda açar; eski odaya oradan geçilemez.
- Host girişi 12 saat geçerli. Süre dolarsa yeniden giriş yapınca aynı odaya dönersin.

## 4. Oyuncular nasıl katılır?

- **QR ile:** host ekranındaki QR'ı okutur, kod hazır gelir, yalnız takma adını yazar.
- **Elle:** telefonda **quizmas.gokturkfulser.com** adresini açar → 4 haneli **oda kodunu** girer → **takma ad** yazar (1–16 karakter) → **Katıl**.
- Aynı isim (büyük/küçük harf farkı dahil) ikinci kez alınamaz.
- Oyun başladıktan sonra da katılınabilir; geç gelen 0 puanla, o anki sorudan itibaren oynar.
- Lobide bir oyuncuyu çıkarmak için isminin yanındaki **×** → **Çıkar** (iki adımlı).

## 5. Oyun sırasında

**Kendiliğinden ilerleyenler:**

| Adım | Süre | Sonra |
|---|---|---|
| 3-2-1 geri sayım | 3 sn | Soru |
| Soru | Seçilen süre | Herkes cevaplayınca **beklemeden**, yoksa süre bitince → Doğru cevap |
| Doğru cevap (reveal) | 4,5 sn | Sıralama (son soruda doğrudan podyum) |
| Sıralama (ilk 5) | 9 sn | Sonraki sorunun geri sayımı |
| Altın soru girişi (yalnızca son sorudan önce, açıksa) | 3,2 sn | Son sorunun geri sayımı |

Bağlantısı kopmuş oyuncular beklenmez.

**Butonlar** (hepsi bekleme süresini kısaltır; basmazsan akış kendiliğinden devam eder):

- **Şıkları aç** (okuma kilidinde): şıkları ve süreyi hemen başlatır.
- **Süreyi bitir** (soru ekranında): soruyu hemen kapatır. O ana kadar verilen cevaplar sayılır, cevap vermeyenler 0 alır.
- **Devam →** (doğru cevap ekranında): sıralamaya geçer (son soruysa podyuma).
- **Sonraki soru →** (sıralama ekranında): 9 sn'yi beklemeden sonraki soruya geçer. Altın soru girişi de kendiliğinden geçer.
- **Oyunu bitir** (üst bar): "Oyun bitsin mi? Evet / Vazgeç" diye sorar. Evet dersen kalan sorular atlanır, doğrudan podyuma gidilir. Soru ortasındaysan o ana kadarki cevaplar sayılır.
- **Ses** (üst bar): geri sayım ve doğru cevap seslerini açar/kapatır.

**Okuma kilidi:** her soru önce şıksız gelir; şıklar ve süre, soru uzunluğuna göre 1,5–4 sn sonra açılır (bayrak ve emoji sorularında 2 sn). Bu sırada telefonlarda butonlar soluktur ve basılamaz. Beklemek istemezsen **Şıkları aç** kilidi hemen açar.

**Puan:** süre şıklar açıldığı anda başlar. Doğru cevap anında 1.000, süre bitiminde 650 (arası doğrusal), sonra zorluk çarpanı uygulanır: kolay ×1 (⭐), orta ×1,5 (⭐⭐), zor ×2 (⭐⭐⭐). Altın soruda zorluk çarpanı yerine sabit ×3 (orta da zor da; anında doğru = 3.000). Doğru/Yanlış sorularında bunun üstüne ×0,75. Yanlış ya da cevapsız 0. Üst üste doğrularda seri bonusu (çarpansız): 3'lüde +100, 4'lüde +200 … en fazla +500. Telefonda reveal ekranında puanın altında küçük bir döküm satırı görünür (ör. "Hız 912 × ⭐⭐ 1,5 + Seri 200").

**Beraberlik:** puanı eşit olanlardan önce daha çok doğru yapan, o da eşitse toplam cevap süresi daha kısa olan önde (cevaplanmayan soru tam süre sayılır).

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

## 8. Sorular tekrar eder mi?

- Bir oyun içinde aynı soru iki kez gelmez.
- Aynı odada oynanan turlar arasında sunucu sorulmuş soruları hatırlar ve önce **hiç sorulmamış** sorulardan seçer. Bir kategorideki sorular bitince eskilere döner.
- Bankada 252 soru var, ama şu an yalnızca 15+ sorulu 7 alt kategori seçilebiliyor: **153 soru**. Hepsi seçiliyken 20'şer soruluk yaklaşık 7 tur tekrarsız oynanır. Az kategori seçersen tekrar daha erken başlar. Yeni sorular eklendikçe "yakında" kategoriler açılır.
- Şıkların sırası her oyunda yeniden karıştırılır.
- Bu hafıza odaya bağlıdır: yeni oda açılırsa ya da sunucu yeniden başlatılırsa sıfırlanır.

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

## 10. Turlu oyun ve final

- Lobide üstte **Turlu oyun / Tek tur** seçimi var. Turlu oyunda **Tur akışı** listesinden tur ekle (+ Klasik, + Eğlenceli, + Sayı tahmini, + Final), sırala (↑ ↓), kaldır (×) ve her turun soru sayısını seç. Bir tura tıklayınca altında o turun kategorileri, sağda zorluk preseti ve altın soru anahtarı açılır (altın soru yalnızca son Klasik/Eğlenceli turun son sorusunda geçerli). Süre tüm turlar için ortaktır.
- Her tur bir giriş ekranıyla başlar (**Başla →** ile hemen geç), turun sonunda genel sıralama gelir (**Sıradaki tur →**).
- **Sayı tahmini:** oyuncular telefondaki tuş takımıyla sayıyı yazıp onaylar. Herkes onaylayınca ya da süre bitince tahminler sayı doğrusunda isimleriyle belirir, doğru cevap çizgisi düşer, en yakın(lar) puanı alır; tam isabette "TAM İSABET! ×2".
- **Final:** ilk iki kişi finale kalır. Sırası gelen finalist telefonundan kategori seçer (telefonu yoksa host ekranında kategoriye tıkla). Ekranda "🎤 İsim, cevabını SÖYLE!" çıkınca finalist cevabı yüksek sesle söyler, sonra telefonuna yazar. Yazılan cevap harf harf açılır, yeşil (doğru) ya da kırmızı (yanlış) olur. **Kabul et / Reddet** ile kararı değiştirebilirsin; yazma beklenirken **Kabul et** sözlü cevabı doğru sayar, **Reddet** o denemeyi yanlış sayar. Her yanlışta sıra rakibe geçer, harf kutuları ve ipucu harfleri açılır, puan 100 düşer. Kategori seçimi ve yazma beklenirken süre yoktur.
- Final sonunda puanlar eşitse "BERABERE!" ekranı gelir, iki finalist de 1. olur.

## Gece öncesi kontrol listesi

- [ ] Şifreyi gör ya da değiştir (2. bölüm), parola yöneticine kaydet.
- [ ] https://quizmas.gokturkfulser.com/host açılıyor, giriş yapılıyor.
- [ ] Bir telefonla deneme odasına katıl, bir soru oyna (istersen test modunda, 9. bölüm).
- [ ] Test modu **kapalı** (lobide "🧪 Test" görünmüyor).
- [ ] Oyundan önce sunucuda güncelleme ya da restart yapma (açık odalar kapanır).
- [ ] TV/laptop'ta ses açık, ekran uyku moduna girmeyecek şekilde ayarlı.
