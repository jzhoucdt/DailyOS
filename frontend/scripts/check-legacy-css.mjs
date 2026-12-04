// Post-build guard for legacy WebViews (Chrome 88-110): no @layer, and every color-mix() declaration has a plain fallback before it.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import postcss from 'postcss';

const dir = fileURLToPath(new URL(process.argv[2] ? 'file:///' + process.argv[2].replace(/\\/g, '/') + '/' : '../dist/assets/', import.meta.url));
let failed = false;

function guarded(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name === 'supports' && parent.params.includes('color-mix(')) return true;
  }
  return false;
}

for (const name of readdirSync(dir).filter((file) => file.endsWith('.css'))) {
  const root = postcss.parse(readFileSync(join(dir, name), 'utf8'));
  let layers = 0, mixes = 0, covered = 0, custom = 0, supportsGuarded = 0;
  const bare = [];
  root.walkAtRules('layer', () => { layers++; });
  root.walkDecls((decl) => {
    if (!decl.value.includes('color-mix(')) return;
    if (guarded(decl)) { supportsGuarded++; return; }
    if (decl.prop.startsWith('--')) { custom++; return; }
    mixes++;
    const siblings = decl.parent.nodes;
    const before = siblings.slice(0, siblings.indexOf(decl));
    if (before.some((node) => node.type === 'decl' && node.prop === decl.prop && !node.value.includes('color-mix('))) covered++;
    else bare.push(`${decl.parent.selector ?? '?'} { ${decl.prop}: ${decl.value.slice(0, 80)} }`);
  });
  console.log(`${name}: @layer=${layers} color-mix(unguarded)=${mixes} withFallback=${covered} supportsGuarded=${supportsGuarded} customProps=${custom}`);
  for (const line of bare.slice(0, 25)) console.log('  NO FALLBACK ' + line);
  if (layers > 0 || bare.length > 0) failed = true;
}
if (failed) { console.error('Legacy CSS guard failed.'); process.exit(1); }
