/**
 * One-off generator: extracts the `definitions` table and the seti icon SVG
 * fragments actually used by the FileTree component from Starlight's dist
 * output, parses the SVG fragments into structured data, and writes
 * src/lib/icons-data.js.
 *
 * Source: @astrojs/starlight (MIT license, Astro Starlight contributors)
 *   - dist/user-components/file-tree-icons.js  (definitions, based on seti-ui)
 *   - dist/components-internals/Icons.js       (SVG path fragments)
 *
 * Run with: npm run generate-icons
 */
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL, fileURLToPath} from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STARLIGHT_DIST = 'E:/Desktop/dreary-debris/node_modules/@astrojs/starlight/dist';
const OUT_FILE = path.join(__dirname, '..', 'src', 'lib', 'icons-data.js');

// --- 1. Extract the `definitions` object source -----------------------------

const iconsSrc = fs.readFileSync(
  path.join(STARLIGHT_DIST, 'user-components', 'file-tree-icons.js'),
  'utf8'
);
const defsStart = iconsSrc.indexOf('const definitions = {');
const defsEnd = iconsSrc.indexOf('const FileIcons');
if (defsStart === -1 || defsEnd === -1 || defsEnd <= defsStart) {
  throw new Error('Could not locate the `definitions` block in file-tree-icons.js');
}
let defsLiteral = iconsSrc.slice(defsStart, defsEnd).trim();
defsLiteral = defsLiteral.replace(/^const definitions =/, '').replace(/;$/, '');
// The literal is a plain data object; evaluate it safely.
const definitions = eval(`(${defsLiteral})`);

// --- 2. Load the SVG fragments ---------------------------------------------

const {Icons} = await import(
  pathToFileURL(path.join(STARLIGHT_DIST, 'components-internals', 'Icons.js')).href
);

// --- 3. Collect the icon names actually referenced --------------------------

const usedNames = new Set(['seti:folder', 'seti:default']);
for (const dict of Object.values(definitions)) {
  for (const iconName of Object.values(dict)) {
    usedNames.add(iconName);
  }
}

// --- 4. Parse SVG fragments into structured data ----------------------------

// Matches both self-closing (`<path .../>`) and explicitly closed (`<path ...></path>`) tags.
const TAG_RE =
  /<([a-zA-Z][\w-]*)((?:\s+[\w-]+=(?:"[^"]*"|'[^']*'))*)\s*(?:\/>|>\s*<\/[a-zA-Z][\w-]*>)/;
const ATTR_RE = /([\w-]+)="([^"]*)"/g;

function parseSvgFragment(fragment) {
  const frag = fragment.trim();
  const parts = [];
  let rest = frag;
  while (rest.length > 0) {
    const match = rest.match(TAG_RE);
    if (!match || match.index !== 0) {
      throw new Error(`Unparsable SVG fragment region: ${JSON.stringify(rest.slice(0, 80))}`);
    }
    const properties = {};
    ATTR_RE.lastIndex = 0;
    let attr;
    while ((attr = ATTR_RE.exec(match[2])) !== null) {
      properties[attr[1]] = attr[2];
    }
    parts.push({tagName: match[1], properties});
    rest = rest.slice(match[0].length).trimStart();
  }
  if (parts.length === 0) {
    throw new Error('Empty SVG fragment');
  }
  return parts;
}

const icons = {};
const missing = [];
for (const name of [...usedNames].sort()) {
  const fragment = Icons[name];
  if (typeof fragment !== 'string') {
    missing.push(name);
    continue;
  }
  icons[name] = parseSvgFragment(fragment);
}

// --- 5. Write the generated data file ---------------------------------------

const banner = `'use strict';

// GENERATED FILE — run \`npm run generate-icons\` to regenerate.
// Data ported from @astrojs/starlight (MIT license, Astro Starlight contributors):
//   - user-components/file-tree-icons.js (definitions; based on seti-ui /
//     seti-icons, MIT, Jesse Weed & Elvis Wolcott)
//   - components-internals/Icons.js      (SVG path data)
`;

const output =
  banner +
  'export const definitions = ' +
  JSON.stringify(definitions, null, 2) +
  ';\n\n' +
  'export const icons = ' +
  JSON.stringify(icons) +
  ';\n';

fs.writeFileSync(OUT_FILE, output);

console.log(`Wrote ${path.relative(process.cwd(), OUT_FILE)}`);
console.log(`  definitions: ${Object.keys(definitions).length} groups`);
console.log(`  icons: ${Object.keys(icons).length} entries`);
if (missing.length > 0) {
  console.warn(`  missing in Icons.js (will fall back to default icon): ${missing.join(', ')}`);
}
