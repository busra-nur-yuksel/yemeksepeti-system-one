# Şanslı Tabak — Yemeksepeti Jev / System One Chrome Eklentisi

> **Deneyim Mühendisliği Akademik Projesi · Bağımsız Chrome Eklentisi (Manifest V3)**  
> Yemeksepeti'nde menüler arasında karar veremeyen kullanıcı için, sayfadaki gerçek inceleme ve etkileşim verilerinden hareketle sınırlı aday havuzundan **tek tıkla yalnızca bir yemek** seçen ince karar katmanı.

> **Önemli Not:** **Şanslı Tabak** resmi bir Yemeksepeti ürünü değildir; üniversite Deneyim Mühendisliği dersi kapsamında geliştirilen bağımsız bir tarayıcı eklentisidir. Kullanıcı adına otomatik sipariş vermez, ödeme yapmaz ve sepete otomatik ürün eklemez.

## Demo Videosu

- **YouTube Demo Videosu:** [Şanslı Tabak — Canlı Yemeksepeti Demo Videosunu İzle](https://www.youtube.com/watch?v=fi6e3XVXPdg)
- **Kurulabilir Eklenti ve Sürüm Paketi (`v1.0.0`):** [GitHub Release v1.0.0 (`sansli-tabak-v1.0.0.zip`)](https://github.com/busra-nur-yuksel/yemeksepeti-system-one/releases/tag/v1.0.0)

---

## İçindekiler

1. [Proje Özeti ve Mimari Yaklaşım](#1-proje-özeti-ve-mimari-yaklaşım)
2. [Gerçek Jev, Harici Sınıflandırıcı ve Yerel Karar Motoru Farkları](#2-gerçek-jev-harici-sınıflandırıcı-ve-yerel-karar-motoru-farkları)
3. [Kurulum Talimatları (Chrome)](#3-kurulum-talimatları-chrome)
4. [Komutlar, Test Sonuçları ve Performans Analizi](#4-komutlar-test-sonuçları-ve-performans-analizi)
5. [Canlı Site İncelemesi ve Şeffaflık Raporu](#5-canlı-site-i̇ncelemesi-ve-şeffaflık-raporu)
6. [Opsiyonel Harici Yapay Zekâ Sınıflandırıcısı (Groq / Google AI Studio)](#6-opsiyonel-harici-yapay-zekâ-sınıflandırıcısı-groq--google-ai-studio)
7. [Gizlilik ve Güvenlik](#7-gizlilik-ve-güvenlik)
8. [Akademik Değerlendirme (4 Zorunlu Soru)](#8-akademik-değerlendirme-4-zorunlu-soru)
9. [Ek Dokümanlar ve Lisans](#9-ek-dokümanlar-ve-lisans)

---

## 1. Proje Özeti ve Mimari Yaklaşım

**Şanslı Tabak**, `https://www.yemeksepeti.com/` üzerinde arka planda çalışan hafif bir karar katmanıdır:

- **Davranış Takibi:** İncelenen yemeklere tıklamalar, kart üzerindeki sepet işlemleri, yemek detay penceresinde aktif kalış süresi, tek bir kart üzerinde en az 2,5 sn odaklı bekleme, daha önce ilgilenilen kartlara yeniden dönüş (`IntersectionObserver`), restoran geçişleri, sepete ekleme/çıkarma ve kaydırma yön değişimleri yerel olarak izlenir. Sekme arka plandayken aktif süre sayılmaz; ödeme, giriş, profil, geçmiş sipariş ve adres sayfalarında takip tamamen durur.
- **Kararsızlık Tespiti (0–100):** Kesin bir psikolojik teşhis değil, davranışsal bir tahmin skorudur. Başlangıç ağırlıkları: farklı yemek inceleme (%25), tekrar inceleme (%20), restoran geçişi (%20), siparişe geçmeden aktif süre (%15), sepet ekle-çıkar (%15), tekrarlanan kaydırma (%5). Varsayılan eşik **55/100**'dür. Tek başına uzun süre sayfada kalmak kararsızlık oluşturmaz; butonun görünmesi için en az **2 farklı anlamlı davranış sinyali** ve en az **2 geçerli yemek adayı** zorunludur.
- **Sınırlı Aday Havuzu (Bounded Candidate Pool):** Karar anında dondurulan (`Object.freeze`) havuz yalnızca kullanıcının mevcut oturumda gerçekten ilgilendiği yemeklerden oluşur. Tükenmiş ürünler, kapalı restoranlar, eksik kayıtlar ve varsayılan olarak yalnızca sos/ekstra/tekil içecek niteliğindeki ürünler filtrelenir.
- **Tek Karar İlkesi:** Kullanıcı **"Kendimi Şanslı Hissediyorum"** butonuna bastığında, sistem alternatif listesi veya rastgele yeniden seçme sunmadan **yalnızca tek bir yemek** önerir ve **Yemeğe Git** butonuyla kullanıcıyı o yemeğe/restorana ulaştırır.
- **Bağlamsal Faktörler:** Mevcut oturum ilgisi (%45), açık izinle yerel geçmiş sipariş analizi (%25), Open-Meteo üzerinden 81 il destekli güncel hava durumu (%15), günün saati (%10) ve fiyat uyumu (%5). Eksik faktörlerde kalan ağırlıklar otomatik olarak toplam `%100` (`1.0`) olacak şekilde yeniden normalize edilir.

### Klasör Yapısı

```text
Yemeksepeti-System-One/
├── extension/
│   ├── manifest.json            # Chrome Extension Manifest V3 (minimum izinler)
│   ├── icons/                   # 16, 32, 48, 128 px eklenti ikonları
│   └── src/
│       ├── background/          # Service Worker (hava önbelleği, ayarlar, proxy çağrısı)
│       ├── content/             # Yemeksepeti içerik betiği & SPA navigasyon gözlemcisi
│       ├── extractors/          # Merkezi selector kayıt defteri, çok katmanlı DOM çıkarıcıları, DOM tanı aracı
│       ├── tracking/            # Davranış takipçisi, kararsızlık tespiti, sınırlı aday havuzu
│       ├── decision/            # Chrome API'sinden bağımsız deterministik karar motoru
│       ├── adapters/            # Harici sınıflandırıcı adaptörü & katı şema doğrulayıcısı
│       ├── weather/             # Open-Meteo istemcisi & Türkiye 81 il listesi
│       ├── preferences/         # Geçmiş sipariş tercih toplayıcısı (tıklamalardan izole)
│       ├── storage/             # Chrome Storage API yöneticisi (gerçek & demo izole)
│       ├── config/              # Merkezi eşik, ağırlık ve süre yapılandırması
│       ├── ui/                  # Shadow DOM widget, Yemeğe Git, Geliştirici Paneli
│       ├── options/             # Türkçe Ayarlar sayfası
│       ├── popup/               # Araç çubuğu özet penceresi
│       └── shared/              # Türkçe normalizasyon, mesaj sabitleri, izole DEMO verileri
├── server/                      # Opsiyonel yerel Groq / Google AI Studio proxy sunucusu
├── scripts/                     # build.mjs (esbuild), zip.mjs, generate-icons.mjs, verify-groq.mjs
├── tests/                       # 54 otomatik birim/entegrasyon/jsdom testi
├── docs/                        # Mağaza rehberi, demo video senaryosu, UX test protokolü
├── dist/                        # Chrome'a doğrudan yüklenebilen derlenmiş eklenti (.gitignore'da)
└── release/                     # GitHub Release için hazır ZIP paketi (.gitignore'da)
```

---

## 2. Gerçek Jev, Harici Sınıflandırıcı ve Yerel Karar Motoru Farkları

Akademik doğruluk ve teknik şeffaflık gereği mimarideki üç katman kesin olarak ayrılmıştır:

- **Proje doğrudan gerçek Jev modelini kullanmamaktadır**; Jev / System One karar paradigmasını uygulama düzeyinde taklit etmektedir.
- **Yerel motor (`decision/engine.js`)** eğitilmiş bir yapay zekâ modeli değil, saf ve deterministik bir ağırlıklı puanlama mekanizmasıdır.
- **Groq motoru (`server/proxy.js`)** gerçek bir yapay zekâ modelini (`openai/gpt-oss-20b`, ücretsiz katman) sınırlı aday puanlayıcısı olarak kullanır; harici LLM çıkarımı `temperature=0` ayarında bile tam deterministik değildir.
- **0–1 uygunluk puanları** kalibre edilmiş olasılıklar değildir; adaylar arası göreli uygunluk skorudur.
- **Tek karar ve arayüz ayrımı:** Normal kullanıcı arayüzünde yalnızca **tek bir kazanan aday** gösterilir; Geliştirici Paneli yalnızca geliştirici denetim ve akademik sunum amaçlıdır.

| Boyut | Gerçek Jev Modeli (Kuramsal / Ders Yaklaşımı) | Groq Sınıflandırıcı Adaptörü (`server/proxy.js`) | Yerel Deterministik Motor (`decision/engine.js`) |
|---|---|---|---|
| **Durum** | Özel Jev model/API erişimi olmadığından **doğrudan entegre edilmemiştir**. | Gerçek LLM (`openai/gpt-oss-20b`, `reasoning_effort: "low"`, strict `json_schema`) ile **sınırlı aday puanlama adaptörü** (canlı doğrulandı). | **Tam çalışır varsayılan yerel motor**; saf ağırlıklı deterministik puanlama. |
| **Çıktı Kısıtı** | Sınırlı havuzdan doğrudan sınıf/refleks seçimi. | Yalnızca mevcut `candidateId` listesine `0–1` puan (zorunlu `scoresById` strict nesne şeması + aday sayısına göre dinamik token bütçesi + katı şema doğrulama); serbest metin ve yeni yemek üretmez. | `0–1` uygunluk puanı + 4 kademeli deterministik eşitlik bozma (puan → oturum ilgisi → son inceleme → `candidateId`). |
| **Determinizm & Gecikme** | Milisaniyelik deterministik refleks. | Ağ + çıkarım gecikmesine tabi (~1 sn); tam deterministik değildir (`snapshotHash` önbelleklemesi + hata/kota/zaman aşımında yerel geri dönüş). | Tam deterministik (aynı snapshot için %100 tekrarlanabilir). 6 adayda medyan **`0.048 ms`**. |

---

## 3. Kurulum Talimatları (Chrome)

1. Projeyi indirin veya klonlayın:
   ```bash
   git clone https://github.com/busra-nur-yuksel/yemeksepeti-system-one.git
   cd yemeksepeti-system-one
   ```
2. Bağımlılıkları yükleyin:
   ```bash
   npm install
   ```
3. Projeyi derleyin:
   ```bash
   npm run build
   ```
4. Chrome tarayıcısında `chrome://extensions` adresine gidin.
5. Sağ üstten **Geliştirici modu** anahtarını açın.
6. **Paketlenmemiş öğe yükle** seçeneğine basın.
7. Proje dizinindeki **`dist`** klasörünü seçin.
8. `https://www.yemeksepeti.com/` adresini açın.
9. Eklenti simgesinden **Ayarları Aç** ekranına girip şehrinizi seçin, restoran ve yemekleri inceleyerek (veya sunum için **Demo Modu + Geliştirici Modu** açarak) eklentiyi test edin.

---

## 4. Komutlar, Test Sonuçları ve Performans Analizi

```bash
npm install        # Geliştirme bağımlılıklarını yükler (esbuild, jsdom, archiver)
npm run build      # Eklentiyi Chrome'a yüklenebilir dist/ klasörüne derler
npm test           # Node test runner + jsdom ile 54 otomatik testi çalıştırır
npm run test:groq  # (Opsiyonel) .env içindeki GROQ_API_KEY ile canlı Groq doğrulaması yapar
npm run zip        # release/sansli-tabak-v1.0.0.zip dağıtım paketini üretir
npm run proxy      # (Opsiyonel) Yalnızca 127.0.0.1 üzerinden Groq/Gemini yerel proxy'sini başlatır
```

### Otomatik ve Canlı Test Ayrımı

- **Otomatik Birim & Entegrasyon Testleri (`npm test`):** **54 / 54 test geçti** (0 başarısız). Kapsam: deterministik snapshot, havuz sınırı, 3 farklı restorandan 25 benzersiz yemekle aday havuzu büyümesi & çoklu sekme/storage birleştirme, geçersiz/sos/içecek/teslimat dışı/eski aday (2 saat TTL) filtreleme, eksik faktör ve fiyat tercihi yokken ağırlık normalizasyonu, 4 kademeli eşitlik bozma (4 ondalık hassasiyet + eşit AI puanları senaryosu), yapay zekâ/yerel gerekçe ayrımı, sinyal-skor toplam tutarlılığı, yemek seçme dışı sayfalarda takibin durması, 10 dk bekleme süresi & hysteresis, engelleyici modal gizleme, Geliştirici Paneli kaydırma konumu (`scrollTop`/`scrollLeft`) ve `<details>` durumu korunumu, Open-Meteo hata toleransı ve şehir seçim akışı, boş geçmiş sipariş & sentetik geçmiş sipariş çıkarımı, Groq dinamik token bütçesi & `scoresById` strict nesne şeması (2/6/14/25/50 aday), `finish_reason: "length"` ve `MISSING_CANDIDATES` geri dönüşü, HTTP 429 / zaman aşımı / eşzamanlı çağrı birleştirme, `.env` gitignore & `dist/` + `release/` ZIP sıfır anahtar sızıntısı, Manifest V3 uyumluluğu, Yemeğe Git ve SPA navigasyonu.
- **Canlı Doğrulananlar (Gerçek Chrome + `https://www.yemeksepeti.com/`):** Ana sayfa ve restoran listesi BDS selector'ları, restoran menüsü 14 `data-testid` özniteliği, kararsızlık tespiti ve buton tetiklenmesi, çoklu restoran/yemek etkileşimiyle aday havuzu büyümesi, kaydırma konumunu koruyan Geliştirici Paneli ve aday havuzu tanı günlüğü, Open-Meteo canlı hava durumu (Samsun `9,7°C`, yağmurlu), yerel motor + canlı Groq (`openai/gpt-oss-20b`) gerçek yemek havuzu puanlaması ve canlı kabul testleri.
- **Yalnızca Sentetik (`jsdom`) Testlerle Doğrulananlar:** Geçmiş siparişler sayfası DOM çıkarımı (canlı test hesabında geçmiş sipariş bulunmadığı için gerçek DOM henüz doğrulanmadı), yemek detay modalı (`dishModal`) ve gerçek sepet kenar çubuğu (`cart`) selector'ları (`verifiedOnLiveSite: false`).

### Gerçek Performans Ölçümleri (Yerel Motor vs. Groq)

| Motor | Aday Havuzu | Ölçüm Yöntemi | API Süresi | Toplam Karar Süresi (min / medyan / p95 / maks) |
|---|---|---|---|---|
| **Yerel Deterministik Motor** | 6 yemek | 500 koşum (`performance.now()`) | — (yerel) | **`0.034 ms` / `0.048 ms` / `0.140 ms` / `2.577 ms`** |
| **Yerel Deterministik Motor** | 25 yemek | 500 koşum (`performance.now()`) | — (yerel) | **`0.137 ms` / `0.169 ms` / `0.296 ms` / `0.907 ms`** |
| **Groq (`openai/gpt-oss-20b`)** | 6 gerçek yemek | Canlı Yemeksepeti oturumu (tek karar) | **`942.998 ms`** | **`961.9 ms`** (ağ + harici LLM çıkarımı) |

> **Önemli Performans Değerlendirmesi:** Yerel motor milisaniye altı (`0.048 ms` medyan) hızıyla Doherty Eşiği'nin (`400 ms`) çok altında çalışır. Groq motorunun canlı oturumda ölçülen `~962 ms` toplam gecikmesi (bunun `943 ms`'si ağ ve uzak çıkarım süresidir), **gerçek bir Jev modelinin milisaniyelik refleks performansıyla eşdeğer değildir**; bu nedenle harici sınıflandırıcı akademik prototipleme ve opsiyonel mod olarak sunulmakta, gecikme/hata durumlarında yerel motor anında devreye girmektedir.

---

## 5. Canlı Site İncelemesi ve Şeffaflık Raporu

Geliştirme sırasında tarayıcı inceleme aracıyla gerçek `https://www.yemeksepeti.com/` adresi ziyaret edilmiştir:

- **Canlı Olarak Doğrulanan DOM Yapıları (`verifiedOnLiveSite: true`):**
  - Ana sayfa iskeleti: `[data-testid="page-layout"]`, `header.bds-c-navbar__header`, `main#main-content[data-testid="content-section"]`, `aside[data-testid="left-side-panel"]`, `input[data-testid="new-search-input"]`
  - Restoran listesi ve kartları (Delivery Hero Bites Design System): `ul.vendor-list-revamp[data-testid="vendor-list-revamped-section"]`, `li.bds-c-vendor-tile--large[data-testid="<vendorCode>"]`, `a[href="/restaurant/<vendorCode>/<slug>"]`, `.bds-c-vendor-tile__name`, `[data-testid="bds-c-vendor-tile__vendor-image-actual"]`, `[data-testid="bds-c-vendor-tile__info-row-text"]`
  - Restoran menüsü (gerçek Chrome oturumunda Geliştirici Paneli DOM tanı çıktısıyla doğrulandı): `menu-product`, `menu-product-button-overlay-id`, `menu-product-name`, `menu-product-price`, `menu-product-price-before-discount`, `menu-product-description`, `menu-product-image`, `menu-product-add-to-cart-button`, `menu-category-section`, `menu-category-section-title`, `menu-quantity-stepper`, `quantity-stepper-remove-button`, `quantity-stepper-quantity`, `quantity-stepper-collapsed-button`
- **Henüz Canlı Doğrulanmamış Ekranlar (`verifiedOnLiveSite: false`):**
  - Yemek detay penceresi (`dishModal`), gerçek sepet paneli (`cart`) ve oturum gerektiren geçmiş siparişler sayfası (`pastOrders`) henüz canlı DOM tanı çıktısıyla doğrulanmamıştır; temkinli ve katı doğrulamalı yedek kurallarla çalışır.
- **Dayanıklılık ve Doğrulama Çözümü:**
  - Tüm selector'lar [`extension/src/extractors/selectors.js`](extension/src/extractors/selectors.js) dosyasında merkezileştirilmiş ve 4 katmanlı yedekli çıkarım (1. JSON-LD, 2. `data-testid`/`aria-label`/`role`, 3. doğrulanmış CSS, 4. başlık+fiyat DOM ilişkisi) uygulanmıştır.
  - Geliştirici Paneli içinde yer alan **"DOM Tanı Çıktısını Kopyala"** düğmesi, kendi normal Chrome oturumunuzda bir restoran menüsü veya geçmiş siparişler sayfası açtığınızda **hiçbir kişisel veri içermeden** hangi selector'ların eşleştiğini raporlar.

---

## 6. Opsiyonel Harici Yapay Zekâ Sınıflandırıcısı (Groq / Google AI Studio)

> **Akademik Şeffaflık Notu:** Bu katman doğrudan gerçek bir Jev modeli değildir; Jev / System One yaklaşımını taklit eden sınırlı aday havuzu puanlama mekanizmasıdır.

API anahtarları **asla** kaynak koda, Chrome eklenti paketine (`dist/`), loglara veya GitHub'a eklenmez. Yerel proxy yalnızca `127.0.0.1` (localhost) üzerinden erişilebilir.

1. `.env.example` dosyasını `.env` olarak kopyalayın (`.env` dosyası `.gitignore` içindedir ve GitHub'a gönderilmez) ve ücretsiz geliştirici anahtarınızı ekleyin:
   - **Groq (varsayılan, ücretsiz katman `openai/gpt-oss-20b`):** `https://console.groq.com/keys` → `GROQ_API_KEY=`
   - **Google AI Studio (opsiyonel alternatif):** `https://aistudio.google.com/apikey` → `GEMINI_API_KEY=`
2. Canlı Groq entegrasyonunu tek komutla doğrulayın:
   ```bash
   npm run test:groq
   ```
3. Yerel proxy sunucusunu başlatın:
   ```bash
   npm run proxy
   ```
4. Eklenti **Ayarlar > Geliştirici Modu > Kullanılacak Karar Motoru** alanından **Harici Sınıflandırıcı Proxy** seçeneğini seçip kaydedin.
5. Proxy kapalıysa, zaman aşımına uğrarsa, kota/hız sınırına (HTTP 429) takılırsa veya model havuz dışı/geçersiz JSON dönerse sistem geri dönüş nedenini Geliştirici Paneli'nde göstererek otomatik olarak **yerel deterministik karar motoruna** geri döner.

---

## 7. Gizlilik ve Güvenlik

- **Minimum Chrome İzinleri:** Yalnızca `storage`, `https://www.yemeksepeti.com/*` ve `https://api.open-meteo.com/*` izinleri istenir (`<all_urls>`, `cookies`, `history` veya `tabs` izni yoktur). Yerel proxy için `http://127.0.0.1/*` yalnızca Geliştirici Modu'nda harici motor seçildiğinde isteğe bağlı izin (`optional_host_permissions`) olarak talep edilir.
- **Hassas Sayfa Koruması:** Ödeme (`/checkout`, `/payment`, `/odeme`), giriş/kayıt (`/login`, `/auth`, `/giris`), adres (`/address`, `/adres`) ve parola/kart giriş alanı bulunan sayfalarda davranış takibi anında durdurulur.
- **Kişisel Veri Toplanmaz:** Şifre, oturum anahtarı, çerez, ödeme bilgisi, açık adres veya telefon numarası istenmez, okunmaz ve dışarı aktarılmaz.
- **Yerel Saklama ve Tek Tıkla Silme:** Tüm inceleme ve tercih verileri yalnızca kullanıcının tarayıcısında (`chrome.storage.local`) tutulur ve Ayarlar sayfasındaki **"Tüm Yerel Verilerimi Sil"** butonuyla kalıcı olarak temizlenebilir.

---

## 8. Akademik Değerlendirme (4 Zorunlu Soru)

### 1. Sürtünme ve Problem

Yemeksepeti gibi yüksek yoğunluklu yemek sipariş platformlarında kullanıcılar yalnızca birkaç ürün arasında değil, yüzlerce restoran ve binlerce menü kalemi arasında seçim yapmak zorunda kalmaktadır. Karar yorgunluğu özellikle şu davranış anlarında belirginleşir:

- Kullanıcının birden fazla restoran sayfası arasında ileri-geri geçiş yapması,
- Birçok farklı yemeği açıp kapatması, ancak hiçbirinde sepeti onaylamaması,
- Aynı yemeklere tekrar tekrar dönerek karşılaştırma döngüsüne girmesi,
- Sepete ürün ekleyip hemen ardından çıkararak kararından vazgeçmesi,
- Siparişe ilerlemeden sayfada uzun süre aktif gezinmeye devam etmesi.

Seçenek sayısı arttıkça kullanıcının her bir yemeği fiyat, teslimat süresi, kategori, açlık durumu ve geçmiş deneyim eksenlerinde zihinsel olarak tartması gerekir. Bu durum bilişsel yükü artırır, karar verme süresini uzatır, tatmin duygusunu düşürür ve hatta kullanıcının sipariş vermeden uygulamadan çıkmasına yol açabilir.

### 2. Aday Havuzu ve Refleks

**Şanslı Tabak**, serbest metin üreten veya rastgele restoran öneren bir sohbet robotu değildir; Jev / System One yaklaşımına uygun olarak **sınırlı aday havuzu** ve **davranışsal refleks** prensibiyle çalışır:

- **Sınırlı Aday Havuzu:** Model yalnızca kullanıcının mevcut Yemeksepeti oturumunda gerçekten etkileşimde bulunduğu (tıkladığı, detayını açtığı, en az 2,5 sn odaklanarak incelediği veya kart üzerinden sepetine eklediği) ve sipariş edilebilir durumda olan ana yemek adayları arasından seçim yapar. Tükenmiş ürünler, kapalı restoranlar ve tekil sos/içecekler havuzdan çıkarılır; karar anında havuz dondurulur (`DecisionSnapshot`).
- **Kararsızlık Refleksi:** Eklenti 6 davranış sinyalini (farklı yemek inceleme %25, tekrar inceleme %20, restoran geçişi %20, aktif gezinme süresi %15, sepet ekle-çıkar %15, kaydırma yön değişimi %5) 0–100 arasında puanlar. Yalnızca skor eşiği aşıldığında (varsayılan 55), en az 2 farklı sinyal aktif olduğunda ve en az 2 geçerli aday biriktiğinde **"Kendimi Şanslı Hissediyorum"** butonu belirir.
- **Çok Faktörlü Değerlendirme:** Mevcut oturumdaki ilgi (%45) en yüksek ağırlığa sahiptir; böylece bağlamsal faktörler kullanıcının o anki niyetini bastırmaz. Kullanıcının açık izniyle yerel geçmiş sipariş tercihleri (%25), Open-Meteo güncel hava durumu (%15 — örn. soğuk/yağışlı havada çorba ve sıcak yemekler, sıcak havada hafif/salata seçenekleri), günün saati (%10) ve fiyat uyumu (%5) 0–1 aralığında normalize edilerek toplam uygunluk puanı hesaplanır. Eksik faktörlerde ağırlıklar mevcut faktörlere yeniden dağıtılır ve tek kazanan seçilir.

### 3. Deneyime Katkı (V1 → V2/V10)

Mevcut Yemeksepeti deneyimine (V1) sıfırdan yeni bir platform kurmak yerine ince bir karar katmanı eklemek (V2/V10), kullanıcının en yüksek sürtünme yaşadığı kararsızlık anında karar yükünü azaltmayı hedefler. Deneyim Mühendisliği kavramlarıyla ilişkisi:

- **Jev / System One:** Üretken (System Two benzeri) uzun sohbetler yerine, sınırlı aday havuzundan düşük gecikmeli, tekil ve eyleme dönük bir refleks kararı üretilir.
- **Hick Yasası:** Karar süresi seçenek sayısıyla logaritmik olarak artar. Eklenti, kullanıcının o an kararsız kaldığı $N$ adet incelenmiş yemeği tek bir öneriye ($1$) indirgeyerek karşılaştırma maliyetini azaltmayı hedefler.
- **Tesler Yasası (Karmaşıklığın Korunumu):** Çok kriterli değerlendirme karmaşıklığı (fiyat, geçmiş beğeni, hava durumu, öğün saati, ilgi yoğunluğu) ortadan kaldırılmaz; ancak kullanıcının zihninden yazılımın karar motoruna aktarılır.
- **Bilişsel Yük ve Karar Yorgunluğu:** Yeni bir liste, filtre veya soru formu açmak yerine doğrudan tek yemek kartı ve kısa şablon gerekçesi sunarak dışsal bilişsel yükü düşük tutar.
- **Entropi:** Kullanıcının çok sayıda aday arasında dağılan seçim belirsizliğini (yüksek entropi), tek bir deterministik kazanan adayda toplayarak azaltır.
- **Telemetri:** Kullanıcının pasif gezinme ve etkileşim izleri (tıklama, aktif inceleme süresi, restoran geçişi, sepet kararsızlığı) gizliliği koruyan yerel telemetri sinyallerine dönüştürülür.
- **Kişiselleştirme:** Açık izinle yerel olarak öğrenilen geçmiş sipariş sıklıkları ve bütçe aralığı, öneriyi genel bir popülerlik listesi olmaktan çıkarıp kişiye özel hale getirir.
- **Bağlamsal Farkındalık:** Şehir bazlı güncel hava durumu (Open-Meteo) ve günün saati, aynı kullanıcının sabah ile yağmurlu bir akşam arasındaki bağlam değişimini puana yansıtır.
- **Doherty Eşiği:** Sistem yanıtının 400 ms eşiğinin altında kalması akışı korur. Yerel karar motoru 6 adayda medyan `0.048 ms` (25 adayda `0.169 ms`) ile bu eşiğin çok altındadır ve hava durumu önbellekten okunur. Opsiyonel Groq modunda ölçülen `~962 ms` gecikme ağ + harici çıkarımdan kaynaklanır ve Doherty Eşiği'ni aşabilir; bu nedenle yerel motor varsayılan olarak seçilmiştir.
- **Kullanıcı Kontrolü:** Eklenti asla otomatik sipariş vermez, sepete ürün eklemez veya tam ekran zorlayıcı pencere açmaz; kullanıcı öneriyi kapatabilir (10 dk bekleme süresi), ayarları düzenleyebilir ve tüm yerel verilerini tek tıkla silebilir.
- **Dış Tutarlılık:** Shadow DOM ile izole edilmiş arayüz, Yemeksepeti'nin pembe-kırmızı vurgu paleti, yuvarlatılmış kart dili ve okunabilir tipografisiyle görsel uyum içinde kalırken bağımsız bir eklenti olduğunu açıkça belirtir.

> **Ölçüm Notu:** Gerçek kullanıcılarla yürütülmüş karşılaştırmalı (V1 → V2) saha deneyi henüz yapılmadığından deneyim iyileşmesi kesin sayısal bir sonuç olarak sunulmamaktadır. Eklenti öncesi ve sonrası karar verme sürelerini ölçmek için hazırlanan deney protokolü [`docs/UX_TEST_PROTOCOL.md`](docs/UX_TEST_PROTOCOL.md) dosyasındadır.

### 4. Yapay Zekâ ve Kaynak Beyanı

- **Öğrencinin Mühendislik ve Tasarım Kararları:** Proje probleminin tanımlanması, Yemeksepeti üzerinde tek kararlı (liste üretmeyen) UX yaklaşımının benimsenmesi, canlı Chrome oturumlarında gerçek DOM tanı çıktılarının toplanması ve testlerin doğrulanması, kararsızlık eşiği/ağırlık dengesi, gizlilik ve hassas sayfa sınırları, harici sınıflandırıcı için yerel proxy güvenliği ve akademik değerlendirme çerçevesinin belirlenmesi öğrenci tarafından yönetilmiştir.
- **ChatGPT:** Proje fikrinin akademik kapsamda yapılandırılması ve gereksinim/geliştirme yönergesinin hazırlanması aşamasında kullanılmıştır.
- **Google Antigravity:** Gerçek Yemeksepeti ilk canlı DOM incelemesi, Manifest V3 Chrome eklentisinin modüler yazılım mimarisinin kodlanması, yerel karar motoru, Open-Meteo entegrasyonu, Groq yerel proxy adaptörü, Shadow DOM arayüzü, Geliştirici Paneli, canlı kabul testleri sırasında tespit edilen hataların giderilmesi, 54 otomatik testin yazımı/çalıştırılması ve dokümantasyonun hazırlanmasında yardımcı geliştirme aracı olarak kullanılmıştır.
- **Harici LLM (Çalışma Zamanı Opsiyonel Modu):** Canlı doğrulamada yalnızca opsiyonel harici sınıflandırıcı modunda Groq üzerinden `openai/gpt-oss-20b` modeli sınırlı aday havuzu puanlaması için kullanılmıştır; varsayılan yerel karar motoru harici yapay zekâ API'sine bağlı değildir.

---

## 9. Ek Dokümanlar ve Lisans

- [Chrome Web Store ve GitHub Release Yayınlama Rehberi](docs/CHROME_WEB_STORE_GUIDE.md)
- [30–60 Saniyelik Demo Videosu Senaryosu](docs/DEMO_VIDEO_SCRIPT.md)
- [V1 → V2 Karar Süresi UX Test Protokolü](docs/UX_TEST_PROTOCOL.md)
- **Lisans:** Bu proje [MIT Lisansı](LICENSE) altında lisanslanmıştır.
