---
description: "GitHub Pages docs site: links, page head, CSP-safe scripts, accessibility"
applyTo: "docs/*.html, docs/*.md, docs/_layouts/**, docs/_includes/**, docs/_data/**, docs/assets/**, docs/style.css, docs/_config.yml"
---

# Docs Site (Jekyll on GitHub Pages)

The landing page is generated from `docs/index.template.html`; doc pages are served under `/docs/<name>`. The root `docs/<name>.html` files are `noindex` meta-refresh stubs that only keep old URLs alive.

## Links

- Never link to a redirect stub or a relative `<name>.html`: from a page under `/docs/` that resolves to a missing `/docs/<name>.html`.
- In HTML and layouts, write `{{ '/docs/<name>' | relative_url }}`. In Markdown that GitHub also renders, write the absolute Pages URL, because GitHub shows Liquid as raw text.

## Page head and chrome

- Navigation comes from `docs/_data/navigation.yml` through `docs/_includes/site-nav.html`, and the footer from `docs/_includes/site-footer.html`; the layout and the landing template both include them, so change chrome there once.
- Write one literal `<title>` per page and use `{% seo title=false %}`: jekyll-seo-tag otherwise emits a second title, and Sonar cannot see a title produced by Liquid.
- The policy in `docs/_includes/security-head.html` forbids inline scripts, inline styles, event attributes and HTML sinks (Trusted Types is enforced). A new external origin needs that file and its test changed together.

## Scripts

- Ship deferred files under `docs/assets/js/`, loaded by both `docs/_layouts/default.html` and the landing template. Enhance progressively: the page must stay usable without script, and script adds a class such as `is-enhanced` for CSS to key on rather than writing styles.
- Handle every promise rejection, and when moving or hiding the focused element, hand focus to a visible neighbour.
- A script that depends on real browser layout cannot be unit-covered: list it in `sonar.coverage.exclusions` and the `codecov.yml` ignore list in the same change.

## Accessibility and styling

- Use the colour tokens in `docs/style.css`; check each colour against every surface it sits on: text and its fill need 4.5:1, focus rings and icons 3:1. The ring is `--focus-ring-on-light` by default and `--focus-ring-on-dark` only on the header, hero and footer. Do not reintroduce the brand orange `#f46800` behind white text or as a ring on light grey.
- Do not put a static `tabindex` on a non-interactive element. `docs/assets/js/scroll-regions.js` wraps Markdown tables itself; a hand-written scrolling wrapper gets `data-scroll-region`. The script turns on clipping (`is-scroll-region`) and adds the Tab stop only while the region overflows, so without script a wide table scrolls the page instead.
- The header is sticky only on wide, tall-enough windows, where `scroll-padding-top` keeps fragment targets (including `#main`) clear of it. Keep it one compact row there; anything that makes it taller needs the padding and the media query changed together.
- Mark decorative icons `aria-hidden="true"`; gate movement behind `prefers-reduced-motion: no-preference`; give Markdown images `width`, `height` and `loading="lazy"` through a kramdown attribute list.
- For browser patterns, use the pinned Modern Web Guidance lookup from the `dashboard-web-guidance` skill.

## Validate

Set up Ruby and Bundler as described in `docs/README.md`, then from the repository root (the build output in `docs/_site` is ignored by Git):

```bash
(cd docs && bundle exec jekyll build --destination _site)
npm ci --prefix scripts/pages --ignore-scripts --no-audit --no-fund
DOCS_SITE_DIR=docs/_site node --test scripts/pages/docs-security.test.mjs
```

CI runs this file without `DOCS_SITE_DIR`, which skips the rendered-site checks (policy on every page, one title, every same-origin link resolving), so run them locally. Check layout changes in a browser at 320, 390, 820 and 1280 px wide, at 320 by 256 (high zoom, where sticky content must not hide links or targets), with enlarged text and with script disabled.
