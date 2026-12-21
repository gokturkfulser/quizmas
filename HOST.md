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
3. Kategorileri seç (varsayılan: hepsi), soru sayısını (10 · 15 · 20) ve soru başına süreyi (15 · 20 · 30 sn) ayarla.
4. Oyuncular katıldıkça listede görünür. "Başlat" en az 1 oyuncu ve en az 1 kategori ister.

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

Bağlantısı kopmuş oyuncular beklenmez.

**Butonlar** (hepsi bekleme süresini kısaltır; basmazsan akış kendiliğinden devam eder):

- **Süreyi bitir** (soru ekranında): soruyu hemen kapatır. O ana kadar verilen cevaplar sayılır, cevap vermeyenler 0 alır.
- **Devam →** (doğru cevap ekranında): sıralamaya geçer (son soruysa podyuma).
- **Sonraki soru →** (sıralama ekranında): 9 sn'yi beklemeden sonraki soruya geçer.
- **Oyunu bitir** (üst bar): "Oyun bitsin mi? Evet / Vazgeç" diye sorar. Evet dersen kalan sorular atlanır, doğrudan podyuma gidilir. Soru ortasındaysan o ana kadarki cevaplar sayılır.
- **Ses** (üst bar): geri sayım ve doğru cevap seslerini açar/kapatır.

**Puan:** doğru cevap anında 1.000, süre bitiminde 500 (arası doğrusal). Yanlış ya da cevapsız 0. Üst üste doğrularda seri bonusu: 3'lüde +100, 4'lüde +200 … en fazla +500.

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
- Banka 6 kategori × 42 = 252 soru. Hepsi seçiliyken 20'şer soruluk yaklaşık 12 tur tekrarsız oynanır. Az kategori seçersen tekrar daha erken başlar (ör. tek kategori: 42 soru ≈ 2 tur).
- Şıkların sırası her oyunda yeniden karıştırılır.
- Bu hafıza odaya bağlıdır: yeni oda açılırsa ya da sunucu yeniden başlatılırsa sıfırlanır.

## Gece öncesi kontrol listesi

- [ ] Şifreyi gör ya da değiştir (2. bölüm), parola yöneticine kaydet.
- [ ] https://quizmas.gokturkfulser.com/host açılıyor, giriş yapılıyor.
- [ ] Bir telefonla deneme odasına katıl, bir soru oyna.
- [ ] Oyundan önce sunucuda güncelleme ya da restart yapma (açık odalar kapanır).
- [ ] TV/laptop'ta ses açık, ekran uyku moduna girmeyecek şekilde ayarlı.
