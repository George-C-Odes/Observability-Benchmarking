# Images

| Path | Content |
|------|---------|
| `system-view.svg` | System view of the architecture, used in the repository README and on the site |
| `screenshots/` | Screenshots, listed in their [inventory](screenshots/README.md) |

## Adding an image

- Use SVG for diagrams and PNG for screenshots.
- Crop a screenshot to the relevant area, and remove host names, addresses, and tokens.
- Use a descriptive file name and an alternative text that states what the image shows.
- Specify the size, so that the page does not move while it loads. The site is served below `/Observability-Benchmarking`, so use `relative_url`:

```markdown
![Alternative text]({{ '/images/screenshots/grafana/traces.png' | relative_url }}){: width="1600" height="900" loading="lazy" decoding="async"}
```
