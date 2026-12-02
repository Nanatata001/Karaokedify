// Fails the build when any dist/ asset exceeds the 25 MiB Cloudflare Pages limit.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT_BYTES = 25 * 1024 * 1024;
const distDir = fileURLToPath(new URL('../dist/', import.meta.url));

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(distDir).sort();
if (files.length === 0) {
  console.error('dist/ is empty — build produced no assets.');
  process.exit(1);
}

let total = 0;
let oversized = 0;
for (const file of files) {
  const size = statSync(file).size;
  total += size;
  const kib = (size / 1024).toFixed(1);
  const flag = size > LIMIT_BYTES ? '  ✗ OVER 25 MiB' : '';
  if (size > LIMIT_BYTES) oversized += 1;
  console.log(`${kib.padStart(10)} KiB  ${relative(distDir, file)}${flag}`);
}
console.log(`\n${files.length} files, ${(total / 1024 / 1024).toFixed(2)} MiB total, limit 25 MiB per file.`);

if (oversized > 0) {
  console.error(`${oversized} asset(s) exceed 25 MiB.`);
  process.exit(1);
}
console.log('All dist/ assets are within the 25 MiB limit.');
