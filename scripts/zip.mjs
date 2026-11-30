import fs from 'node:fs';
import path from 'node:path';
import archiver from 'archiver';

const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'));
const DIST_DIR = path.resolve('dist');
const RELEASE_DIR = path.resolve('release');
const ZIP_NAME = `sansli-tabak-v${pkg.version}.zip`;
const ZIP_PATH = path.join(RELEASE_DIR, ZIP_NAME);

if (!fs.existsSync(DIST_DIR) || !fs.existsSync(path.join(DIST_DIR, 'manifest.json'))) {
  console.error('dist/ klasörü bulunamadı. Önce `npm run build` komutunu çalıştırın.');
  process.exit(1);
}

fs.mkdirSync(RELEASE_DIR, { recursive: true });

const output = fs.createWriteStream(ZIP_PATH);
const archive = archiver('zip', { zlib: { level: 9 } });

output.on('close', () => {
  console.log(`Paket oluşturuldu: ${ZIP_PATH} (${archive.pointer()} bayt)`);
});

archive.on('error', (err) => {
  console.error('ZIP paketleme hatası:', err);
  process.exit(1);
});

archive.pipe(output);
archive.directory(DIST_DIR, false);
await archive.finalize();
