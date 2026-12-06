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

- Ship deferred files under `docs/assets/js/`. Enhance progressively: the page must stay usable without script, and script adds a class such as `is-enhanced` for CSS to key on rather than writing styles.
- Handle every promise rejection, and when moving or hiding the focused element, hand focus to a visible neighbour.
- A script that depends on real browser layout cannot be unit-covered: list it in `sonar.coverage.exclusions` and the `codecov.yml` ignore list in the same change.

## Accessibility and styling

- Use the colour tokens in `docs/style.css`; text and its fill need 4.5:1, focus rings and icons 3:1. Do not reintroduce the brand orange `#f46800` behind white text.
- Do not put a static `tabindex` on a non-interactive element. A scrolling table wrapper gets `data-scroll-region`, and `docs/assets/js/scroll-regions.js` adds the Tab stop only while it overflows.
- Mark decorative icons `aria-hidden="true"`; gate movement behind `prefers-reduced-motion: no-preference`; give Markdown images `width`, `height` and `loading="lazy"` through a kramdown attribute list.
- For browser patterns, use the pinned Modern Web Guidance lookup from the `dashboard-web-guidance` skill.

## Validate

Build with the Bundler/Jekyll toolchain described in `docs/README.md`, then from the repository root:

```bash
npm ci --prefix scripts/pages --ignore-scripts --no-audit --no-fund
DOCS_SITE_DIR=<built site> node --test scripts/pages/docs-security.test.mjs
```

Without `DOCS_SITE_DIR` the rendered-site checks (policy on every page, one title, resolving internal links) are skipped. Check layout changes in a browser at 320, 390, 820 and 1280 px, with enlarged text and with script disabled.
