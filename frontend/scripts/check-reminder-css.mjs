// Post-build guard: the reminder/widget windows must ship the full Tailwind utility set.
// Regression guard for the CSS-entry drift where the reminder bundle only compiled widget classes.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const assetsDir = fileURLToPath(new URL('../dist-tauri/assets', import.meta.url));
const required = ['.p-4', '.bg-white', '.grid-cols-2'];
// Cascade-layer unwrapping appends `:not(#\#)` specificity guards after each utility selector.
const selectorPattern = (selector) => new RegExp(selector.replace(/[.]/g, '\\.') + '(?::not\\(#\\\\#\\))*\\{');

let files;
try {
  files = readdirSync(assetsDir).filter((name) => name.endsWith('.css'));
} catch (error) {
  console.error(`Cannot read ${assetsDir}: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}

if (files.length === 0) {
  console.error('No CSS bundles found in dist-tauri/assets');
  process.exit(1);
}

const bundles = files.map((name) => {
  const path = join(assetsDir, name);
  return { name, size: statSync(path).size, css: readFileSync(path, 'utf8') };
});

let failed = false;
for (const selector of required) {
  const pattern = selectorPattern(selector);
  const hits = bundles.filter((bundle) => pattern.test(bundle.css));
  if (hits.length === 0) {
    failed = true;
    console.error(`MISSING ${selector} in every dist-tauri CSS bundle`);
  } else {
    console.log(`OK      ${selector} -> ${hits.map((hit) => hit.name).join(', ')}`);
  }
}

for (const bundle of bundles) {
  console.log(`bundle  ${bundle.name}  ${bundle.size} B`);
}

if (failed) {
  console.error('Reminder CSS guard failed: required utility selectors are missing.');
  process.exit(1);
}
