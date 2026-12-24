// Eğlence turu + sayı tahmini + final içeriği (feat/fun-content) — KAYNAKTAN ÜRETİM.
//
// Akış (alt kategori başına, her aşama .data/gen/fun/<id>.json'a önbelleklenir; yeniden çalıştırınca kaldığı yerden sürer):
//   1. Kaynak: tr/en Wikipedia sayfası API'den çekilir (düz metin). Web modunda (şarkı sözü, meme, reklam) üretici model
//      web'den sayfa bulur; sayfayı biz yeniden çekip alıntının sayfada geçtiğini doğrularız.
//   2. Üretim: model YALNIZCA verilen sayfa metninden soru yazar; her soru sayfadan kelimesi kelimesine `evidence` taşır.
//      Ön denetim: şema, uzunluk, yasak ifade, cevap sızıntısı, evidence sayfada mı, sayfa başlığı soru konusuyla eşleşiyor mu,
//      bankayla tekrar (emoji kategorilerinde aynı eser bir kez).
//   3. Kör doğrulama: DİĞER model + web araması, cevap anahtarı yok → cevap, güven, savunulabilir başka şık, zamana bağlılık,
//      kitle bilme oranı (20-30 yaş Türk genci). Zorluk bilme oranından: ≥60 kolay, 30–60 orta, 10–30 zor, <10 atılır.
//   4. Açıklama denetimi: "Bu açıklama bu soruyla ilgili ve doğru mu?" — emin değilse açıklama silinir.
//   5. Seçim: hedef sayıya %40/40/20 ile; eksik zor ortayla dolar, uydurma yok. Elenenler flagged-fun.json'a.
//
// Ünlüyü bil: Wikidata (Türk vatandaşı, meslek, P18 fotoğrafı) → Commons'tan indirme + yazar/lisans → CREDITS.md;
// doğrulama Codex'e fotoğrafla (yüz net mi + kim). Kullanım: npx tsx scripts/gen/fun.ts <run|select|report> [alt-kategori…]
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LYRIC_LINE_MAX_CHARS, LYRIC_MAX_LINES, type Difficulty } from '../../shared/protocol.js';
import type { Question } from '../../server/game/questionBank.js';
import { normalizeAnswer } from '../../server/game/final.js';
import { BANNED, LIMITS, answerInQuestion, normalize } from '../validate-questions.js';
import {
  CACHE,
  DATA,
  Dedupe,
  EXPLANATION_MAX,
  LimitError,
  REVIEW,
  allQuestions,
  difficultyFromPct,
  extractJson,
  fetchPage,
  llm,
  log,
  nextIds,
  notify,
  readSub,
  rootMatch,
  shuffled,
  usage,
  writeSub,
  type Model,
} from './common.js';

const FDIR = join(CACHE, 'fun');
mkdirSync(FDIR, { recursive: true });
const UA = { 'User-Agent': 'quizmas-fun-content/1.0 (https://github.com/gokturkfulser/quizmas)' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ alt kategori tanımları

type Kind = 'mcq' | 'emoji' | 'lyric' | 'image' | 'number' | 'final';
type Mode = 'wiki' | 'web' | 'wikidata';
interface Spec {
  id: string;
  kind: Kind;
  mode: Mode;
  /** Bu çalıştırmada eklenecek (kabul edilmiş, seçilmiş) soru sayısı. */
  target: number;
  guide: string;
  /** Wikipedia sayfa adları (tr; bulunamazsa arama, başlık eşleşmesiyle). */
  seeds?: string[];
  /** tr Wikipedia kategorileri (üyeleri sayfa adayı). */
  cats?: string[];
  /** Web modunda üreticiye verilen konu listesi. */
  topics?: string[];
}

const YEAR_RULE = 'Magazin, yarışma, yayıncı gibi değişebilen konularda soru metnine yıl yaz ("2024\'te…", "Survivor 2023\'ün…"). "şu anki", "hâlâ", "en son", "güncel" yasak. Sonuçlanmış olayları tercih et.';

const RAPPERS = ['Lvbel C5', 'Ezhel', 'Ceza (rapçi)', 'Sagopa Kajmer', 'Uzi (rapçi)', 'Motive (rapçi)', 'Blok3', 'Manifest (müzik grubu)', 'Ben Fero', 'Şanışer', 'Norm Ender', 'Contra (rapçi)', 'Killa Hakan', 'Allame', 'Server Uraz', 'Gazapizm', 'No.1 (rapçi)', 'Şehinşah', 'Hidra (rapçi)', 'Mode XL', 'Patron (rapçi)', 'Fuat Ergin', 'Cakal (rapçi)', 'Reckol', 'Murda', 'Kurtuluş Kuş', 'Dedublüman', 'Organize (rapçi)', 'Joker (rapçi)', 'Anıl Piyancı'];
const POP = ['Tarkan', 'Sezen Aksu', 'Ajda Pekkan', 'Hande Yener', 'Sertab Erener', 'Mustafa Sandal', 'Kenan Doğulu', 'Gülşen', 'Demet Akalın', 'Hadise', 'Murat Boz', 'Edis', 'Aleyna Tilki', 'Simge (şarkıcı)', 'Mabel Matiz', 'Zeynep Bastık', 'Sıla Gençoğlu', 'Yalın', 'Göksel', 'Teoman', 'Mor ve Ötesi', 'Manga (müzik grubu)', 'Gripin', 'Ebru Gündeş', 'Bengü', 'Ziynet Sali', 'Serdar Ortaç', 'Levent Yüksel', 'Yıldız Tilbe', 'Funda Arar', 'Emre Aydın', 'Buray', 'Ozan Doğulu', 'Bülent Ersoy', 'Kenan Doğulu', 'Tan Taşçı', 'Ilgaz Hekimoğlu', 'Mert Demir', 'Melike Şahin', 'Sezen Aksu', 'Nilüfer', 'Kayahan', 'Candan Erçetin', 'Ahmet Kaya', 'Müslüm Gürses', 'Ferdi Tayfur', 'İbrahim Tatlıses', 'Orhan Gencebay'];
const SONG_CATS = ['Tarkan şarkıları', 'Sezen Aksu şarkıları', 'Hande Yener şarkıları', 'Hadise şarkıları', 'Mustafa Sandal şarkıları', 'Gülşen şarkıları', 'Demet Akalın şarkıları', 'Murat Boz şarkıları', 'Ajda Pekkan şarkıları', 'Sertab Erener şarkıları', 'Ezhel şarkıları', 'Edis şarkıları', 'Aleyna Tilki şarkıları', 'Kenan Doğulu şarkıları', 'Türkçe şarkılar', '2010\'ların Türkçe şarkıları', '2000\'lerin Türkçe şarkıları', '1990\'ların Türkçe şarkıları', '2020\'lerin Türkçe şarkıları'];
const TR_SERIES = ['Ezel (dizi)', 'Kurtlar Vadisi', 'Muhteşem Yüzyıl', 'Aşk-ı Memnu (dizi)', 'Behzat Ç. Bir Ankara Polisiyesi', 'Leyla ile Mecnun (dizi)', 'Avrupa Yakası (dizi)', 'Kardeş Payı', 'Çukur (dizi)', 'Yaprak Dökümü (dizi)', 'Gibi (dizi)', 'Yalı Çapkını', 'Kızılcık Şerbeti (dizi)', 'Bir Zamanlar Çukurova', 'Diriliş: Ertuğrul', 'Ulan İstanbul', 'Kara Para Aşk', 'Medcezir (dizi)', 'Poyraz Karayel', 'Masumlar Apartmanı', 'Sen Çal Kapımı', 'Erşan Kuneri', 'Arka Sokaklar', 'Bir İstanbul Masalı', 'Sihirli Annem', 'Çocuklar Duymasın', 'Kuzey Güney', 'Fatmagül\'ün Suçu Ne?', 'Kiralık Aşk', 'Hercai (dizi)', 'Yargı (dizi)', 'Şahsiyet (dizi)', 'Bizimkiler', 'Yabancı Damat', 'Ramo (dizi)', 'Gülümse Yeter?', 'Seksenler', 'Galip Derviş', 'Prens (dizi)', 'Kuruluş: Osman'];
const FOREIGN_SERIES = ['Breaking Bad', 'Game of Thrones', 'Friends', 'The Office (ABD dizisi)', 'La Casa de Papel', 'Stranger Things', 'Peaky Blinders', 'Dark (dizi)', 'Squid Game', 'Wednesday (dizi)', 'The Big Bang Theory', 'Prison Break', 'Lost (dizi)', 'Dexter (dizi)', 'House (dizi)', 'Sherlock (dizi)', 'The Walking Dead (dizi)', 'Vikings (dizi)', 'Narcos', 'How I Met Your Mother'];
const TR_FILMS = ['G.O.R.A.', 'Recep İvedik', 'Hababam Sınıfı', 'Babam ve Oğlum (film)', 'Ayla (film)', 'Organize İşler', 'Kolpaçino', 'Düğün Dernek', 'Eyyvah Eyvah', 'Arog', 'Kurtlar Vadisi Irak', 'Vizontele', 'Neşeli Günler', 'Tosun Paşa', 'Selvi Boylum Al Yazmalım', 'Mucize (film)', 'Dağ II', 'Müslüm (film)', '7. Koğuştaki Mucize', 'Kış Uykusu', 'Eşkıya (film)', 'Hokkabaz', 'Aile Arasında', 'Ahlat Ağacı', 'Kahpe Bizans', 'Yahşi Batı', 'Hababam Sınıfı Merhaba', 'Sen Aydınlatırsın Geceyi', 'Bizim Aile (film)', 'Şabaniye', 'Süt Kardeşler', 'Gülen Gözler', 'Çiçek Abbas', 'Kibar Feyzo', 'Davaro', 'Gönül Yarası', 'Masumiyet (film)', 'Uzak (film)', 'Bekçi (film)', 'Cep Herkülü: Naim Süleymanoğlu', 'Ölümlü Dünya'];
const STREAMERS = ['Enes Batur', 'Ruhi Çenet', 'Danla Bilic', 'Reynmen', 'Orkun Işıtmak', 'Barış Özcan', 'Jahrein', 'Elraenn', 'Pqueen', 'Bayhan (YouTuber)', 'Kafalar (YouTube kanalı)', 'Socrates Dergi', 'Kendine Müzisyen', 'Videoyun', 'Wtcn', 'Hazretiyasuo', 'Kerimcan Durmaz', 'Berkcan Güven', 'Mesut Can Tomay', 'Duygu Özaslan', 'Unlost', 'Burak Oyunda', 'Delimine', 'Alper Rende', 'Murat Soner', 'Testo Taylan', 'Cem Yılmaz', 'Mithrain', 'Kaan Kazgan', 'Enes Batur'];
const NOSTALGIA = ['MSN Messenger', 'Tazo', 'Nokia 3310', 'Nokia 3210', 'Tamagotchi', 'Pepee', 'Akıllı Tavşan Momo', 'Sihirli Annem', 'Çocuklar Duymasın', 'Popstar (Türk TV programı)', 'Kim 500 Milyar İster?', 'Ben 10', 'Winx Club', 'Bakugan', 'Beyblade', 'PlayStation 2', 'Nokia N-Gage', 'Harry Potter ve Felsefe Taşı (film)', 'Yalan Rüzgârı', 'Kurtlar Vadisi', 'Avatar: Son Hava Bükücü', 'Sünger Bob Kare Pantolon', 'Scooby-Doo', 'Pokémon (anime)', 'Dragon Ball Z', 'Hayat Bilgisi (dizi)', 'Kaybolan Yıllar', 'Gilmore Girls', 'Bir Demet Tiyatro', 'Ekmek Teknesi (dizi)', 'Afacan Kızlar', 'Hayatım Senin İçin', 'Ice Age (film)', 'Shrek', 'Kayıp Balık Nemo', 'Bambaşka Biri', 'Dünya Kupası 2002', 'Eurovision Şarkı Yarışması 2003', 'Facebook', 'iPod', 'Counter-Strike', 'Need for Speed: Most Wanted (2005)', 'Grand Theft Auto: San Andreas', 'Pro Evolution Soccer 6', 'The Sims 2'];
const FOOTBALLERS = ['Hakan Şükür', 'Rüştü Reçber', 'Arda Turan', 'Alex de Souza', 'Gheorghe Hagi', 'Sergen Yalçın', 'Tanju Çolak', 'Fatih Terim', 'Metin Oktay', 'Lefter Küçükandonyadis', 'Emre Belözoğlu', 'Hakan Çalhanoğlu', 'Arda Güler', 'Kerem Aktürkoğlu', 'Burak Yılmaz', 'Didier Drogba', 'Wesley Sneijder', 'Mesut Özil', 'Roberto Carlos', 'Nihat Kahveci', 'Tuncay Şanlı', 'Rıdvan Dilmen', 'Ümit Davala', 'Mauro Icardi', 'Dries Mertens', 'Edin Džeko', 'Fernando Muslera', 'Volkan Demirel', 'Feyyaz Uçar', 'Pierre van Hooijdonk', 'Cláudio Taffarel', 'Mário Jardel', 'Oğuz Çetin', 'Aykut Kocaman', 'Hasan Şaş', 'Bülent Korkmaz', 'Ricardo Quaresma', 'Pepe (futbolcu)', 'Robin van Persie', 'Radamel Falcao', 'Victor Osimhen', 'Cenk Tosun', 'Ridvan Dilmen', 'Alex Kahveci'];

const MAGAZIN = ['Kenan İmirzalıoğlu', 'Sinem Kobal', 'Burak Özçivit', 'Fahriye Evcen', 'Kıvanç Tatlıtuğ', 'Halit Ergenç', 'Bergüzar Korel', 'Neslihan Atagül', 'Kadir Doğulu', 'Beren Saat', 'Kenan Doğulu', 'Demet Özdemir', 'Oğuzhan Koç', 'Hazal Kaya', 'Ali Atay', 'Tarkan', 'Arda Turan', 'Acun Ilıcalı', 'Tuba Büyüküstün', 'Engin Altan Düzyatan', 'Cem Yılmaz', 'Ata Demirer', 'Okan Bayülgen', 'Haluk Bilginer', 'Şener Şen', 'Hadise', 'Murat Boz', 'Gülşen', 'Ebru Gündeş', 'Serdar Ortaç', 'Ajda Pekkan', 'Sertab Erener', 'Meryem Uzerli', 'Çağatay Ulusoy', 'Pınar Deniz', 'Hande Erçel', 'Kerem Bürsin', 'Burak Deniz', 'Aras Bulut İynemli', 'Ezgi Mola', 'Ozan Güven', 'Afra Saraçoğlu', 'Mert Ramazan Demir', 'Serenay Sarıkaya', 'Hülya Avşar', 'Seda Sayan', 'Müge Anlı', 'Esra Erol', 'Beyazıt Öztürk', 'Ahmet Kural', 'Murat Cemcir', 'Şahan Gökbakar', 'Tolga Çevik', 'Demet Akalın', 'Bengü', 'Simge (şarkıcı)', 'Edis', 'Sıla Gençoğlu', 'Mabel Matiz', 'Zeynep Bastık', 'Ezhel', 'Ece Seçkin', 'Aleyna Tilki', 'Yıldız Tilbe', 'İbrahim Tatlıses', 'Mustafa Sandal', 'Emina Jahović', 'Kerem Aktürkoğlu', 'Mehmet Topal', 'Hakan Çalhanoğlu', 'Bülent Ersoy', 'Hande Yener', 'Nilüfer', 'Tuba Ünsal', 'Yasemin Özilhan', 'Cansu Dere', 'Songül Öden', 'Nurgül Yeşilçay', 'Özge Özpirinççi', 'Burcu Biricik', 'Erkan Petekkaya'];
const MUSIC_GUIDE = 'Şıklar aynı türden gerçek isimler (sanatçı ↔ sanatçı, şarkı ↔ şarkı) olsun.';
export const SPECS: Spec[] = [
  { id: 'turkce-rap', kind: 'mcq', mode: 'wiki', target: 25, seeds: RAPPERS, cats: ['Türk rapçiler'], guide: `Türkçe rap: sanatçı ↔ şarkı/albüm, feat'ler, lakaplar, gerçek adlar, çıkış yılları. Eski ve yeni sanatçılar karışık. ${MUSIC_GUIDE}` },
  { id: 'turk-pop', kind: 'mcq', mode: 'wiki', target: 25, seeds: POP, cats: SONG_CATS.slice(0, 14), guide: `Türk pop, 90'lardan bugüne: "Bu şarkı kimin?" ve şarkı adındaki eksik kelimeyi tamamlama ("___ Kuzu" gibi, şıklar tek kelime). ${MUSIC_GUIDE}` },
  { id: 'emojiyle-sarki', kind: 'emoji', mode: 'wiki', target: 25, cats: ['Türkçe şarkılar', 'Tarkan şarkıları', 'Sezen Aksu şarkıları', 'Hande Yener şarkıları', 'Hadise şarkıları', 'Ajda Pekkan şarkıları', 'Murat Boz şarkıları', 'Gülşen şarkıları', 'Mustafa Sandal şarkıları', 'Sertab Erener şarkıları', 'Demet Akalın şarkıları', 'Kenan Doğulu şarkıları', 'Türk pop şarkıları'], guide: 'Türkçe şarkı adını 2-5 emojiyle anlat. Her soru, kaynağı olan ŞARKI SAYFASININ şarkısını sorsun (doğru cevap = sayfa başlığındaki şarkı adı). Soru: "Bu emojiler hangi şarkıyı anlatıyor?". Şıklar 4 gerçek Türkçe şarkı adı (sanatçı adı yazma). Emojiler şarkı ADINI (sözünü değil) çağrıştırsın, harf/rakam emojisi yok.' },
  { id: 'sarki-sozu', kind: 'lyric', mode: 'web', target: 25, topics: [...RAPPERS.slice(0, 14), ...POP.slice(0, 26)], guide: 'Şarkı sözünden bul: en fazla 2 satır, satır başına en fazla 60 karakter. Soru "Bu sözler hangi şarkıya ait?" ya da "Bu sözler hangi sanatçının?". Rap, pop ve arabesk karışık; ağırlık son 15 yıl (2010 ve sonrası). Sözü bir şarkı sözü sayfasından AYNEN al; şarkı adını içeren satırı (nakarattaki başlık) seçme.' },
  { id: 'dizi-karakteri', kind: 'mcq', mode: 'wiki', target: 25, seeds: [...TR_SERIES, ...FOREIGN_SERIES], guide: 'Dizi karakteri bilmecesi: 2-3 ipucuyla karakteri buldur ("Ezel dizisinde intikam için yüzünü değiştiren, eski adı Ömer olan karakter kim?" gibi). Türk dizileri ağırlıklı (~%75), yabancı da olsun. Şıklar aynı diziden ya da aynı türden karakter adları.' },
  { id: 'emoji-film-dizi', kind: 'emoji', mode: 'wiki', target: 12, seeds: [...TR_FILMS, ...TR_SERIES], guide: 'Türk filmi ya da dizisinin ADINI 2-5 emojiyle anlat. Soru "Bu emojiler hangi filmi anlatıyor?" ya da "…hangi diziyi…". Şıklar 4 gerçek Türk film/dizi adı.' },
  { id: 'unluyu-bil', kind: 'image', mode: 'wikidata', target: 25, guide: 'Fotoğraftaki ünlü kim?' },
  { id: 'magazin', kind: 'mcq', mode: 'wiki', target: 25, seeds: MAGAZIN, guide: `Magazin: yalnızca doğrulanmış evlilikler (kiminle evlendi, hangi yıl), ünlü çiftler ve ünlülerin eski meslekleri/ünlü olmadan önceki işleri. Dedikodu, söylenti, boşanma sebebi, özel hayat skandalı YOK. ${YEAR_RULE}` },
  { id: 'yarisma-programlari', kind: 'mcq', mode: 'wiki', target: 25, seeds: ['Survivor Türkiye', 'MasterChef Türkiye', 'O Ses Türkiye', 'Survivor 2018 (Türkiye)', 'Survivor 2019 (Türkiye)', 'Survivor 2020 (Türkiye)', 'Survivor 2021 (Türkiye)', 'Survivor 2022 (Türkiye)', 'Survivor 2023 (Türkiye)', 'Survivor 2024 (Türkiye)', 'MasterChef Türkiye (2018)', 'MasterChef Türkiye (2019)', 'MasterChef Türkiye (2020)', 'MasterChef Türkiye (2021)', 'MasterChef Türkiye (2022)', 'MasterChef Türkiye (2023)', 'Acun Ilıcalı', 'Mehmet Yalçınkaya', 'Somer Sivrioğlu', 'Danilo Zanna'], cats: ['Survivor Türkiye', 'MasterChef Türkiye'], guide: `Yarışma programları: Survivor, MasterChef Türkiye, O Ses Türkiye. Kazananlar, sezonlar, sunucular, jüri, yayın kanalı. Her soruda sezon/yıl yazsın. ${YEAR_RULE}` },
  { id: 'yayincilar', kind: 'mcq', mode: 'wiki', target: 25, seeds: STREAMERS, cats: ['Türk YouTuberlar', 'Türk Twitch yayıncıları'], guide: `Twitch, Kick ve YouTube'daki Türk yayıncılar: lakaplar, gerçek adlar, kanal adları, bilinen olaylar (yılıyla). Takipçi/abone sayısı gibi değişen veriler YOK. ${YEAR_RULE}` },
  { id: 'internet-kulturu', kind: 'mcq', mode: 'web', target: 25, topics: ['Türk viral videoları', 'Türk internet memeleri', 'Ekşi Sözlük\'te meşhur videolar', 'televizyon programlarından viral olan sözler', 'Türk YouTube viral videoları 2010-2023', 'sokak röportajı viral sözleri', 'Türk Twitter (X) gündem memeleri'], guide: `Türk viral videoları ve meme'ler: "Bu söz hangi videodan/kimden?", olayın yılı. Hakaret, kişisel aşağılama ve özel hayat yok; yaygın bilinen ve kaynakta anlatılan memeler. ${YEAR_RULE}` },
  { id: '2000ler-cocuklugu', kind: 'mcq', mode: 'wiki', target: 10, seeds: NOSTALGIA, guide: "2000'ler çocukluğu (2000–2009): MSN, Tazo, Nokia, çizgi filmler, TV programları, oyunlar. Konunun yayın/çıkış yılı kaynakta 2000–2009 arasında olmalı (yıl sayfadan alınsın); değilse soru yazma." },
  { id: 'reklamlar-markalar', kind: 'mcq', mode: 'web', target: 25, topics: ['Türk reklam sloganları', 'Türk reklam karakterleri (maskotlar)', 'Turkcell reklamları', 'Arçelik Çelik robot', 'Ülker reklamları', 'Eti reklamları', 'Coca-Cola Türkiye reklamları', 'Türk Telekom reklamları', 'Algida reklamları', 'banka reklamları maskotları', 'Pınar reklamları', 'deterjan reklamları Türkiye'], guide: 'Reklamlar ve markalar: slogan → marka, reklam karakteri/maskot → marka, reklam yüzü → marka (yılıyla). Şıklar aynı sektörden gerçek markalar.' },
  { id: 'futbol-magazin', kind: 'mcq', mode: 'wiki', target: 25, seeds: FOOTBALLERS, guide: `Futbol magazin: lakap → futbolcu, olay transferler (yıl ve kulüpler), efsane anlar (maç, yıl). Kural soruları ve istatistik YOK. ${YEAR_RULE}` },
];

const NUMBER_SEEDS = {
  films: ['Recep İvedik 5', 'Recep İvedik 4', 'Düğün Dernek', 'Ayla (film)', 'Müslüm (film)', '7. Koğuştaki Mucize', 'Dağ II', 'Kolpaçino', 'G.O.R.A.', 'Babam ve Oğlum (film)', 'Vizontele', 'Eyyvah Eyvah 3', 'Kurtlar Vadisi Irak', 'Organize İşler', 'Hokkabaz', 'Arif V 216', 'Aile Arasında', 'Avatar (2009 filmi)', 'Titanik (1997 filmi)', 'Yüzüklerin Efendisi: Kralın Dönüşü', 'Avengers: Endgame'],
  buildings: ['Burc Halife', 'Eyfel Kulesi', 'Galata Kulesi', 'Kız Kulesi', 'Sapphire (gökdelen)', 'Küçük Çamlıca TV-Radyo Kulesi', 'Petronas İkiz Kuleleri', 'Özgürlük Heykeli', 'Pisa Kulesi', 'Empire State Binası', 'Atakule', 'Anıtkabir', 'Ayasofya', 'Sultanahmet Camii', 'Boğaziçi Köprüsü', 'Osmangazi Köprüsü', '1915 Çanakkale Köprüsü', 'Golden Gate Köprüsü', 'Big Ben', 'Kolezyum'],
  songs: ['Şımarık', 'Kuzu Kuzu', 'Everyway That I Can', 'Hepsi Senin Mi?', 'Bangır Bangır', 'Dudu (şarkı)', 'Gangnam Style', 'Despacito', 'Bohemian Rhapsody', 'Thriller (albüm)', 'Bir Derdim Var', 'Felaket (Zeynep Bastık şarkısı)', 'Ölürüm Sana', 'Yolla', 'Gel Gör Beni Aşk Neyledi'],
  qty: ['Atatürk Olimpiyat Stadı', 'Rams Park', 'Şükrü Saracoğlu Stadyumu', 'Tüpraş Stadyumu', 'Wembley Stadyumu', 'Camp Nou', 'Santiago Bernabéu Stadyumu', 'Avrasya Tüneli', 'Marmaray', 'Yavuz Sultan Selim Köprüsü', 'Fatih Sultan Mehmet Köprüsü', 'Ağrı Dağı', 'Erciyes Dağı', 'Van Gölü', 'Kızılırmak', 'Everest Dağı', 'Seine', 'Burj Al Arab', 'Shanghai Tower', 'Kuala Lumpur Kulesi', 'CN Kulesi', 'Tokyo Skytree', 'Aşk-ı Memnu (dizi)', 'Avrupa Yakası (dizi)', 'Ezel (dizi)', 'Muhteşem Yüzyıl', 'Behzat Ç. Bir Ankara Polisiyesi', 'Breaking Bad', 'Game of Thrones', 'Friends', 'Hababam Sınıfı', 'Recep İvedik 6', 'Bergen (film)', 'Çakallarla Dans', 'Eyyvah Eyvah 2', 'Hokkabaz', 'Babam ve Oğlum (film)', 'Atatürk Havalimanı', 'Ayasofya', 'Mısır piramitleri', 'Keops Piramidi', 'Titanik (gemi)'],
  events: ['Berlin Duvarı\'nın yıkılışı', 'Apollo 11', 'Titanik (gemi)', 'Eurovision Şarkı Yarışması 2003', '2000 UEFA Kupası Finali', '2002 FIFA Dünya Kupası', 'Avrupa Yakası (dizi)', 'Galatasaray (futbol takımı)', 'İstanbul\'un Fethi', 'Çanakkale Savaşı', 'İlk Facebook', 'YouTube', 'iPhone (1. nesil)', 'Nokia 3310', 'Windows XP', 'PlayStation', 'MSN Messenger', 'Survivor Türkiye', 'Kurtlar Vadisi', 'Harry Potter ve Felsefe Taşı'],
};
const NUMBER_CATS = ['sinema', 'turk-muzigi', 'yabanci-muzik', 'diziler', 'futbol', 'dunya-tarihi', 'turk-tarihi', 'turkiye', 'dunya-cografyasi', 'teknoloji', 'uzay', 'genel-bilim', 'sanat', 'video-oyunlari'];
const NUMBER_SPEC: Spec = {
  id: 'number',
  kind: 'number',
  mode: 'wiki',
  target: 60,
  seeds: [...NUMBER_SEEDS.films, ...NUMBER_SEEDS.buildings, ...NUMBER_SEEDS.songs, ...NUMBER_SEEDS.events, ...NUMBER_SEEDS.qty],
  guide: (process.env.NUMBER_KIND === 'quantity' ? 'BU TURDA YALNIZCA "quantity" (miktar) soruları yaz, yıl sorusu yazma. ' : '') + 'Sayı tahmini. Yarısı "year" (yıl), yarısı "quantity" (miktar). Eğlenceli olanlar: film izleyici sayıları, şarkı/albüm çıkış yılları, yapı yükseklikleri, ünlü olayların yılları. Değer kaynakta TEK ve KESİN olsun; "yaklaşık", "civarında", aralık veren ya da zamanla değişen (nüfus, takipçi, güncel istatistik) değer KULLANMA. Yıl sorusunda hangi yılın kastedildiği net yazsın (vizyon/yayın/çıkış/açılış/tamamlanma). unit dolu olsun: yıl için "yıl", miktar için birim ("metre", "kişi", "seyirci", "puan", "gol", "bölüm" …).',
};

const FINAL_CATS: Record<string, { seeds: string[]; guide: string }> = {
  'final-yilbasi': { seeds: ['Noel Baba', 'Noel ağacı', 'Kardan adam', 'Ren geyiği', 'Jingle Bells', 'Evde Tek Başına', 'Grinch', 'Ökse otu', 'Kestane şekeri', 'Sihirli Kumbara', 'Rudolph', 'Kurabiye adam', 'Yılbaşı', 'Fındıkkıran', 'Hristiyan Noel gelenekleri', 'Aziz Nikolaos', 'Silent Night', 'Last Christmas', 'Noel', 'Advent takvimi', 'Atatürk ve yılbaşı', 'Gregoryen takvim', 'Julian takvimi', 'Bir Noel Şarkısı', 'Ebenezer Scrooge', 'Hogmanay', 'Times Square', 'Panettone', 'Stollen', 'Glühwein', 'Yılbaşı piyangosu', 'Milli Piyango', 'Kar tanesi', 'Ponsetya', 'Mantar (kozalak)', 'Çam', 'Julbord', 'Befana', 'Kwanzaa', 'Hanuka', 'Krampus', 'Noel Eve', 'Love Actually', 'Kış gündönümü', 'Saturnalia'], guide: 'Yılbaşı, Noel ve kış gelenekleri (dünyadan ve Türkiye\'den). Çok bilinen cevapları (Noel Baba, kardan adam gibi) doğrudan sorma; az bilinen bir açıdan sor ki zor olsun.' },
  'final-turk-sinemasi': { seeds: ['Yılmaz Güney', 'Nuri Bilge Ceylan', 'Kemal Sunal', 'Türkan Şoray', 'Hababam Sınıfı', 'Selvi Boylum Al Yazmalım', 'Yol (film)', 'Uzak (film)', 'Eşkıya (film)', 'Tarık Akan', 'Şener Şen', 'Adile Naşit', 'Ertem Eğilmez', 'Münir Özkul', 'Metin Akpınar', 'Zeki Alasya', 'Fatma Girik', 'Cüneyt Arkın', 'Yeşilçam', 'Atıf Yılmaz', 'Zeki Demirkubuz', 'Altın Portakal Film Festivali'], guide: 'Türk sineması: yönetmenler, oyuncular, filmler, Yeşilçam.' },
  'final-90lar-2000ler': { seeds: ['Tamagotchi', 'Tetris', 'Walkman', 'Tazo', 'Pokémon', 'MSN Messenger', 'Nokia 3310', 'Atari', 'Game Boy', 'Discman', 'Tetris', 'Pager', 'Disket', 'Kaset', 'VHS', 'Winamp', 'ICQ', 'Mirc', 'Polaroid', 'Rubik küpü'], guide: "90'lar ve 2000'ler: cihazlar, oyunlar, popüler kültür nesneleri." },
  'final-unlu-yapilar': { seeds: ['Eyfel Kulesi', 'Kolezyum', 'Tac Mahal', 'Ayasofya', 'Kız Kulesi', 'Galata Kulesi', 'Machu Picchu', 'Petra', 'Alhambra', 'Sagrada Família', 'Çin Seddi', 'Stonehenge', 'Akropolis', 'Göbeklitepe', 'Sümela Manastırı', 'Angkor Vat', 'Neuschwanstein Şatosu', 'Brandenburg Kapısı', 'Pisa Kulesi', 'Burc Halife'], guide: 'Ünlü yapılar ve anıtlar.' },
  'final-sehirler': { seeds: ['Venedik', 'Prag', 'Safranbolu', 'Mardin', 'Kyoto', 'Lizbon', 'Edinburgh', 'Amsterdam', 'Barselona', 'Dubrovnik', 'Marakeş', 'Rio de Janeiro', 'Petersburg', 'Saraybosna', 'Bakü', 'Semerkant', 'Efes', 'Beypazarı', 'Şanlıurfa', 'Kapadokya'], guide: 'Şehirler: lakapları, simgeleri, tarihleri. Cevap şehir adı.' },
  'final-futbol-efsaneleri': { seeds: ['Pelé', 'Diego Maradona', 'Lefter Küçükandonyadis', 'Metin Oktay', 'Gheorghe Hagi', 'Johan Cruyff', 'Ferenc Puskás', 'Eusébio', 'Franz Beckenbauer', 'Zinédine Zidane', 'Ronaldinho', 'Ronaldo Nazário', 'Lev Yaşin', 'Paolo Maldini', 'Thierry Henry', 'Hakan Şükür', 'Alex de Souza', 'Zico'], guide: 'Futbol efsaneleri. Cevap futbolcunun bilinen adı (ör. soyadı ya da lakabı tek başına).' },
  'final-yemekler': { seeds: ['İskender kebap', 'Mantı', 'Baklava', 'Paella', 'Suşi', 'Ratatouille (yemek)', 'Tiramisu', 'Hünkârbeğendi', 'Lahmacun', 'Künefe', 'Kokoreç', 'Menemen', 'Karnıyarık', 'İmambayıldı', 'Aşure', 'Gazpaço', 'Risotto', 'Fondü', 'Guacamole', 'Kumpir', 'Tantuni', 'Çiğ köfte', 'Kuzu tandır', 'Pastırma', 'Sucuk', 'Simit', 'Boza', 'Salep', 'Ayran', 'Gözleme', 'Börek', 'Kazandibi', 'Tavuk göğsü', 'Sütlaç', 'Lokum', 'Pide', 'Döner kebap', 'Adana kebabı', 'Testi kebabı', 'Mıhlama', 'Hamsi', 'Pizza', 'Lazanya', 'Croissant', 'Borş', 'Gulaş', 'Falafel', 'Humus', 'Ramen', 'Taco', 'Kimchi', 'Moussaka', 'Pad thai'], guide: 'Yemekler: köken, malzeme, yapılış. Cevap yemeğin adı. Çok bilinenleri doğrudan sorma, az bilinen bir ipucuyla sor (orta-zor).' },
  'final-bilim-insanlari': { seeds: ['Aziz Sancar', 'Cahit Arf', 'Marie Curie', 'Nikola Tesla', 'Isaac Newton', 'Galileo Galilei', 'Charles Darwin', 'Albert Einstein', 'Uluğ Bey', 'Ali Kuşçu', 'Gazi Yaşargil', 'Feza Gürsey', 'Behçet Uz', 'Hulusi Behçet', 'Louis Pasteur', 'Alexander Fleming', 'Stephen Hawking', 'Ada Lovelace', 'Harezmi', 'İbn-i Sina'], guide: 'Bilim insanları. Cevap kişinin bilinen soyadı ya da adı (kısa).' },
  'final-romanlar': { seeds: ['Kürk Mantolu Madonna', 'Tutunamayanlar', 'İnce Memed', 'Saatleri Ayarlama Enstitüsü', 'Suç ve Ceza', 'Sefiller', 'Simyacı', 'Masumiyet Müzesi', 'Aylak Adam', 'Çalıkuşu', 'Yaban (roman)', 'Sinekli Bakkal', 'Huzur (roman)', 'Benim Adım Kırmızı', 'Bin Dokuz Yüz Seksen Dört', 'Hayvan Çiftliği', 'Don Kişot', 'Savaş ve Barış', 'Küçük Prens', 'Madame Bovary'], guide: 'Romanlar: yazar, karakter, konu ipuçlarıyla romanın adı. Cevap roman adı (rakamsız).' },
  'final-markalar': { seeds: ['Arçelik', 'Ülker', 'Vestel', 'Turkcell', 'Koton', 'Nike', 'Adidas', 'Apple Inc.', 'Nokia', 'Coca-Cola', 'IKEA', 'Lego', 'Toyota', 'Ferrari', 'Rolex', 'Samsung', 'Starbucks', 'Eti (şirket)', 'Beko', 'Mavi (şirket)'], guide: 'Markalar: kuruluş, köken ülke, logo, ürün ipuçlarıyla marka adı.' },
};
const FINAL_SPECS: Spec[] = Object.entries(FINAL_CATS).map(([id, c]) => ({ id, kind: 'final', mode: 'wiki', target: 6, seeds: c.seeds, guide: c.guide }));

export const ALL_SPECS: Spec[] = [...SPECS, NUMBER_SPEC, ...FINAL_SPECS];

// ------------------------------------------------------------------ Wikipedia

interface Source {
  url: string;
  title: string;
  text: string;
}
const pageCache = new Map<string, Promise<Source | null>>();

async function wikiApi(lang: string, params: Record<string, string>): Promise<any> {
  const u = `https://${lang}.wikipedia.org/w/api.php?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(30_000) });
      if (r.status === 429 || r.status >= 500) {
        await sleep(2000 * (i + 1));
        continue;
      }
      return await r.json();
    } catch {
      await sleep(1500 * (i + 1));
    }
  }
  return {};
}

/** Sayfa düz metni (tr, sonra en). Başlık yönlendirmeleri izlenir; yoksa arama (yalnız başlık eşleşirse). */
export function wikiPage(title: string, lang = 'tr'): Promise<Source | null> {
  const key = `${lang}:${title}`;
  if (!pageCache.has(key)) {
    pageCache.set(
      key,
      (async () => {
        const get = async (t: string) => {
          const j = await wikiApi(lang, { action: 'query', prop: 'extracts', explaintext: '1', redirects: '1', titles: t });
          const p = j?.query?.pages?.[0];
          if (!p || p.missing || !p.extract || p.extract.length < 400) return null;
          return { url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`, title: p.title as string, text: p.extract as string };
        };
        const direct = await get(title);
        if (direct) return direct;
        const core = title.replace(/\s*\(.*\)\s*$/, '');
        const s = await wikiApi(lang, { action: 'query', list: 'search', srsearch: core, srlimit: '3' });
        for (const hit of s?.query?.search ?? []) {
          const t = String(hit.title);
          if (normalize(t.replace(/\s*\(.*\)\s*$/, '')) === normalize(core)) return get(t);
        }
        return null;
      })(),
    );
  }
  return pageCache.get(key)!;
}

async function categoryMembers(cat: string, lang = 'tr'): Promise<string[]> {
  const j = await wikiApi(lang, { action: 'query', list: 'categorymembers', cmtitle: `${lang === 'tr' ? 'Kategori' : 'Category'}:${cat}`, cmlimit: '200', cmnamespace: '0' });
  return (j?.query?.categorymembers ?? []).map((m: { title: string }) => m.title);
}

/** Kaynak metni üretim için kısalt: baştan + (varsa) ilgili bölümler. */
const clip = (t: string, n = 7000) => (t.length <= n ? t : t.slice(0, n));

// ------------------------------------------------------------------ durum

interface Cand {
  /** Taslak (soru alanları) */
  q: Partial<Question> & { question: string; type: Question['type'] };
  sub: string;
  source: string;
  sourceTitle: string;
  evidence: string;
  status: 'pending' | 'accepted' | 'flagged';
  reasons?: string[];
  verdict?: Record<string, unknown>;
  knowPct?: number;
  difficulty?: Difficulty;
  generator: Model;
  verifier: Model;
  /** image: indirilen dosya + kredi */
  credit?: { file: string; author: string; license: string; commons: string; person: string };
}
interface State {
  id: string;
  rounds: number;
  usedSources: string[];
  cands: Cand[];
  p18Missing?: number;
  done: boolean;
}
const statePath = (id: string) => join(FDIR, `${id}.json`);
const loadState = (id: string): State => (existsSync(statePath(id)) ? JSON.parse(readFileSync(statePath(id), 'utf8')) : { id, rounds: 0, usedSources: [], cands: [], done: false });
const saveState = (s: State) => writeFileSync(statePath(s.id), JSON.stringify(s, null, 2));

// ------------------------------------------------------------------ ortak kontroller

const nfold = (s: string) => ` ${normalize(s)} `;
/** Alıntı sayfada geçiyor mu (normalize, kelime sınırı). Kısa alıntıda %100, uzunda kelimelerin ≥%85'i art arda değilse de geçsin. */
function evidenceInText(text: string, ev: string): boolean {
  const t = nfold(text);
  const e = normalize(ev);
  if (e.length < 8) return false;
  if (t.includes(` ${e} `)) return true;
  // Uzun alıntılarda noktalama/boşluk farkı: 6 kelimelik pencerelerin çoğu geçsin
  const w = e.split(' ');
  if (w.length < 8) return false;
  let hit = 0;
  let tot = 0;
  for (let i = 0; i + 6 <= w.length; i += 3) {
    tot++;
    if (t.includes(` ${w.slice(i, i + 6).join(' ')} `)) hit++;
  }
  return tot > 0 && hit / tot >= 0.8;
}

/** Sayfa başlığı sorunun konusuyla eşleşiyor mu (cevap, şıklar dışı soru metni ya da lyric/emoji cevabı). */
function titleMatches(title: string, hay: string): boolean {
  const core = title.replace(/\s*\(.*\)\s*$/, '').replace(/\s+listesi$/i, '');
  if (rootMatch(nfold(hay), core)) return true;
  // Kişi adlarında soyad/ad tek başına geçebilir ("Hagi", "Rüştü"): 4+ harfli bir ad parçası yeter
  return core.split(/\s+/).filter((w) => w.length >= 4).some((w) => rootMatch(nfold(hay), w));
}

function correctOf(q: Cand['q']): string {
  if (q.type === 'number' || q.type === 'final') return String(q.answer ?? '');
  return q.options?.[q.answerIndex ?? -1] ?? '';
}

function precheck(c: Cand): string[] {
  const q = c.q;
  const e: string[] = [];
  if (typeof q.question !== 'string' || q.question.trim().length < 8) e.push('soru metni');
  else if ([...q.question].length > LIMITS.questionMaxChars) e.push('soru uzun');
  for (const re of BANNED) if ([q.question, ...(q.options ?? [])].some((t) => re.test(String(t)))) e.push(`yasak ifade ${re.source}`);
  if (q.type === 'number') {
    if (typeof q.answer !== 'number' || !Number.isFinite(q.answer) || q.answer < 0) e.push('number answer');
    if (q.kind !== 'year' && q.kind !== 'quantity') e.push('kind');
    if (q.kind === 'year' && !Number.isInteger(q.answer)) e.push('yıl tam sayı değil');
    if (typeof q.unit !== 'string' || !q.unit.trim() || [...q.unit].length > 16) e.push('unit');
    if (!NUMBER_CATS.includes(String(q.category))) e.push('category');
    const digits = String(q.answer);
    const evDigits = c.evidence.replace(/[.\s]/g, '').replace(/,/g, '.');
    if (!evDigits.includes(digits)) e.push('sayı alıntıda yok');
    if (/yaklaşık|civarında|kadar|üzeri|aşkın|tahmin/i.test(c.evidence)) e.push('kaynak değeri yaklaşık');
  } else if (q.type === 'final') {
    const a = String(q.answer ?? '');
    if (!a || /[\d\p{P}]/u.test(a.replace(/[\s'’]/g, ' ').replace(/'/g, '')) ) e.push('final cevap rakam/noktalama');
    if (a.split(/\s+/).length > 3 || a.replace(/\s/g, '').length > 20) e.push('final cevap uzun');
    if (answerInQuestion(q.question, a)) e.push('sızıntı');
    for (const al of q.aliases ?? []) if (answerInQuestion(q.question, al)) e.push('sızıntı (alias)');
  } else {
    const n = q.type === 'tf' ? 2 : 4;
    if (!Array.isArray(q.options) || q.options.length !== n) return [...e, 'şık sayısı'];
    if (q.options.some((o) => typeof o !== 'string' || !o.trim())) e.push('boş şık');
    if (new Set(q.options.map((o) => normalize(o))).size !== n) e.push('tekrarlı şık');
    if (q.options.some((o) => [...o].length > LIMITS.optionMaxChars)) e.push('şık uzun');
    if (!Number.isInteger(q.answerIndex) || q.answerIndex! < 0 || q.answerIndex! >= n) e.push('answerIndex');
    else if (answerInQuestion(q.question, q.options[q.answerIndex!]!)) e.push('sızıntı');
    if (q.type === 'emoji') {
      const count = [...new Intl.Segmenter('tr', { granularity: 'grapheme' }).segment(String(q.emoji ?? '').replace(/\s+/g, ''))].length;
      if (!q.emoji || !/\p{Extended_Pictographic}/u.test(q.emoji) || count < 2 || count > 5) e.push('emoji 2-5 değil');
    }
    if (q.type === 'lyric') {
      const lines = String(q.lyric ?? '').split('\n');
      if (!q.lyric || lines.length > LYRIC_MAX_LINES || lines.some((l) => !l.trim() || [...l].length > LYRIC_LINE_MAX_CHARS)) e.push('söz biçimi');
      else if (q.options!.some((o) => o.length > 3 && nfold(q.lyric!).includes(` ${normalize(o)} `))) e.push('şık adı sözde geçiyor');
    }
  }
  if (q.explanation !== undefined && (typeof q.explanation !== 'string' || [...q.explanation].length > EXPLANATION_MAX || /\n/.test(q.explanation))) delete q.explanation;
  return e;
}

// ------------------------------------------------------------------ üretim

const COMMON_RULES = `Kurallar:
- Soruyu ve şıkları YALNIZCA verilen kaynak metindeki bilgilerden yaz; metinde olmayan bilgiyi kullanma, hafızandan ekleme.
- Her soru için "evidence": cevabı gösteren cümleyi kaynak metinden KELİMESİ KELİMESİNE kopyala (en fazla 250 karakter).
- "sourceIndex": kullandığın kaynağın numarası.
- Soru ≤ 90 karakter, şık ≤ 28 karakter. Tek doğru cevap; yanlış şıklar aynı türden, inandırıcı ve gerçek (başka bir şıkkın da doğru sayılabileceği durum olmasın).
- Doğru cevap soru metninde geçmesin ve sorudan çıkarılamasın. Doğru şık en uzun şık olmasın.
- "hepsi", "hiçbiri", "şu anki", "hâlâ", "en son", "güncel", "bugün", "rekor", "nüfus" yasak.
- "explanation": tek cümle, ≤ 80 karakter, kaynaktan doğru bir bilgi (cevabı tekrar etmeden ek bilgi).
- Kitle: 20-30 yaş arası Türk gençleri. "difficulty" tahminin (easy/medium/hard); zor = grubun birkaç kişisinin bileceği, imkânsız değil.
- ${YEAR_RULE}`;

function exampleFor(kind: Kind): string {
  switch (kind) {
    case 'emoji':
      return '{"sourceIndex":1,"type":"emoji","question":"Bu emojiler hangi şarkıyı anlatıyor?","emoji":"🐑🐑","options":["…","…","…","…"],"answerIndex":0,"difficulty":"easy","explanation":"…","evidence":"…"}';
    case 'number':
      return '{"sourceIndex":1,"type":"number","question":"… hangi yıl vizyona girdi?","answer":2004,"kind":"year","unit":"yıl","category":"sinema","difficulty":"medium","explanation":"…","evidence":"… 2004 …"}';
    case 'final':
      return '{"sourceIndex":1,"type":"final","question":"…","answer":"Kısa Cevap","aliases":["Kisa Cevap"],"difficulty":"hard","explanation":"…","evidence":"…"}';
    default:
      return '{"sourceIndex":1,"type":"mcq","question":"…","options":["…","…","…","…"],"answerIndex":2,"difficulty":"medium","explanation":"…","evidence":"…"}';
  }
}

function kindRules(kind: Kind): string {
  if (kind === 'number')
    return `Tip: "type":"number", şık YOK. "answer" sayı (yıl için tam sayı), "kind" "year" ya da "quantity", "unit" dolu, "category" şu listeden en uygun olanı: ${NUMBER_CATS.join(', ')}. Evidence sayıyı kaynaktaki haliyle içermeli.`;
  if (kind === 'final')
    return 'Tip: "type":"final", şık YOK. "answer" 1-3 kelime, en fazla 20 harf, rakam ve noktalama yok, yazması kolay. Yaygın alternatif yazımlar "aliases" dizisinde (yalnız gerçekten farklı yazımlar; büyük/küçük harf ve Türkçe karakter farkı zaten yok sayılır). Soru ipucusuz da bilinebilir ama zor olsun (orta-zor), harf ipuçlarıyla çözülebilsin. Cevap kaynak sayfanın konusu olmalı.';
  if (kind === 'emoji') return 'Tip: "type":"emoji", "emoji" alanında 2-5 emoji (harf/rakam/bayrak emojisi yok), 4 şık.';
  return 'Tip: "type":"mcq", 4 şık.';
}

async function genFromWiki(spec: Spec, st: State, sources: Source[], n: number, gen: Model): Promise<Cand[]> {
  const existing = [...readSub(spec.id), ...st.cands.filter((c) => c.status !== 'flagged').map((c) => c.q as Question)];
  const avoid = existing.slice(-80).map((q) => `- ${q.question}${q.emoji ? ` ${q.emoji}` : ''} → ${correctOf(q as Cand['q'])}`);
  const prompt = `Görev: aşağıdaki kaynak metinlerden "${spec.id}" alt kategorisi için ${n} bilgi yarışması sorusu yaz (Türkçe).
İçerik: ${spec.guide}${AUDIT_GUIDE}
${kindRules(spec.kind)}
${COMMON_RULES}
${focusLine()}
Zaten olan sorular (tekrar etme, aynı eseri/kişiyi aynı açıdan sorma):
${avoid.join('\n') || '(yok)'}

${sources.map((s, i) => `### Kaynak ${i + 1}: ${s.title}\n${clip(s.text)}`).join('\n\n')}

Çıktı: yalnızca ${n} öğeli JSON dizisi. Öğe biçimi:
${exampleFor(spec.kind)}`;
  const arr = extractJson<any[]>(await llm(gen, prompt, { effort: 'medium', timeoutMs: 10 * 60_000 }));
  if (!Array.isArray(arr)) throw new Error('dizi değil');
  const verifier: Model = gen === 'codex' ? 'opus' : 'codex';
  return arr.map((d) => {
    const src = sources[Number(d.sourceIndex) - 1] ?? sources[0]!;
    const { sourceIndex, evidence, ...q } = d;
    void sourceIndex;
    const type = spec.kind === 'number' || spec.kind === 'final' || spec.kind === 'emoji' ? spec.kind : q.type === 'tf' ? 'tf' : 'mcq';
    return { q: { ...q, type, category: spec.kind === 'number' ? q.category : spec.id }, sub: spec.id, source: src.url, sourceTitle: src.title, evidence: String(evidence ?? ''), status: 'pending', generator: gen, verifier, _text: src.text } as Cand & { _text: string };
  });
}

/** Web modu: üretici model sayfayı kendisi bulur; sayfayı biz çekip alıntıyı (ya da sözü) sayfada ararız. */
async function genFromWeb(spec: Spec, st: State, topics: string[], n: number, gen: Model): Promise<Cand[]> {
  const existing = [...readSub(spec.id), ...st.cands.filter((c) => c.status !== 'flagged').map((c) => c.q as Question)];
  const avoid = existing.slice(-80).map((q) => `- ${q.question}${q.lyric ? ` [${q.lyric.replace(/\n/g, ' / ')}]` : ''} → ${correctOf(q as Cand['q'])}`);
  const lyric = spec.kind === 'lyric';
  const prompt = `Görev: "${spec.id}" alt kategorisi için ${n} bilgi yarışması sorusu yaz (Türkçe). WEB ARAMASI kullan.
İçerik: ${spec.guide}${AUDIT_GUIDE}
Konular (bunlardan seç, karışık): ${topics.join(', ')}
KAYNAKTAN ÜRETİM: Önce her soru için güvenilir bir sayfa bul ve aç (${lyric ? 'şarkı sözü sitesi; sözü sayfadan aynen kopyala' : 'Wikipedia, güvenilir haber sitesi ya da resmi kaynak; Ekşi Sözlük/forum yalnızca başka kaynakla desteklenirse'}). Soruyu ve şıkları YALNIZCA o sayfadaki bilgiye dayandır, hafızandan yazma. "source" o sayfanın tam URL'si.
${lyric ? '"type":"lyric", "lyric": en fazla 2 satır (satırlar \\n ile ayrılır, satır ≤ 60 karakter), şıklar 4 şarkı adı ya da 4 sanatçı adı. "evidence": sözün sayfadaki hali. "songTitle": şarkının adı, "artist": sanatçı.' : '"type":"mcq", 4 şık. "evidence": cevabı gösteren cümle sayfadan kelimesi kelimesine.'}
${COMMON_RULES.replace('verilen kaynak metindeki', 'açtığın kaynak sayfadaki').replace('- "sourceIndex": kullandığın kaynağın numarası.\n', '')}
${focusLine()}
Zaten olan sorular (tekrar etme):
${avoid.join('\n') || '(yok)'}

Çıktı: yalnızca ${n} öğeli JSON dizisi. Öğe biçimi:
${lyric ? '{"type":"lyric","question":"Bu sözler hangi şarkıya ait?","lyric":"…\\n…","songTitle":"…","artist":"…","options":["…","…","…","…"],"answerIndex":1,"difficulty":"medium","explanation":"…","source":"https://…","evidence":"…"}' : '{"type":"mcq","question":"…","options":["…","…","…","…"],"answerIndex":0,"difficulty":"easy","explanation":"…","source":"https://…","evidence":"…"}'}`;
  const arr = extractJson<any[]>(await llm(gen, prompt, { web: true, effort: 'medium', timeoutMs: 20 * 60_000 }));
  if (!Array.isArray(arr)) throw new Error('dizi değil');
  const verifier: Model = gen === 'codex' ? 'opus' : 'codex';
  return arr.map((d) => {
    const { source, evidence, songTitle, artist, ...q } = d;
    return { q: { ...q, type: lyric ? 'lyric' : 'mcq', category: spec.id }, sub: spec.id, source: String(source ?? ''), sourceTitle: [songTitle, artist].filter(Boolean).join(' — '), evidence: String(evidence ?? ''), status: 'pending', generator: gen, verifier } as Cand;
  });
}

/** Web kaynaklı adayın sayfasını çek: alıntı sayfada geçmeli (403/engel → kör doğrulayıcının web teyidine bırakılır, işaretlenir). */
async function checkWebSource(c: Cand): Promise<string | null> {
  if (!/^https?:\/\//.test(c.source)) return 'kaynak URL yok';
  const p = await fetchPage(c.source);
  if (p.status === 200) {
    const need = c.q.type === 'lyric' ? c.q.lyric!.split('\n') : [c.evidence];
    if (!need.every((l) => evidenceInText(p.text, l))) return c.q.type === 'lyric' ? 'söz sayfada geçmiyor' : 'alıntı sayfada geçmiyor';
    const hay = `${c.q.question} ${correctOf(c.q)} ${c.sourceTitle}`;
    if (c.q.type === 'lyric' && !rootMatch(p.text, c.sourceTitle.split(' — ')[0] ?? '')) return 'sayfa bu şarkının değil';
    void hay;
    return null;
  }
  (c as Cand & { webOnly?: boolean }).webOnly = true; // sayfa bot engelli: doğrulayıcı web'de aynı bilgiyi bulmalı
  return null;
}

// ------------------------------------------------------------------ kör doğrulama (diğer model + web)

async function blindVerify(cands: Cand[], verifier: Model): Promise<void> {
  const items = cands.map((c, i) => {
    const q = c.q;
    const n = i + 1;
    if (q.type === 'number') return { c, line: `${n}. [sayı] ${q.question} (birim: ${q.unit})`, shuffled: null as string[] | null };
    if (q.type === 'final') return { c, line: `${n}. [açık uçlu, kısa cevap] ${q.question}`, shuffled: null };
    const opts = shuffled(q.options!);
    const extra = q.type === 'emoji' ? ` [emoji: ${q.emoji}]` : q.type === 'lyric' ? ` [söz: ${q.lyric!.replace(/\n/g, ' / ')}]` : '';
    return { c, line: `${n}. ${q.question}${extra}\n   Şıklar: ${opts.map((o) => JSON.stringify(o)).join(' | ')}`, shuffled: opts };
  });
  const prompt = `Aşağıdaki bilgi yarışması sorularını cevapla. Cevap anahtarı verilmedi. Her soru için WEB ARAMASI yaparak güvenilir bir kaynakta doğru cevabı bul; hafızana güvenme.
Her soru için:
- answer: şıklı sorularda şıklardan biri aynen; sayı sorularında yalnız sayı; açık uçluda kısa cevap
- confidence: 1-5 (kaynakta açıkça gördüysen 5)
- multipleDefensible: başka bir şık da doğru/savunulabilir mi ya da soru belirsiz mi (sayı sorusunda: kaynaklar farklı değer veriyor mu, değer yaklaşık mı, hangi yılın kastedildiği belirsiz mi)
- timeSensitive: cevap zamanla değişebilir mi
- knowPct: "20-30 yaş arası Türk gençlerinden bu soruyu bilenlerin oranı yüzde kaç?" (0–100, şıktan tahmin şansını katma)
- url: cevabı gördüğün sayfa

${items.map((x) => x.line).join('\n')}

Çıktı: [{"n":1,"answer":"…","confidence":5,"multipleDefensible":false,"timeSensitive":false,"knowPct":40,"url":"https://…"}] biçiminde JSON dizisi.`;
  const arr = extractJson<any[]>(await llm(verifier, prompt, { web: true, effort: 'medium', timeoutMs: 25 * 60_000 }));
  items.forEach((x, i) => {
    const v = (Array.isArray(arr) ? arr : []).find((a) => Number(a.n) === i + 1);
    const c = x.c;
    c.verdict = v;
    const reasons: string[] = [];
    if (!v) reasons.push('doğrulayıcı yanıt yok');
    else {
      const key = correctOf(c.q);
      let right: boolean;
      if (c.q.type === 'number') {
        const got = Number(String(v.answer).replace(/[^\d.]/g, ''));
        const want = Number(c.q.answer);
        right = c.q.kind === 'year' ? got === want : Math.abs(got - want) <= Math.max(1, want * 0.01);
      } else if (c.q.type === 'final') {
        const ok = [key, ...(c.q.aliases ?? [])].map((a) => normalizeAnswer(a));
        right = ok.includes(normalizeAnswer(String(v.answer ?? '')));
      } else right = normalize(String(v.answer ?? '')) === normalize(key);
      if (!right) reasons.push('doğrulayıcının cevabı farklı');
      if (!(Number(v.confidence) >= 4)) reasons.push(`confidence ${v.confidence}`);
      if (v.multipleDefensible === true) reasons.push('birden fazla savunulabilir');
      if (v.timeSensitive === true) reasons.push('zamana bağlı');
      const pct = Number(v.knowPct);
      const d = difficultyFromPct(Number.isFinite(pct) ? pct : 50);
      c.knowPct = pct;
      if (d === 'obscure') reasons.push(`çok obskür (%${pct})`);
      else c.difficulty = d;
      if (c.q.type === 'final' && pct > 75) reasons.push(`final için fazla kolay (%${pct})`);
    }
    if (reasons.length) {
      c.status = 'flagged';
      c.reasons = [...(c.reasons ?? []), ...reasons];
    }
  });
}

/** "Bu açıklama bu soruyla ilgili ve doğru mu?" — emin değilse açıklama silinir. */
async function checkExplanations(cands: Cand[], model: Model): Promise<void> {
  const list = cands.filter((c) => c.q.explanation);
  if (!list.length) return;
  const prompt = `Her soru için: Bu açıklama bu soruyla ilgili ve doğru mu? Başka bir şeyden bahsediyorsa, yanlış ya da doğrulanamaz bilgi içeriyorsa ya da emin değilsen false.
${list.map((c, i) => `${i + 1}. Soru: ${c.q.question}\n   Doğru cevap: ${JSON.stringify(correctOf(c.q))}\n   Açıklama: ${JSON.stringify(c.q.explanation)}`).join('\n')}
Çıktı: [{"n":1,"ok":true}] biçiminde JSON dizisi.`;
  const arr = extractJson<{ n: number; ok: boolean }[]>(await llm(model, prompt, { effort: 'low', timeoutMs: 8 * 60_000 }));
  list.forEach((c, i) => {
    if ((Array.isArray(arr) ? arr : []).find((a) => Number(a.n) === i + 1)?.ok !== true) delete c.q.explanation;
  });
}

// ------------------------------------------------------------------ alt kategori çalıştırma

/** Konu sayfaları: tohum adları + kategori üyeleri (karışık). */
async function sourcePool(spec: Spec): Promise<string[]> {
  const fromCats = (await Promise.all((spec.cats ?? []).map((c) => categoryMembers(c)))).flat();
  return [...new Set([...(spec.seeds ?? []), ...shuffled(fromCats)])];
}

function bankDedupe(): Dedupe {
  return new Dedupe(allQuestions().map((q) => ({ ...q, options: q.options ?? [], answerIndex: q.answerIndex ?? -1 })) as never);
}
/** Final ve sayı soruları için cevap tekilliği / tekrar anahtarı. */
const answerKey = (q: Cand['q']) => (q.type === 'final' ? `final:${normalizeAnswer(String(q.answer))}` : q.type === 'number' ? `num:${normalize(q.question)}` : '');

/** Tekrar denetimi girdisi: söz sorularında metin hep aynı, ayırt eden söz + cevap. */
const dq = (q: Cand['q']) => ({ ...q, question: q.type === 'lyric' ? `${q.question} ${q.lyric ?? ''} ${correctOf(q)}` : q.question, options: q.options ?? [], answerIndex: q.answerIndex ?? -1 }) as never;

const accepted = (st: State) => st.cands.filter((c) => c.status === 'accepted');

/** Seçilebilir havuz hedefin bu kadar katına ulaşınca dur (zorluk dağılımı için pay). */
const POOL_FACTOR = 1.35;
const MAX_ROUNDS = Number(process.env.MAX_ROUNDS ?? 12);

/** Zorluk odaklı tamamlama: DIFF_FOCUS=easy|hard, FOCUS_N=o zorluktan hedeflenen kabul sayısı. */
const FOCUS = process.env.DIFF_FOCUS as Difficulty | undefined;
const FOCUS_N = Number(process.env.FOCUS_N ?? 0);
const focusLine = () =>
  FOCUS === 'easy'
    ? 'BU TURDA YALNIZCA KOLAY sorular yaz: 20-30 yaş Türk gençlerinin en az %60\'ının bileceği, çok tanınan konular/şarkılar/kişiler/olaylar (hit şarkılar, herkesin bildiği lakap ve olaylar).'
    : FOCUS === 'hard'
      ? 'BU TURDA YALNIZCA ZOR sorular yaz: grubun yalnızca birkaç kişisinin bileceği (bilme oranı %10–30) ama imkânsız olmayan ayrıntılar.'
      : 'Zorluk karışımı yaklaşık: %40 kolay, %40 orta, %20 zor.';
/** Ek tamamlama: EXTRA_N=bu koşuda eklenecek kabul sayısı (havuz zaten doluysa). */
const EXTRA_N = Number(process.env.EXTRA_N ?? 0);
const extraBase = new Map<string, number>();
/** Denetim (fun-audit) ölçütleri üretim talimatına da eklenir: elenme oranını düşürür. */
const AUDIT_GUIDE = EXTRA_N
  ? '\nDENETİM ÖLÇÜTLERİ (zorunlu): 20-30 yaşında arkadaşlar partide bu soruya tepki vermeli (çok bilinen şarkı/video/marka/kişi; niş ayrıntı, kurum içi bilgi, kampanya adı ya da sergi gibi detay yok). Tek doğru cevap; başka şık savunulamaz. Soru metnindeki her bilgi (yıl dahil) kaynakta açıkça yazmalı, çıkarım yok. Emoji sorularında emojiler yalnız doğru şarkıyı açıkça çağrıştırmalı, diğer şıklara uymamalı.'
  : '';
const keepGoing = (st: State, spec: Spec) => {
  if (EXTRA_N) {
    if (!extraBase.has(spec.id)) extraBase.set(spec.id, accepted(st).length);
    return accepted(st).length < extraBase.get(spec.id)! + EXTRA_N;
  }
  return FOCUS ? accepted(st).filter((c) => c.difficulty === FOCUS).length < FOCUS_N : accepted(st).length < Math.ceil(spec.target * POOL_FACTOR);
};

async function runSpec(spec: Spec, dedupe: Dedupe, keys: Set<string>): Promise<State> {
  const st = loadState(spec.id);
  if (st.done) return st;
  for (const c of accepted(st)) {
    dedupe.add(dq(c.q));
    if (answerKey(c.q)) keys.add(answerKey(c.q));
  }
  if (spec.mode === 'wikidata') return runCelebs(spec, st, dedupe);
  // Üretici/doğrulayıcı: wiki modunda Opus metinden üretir, Codex web'le doğrular; web modunda tersi (Opus yükünü dengeler)
  const gen: Model = spec.mode === 'wiki' ? 'opus' : 'codex';
  const verifier: Model = gen === 'opus' ? 'codex' : 'opus';
  const pool = spec.mode === 'wiki' ? await sourcePool(spec) : [];
  let exhausted = false;
  /** Kör doğrulama + açıklama denetimi + son tekrar kontrolü; hata olursa adaylar 'pending' kalır (sonraki koşuda yeniden denenir). */
  const verify = async (live: Cand[]) => {
    try {
      await blindVerify(live, verifier);
      const ok = live.filter((c) => c.status !== 'flagged');
      if (ok.length) await checkExplanations(ok, verifier);
      for (const c of live) {
        if (c.status === 'flagged') continue;
        const dup = dedupe.find(dq(c.q));
        if (dup || (answerKey(c.q) && keys.has(answerKey(c.q)))) {
          c.status = 'flagged';
          c.reasons = ['tekrar (aynı turda)'];
          continue;
        }
        c.status = 'accepted';
        dedupe.add(dq(c.q));
        if (answerKey(c.q)) keys.add(answerKey(c.q));
      }
    } catch (e) {
      if (e instanceof LimitError) throw e;
      log(`${spec.id}: doğrulama hatası: ${(e as Error).message}`);
      for (const c of live) c.status = 'pending';
    }
  };
  const pending = st.cands.filter((c) => c.status === 'pending');
  for (let i = 0; i < pending.length; i += 10) {
    await verify(pending.slice(i, i + 10));
    saveState(st);
  }
  while (keepGoing(st, spec) && st.rounds < MAX_ROUNDS) {
    st.rounds++;
    const need = Math.ceil(spec.target * POOL_FACTOR) - accepted(st).length;
    const n = FOCUS || EXTRA_N ? 8 : Math.min(10, need + Math.max(3, Math.ceil(need * 0.5)));
    let cands: (Cand & { _text?: string })[] = [];
    try {
      if (spec.mode === 'wiki') {
        const srcs: Source[] = [];
        // Zorluk odaklı turda sayfalar yeniden kullanılabilir (aynı sayfadan farklı zorlukta soru)
        for (const title of FOCUS || EXTRA_N ? shuffled(pool) : pool) {
          if (srcs.length >= (spec.kind === 'final' || spec.kind === 'number' ? 5 : 3)) break;
          if (!FOCUS && !EXTRA_N && st.usedSources.includes(title)) continue;
          if (!st.usedSources.includes(title)) st.usedSources.push(title);
          const s = await wikiPage(title);
          if (s) srcs.push(s);
        }
        if (!srcs.length) {
          log(`${spec.id}: kaynak kalmadı`);
          exhausted = true;
          break;
        }
        cands = await genFromWiki(spec, st, srcs, n, gen);
      } else cands = await genFromWeb(spec, st, shuffled(spec.topics ?? []).slice(0, 6), n, gen);
    } catch (e) {
      if (e instanceof LimitError) throw e;
      log(`${spec.id}: tur ${st.rounds} üretim hatası: ${(e as Error).message}`);
      saveState(st);
      continue;
    }
    const live: Cand[] = [];
    for (const c of cands) {
      const reasons = precheck(c);
      if (!reasons.length) {
        if (spec.mode === 'wiki') {
          if (!evidenceInText(c._text ?? '', c.evidence)) reasons.push('alıntı kaynakta yok');
          const hay = `${c.q.question} ${correctOf(c.q)} ${c.evidence}`;
          if (!titleMatches(c.sourceTitle, `${c.q.question} ${correctOf(c.q)}`) && !titleMatches(c.sourceTitle, hay)) reasons.push('kaynak başlığı soru konusuyla eşleşmiyor');
        } else {
          const w = await checkWebSource(c);
          if (w) reasons.push(w);
        }
        const dup = dedupe.find(dq(c.q));
        if (dup) reasons.push(`tekrar: ${dup}`);
        const k = answerKey(c.q);
        if (k && keys.has(k)) reasons.push('aynı cevap/soru zaten var');
      }
      delete c._text;
      if (reasons.length) st.cands.push({ ...c, status: 'flagged', reasons: ['ön denetim', ...reasons] });
      else live.push(c);
    }
    if (live.length) {
      await verify(live);
      st.cands.push(...live);
    }
    log(`${spec.id}: tur ${st.rounds} · üretilen ${cands.length}, kabul toplam ${accepted(st).length}/${spec.target}, flag ${st.cands.filter((c) => c.status === 'flagged').length} · ${JSON.stringify(usage)}`);
    saveState(st);
  }
  // Bitti sayılması: hedef havuz doldu, kaynak kalmadı ya da tur sınırı (MAX_ROUNDS ortam değişkeniyle denemede bitti sayılmaz)
  st.done = accepted(st).length >= Math.ceil(spec.target * POOL_FACTOR) || exhausted || (st.rounds >= MAX_ROUNDS && !process.env.MAX_ROUNDS);
  saveState(st);
  return st;
}

// ------------------------------------------------------------------ Ünlüyü bil (Wikidata P18)

async function sparql(q: string): Promise<any[]> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { ...UA, Accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(90_000) });
      if (r.ok) return (await r.json()).results.bindings;
    } catch {
      /* yeniden dene */
    }
    await sleep(3000);
  }
  return [];
}

const OCC: Record<string, string> = { Q33999: 'oyuncu', Q10800557: 'oyuncu', Q177220: 'şarkıcı', Q488205: 'şarkıcı', Q937857: 'futbolcu', Q3665646: 'basketbolcu', Q15117302: 'voleybolcu', Q947873: 'sunucu', Q17125263: 'YouTuber', Q2405480: 'oyuncu' };

interface Person {
  qid: string;
  name: string;
  occ: string;
  /** Wikidata'daki tüm (eşlenen) meslekler */
  occs?: string[];
  gender: string;
  sl: number;
  image?: string;
  trwiki?: string;
}

/** Ünlüyü bil şıkları: aynı asıl meslek + cinsiyet; oyuncu/şarkıcı karışmasın (kişinin ikinci mesleği şık türünü bozmasın). */
export function peersFor(p: Person, pool: Person[], exclude: Set<string>): Person[] {
  const clash: Record<string, string> = { oyuncu: 'şarkıcı', şarkıcı: 'oyuncu' };
  const bad = clash[p.occ];
  return pool
    .filter((x) => x.qid !== p.qid && x.occ === p.occ && x.gender === p.gender && !exclude.has(normalize(x.name)) && !(bad && (x.occs ?? []).includes(bad)))
    .sort((a, b) => Math.abs(a.sl - p.sl) - Math.abs(b.sl - p.sl))
    .slice(0, 8);
}

async function celebPool(): Promise<{ withImg: Person[]; missing: number }> {
  const occVals = Object.keys(OCC).map((q) => `wd:${q}`).join(' ');
  // 1) Hafif SPARQL (ağır birleşimler zaman aşımına düşüyor): Türk vatandaşı + meslek + sitelink
  const rows = await sparql(`SELECT ?p ?occ ?sl WHERE { VALUES ?occ { ${occVals} } ?p wdt:P106 ?occ ; wdt:P27 wd:Q43 ; wikibase:sitelinks ?sl . FILTER(?sl >= 12) }`);
  const base = new Map<string, { occ: string; sl: number }>();
  for (const r of rows) {
    const qid = r.p.value.split('/').pop();
    if (!base.has(qid)) base.set(qid, { occ: OCC[r.occ.value.split('/').pop()]!, sl: Number(r.sl.value) });
  }
  // 2) Ayrıntı: wbgetentities (P18, P21, P570, tr etiketi, trwiki)
  const by = new Map<string, Person>();
  const ids = [...base.keys()];
  for (let i = 0; i < ids.length; i += 50) {
    const u = `https://www.wikidata.org/w/api.php?${new URLSearchParams({ action: 'wbgetentities', format: 'json', ids: ids.slice(i, i + 50).join('|'), props: 'labels|claims|sitelinks', languages: 'tr|en', sitefilter: 'trwiki' })}`;
    const j = await (await fetch(u, { headers: UA })).json().catch(() => ({}));
    for (const [qid, e] of Object.entries<any>(j.entities ?? {})) {
      if (e.claims?.P570) continue; // yaşamıyor
      const tw = e.sitelinks?.trwiki?.title;
      const name = e.labels?.tr?.value ?? e.labels?.en?.value;
      if (!tw || !name) continue;
      const g = e.claims?.P21?.[0]?.mainsnak?.datavalue?.value?.id;
      const img = e.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
      const b = base.get(qid)!;
      // Asıl meslek: tercih edilen (preferred) ya da ilk P106 kaydı; OCC'de karşılığı olan ilk meslek
      const p106 = ((e.claims?.P106 ?? []) as any[]).slice().sort((x, y) => (y.rank === 'preferred' ? 1 : 0) - (x.rank === 'preferred' ? 1 : 0));
      const mapped = p106.map((c) => OCC[c.mainsnak?.datavalue?.value?.id]).filter(Boolean) as string[];
      const primary = mapped[0] ?? b.occ;
      by.set(qid, { qid, name, occ: primary, occs: [...new Set(mapped)], gender: g === 'Q6581072' ? 'k' : 'e', sl: b.sl, trwiki: `https://tr.wikipedia.org/wiki/${encodeURIComponent(tw.replace(/ /g, '_'))}`, ...(img ? { image: `http://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(img)}` } : {}) });
    }
  }
  // Ünlü havuzu: her meslek grubundan sitelink sırasıyla ilk 40 (sporcular sitelink'te baskın, karışık olsun)
  const group = (o: string) => (['futbolcu', 'basketbolcu', 'voleybolcu'].includes(o) ? 'sporcu' : o === 'YouTuber' || o === 'sunucu' ? 'yayıncı' : o);
  const all: Person[] = [];
  for (const g of ['oyuncu', 'şarkıcı', 'sporcu', 'yayıncı']) all.push(...[...by.values()].filter((p) => group(p.occ) === g).sort((a, b) => b.sl - a.sl).slice(0, 40));
  return { withImg: all.filter((p) => p.image), missing: all.filter((p) => !p.image).length };
}

async function commonsInfo(fileUrl: string): Promise<{ thumb: string; author: string; license: string; page: string } | null> {
  const file = decodeURIComponent(fileUrl.split('/').pop()!);
  const j = await (await fetch(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '720', titles: `File:${file}` })}`, { headers: UA })).json();
  const ii = j?.query?.pages?.[0]?.imageinfo?.[0];
  if (!ii?.thumburl) return null;
  const strip = (s: string) => String(s ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return { thumb: ii.thumburl, author: strip(ii.extmetadata?.Artist?.value) || 'bilinmiyor', license: strip(ii.extmetadata?.LicenseShortName?.value) || 'bilinmiyor', page: ii.descriptionurl };
}

async function runCelebs(spec: Spec, st: State, dedupe: Dedupe): Promise<State> {
  void dedupe;
  const { withImg, missing } = await celebPool();
  st.p18Missing = missing;
  const imgDir = join(DATA, 'images', 'unlu');
  mkdirSync(imgDir, { recursive: true });
  const bankNames = new Set(readSub(spec.id).map((q) => normalize(q.options![q.answerIndex!]!)));
  const tried = new Set(st.cands.map((c) => c.sourceTitle));
  const people = shuffled(withImg).filter((p) => !tried.has(p.name) && !bankNames.has(normalize(p.name)));
  for (let i = 0; i < people.length && accepted(st).length < Math.ceil(spec.target * POOL_FACTOR); i += 6) {
    const batch: Cand[] = [];
    for (const p of people.slice(i, i + 6)) {
      const info = await commonsInfo(p.image!).catch(() => null);
      if (!info || !/CC|Public domain|PD|GFDL/i.test(info.license)) {
        st.cands.push({ q: { type: 'image', question: 'Fotoğraftaki ünlü kim?' }, sub: spec.id, source: p.trwiki ?? '', sourceTitle: p.name, evidence: '', status: 'flagged', reasons: [`görsel lisansı uygun değil/okunamadı (${info?.license ?? '-'})`], generator: 'codex', verifier: 'codex' });
        continue;
      }
      const buf = Buffer.from(await (await fetch(info.thumb, { headers: UA })).arrayBuffer());
      const slug = normalize(p.name).replace(/ /g, '-');
      const ext = /\.png$/i.test(info.thumb) ? 'png' : 'jpg';
      const rel = `unlu/${slug}-${createHash('sha1').update(buf).digest('hex').slice(0, 6)}.${ext}`;
      writeFileSync(join(DATA, 'images', rel), buf);
      // Şıklar: aynı ASIL meslek ve cinsiyetten, ünlülüğü yakın 3 kişi (oyuncuya şarkıcı şık verilmez)
      const distract = shuffled(peersFor(p, withImg, bankNames)).slice(0, 3).map((x) => x.name);
      if (distract.length < 3) continue;
      const options = shuffled([p.name, ...distract]);
      batch.push({
        q: { type: 'image', question: 'Fotoğraftaki ünlü kim?', options, answerIndex: options.indexOf(p.name), image: rel, imageFocus: '50% 25%', category: spec.id },
        sub: spec.id,
        source: p.trwiki ?? '',
        sourceTitle: p.name,
        evidence: `Wikidata ${p.qid} P18`,
        status: 'pending',
        generator: 'codex',
        verifier: 'codex',
        credit: { file: rel, author: info.author, license: info.license, commons: info.page, person: p.name },
      });
    }
    // Doğrulama: Codex fotoğrafla — yüz net mi, tek kişi mi, kim (şıklardan), bilme oranı
    for (const c of batch) {
      if (c.q.options!.some((o) => [...o].length > LIMITS.optionMaxChars)) {
        c.status = 'flagged';
        c.reasons = ['şık uzun'];
        continue;
      }
      try {
        const opts = shuffled(c.q.options!);
        const raw = await llm('codex', `Fotoğrafa bak. Sorular:
1) faceClear: fotoğrafta yüzü net görünen TEK bir kişi var mı (yüz küçük/bulanık/yan profil/gözlüklü-maskeli değil)? true/false
2) answer: bu kişi şıklardan hangisi? Şıklar: ${opts.map((o) => JSON.stringify(o)).join(' | ')} (web'de arayıp fotoğraflarla karşılaştırabilirsin)
3) confidence: 1-5
4) knowPct: 20-30 yaş arası Türk gençlerinden bu kişiyi FOTOĞRAFTAN tanıyanların oranı yüzde kaç? (0–100)
Çıktı: {"faceClear":true,"answer":"…","confidence":5,"knowPct":60}`, { images: [join(DATA, 'images', c.q.image!)], web: true, effort: 'medium', timeoutMs: 10 * 60_000 });
        const v = extractJson<{ faceClear: boolean; answer: string; confidence: number; knowPct: number }>(raw);
        c.verdict = v as never;
        const reasons: string[] = [];
        if (v.faceClear !== true) reasons.push('yüz net değil');
        if (normalize(String(v.answer)) !== normalize(correctOf(c.q))) reasons.push('doğrulayıcının cevabı farklı');
        if (!(Number(v.confidence) >= 4)) reasons.push(`confidence ${v.confidence}`);
        const d = difficultyFromPct(Number(v.knowPct));
        c.knowPct = Number(v.knowPct);
        if (d === 'obscure') reasons.push(`çok obskür (%${v.knowPct})`);
        else c.difficulty = d;
        c.status = reasons.length ? 'flagged' : 'accepted';
        if (reasons.length) c.reasons = reasons;
      } catch (e) {
        c.status = 'flagged';
        c.reasons = [`doğrulama hatası: ${(e as Error).message}`];
      }
      st.cands.push(c);
    }
    log(`unluyu-bil: kabul ${accepted(st).length}/${spec.target}, flag ${st.cands.filter((c) => c.status === 'flagged').length}, P18 yok ${missing} · ${JSON.stringify(usage)}`);
    saveState(st);
  }
  st.done = true;
  saveState(st);
  return st;
}

// ------------------------------------------------------------------ seçim + yazma

function pick(list: Cand[], target: number): Cand[] {
  const want = { easy: Math.round(target * 0.4), medium: Math.round(target * 0.4), hard: target - Math.round(target * 0.4) * 2 };
  const by = (d: Difficulty) => list.filter((c) => c.difficulty === d);
  const out = [...by('hard').slice(0, want.hard), ...by('medium').slice(0, want.medium), ...by('easy').slice(0, want.easy)];
  // Eksik zor → orta, sonra kolay (uydurma yok)
  for (const d of ['medium', 'easy', 'hard'] as Difficulty[]) for (const c of by(d)) if (out.length < target && !out.includes(c)) out.push(c);
  return out;
}

function select(ids: string[]) {
  const credits: string[] = [];
  const flagged: unknown[] = [];
  const summary: Record<string, unknown> = {};
  const writes = new Map<string, Question[]>();
  // Seçim her zaman HEAD'deki bankadan başlar (yeniden çalıştırınca soru iki kez eklenmez)
  const fromHead = (sub: string): Question[] => {
    try {
      return JSON.parse(execSync(`git show HEAD:data/questions/${sub}.json`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch {
      return [];
    }
  };
  const getList = (sub: string) => writes.get(sub) ?? (writes.set(sub, fromHead(sub)), writes.get(sub)!);
  for (const spec of ALL_SPECS.filter((s) => !ids.length || ids.includes(s.id))) {
    const st = loadState(spec.id);
    const acc = accepted(st);
    let chosen: Cand[];
    if (spec.kind === 'number') {
      // Yarı yıl, yarı miktar
      const half = spec.target / 2;
      chosen = [...pick(acc.filter((c) => c.q.kind === 'year'), half), ...pick(acc.filter((c) => c.q.kind === 'quantity'), half)];
    } else chosen = pick(acc, spec.target);
    for (const c of chosen) {
      const sub = spec.kind === 'number' ? String(c.q.category) : spec.id;
      const list = getList(sub);
      const [id] = nextIds(sub, list, 1);
      const { category: _c, difficulty: _d, ...rest } = c.q as Question;
      void _c, _d;
      const q: Question = { ...rest, id: id!, category: sub, difficulty: c.difficulty! } as Question;
      if (q.type === 'number' || q.type === 'final') {
        delete (q as Partial<Question>).options;
        delete (q as Partial<Question>).answerIndex;
      }
      if (c.source && /^https?:\/\//.test(c.source)) q.source = c.source;
      list.push(q);
      (c as Cand & { id?: string }).id = id;
      if (c.credit) credits.push(`| ${c.credit.person} | \`${c.credit.file}\` | ${c.credit.author.replace(/\|/g, '/')} | ${c.credit.license} | ${c.credit.commons} |`);
    }
    for (const c of st.cands.filter((x) => x.status === 'flagged' || x.status === 'pending')) flagged.push({ subcategory: spec.id, generator: c.generator, verifier: c.verifier, reasons: c.reasons ?? ['beklemede'], question: c.q, correctAnswer: correctOf(c.q), source: c.source, evidence: c.evidence, verdict: c.verdict });
    const dist = { easy: 0, medium: 0, hard: 0 } as Record<Difficulty, number>;
    for (const c of chosen) dist[c.difficulty!]++;
    summary[spec.id] = { generated: st.cands.length, flagged: st.cands.filter((c) => c.status === 'flagged').length, accepted: acc.length, added: chosen.length, ...dist, ...(st.p18Missing !== undefined ? { p18Missing: st.p18Missing } : {}) };
    saveState(st);
  }
  for (const [sub, list] of writes) writeSub(sub, list);
  writeFileSync(join(REVIEW, 'flagged-fun.json'), JSON.stringify(flagged, null, 2) + '\n', 'utf8');
  if (credits.length) {
    const f = join(DATA, 'images', 'CREDITS.md');
    const head = '# Görsel kaynakları\n\nÜnlüyü bil fotoğrafları Wikimedia Commons\'tan (Wikidata P18). Her dosyanın yazarı ve lisansı:\n\n| Kişi | Dosya | Yazar | Lisans | Commons |\n|---|---|---|---|---|\n';
    writeFileSync(f, head + credits.join('\n') + '\n', 'utf8');
  }
  writeFileSync(join(FDIR, 'summary.json'), JSON.stringify(summary, null, 2));
  console.table(summary);
}

// ------------------------------------------------------------------ main

/** Bankadaki Ünlüyü bil sorularının şıklarını asıl meslek kuralına göre denetle; uymayanları yenile ve fotoğrafla yeniden doğrulat. */
async function reoptionCelebs() {
  const { withImg } = await celebPool();
  const byName = new Map(withImg.map((p) => [normalize(p.name), p]));
  const list = readSub('unluyu-bil');
  const answers = new Set(list.map((q) => normalize(q.options![q.answerIndex!]!)));
  let changed = 0;
  let dropped = 0;
  const out: Question[] = [];
  for (const q of list) {
    const p = byName.get(normalize(q.options![q.answerIndex!]!));
    if (!p) {
      out.push(q);
      continue;
    }
    const valid = new Set(peersFor(p, withImg, new Set()).map((x) => normalize(x.name)));
    const okAll = q.options!.every((o, i) => i === q.answerIndex || (valid.has(normalize(o)) || (() => {
      const x = byName.get(normalize(o));
      const clash: Record<string, string> = { oyuncu: 'şarkıcı', şarkıcı: 'oyuncu' };
      return !!x && x.occ === p.occ && x.gender === p.gender && !(clash[p.occ] && (x.occs ?? []).includes(clash[p.occ]!));
    })()));
    if (okAll) {
      out.push(q);
      continue;
    }
    const distract = shuffled(peersFor(p, withImg, answers)).slice(0, 3).map((x) => x.name);
    if (distract.length < 3) {
      out.push(q);
      continue;
    }
    const options = shuffled([p.name, ...distract]);
    const nq = { ...q, options, answerIndex: options.indexOf(p.name) };
    const opts = shuffled(options);
    try {
      const v = extractJson<{ answer: string; confidence: number }>(
        await llm('codex', `Fotoğrafa bak. Bu kişi şıklardan hangisi? Şıklar: ${opts.map((o) => JSON.stringify(o)).join(' | ')} (web'de arayıp karşılaştırabilirsin). Çıktı: {"answer":"…","confidence":5}`, { images: [join(DATA, 'images', q.image!)], web: true, effort: 'medium', timeoutMs: 10 * 60_000 }),
      );
      if (normalize(String(v.answer)) === normalize(p.name) && Number(v.confidence) >= 4) {
        out.push(nq);
        changed++;
      } else {
        dropped++;
        log(`unluyu-bil ${q.id}: yeni şıklarla doğrulanamadı, eski şıklar korunuyor`);
        out.push(q);
      }
    } catch (e) {
      if (e instanceof LimitError) throw e;
      out.push(q);
    }
  }
  writeSub('unluyu-bil', out);
  log(`unluyu-bil şık düzeltme: ${changed} soru yenilendi, ${dropped} doğrulanamadı (eski kaldı)`);
}

/** Rapor örnekleri: HEAD'de olmayan (yeni eklenen) sorulardan rastgele. */
function samples() {
  const headIds = new Set<string>();
  const fresh = (sub: string) => {
    let old: Question[] = [];
    try {
      old = JSON.parse(execSync(`git show HEAD:data/questions/${sub}.json`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch {
      /* yeni dosya */
    }
    for (const q of old) headIds.add(q.id);
    return readSub(sub).filter((q) => !headIds.has(q.id));
  };
  const pickN = (l: Question[], n: number) => shuffled(l).slice(0, n);
  const fun = SPECS.filter((s) => s.id !== 'sarki-sozu' && s.id !== 'unluyu-bil').flatMap((s) => pickN(fresh(s.id), 3));
  const num = pickN(NUMBER_CATS.flatMap((c) => fresh(c).filter((q) => q.type === 'number')), 10);
  const fin = FINAL_SPECS.flatMap((s) => pickN(fresh(s.id), 2));
  writeFileSync(join(REVIEW, 'samples-fun.json'), JSON.stringify(fun, null, 2) + '\n');
  writeFileSync(join(REVIEW, 'samples-number.json'), JSON.stringify(num, null, 2) + '\n');
  writeFileSync(join(REVIEW, 'samples-final.json'), JSON.stringify(fin, null, 2) + '\n');
  console.log(`samples: fun ${fun.length}, number ${num.length}, final ${fin.length}`);
}

async function main() {
  const [cmd, ...ids] = process.argv.slice(2);
  if (cmd === 'select') return select(ids);
  if (cmd === 'samples') return samples();
  if (cmd === 'reoption') return reoptionCelebs();
  if (cmd !== 'run') return console.log('kullanım: fun.ts <run|select> [id…]');
  const dedupe = bankDedupe();
  const keys = new Set<string>(allQuestions().filter((q) => q.type === 'final').map((q) => `final:${normalizeAnswer(String(q.answer))}`));
  const specs = ALL_SPECS.filter((s) => !ids.length || ids.includes(s.id));
  const conc = Number(process.env.SUB_CONCURRENCY ?? 4);
  const queue = [...specs];
  let doneCount = 0;
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try {
        const st = await runSpec(s, dedupe, keys);
        doneCount++;
        log(`✓ ${s.id}: kabul ${accepted(st).length}/${s.target} (üretilen ${st.cands.length}, flag ${st.cands.filter((c) => c.status === 'flagged').length})`);
        if (process.env.PROGRESS_TG && doneCount % 3 === 0) await notify(`${doneCount}/${specs.length} alt kategori · kabul ${accepted(st).length}/${s.target} (${s.id})`);
      } catch (e) {
        if (e instanceof LimitError) {
          log(`⛔ Claude kullanım limiti: ${e.message} — durum korundu, limit sıfırlanınca aynı komutla devam`);
          queue.length = 0;
          return;
        }
        log(`✗ ${s.id}: ${(e as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: conc }, worker));
  log(`bitti · kullanım ${JSON.stringify(usage)}`);
}

await main();
