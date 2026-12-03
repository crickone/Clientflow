import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '../../app');
const publicRoot = join(appRoot, 'public');
const vendoredFonts = join(appRoot, 'src/app/fonts/google');
const output = join(publicRoot, 'sites/adonisagent');
const assets = join(here, 'assets');
mkdirSync(join(output, 'assets'), { recursive: true });
mkdirSync(assets, { recursive: true });

// Vendor the same ADONIS chrome faces (Geist + Geist Mono) used by app/ and admin/.
for (const [source, target] of [
  ['geist-300-800-normal.woff2', 'geist.woff2'],
  ['geist-mono-400-700-normal.woff2', 'geist-mono.woff2'],
]) {
  copyFileSync(join(vendoredFonts, source), join(assets, target));
  copyFileSync(join(assets, target), join(output, 'assets', target));
}

copyFileSync(resolve(here, '../../brand/favicon.svg'), join(assets, 'favicon.svg'));
copyFileSync(join(assets, 'favicon.svg'), join(output, 'assets/favicon.svg'));
for (const assetName of [
  'og-image.png',
  'og-image.svg',
  'studio-recovery.webp',
  'studio-gym.webp',
  'studio-clinic.webp',
  'shot-adonis-dark.webp',
  'shot-adonis-light.webp',
  'shot-routines-dark.webp',
  'shot-routines-light.webp',
  'shot-memory-dark.webp',
  'shot-memory-light.webp',
  'shot-retention-dark.webp',
  'shot-retention-light.webp',
  'shot-myapp-dark.webp',
  'shot-myapp-light.webp',
]) {
  try {
    copyFileSync(join(assets, assetName), join(output, 'assets', assetName));
  } catch {
    // Optional until rendered
  }
}

const css = readFileSync(join(assets, 'site.css'), 'utf8');
const script = readFileSync(join(assets, 'site.js'), 'utf8');
if (/<\/script/i.test(script) || /<\/style/i.test(css)) throw new Error('Unsafe closing tag in inline asset');

// Every page shares site.css; only pages carrying data-adonis-script inline site.js.
for (const page of ['index.html', 'privacy.html', 'data-deletion.html']) {
  let html = readFileSync(join(here, page), 'utf8');
  html = html.replace(/<link[^>]*data-adonis-style>/, () => `<style data-adonis-style>\n${css}\n</style>`);
  html = html.replace(/<script[^>]*data-adonis-script><\/script>/, () => `<script data-adonis-script>\n${script}\n</script>`);
  writeFileSync(join(output, page), html);
  console.log(`Built ${html.length.toLocaleString()} characters -> app/public/sites/adonisagent/${page}`);
}
