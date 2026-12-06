import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parse } from 'parse5';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(resolve(root, path), 'utf8').replaceAll('\r\n', '\n');
const policyHead = read('docs/_includes/security-head.html');
const redirects = ['ADDING_A_SERVICE', 'adding-a-service', 'architecture', 'benchmarking',
  'control-plane', 'getting-started', 'tools-technologies'];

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
    const policy = html.indexOf('{% include security-head.html %}');
    assert.ok(policy > html.indexOf('<meta charset='), path);
    assert.ok(policy < html.indexOf('<link '), path);
    assertNoInlineCode(html, path);
    assert.match(html, /integrity="sha512-[^"]+" crossorigin="anonymous" referrerpolicy="no-referrer"/, path);
    assert.match(html, /<script src=".*navigation\.js.*" defer><\/script>/, path);
    assert.ok(html.indexOf('{% include site-nav.html %}') < html.indexOf('<main id="main"'), path);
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
  assert.match(landing, /<script src="{{ '\/assets\/js\/scroll-regions\.js' \| relative_url }}" defer><\/script>/);
});

const stubLink = new RegExp(`(?:href="|\\]\\()(?:\\.?/)?(?:{{ ')?/?(?:${redirects.join('|')})\\.html\\b`);
const interactiveTags = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary']);

test('docs sources link to canonical pages and keep focus on interactive elements', () => {
  const markdown = readdirSync(resolve(root, 'docs')).filter((name) => name.endsWith('.md'))
    .map((name) => `docs/${name}`).filter((path) => read(path).startsWith('---\n'));
  assert.ok(markdown.length >= 6, 'Expected the published Markdown pages');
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

function contrast(foreground, background) {
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255)
      .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

test('text colours on the docs site meet WCAG AA contrast', () => {
  const css = read('docs/style.css');
  const token = (name) => css.split('\n').find((line) => line.trim().startsWith(`--${name}:`))
    ?.split(':')[1].trim().replace(';', '');
  const fills = [
    ...['link-color', 'primary-strong', 'primary-stronger'].map((name) => [name, token(name)]),
    ...[...css.matchAll(/^(\.tier-badge\.tier-\w+|\.tier-\w+-header th)\s+\{ background: (#[0-9a-f]{6});/gm)]
      .map(([, selector, colour]) => [selector, colour]),
  ];
  assert.ok(fills.length >= 11, 'Expected link, button and tier colours');
  for (const [name, colour] of fills) {
    assert.match(colour ?? '', /^#[0-9a-f]{6}$/i, name);
    assert.ok(contrast(colour, '#ffffff') >= 4.5, `${name} ${colour} against white is below 4.5:1`);
  }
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
    assert.ok(html.indexOf('http-equiv="Content-Security-Policy"') < html.indexOf('<link '), path);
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

test('built pages link only to pages and assets that exist', {
  skip: !process.env.DOCS_SITE_DIR && 'Set DOCS_SITE_DIR after building Jekyll to check rendered output',
}, () => {
  const site = resolve(process.env.DOCS_SITE_DIR);
  const base = read('docs/_config.yml').match(/^baseurl: (\S+)$/m)[1];
  const stubs = new Set(redirects.map((page) => `${base}/${page}.html`));
  // Served paths resolve the way GitHub Pages does: file, file.html or directory index.
  const served = (path) => [path, `${path}.html`, join(path, 'index.html')]
    .some((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  const pages = readdirSync(site, { recursive: true }).map((path) => path.split('\\').join('/'))
    .filter((path) => path.endsWith('.html') && !/^(?:quality|stage)\//.test(path));
  for (const page of pages) {
    const isStub = stubs.has(`${base}/${page}`);
    for (const node of elements(parse(readFileSync(resolve(site, page), 'utf8')))) {
      const url = node.attrs.find(({ name }) => name === 'href' || name === 'src')?.value;
      if (!url || /^(?:[a-z]+:|\/\/|#)/i.test(url)) continue;
      // posix.resolve drops trailing slashes, so compare directory prefixes with one restored.
      const target = posix.resolve(posix.dirname(`${base}/${page}`), url.split(/[?#]/)[0]);
      assert.ok(`${target}/`.startsWith(`${base}/`), `${page}: ${url} leaves the site`);
      if (`${target}/`.startsWith(`${base}/quality/`)) continue; // Assembled after the Jekyll build.
      assert.ok(served(join(site, target.slice(base.length))), `${page}: ${url} does not resolve`);
      if (!isStub) assert.ok(!stubs.has(target), `${page}: ${url} is a redirect stub; link to /docs/*`);
    }
  }
});
