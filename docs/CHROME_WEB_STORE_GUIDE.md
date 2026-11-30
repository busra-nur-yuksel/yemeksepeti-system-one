# Chrome Web Store ve GitHub Release Yayınlama Rehberi

Bu rehber, **Şanslı Tabak** Chrome eklentisinin 4 Aralık 2026 teslim tarihine kadar hem **GitHub Release** üzerinden kurulabilir paket olarak hem de istenirse **Chrome Web Store** üzerinden yayınlanması için gereken adımları açıklar.

## 1. Dağıtım Paketini Oluşturma

```bash
npm install
npm run build
npm test
npm run zip
```

Komutlar tamamlandığında iki çıktı oluşur:
- `dist/` — Chrome'da **Paketlenmemiş öğe yükle** ile doğrudan test edilebilen klasör.
- `release/sansli-tabak-v1.0.0.zip` — GitHub Release ve Chrome Web Store yüklemesi için hazır ZIP paketi.

## 2. GitHub Repository ve Release Yayını (Teslim Yedeği / Birincil Akademik Dağıtım)

1. `.env`, kişisel veri, ham oturum verisi veya hassas DOM kayıtlarının repository'de bulunmadığını doğrulayın (`git status`).
2. `yemeksepeti-system-one` adlı herkese açık GitHub repository'sine onayınızla gönderim yapın.
3. GitHub'da **Releases → Draft a new release** bölümünden `v1.0.0` etiketi oluşturun.
4. `release/sansli-tabak-v1.0.0.zip` dosyasını Release eki (asset) olarak yükleyin.
5. Release notlarına kurulum adımlarını ve gizlilik özetini ekleyin.

## 3. Chrome Web Store Yayınlama Adımları (Opsiyonel)

> **Not:** Chrome Web Store geliştirici hesabı kayıt ücreti (tek seferlik 5 USD) gerektirir. Ücretli işlem yapmadan önce öğrenci/proje sahibi onayı gerekir.

1. [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) adresinde geliştirici hesabı oluşturun.
2. **New Item** seçeneğiyle `release/sansli-tabak-v1.0.0.zip` dosyasını yükleyin.
3. **Store Listing (Mağaza Bilgileri):**
   - Ad: `Şanslı Tabak — Yemeksepeti Karar Yardımcısı`
   - Dil: Türkçe
   - Kategori: Productivity / Shopping
   - Açıklama: Bağımsız akademik proje olduğu, resmi Yemeksepeti ürünü olmadığı ve otomatik sipariş vermediği açıkça yazılmalıdır.
   - Görseller: 128×128 ikon (`extension/icons/icon128.png`) ve en az bir 1280×800 ekran görüntüsü.
4. **Privacy Practices (Gizlilik Beyanı):**
   - Tek amaç (Single Purpose): Yemeksepeti'nde kararsızlık anında incelenen yemekler arasından tek bir yemek önermek.
   - İzin gerekçeleri:
     - `storage`: Kullanıcı ayarlarını, yerel oturum aday havuzunu ve hava durumu önbelleğini saklamak için.
     - `https://www.yemeksepeti.com/*`: Eklentinin yalnızca Yemeksepeti sayfalarında çalışması için.
     - `https://api.open-meteo.com/*`: Seçilen il için güncel hava durumunu almak için.
   - Veri aktarımı: Kullanıcı kişisel verisi üçüncü taraflara satılmaz veya aktarılmaz.
5. **Submit for Review** ile incelemeye gönderin (inceleme genellikle 1–3 iş günü sürer). İnceleme teslim tarihine yetişmezse herkese açık GitHub repository'si + Release ZIP paketi doğrudan teslim için hazırdır.
