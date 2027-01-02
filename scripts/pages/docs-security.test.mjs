import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parse } from 'parse5';
import { assertInOrder, temporaryDirectory } from '../test-helpers.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(resolve(root, path), 'utf8').replaceAll('\r\n', '\n');
const policyHead = read('docs/_includes/security-head.html');
const redirects = ['ADDING_A_SERVICE', 'adding-a-service', 'architecture', 'benchmarking',
  'control-plane', 'getting-started', 'tools-technologies'];
const siteConfig = read('docs/_config.yml');
const origin = siteConfig.match(/^url: (\S+)$/m)[1];
const base = siteConfig.match(/^baseurl: (\S+)$/m)[1];
const excludes = /^exclude:\n((?: {2}- .+\n)+)/m.exec(siteConfig)[1].split('\n').filter(Boolean)
  .map((line) => line.replace(/^ {2}- "?/, '').replace(/"$/, ''));

// Jekyll copies a file without front matter, Markdown included, to the same path unless
// _config.yml excludes it or its name starts with _ or .; a page with front matter is
// rendered and appears only at its permalink.
function isPublishedStaticFile(path) {
  const excluded = excludes.some((pattern) => (pattern.startsWith('*')
    ? path.endsWith(pattern.slice(1)) : path === pattern || path.startsWith(`${pattern}/`)));
  if (!path || excluded || /(?:^|\/)[_.]/.test(path)) return false;
  const file = resolve(root, 'docs', path);
  if (!existsSync(file) || !statSync(file).isFile()) return false;
  return !/\.(?:html|md|markdown)$/.test(path) || !read(`docs/${path}`).startsWith('---\n');
}

function* elements(node) {
  if (node.tagName) yield node;
  for (const child of node.childNodes ?? []) yield* elements(child);
  // Keep template contents subject to the same policy if later instantiated.
  if (node.content) yield* elements(node.content);
}

function assertNoInlineCode(html, name) {
  for (const node of elements(parse(html))) {
    assert.notEqual(node.tagName.toLowerCase(), 'style', name);
    for (const attr of node.attrs) {
      const attrName = attr.name.toLowerCase();
      assert.ok(attrName !== 'style' && !attrName.startsWith('on'), name);
    }
    if (node.tagName.toLowerCase() !== 'script') continue;
    assert.equal(node.namespaceURI, 'http://www.w3.org/1999/xhtml', name);
    const attrs = new Map(node.attrs.map(({ name, value }) => [name, value]));
    const body = node.childNodes.map((child) => child.value ?? '').join('');
    if (attrs.get('type')?.trim().toLowerCase() === 'application/ld+json') {
      JSON.parse(body); // SEO metadata is an inert data block, not executable code.
    } else {
      assert.ok(attrs.get('src')?.trim(), name);
      assert.equal(body.trim(), '', name);
    }
  }
}

test('HTML inspection rejects executable scripts despite browser-tolerated syntax', () => {
  for (const html of [
    '<script>alert(1)</script >',
    '<ScRiPt>alert(1)</ScRiPt\t\n>',
    '<script>alert(1)</script data-end="yes">',
    '<script>alert(1)</script/>',
    '<script>alert(1)',
    '<script src="/navigation.js"/>alert(1)</script>',
    '<script src="/navigation.js">alert(1)</script >',
    '<script data-src="/navigation.js"></script>',
    '<script src="" src="/navigation.js"></script>',
    '<script src="   "></script>',
    '<script data-type="application/ld+json">{"key": 1}</script>',
    '<script title=\'type="application/ld+json"\'>{"key": 1}</script>',
    '<script title=">" src="/navigation.js">alert(1)</script >',
    '<template><script>alert(1)</script ></template>',
    '<svg><script type="application/ld+json">{"key": 1}</script></svg>',
    '<!-- comment --!><script>alert(1)</script >',
  ]) {
    assert.throws(() => assertNoInlineCode(html, html), assert.AssertionError, html);
  }
});

test('HTML inspection rejects parsed inline styles and event attributes', () => {
  for (const html of [
    '<STYLE>body { color: red; }</STYLE>',
    '<div STYLE="color:red"></div>',
    '<img src="/logo.png" OnError=alert(1)>',
    '<template><div onclick="alert(1)"></div></template>',
    '<svg onload="alert(1)"></svg>',
    '<script src="/navigation.js" onload="alert(1)"></script>',
    '<script type="application/ld+json" onclick="alert(1)">{}</script>',
  ]) {
    assert.throws(() => assertNoInlineCode(html, html), assert.AssertionError, html);
  }
});

test('HTML inspection preserves external scripts, JSON-LD and inert text', () => {
  for (const html of [
    '<script src="/navigation.js" defer></script>',
    "<SCRIPT SRC='/navigation.js'> \n </SCRIPT >",
    '<script src=/navigation.js></script>',
    '<script title=">" src="/navigation.js"></script>',
    '<script type="application/ld+json">{"name":"<script>"}</script >',
    "<script TYPE='application/ld+json'>{}</script>",
    '<template><script src="/navigation.js"></script></template>',
    '<!-- <script>alert(1)</script><style>body{}</style> onload="alert(1)" -->',
    '<pre>&lt;script&gt;alert(1)&lt;/script&gt; style="color:red"</pre>',
    '<div title=\'<script>alert(1)</script> onload="alert(1)"\'></div>',
  ]) {
    assertNoInlineCode(html, html);
  }
  assert.throws(() => assertNoInlineCode(
    '<script type="application/ld+json">invalid JSON</script >', 'invalid JSON-LD'), SyntaxError);
});

test('document policy restricts resources without unsupported meta directives', () => {
  const content = policyHead.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  const directives = new Map(content.split(';').map((part) => {
    const [name, ...sources] = part.trim().split(/\s+/);
    return [name, sources.join(' ')];
  }));
  for (const name of ['default-src', 'script-src-attr', 'style-src-attr', 'connect-src',
    'object-src', 'base-uri', 'form-action']) {
    assert.equal(directives.get(name), "'none'", name);
  }
  assert.equal(directives.get('script-src'), "'self'");
  assert.equal(directives.get('img-src'), "'self'");
  assert.equal(directives.get('style-src'), "'self' https://cdnjs.cloudflare.com/ajax/libs/font-awesome/7.3.1/css/all.min.css");
  assert.equal(directives.get('font-src'), 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/7.3.1/webfonts/');
  // The site writes no HTML from script, so every DOM XSS sink stays closed.
  assert.equal(directives.get('require-trusted-types-for'), "'script'");
  assert.equal(directives.get('trusted-types'), "'none'");
  assert.doesNotMatch(content, /unsafe-|\*|frame-ancestors|sandbox|report-uri|report-to/);
  assert.match(policyHead, /name="referrer" content="strict-origin-when-cross-origin"/);
});

test('landing and documentation apply the shared policy before resource loading', () => {
  for (const path of ['docs/index.template.html', 'docs/_layouts/default.html']) {
    const html = read(path);
    assertInOrder(html, ['<meta charset=', '{% include security-head.html %}', '<link '], path);
    assertNoInlineCode(html, path);
    assert.match(html, /integrity="sha512-[^"]+" crossorigin="anonymous" referrerpolicy="no-referrer"/, path);
    // The layout and the landing page load the same enhancement scripts.
    for (const script of ['navigation.js', 'scroll-regions.js']) {
      const tags = [`'/assets/js/${script}'`, `"/assets/js/${script}"`]
        .map((source) => `<script src="{{ ${source} | relative_url }}" defer></script>`);
      assert.ok(tags.some((tag) => html.includes(tag)), `${path} must load ${script}`);
    }
    assertInOrder(html, ['{% include site-nav.html %}', '<main id="main"'], path);
  }
  assert.match(read('docs/index.template.html'), /^---\nlayout: null\n(?:[a-z_]+: [^\n]+\n)*---\n/);
  assert.match(read('docs/_config.yml'), /- "\*\.template\.html"/);
  // Each page writes its own <title>, so jekyll-seo-tag must not add a second.
  for (const path of ['docs/index.template.html', 'docs/_layouts/default.html']) {
    const html = read(path);
    assert.equal(html.match(/<title>/g)?.length, 1, path);
    assert.match(html, /{% seo title=false %}/, path);
  }
  assert.match(read('docs/_includes/site-nav.html'), /class="skip-link" href="#main"/);
  for (const script of ['navigation.js', 'scroll-regions.js']) {
    assert.doesNotMatch(read(`docs/assets/js/${script}`), /\.style\b|setAttribute\(['"]style/, script);
  }
  // The results table is keyboard-scrollable through script, not a static tabindex.
  const landing = read('docs/index.template.html');
  assert.match(landing, /class="results-table-container" role="region" aria-labelledby="results-heading" data-scroll-region>/);
});

const stubLink = new RegExp(`(?:href="|\\]\\()(?:\\.?/)?(?:{{ ')?/?(?:${redirects.join('|')})\\.html\\b`);
const interactiveTags = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary']);

test('docs sources link to canonical pages and keep focus on interactive elements', () => {
  const markdown = ['docs', 'docs/adr'].flatMap((folder) =>
    readdirSync(resolve(root, folder)).filter((name) => name.endsWith('.md')).map((name) => `${folder}/${name}`))
    .filter((path) => read(path).startsWith('---\n'));
  assert.ok(markdown.length >= 6, 'Expected the published Markdown pages');
  assert.ok(markdown.includes('docs/adr/index.md'), 'Expected the architecture decisions');
  for (const path of markdown) {
    // GitHub renders these files too, and it shows Liquid as text.
    assert.doesNotMatch(read(path), /\]\({{ '\/docs\//, path);
    assert.doesNotMatch(read(path), stubLink, path);
  }
  const includes = readdirSync(resolve(root, 'docs/_includes')).map((name) => `docs/_includes/${name}`);
  for (const path of ['docs/index.template.html', 'docs/_layouts/default.html', 'docs/404.html', ...includes]) {
    const html = read(path);
    assert.doesNotMatch(html, stubLink, `${path} links to a redirect stub`);
    for (const node of elements(parse(html))) {
      if (node.attrs.some(({ name }) => name === 'tabindex')) {
        assert.ok(interactiveTags.has(node.tagName), `${path}: static tabindex on <${node.tagName}>; use data-scroll-region`);
      }
    }
  }
});

// Markdown links to the site with absolute Pages URLs (docs-site instructions), so check
// that each one names a published page. This runs in CI, where Jekyll is not built.
test('absolute Pages links in docs sources name published pages', () => {
  const sitePrefix = `${origin}${base}`;
  const sources = [
    ...['docs', 'docs/adr'].flatMap((folder) =>
      readdirSync(resolve(root, folder)).filter((name) => /\.(?:md|html)$/.test(name)).map((name) => `${folder}/${name}`)),
    ...['_includes', '_layouts'].flatMap((folder) =>
      readdirSync(resolve(root, 'docs', folder)).map((name) => `docs/${folder}/${name}`)),
  ];
  const permalinks = new Set(sources.map((path) => /^permalink: (\S+)$/m.exec(read(path))?.[1]).filter(Boolean));
  const stubs = new Set(redirects.map((page) => `/${page}.html`));
  const published = (path) => path === '' || path === '/' || /^\/(?:quality|stage)\//.test(path)
    || permalinks.has(path) || isPublishedStaticFile(path.slice(1));
  // Source files that exist but are not served at their source path must not count.
  for (const path of ['/README.md', '/STRUCTURE.md', '/getting-started.md', '/index.template.html', '/_config.yml', '/_layouts/default.html']) {
    assert.equal(published(path), false, path);
  }
  for (const path of ['/', '/docs/architecture', '/AGENT_KIT.md', '/style.css', '/favicon.ico', '/assets/js/navigation.js', '/quality/codeql/']) {
    assert.equal(published(path), true, path);
  }
  const problems = [];
  let checked = 0;
  for (const path of sources) {
    for (const [url] of read(path).matchAll(/https:\/\/[\w.-]+\.github\.io\/[^\s)"'<>\]]*/g)) {
      if (!`${url}/`.startsWith(`${sitePrefix}/`)) continue;
      checked += 1;
      const target = url.slice(sitePrefix.length).split(/[?#]/)[0];
      if (stubs.has(target)) problems.push(`${path}: ${url} is a redirect stub; link to /docs/*`);
      else if (!published(target)) problems.push(`${path}: ${url} is not a published page`);
    }
  }
  assert.ok(checked >= 10, 'Expected absolute Pages links in the docs');
  assert.deepEqual(problems, []);
});

function contrast(foreground, background) {
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255)
      .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

test('docs colours meet WCAG AA contrast on the surfaces they sit on', () => {
  const css = read('docs/style.css');
  const token = (name) => css.split('\n').find((line) => line.trim().startsWith(`--${name}:`))
    ?.split(':')[1].trim().replace(';', '');
  const pairs = (names, surfaces, minimum) =>
    names.flatMap((name) => surfaces.map((surface) => [name, token(name), surface, minimum]));
  const lightSurfaces = ['#ffffff', token('light-bg')];
  const tableHeader = token(/^\.results-table thead \{\n\s+background: var\(--([\w-]+)\);\n\s+color: white;/m.exec(css)?.[1]);
  const fills = [...css.matchAll(/^\.results-group-(\d+) \{ --group-fill: (#[0-9a-f]{6}); \}$/gm)];
  const groupFills = fills.map(([, group, fill]) => [`white on results group ${group}`, '#ffffff', fill, 4.5]);
  const groups = [...read('docs/index.template.html').matchAll(/class="results-group results-group-(\d+)"/g)];
  const numbers = (matches) => matches.map(([, group]) => group).toSorted();
  assert.ok(groups.length > 0, 'Expected groups in the results table');
  assert.deepEqual(numbers(fills), numbers(groups), 'Every group of the results table needs exactly one fill');
  assert.match(css, /^\.results-group th \{[^}]*background: var\(--group-fill\);\n\s+color: white;/m);
  const checks = [
    // Link and accent text on white and light-grey sections.
    ...pairs(['link-color', 'primary-strong', 'primary-stronger'], lightSurfaces, 4.5),
    // White text on the header of the results table.
    ['white', '#ffffff', tableHeader, 4.5],
    ...groupFills,
    // Focus rings need 3:1 against the surface around them (WCAG 1.4.11).
    ...pairs(['focus-ring-on-light'], lightSurfaces, 3),
    ...pairs(['focus-ring-on-dark'], ['secondary-color', 'header-end', 'hero-bg', 'dark-bg'].map(token), 3),
  ];
  for (const [name, colour, surface, minimum] of checks) {
    assert.match(colour ?? '', /^#[0-9a-f]{6}$/i, name);
    assert.match(surface ?? '', /^#[0-9a-f]{6}$/i, `surface for ${name}`);
    assert.ok(contrast(colour, surface) >= minimum, `${name} ${colour} on ${surface} is below ${minimum}:1`);
  }
  // The light ring is the default; only the dark surfaces switch to the orange one.
  assert.match(css, /^:root \{[^}]*\n\s+--focus-ring: var\(--focus-ring-on-light\);/m);
  assert.match(css, /^\.header,\n\.hero,\n\.footer \{\n\s+--focus-ring: var\(--focus-ring-on-dark\);/m);
  assert.match(css, /^\.nav-more \.dropdown-menu \{\n\s+--focus-ring: var\(--focus-ring-on-light\);/m);
});

test('every legacy entrypoint keeps its destination without inline redirect code', () => {
  for (const page of redirects) {
    const html = read(`docs/${page}.html`);
    // Each legacy URL redirects in one hop and stays out of search results.
    const destination = `/docs/${page === 'ADDING_A_SERVICE' ? 'adding-a-service' : page}`;
    assert.ok(html.includes(`redirect_to: ${destination}\n`), page);
    assert.ok(html.includes(`permalink: /${page}.html\nrobots: noindex\nsitemap: false\n`), page);
    assert.doesNotMatch(html, /<script|<noscript/i, page);
  }
  assert.match(read('docs/_layouts/default.html'), /http-equiv="refresh" content="0; url={{ page.redirect_to \| relative_url }}"/);
});

test('built HTML carries the policy and has no inline executable code or styles', {
  skip: !process.env.DOCS_SITE_DIR && 'Set DOCS_SITE_DIR after building Jekyll to check rendered output',
}, () => {
  const site = resolve(process.env.DOCS_SITE_DIR);
  assert.equal(existsSync(resolve(site, 'index.template.html')), false);
  const files = readdirSync(site, { recursive: true }).filter((path) =>
    path.endsWith('.html') && !/^(?:quality|stage)[/\\]/.test(path));
  assert.ok(files.length >= redirects.length + 2, 'Expected landing, redirect and documentation pages');
  for (const path of files) {
    const html = readFileSync(resolve(site, path), 'utf8');
    assert.ok(html.includes(policyHead.trim()), path);
    assertInOrder(html, ['http-equiv="Content-Security-Policy"', '<link '], path);
    assertNoInlineCode(html, path);
    assert.doesNotMatch(html, /{%|{{/, path);
    assert.equal(html.match(/<title>/g)?.length, 1, path);
  }
  for (const page of redirects) {
    const target = `/docs/${page === 'ADDING_A_SERVICE' ? 'adding-a-service' : page}`;
    assert.ok(readFileSync(resolve(site, `${page}.html`), 'utf8')
      .includes(`http-equiv="refresh" content="0; url=/Observability-Benchmarking${target}"`), page);
  }
});

// Reports every same-origin href and src in a built site that does not resolve, leaves
// the base path, or lands on a redirect stub. URLs resolve as a browser would, so absolute
// Pages URLs are checked too; paths map to files as GitHub Pages serves them (file,
// file.html, directory index), case-sensitively on every platform.
function siteLinkProblems(site, { stubFiles }) {
  const files = new Set(readdirSync(site, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(site, join(entry.parentPath, entry.name)).split(sep).join('/')));
  const backingFile = (path) => {
    const stem = path.replace(/\/$/, '');
    const candidates = path === '' || path.endsWith('/')
      ? [stem ? `${stem}/index.html` : 'index.html']
      : [stem, `${stem}.html`, `${stem}/index.html`];
    return candidates.find((candidate) => files.has(candidate));
  };
  const problems = [];
  for (const page of [...files].filter((path) => path.endsWith('.html') && !/^(?:quality|stage)\//.test(path))) {
    const pageUrl = new URL(`${base}/${page}`, origin);
    for (const node of elements(parse(readFileSync(join(site, page), 'utf8')))) {
      for (const { name, value } of node.attrs) {
        if (name !== 'href' && name !== 'src') continue;
        const target = new URL(value, pageUrl);
        if (target.origin !== pageUrl.origin) continue; // Other sites, mailto: and data: URLs.
        const path = decodeURIComponent(target.pathname);
        if (!`${path}/`.startsWith(`${base}/`)) {
          problems.push(`${page}: ${value} leaves ${base}`);
          continue;
        }
        const servedPath = path.slice(base.length + 1);
        if (/^(?:quality|stage)\//.test(servedPath)) continue; // Assembled after the Jekyll build.
        const file = backingFile(servedPath);
        if (!file) problems.push(`${page}: ${value} does not resolve`);
        else if (stubFiles.has(file) && !stubFiles.has(page)) problems.push(`${page}: ${value} is a redirect stub; link to /docs/*`);
      }
    }
  }
  return problems;
}

const stubFiles = new Set(redirects.map((page) => `${page}.html`));

test('the site link check covers every link form the docs use', (t) => {
  const site = temporaryDirectory(t, 'docs-links-');
  const put = (path, html = '') => {
    mkdirSync(dirname(join(site, path)), { recursive: true });
    writeFileSync(join(site, path), html);
  };
  const absolute = (path) => `${origin}${base}${path}`;
  for (const path of ['index.html', 'style.css', 'docs/architecture.html', 'docs/adding-a-service.html', 'ADDING_A_SERVICE.html']) put(path);
  // A stub may link to anything, including itself.
  put('architecture.html', `<link rel="canonical" href="${absolute('/architecture.html')}">`);
  put('docs/page.html', [
    `<link rel="stylesheet" href="${base}/style.css">`,
    '<a href="architecture">relative</a>',
    '<a href="../">root</a>',
    `<a href="${absolute('/docs/adding-a-service')}">absolute</a>`,
    '<a href="#top">fragment</a>',
    '<a href="https://example.com/x">other site</a>',
    '<a href="mailto:someone@example.com">mail</a>',
    `<a href="${base}/quality/codeql/">assembled later</a>`,
    '<a href="missing">missing</a>',
    `<a href="${absolute('/docs/archtecture')}">absolute typo</a>`,
    `<a href="${absolute('/architecture.html')}">absolute stub</a>`,
    `<a href="${base}/ADDING_A_SERVICE">extensionless stub</a>`,
    '<a href="Architecture">case mismatch</a>',
    '<a href="/elsewhere/">outside the base path</a>',
  ].join('\n'));
  assert.deepEqual(siteLinkProblems(site, { stubFiles }), [
    'docs/page.html: missing does not resolve',
    `docs/page.html: ${absolute('/docs/archtecture')} does not resolve`,
    `docs/page.html: ${absolute('/architecture.html')} is a redirect stub; link to /docs/*`,
    `docs/page.html: ${base}/ADDING_A_SERVICE is a redirect stub; link to /docs/*`,
    'docs/page.html: Architecture does not resolve',
    `docs/page.html: /elsewhere/ leaves ${base}`,
  ]);
});

test('built pages link only to pages and assets that exist', {
  skip: !process.env.DOCS_SITE_DIR && 'Set DOCS_SITE_DIR after building Jekyll to check rendered output',
}, () => {
  assert.deepEqual(siteLinkProblems(resolve(process.env.DOCS_SITE_DIR), { stubFiles }), []);
});
