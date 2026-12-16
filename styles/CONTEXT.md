# styles/ — CSS Contract (Layer 2)

## Owns

`tokens.css` (design tokens), `reset.css`, `layout.css`, `components.css`,
`qbank.css`, `responsive.css`. Loaded by `index.html`; no build step.

## Rules

- **Tokens first:** colors, spacing, and z-index values come from `tokens.css`
  custom properties. No hard-coded colors or z-index numbers in components.
- **Modal layering:** modals show only with the `.visible` class (plus
  `aria-hidden` kept in sync). Stacking order is deliberate: account modal
  above settings (`--z-modal + 10`), cloud-login modal above that
  (`--z-modal + 20`). Do not flatten these offsets.
- **Responsive breakpoint:** at ≤700px the section tabs are replaced by the
  mobile section dropdown. Test CSS changes at desktop and ≤700px widths;
  a hidden desktop tab on mobile is by design, not a bug.
- **Grid:** the deck grid scrolls within its container; rows must not push the
  page. Paste/selection styling must keep the caret visible.
- **Themes:** light mode is the default. Every component must read correctly in
  light and dark themes via tokens — no light-only or dark-only hard-coding.
- **Placement discipline:** when replacing CSS, name the exact existing block
  and state placement as immediately above/below a named rule. Vague
  "replace this block" instructions caused failed edits before.
- **Cache:** shipped CSS changes bump `CACHE` in `sw.js`; upload `sw.js` last.

## Verify

Hard-refresh after changes (service-worker cache can mask new CSS). Check:
modal stacking (settings → account → cloud login), mobile dropdown at ≤700px,
grid scroll, and both themes.
