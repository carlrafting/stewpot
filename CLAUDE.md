# Stewpot

## CSS

Follow these in every stylesheet, including CSS written inside TypeScript (such
as the reading pane's styles in `feeds/core/view.ts`).

- **Leave the root font size alone.** Don't set `font-size` on `html` or
  `:root`. The browser's default is the reader's own setting, and every `rem`
  scales from it.
- **`rem` for sizes and spacing:** font sizes, margins, gaps, widths, heights,
  offsets and grid tracks. Never a font size in `px`.
- **`em` for padding inside controls** (buttons, inputs, `kbd`, `code`, small
  labels), so the padding grows with the control's text.
- **`px` only for hairlines:** border and outline widths, outline offsets,
  underline offsets and thickness, and 1px rules.
- **Logical properties:** `margin-inline`, `padding-block`,
  `inset-inline-start`, `inline-size`, `block-size`,
  `border-start-start-radius`, `text-align: start` and so on, not `left`, `top`,
  `width`, `height` or `margin-left`. Write multi-value `margin`, `padding` and
  `inset` as `-block` and `-inline` pairs. If a rule has to stay physical
  (inside a `writing-mode` change, for example), say why in a comment.
- **Media queries in `rem`, with range syntax:** `(width <= 47.5rem)`. When
  JavaScript matches the same breakpoint (`matchMedia`), use the same query and
  note in both places that they go together.
- **Reuse the existing tokens** (`--ink`, `--rule`, `--radius`, …) instead of
  adding new magic numbers. Add a token when a value repeats.
- **Mockups are drawn in pixels: convert them, don't copy them.** Divide by 16
  for `rem` (at the default font size, 15px is 0.9375rem), and by the element's
  own font size for `em`. Then check that the values fit this guide.

Check a stylesheet change in a browser at the default font size and at a larger
one (for example with the browser's font size set to 20px), in light and dark.
