# Sosyal turlar

İki tur, doğru cevabı olmayan ve oyuncuların kendisiyle oynanan turlardır. Varsayılan akışa eklenmez; host tur listesine kendisi ekler.

| Tur | Kısa ad | Açılış başlığı | Alt satır | Env |
| --- | --- | --- | --- | --- |
| Bu kimin cevabı? | Kim Yazdı? | Kim Yazdı? | Cevap ekranda, sahibi aramızda. | `ROUND_WHOSE` |
| Çoğunluk ne dedi? | Çoğunluk | Çoğunluk Kazanır | Doğru cevap yok, kalabalığa uy. | `ROUND_MAJORITY` |

Diğer turların da açılış başlığı ve alt satırı var (`ROUND_META` → `title`, `tagline`): Bilgi Yarışı, Eğlence Kanalı, Tahmin Ustası, Büyük Final.

## Env

- `on`: lobide seçilebilir. `soon` (varsayılan): lobide "Yakında", seçilemez (sunucu `round_soon` döner). `off`: görünmez.
- `TEST_MODE` açıkken `soon` turlar `on` sayılır; `off` kapalı kalır.
- İçerik: `data/social/{personal,majority,among}.json`. Dosya yoksa tur eklenemez (`round_unavailable`); TEST_MODE'da eksik içerik yerine test soruları kullanılır. Test kategorili oyunlarda her zaman test soruları gelir.

## Ortak kurallar

- En az 4 oyuncu (`SOCIAL_MIN_PLAYERS`); azsa `start` `not_enough_players` döner, lobi görünümünde `social.minPlayers` var.
- Hız puanı, zorluk çarpanı ve altın soru yok. Seri ne bozulur ne artar. Süre seçenekleri (∞ dahil) ve sıralamadaki tek "Devam" akışı diğer turlarla aynı.
- Sorular tur girişinde oluşturulur (o anki oyuncular ve cevaplar). Soru çıkmazsa (kimse yazmadıysa) tur atlanır.

## Kim Yazdı?

Toplama
- Tur listede varsa herkesin `me.whose` alanında aynı 3 kişisel soru gelir. `player:whose-answer {slot, text}` (en fazla 80 karakter, boş = sil), `player:whose-swap {slot}` (her soru bir kez; cevabı silinir).
- Host yalnızca `social.whose = {written, of}` görür. Cevaplar tur gelene kadar (oyun sırasında da) değişebilir; tur girişinde kilitlenir.

Oynanış
- Herkesten önce 1 cevap, yetmezse ikinci cevaplar; kimse, kendisinden fazla cevabı olan birinden 1'den fazla kez çok çıkmaz. Katman sınırında aynı kişi arka arkaya gelmez.
- Normalize edilince aynı olan cevapların hepsi ve yazanın adını içerenler atılır.
- Şıklar: 6 ve daha az oyuncuda herkes, fazlaysa sahibi + rastgele 5 kişi (`question.social.choices`, `options` = isimler).
- Sahibinin telefonunda `me.mine = true` ("Bu senin, belli etme!"). O da seçer; seçimi puan getirmez, sonuçlara (counts, picks) katılmaz.
- Doğru tahmin 1000. En az bir tahmin olup kimse bilemezse sahibi 1000 gizem bonusu alır (`last.social.mystery`).
- Reveal: `social.picks` (kim kimi seçti) ve `social.ownerId/ownerNickname`, `answerIndex` = sahibin şıkkı.
- "Bu cevabı geç": `host:skip-item {stepId}` ya da kumandadan `player:remote-skip {stepId}` (soru ya da geri sayımda). Kimse puan almaz, sahibi açıklanmaz (`answerIndex -1`, `ownerId null`).
- Sahibi odadan çıkarsa o cevap oynanmaz; kopan oyuncu oyunu kilitlemez.

Gizlilik
- Cevaplar yalnızca `Room` belleğinde (`whose`). Log, istatistik, soru geçmişi ve /data'ya yazılmaz. Oyuncu çıkınca, yeni oyunda (`again`) ve oda kapanınca silinir.
- Sahibin kimliği reveal'den önce hiçbir istemciye gitmez (sahibi hariç): soru yükü herkese birebir aynıdır. Test: `tests/social.test.ts`.

## Çoğunluk Kazanır

- 4 şıklı, doğru cevabı olmayan soru. En kalabalık grup 1000; zirvede eşitlik varsa o gruplar 500; en büyük grup tek kişiyse kimse puan almaz.
- Reveal: `social.groups` (her şıkkın altındaki isimler) ve `social.winners`.
- Soru türleri karışık (yaklaşık yarı yarıya): genel 4 şıklı ve "Aramızda kim?" (şıklar oyuncu isimleri, `question.social.among`). 6 ve daha az oyuncuda herkes, fazlaysa her soruda en az çıkmış 6 kişi → tur boyunca herkes yaklaşık eşit çıkar.
- Çıkmış soru takibi çalışır (odada sorulanlar ve host geçmişi; görülmemişler önce).
