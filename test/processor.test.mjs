import test from 'node:test';
import assert from 'node:assert';

import {reactToHast} from '../src/lib/react-to-hast.js';
import {hastToReact} from '../src/lib/hast-to-react.js';
import {processFileTree} from '../src/lib/processor.js';
import {buildTypeMap} from '../src/lib/type-map.js';
import {toString} from '../src/lib/hast.js';
import {treeToAscii} from '../src/lib/to-ascii.js';

// --- Helpers: build React-element-like plain objects (no React needed) ------

function el(type, props) {
  return {type, props: props || {}};
}
function list(...children) {
  return el('ul', {children});
}
function item(...children) {
  return el('li', {children});
}

function process(children, typeMap, label) {
  const root = {type: 'root', children: reactToHast(children, typeMap)};
  processFileTree(root, label || 'directory');
  return root;
}

function find(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (predicate(node)) out.push(node);
  const kids = node.children || (node.props && node.props.children);
  if (Array.isArray(kids)) {
    for (const kid of kids) find(kid, predicate, out);
  }
  return out;
}

// --- Tests ------------------------------------------------------------------

test('processes a basic tree: files, directories, nesting', () => {
  const proper = list(
    item('src/', list(item('index.ts'), item('utils.ts'))),
    item('README.md')
  );

  const root = process(proper);
  const [rootUl] = root.children;
  assert.strictEqual(rootUl.tagName, 'ul');

  const directories = find(rootUl, (n) => n.type === 'element' && n.properties.class === 'directory');
  const files = find(rootUl, (n) => n.type === 'element' && n.properties.class === 'file');
  assert.strictEqual(directories.length, 1);
  assert.strictEqual(files.length, 3); // README.md + index.ts + utils.ts

  // Directory becomes <details open><summary>...
  const details = find(rootUl, (n) => n.type === 'element' && n.tagName === 'details');
  assert.strictEqual(details.length, 1);
  assert.strictEqual(details[0].properties.open, true);
  assert.strictEqual(details[0].children[0].tagName, 'summary');

  // Every entry has a tree-entry span with an icon svg
  const entries = find(rootUl, (n) => n.type === 'element' && n.properties.class === 'tree-entry');
  assert.strictEqual(entries.length, 4);
  for (const entry of entries) {
    const svgs = find(entry, (n) => n.type === 'element' && n.tagName === 'svg');
    assert.ok(svgs.length >= 1, 'entry should contain an icon');
    assert.strictEqual(svgs[0].properties.class, 'tree-icon');
  }

  // Folder icon includes the sr-only directory label
  const srOnly = find(directories[0], (n) => n.type === 'element' && n.properties.class === 'sr-only');
  assert.strictEqual(srOnly.length, 1);
  assert.strictEqual(toString(srOnly[0]), 'directory');
});

test('handles highlighted files, inline comments and placeholders', () => {
  const children = list(
    item(el('strong', {children: ['file.ts']}), ' this is a comment'),
    item('...'),
    item('…')
  );
  const root = process(children);
  const [rootUl] = root.children;

  const highlights = find(rootUl, (n) => n.type === 'element' && n.properties.class === 'highlight');
  assert.strictEqual(highlights.length, 1);
  assert.strictEqual(toString(highlights[0]), 'file.ts');

  const comments = find(rootUl, (n) => n.type === 'element' && n.properties.class === 'comment');
  assert.strictEqual(comments.length, 1);
  // The comment keeps the original spacing, exactly like Starlight's processor.
  assert.strictEqual(toString(comments[0]), ' this is a comment');

  const empties = find(rootUl, (n) => n.type === 'element' && /\bempty\b/.test(n.properties.class || ''));
  assert.strictEqual(empties.length, 2);
});

test('recognizes directories from a trailing slash and from nested lists', () => {
  const fromSlash = process(list(item('src/')));
  const fromNested = process(list(item('src', list(item('a.js')))));
  const countDetails = (root) =>
    find(root, (n) => n.type === 'element' && n.tagName === 'details').length;
  assert.strictEqual(countDetails(fromSlash), 1);
  assert.strictEqual(countDetails(fromNested), 1);
});

test('empty directory renders a placeholder entry', () => {
  const root = process(list(item('empty/')));
  const details = find(root, (n) => n.type === 'element' && n.tagName === 'details');
  assert.strictEqual(details[0].properties.open, false);
  const empties = find(root, (n) => n.type === 'element' && /\bempty\b/.test(n.properties.class || ''));
  assert.strictEqual(empties.length, 1);
});

test('picks seti icons based on file name and extension', () => {
  const root = process(
    list(item('package.json'), item('style.css'), item('Dockerfile'), item('unknown.zzz'))
  );
  const svgPaths = find(root, (n) => n.type === 'element' && n.tagName === 'path');
  assert.ok(svgPaths.length >= 4);
  const joined = JSON.stringify(svgPaths.map((p) => p.properties.d));
  assert.ok(joined.length > 100, 'icons should carry path data');
});

test('theme components (function types) are converted via the type map', () => {
  // Simulate theme-classic: ul/li are function components.
  function MDXUl(props) {
    return el('ul', props);
  }
  function MDXLi(props) {
    return el('li', props);
  }
  const Original = {ul: MDXUl, li: MDXLi, h1: () => null, Head: () => null};
  const typeMap = buildTypeMap(Original);

  const children = el(MDXUl, {children: [el(MDXLi, {children: ['src/']})]});
  const root = process(children, typeMap);
  const [rootUl] = root.children;
  assert.strictEqual(rootUl.type, 'element');
  assert.strictEqual(rootUl.tagName, 'ul');
  assert.strictEqual(rootUl.children[0].tagName, 'li');
  assert.strictEqual(rootUl.children[0].properties.class, 'directory');
});

test('unknown components stay opaque and are rendered back as components', () => {
  function Admonition() {
    return null;
  }
  const children = list(
    item('file.txt'),
    el(Admonition, {children: ['note']})
  );
  const root = process(children, buildTypeMap({}));
  const opaque = find(root, (n) => n.type === 'component');
  assert.strictEqual(opaque.length, 1);
  assert.strictEqual(opaque[0].element.type, Admonition);

  // Round-trip to React: the opaque component is preserved.
  const reactNodes = root.children.map((child) => hastToReact(child));
  const flat = JSON.stringify(reactNodes, (key, value) =>
    typeof value === 'function' ? `[fn:${value.name}]` : value
  );
  assert.ok(flat.includes('[fn:Admonition]'));
});

test('round-trips through hastToReact into valid React elements', () => {
  const children = list(item('src/', list(item('index.ts'))), item('README.md'));
  const root = process(children);
  const reactNodes = root.children.map((child) => hastToReact(child));
  const [ul] = reactNodes;
  assert.strictEqual(ul.type, 'ul');
  assert.strictEqual(typeof ul.props.children, 'object');
  // className mapping: class -> className
  const dirLi = ul.props.children[0];
  assert.strictEqual(dirLi.props.className, 'directory');
});

test('validation: throws a helpful error for invalid content', () => {
  assert.throws(() => process(undefined), /single unordered list but found no child elements/);
  assert.throws(() => process(el('p', {children: ['hi']})), /found the following element: `<p>`/);
  assert.throws(
    () => process(list(el('p', {children: ['hi']}))),
    /expects its content to be an unordered list/
  );
  assert.throws(() => process(list()), /at least one list item/);
  assert.throws(
    () => process([list(item('a')), list(item('b'))]), // two root-level lists
    /single unordered list but found multiple child elements/
  );
});

test('whitespace-only text nodes are stripped', () => {
  const children = el('ul', {
    children: ['\n', el('li', {children: ['file.txt']}), '\n'],
  });
  const root = process(children);
  const texts = find(root, (n) => n.type === 'text');
  // Only the icon/title texts remain — no bare newline text nodes at ul level
  const rootUl = root.children[0];
  const rootTexts = rootUl.children.filter((n) => n.type === 'text');
  assert.strictEqual(rootTexts.length, 0);
  assert.ok(texts.length >= 1);
});

test('treeToAscii produces the plain-text tree (copy button output)', () => {
  const children = list(
    item(
      '<站点仓库>/',
      list(
        item(
          'plugins/',
          list(
            item(
              'docusaurus-plugin-file-tree/',
              list(
                item('package.json 注释文字'),
                item('README.md'),
                item('src/')
              )
            )
          )
        ),
        item('docusaurus.config.js'),
        item('package.json')
      )
    )
  );
  const root = process(children);
  const expected = [
    '<站点仓库>/',
    '├── plugins/',
    '│   └── docusaurus-plugin-file-tree/',
    '│       ├── package.json 注释文字',
    '│       ├── README.md',
    '│       └── src/',
    '├── docusaurus.config.js',
    '└── package.json',
  ].join('\n');
  assert.strictEqual(treeToAscii(root), expected);
});

test('treeToAscii strips highlight/code styles but keeps comments', () => {
  const children = list(
    item(
      'src/',
      list(
        item(el('strong', {children: ['important.ts']}), ' 高亮注释'),
        item(el('code', {children: ['config.ts']}), ' 代码注释'),
        item('...')
      )
    )
  );
  const root = process(children);
  const expected = ['src/', '├── important.ts 高亮注释', '├── config.ts 代码注释', '└── ...'].join(
    '\n'
  );
  assert.strictEqual(treeToAscii(root), expected);
});
