import fs from 'node:fs';
import path from 'node:path';
import esbuild from 'esbuild';

const WATCH = process.argv.includes('--watch');
const DIST_DIR = path.resolve('dist');
const EXT_DIR = path.resolve('extension');

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copyStaticFiles() {
  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.copyFileSync(path.join(EXT_DIR, 'manifest.json'), path.join(DIST_DIR, 'manifest.json'));
  copyDir(path.join(EXT_DIR, 'icons'), path.join(DIST_DIR, 'icons'));
  copyDir(path.join(EXT_DIR, '_locales'), path.join(DIST_DIR, '_locales'));

  const staticFiles = [
    ['src/options/options.html', 'options.html'],
    ['src/options/options.css', 'options.css'],
    ['src/popup/popup.html', 'popup.html'],
    ['src/popup/popup.css', 'popup.css'],
  ];
  for (const [srcRel, destRel] of staticFiles) {
    const src = path.join(EXT_DIR, srcRel);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(DIST_DIR, destRel));
    }
  }
}

const buildConfigs = [
  {
    entryPoints: [path.join(EXT_DIR, 'src/content/index.js')],
    outfile: path.join(DIST_DIR, 'content.js'),
    bundle: true,
    format: 'iife',
    target: ['chrome114'],
    sourcemap: false,
    loader: { '.css': 'text' },
  },
  {
    entryPoints: [path.join(EXT_DIR, 'src/background/service-worker.js')],
    outfile: path.join(DIST_DIR, 'background.js'),
    bundle: true,
    format: 'esm',
    target: ['chrome114'],
    sourcemap: false,
  },
  {
    entryPoints: [path.join(EXT_DIR, 'src/options/options.js')],
    outfile: path.join(DIST_DIR, 'options.js'),
    bundle: true,
    format: 'esm',
    target: ['chrome114'],
    sourcemap: false,
  },
  {
    entryPoints: [path.join(EXT_DIR, 'src/popup/popup.js')],
    outfile: path.join(DIST_DIR, 'popup.js'),
    bundle: true,
    format: 'esm',
    target: ['chrome114'],
    sourcemap: false,
  },
];

async function run() {
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  copyStaticFiles();

  if (WATCH) {
    const contexts = await Promise.all(buildConfigs.map((cfg) => esbuild.context(cfg)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('Şanslı Tabak izleme modu başlatıldı (dist/).');
  } else {
    await Promise.all(buildConfigs.map((cfg) => esbuild.build(cfg)));
    console.log('Şanslı Tabak başarıyla derlendi -> dist/');
  }
}

run().catch((err) => {
  console.error('Derleme hatası:', err);
  process.exit(1);
});
