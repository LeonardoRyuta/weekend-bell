# Weekend Bell brand

![Brand sheet](brand-sheet.png)

## The mark
A bell drawn as our weekend forecast.
- **Left half: price buckets.** The market's outcomes, stepped like the guard's capped moves (3% per 5 minutes).
- **Right half: the forecast curve.** Where the weekend thinks Monday will open.
- **The dot: Monday's open.** The bell's clapper, and the signed Pyth print that grades the weekend.

It is drawn on a 48-unit grid. The mound sits on x 3–45 and y 8–36. The steps sample the curve at its bucket edges, and the dot is centred at (24, 41.5) with r 3.3. The path lives in one place in code: `MARK_PATH` in [`web/src/components/BellMark.tsx`](../../web/src/components/BellMark.tsx).

## Files
| File | Use |
|---|---|
| `logo.svg`, `logo-512.png`, `logo-1024.png` | App icon: ink mark on a brass tile. BUIDL logo, avatars. |
| `logo-dark.svg` | Brass mark on an ink tile. |
| `mark.svg`, `mark-ink.svg` | The mark alone, in brass or ink. |
| `lockup-dark-bg.svg` | Mark and wordmark for dark backgrounds: brass mark, paper wordmark. |
| `lockup-light-bg.svg` | For light or brass backgrounds: all ink. |
| `banner-1200x630.png` (from `banner.html`) | BUIDL cover, GitHub social preview. The same image is `web/public/og.png`. |
| `brand-sheet.png` (from `brand-sheet.html`) | This page's sheet. |

The wordmark is Archivo set as outlines at 118% width and weight 680, with the word space tightened by a third. The SVGs need no font.

## Rules
- **Clear space:** keep the height of the dot's diameter × 2 empty around a lockup.
- **Minimum size:** a lockup 96 px wide, or the mark 16 px tall. Below that, use the tile (`web/public/bell.svg`).
- **Brass mark on dark only.** On white or brass, the mark is ink.
- **Don't** recolour the mark in green or red, add gradients or shadows, outline it, or set the wordmark in another face.

## Colour
| Name | Hex | Role |
|---|---|---|
| Brass | `#E0B23F` | The brand, and the one action on a page. Ink text on it (9.7:1). |
| Brass text (dark) | `#E7BD52` | Links and brand text on ink (10.8:1). |
| Brass text (light) | `#8A6410` | Links and brand text on white (5.4:1). |
| Ink | `#0A0F15` | Dark background; text on brass. |
| Slate | `#111821` | Cards on ink. |
| Paper | `#F1F2F0` | Text on ink; the wordmark on dark. |

Green and red mean only up/down or won/lost. Orange (`#FB8A3C` dark, `#C2410C` light) marks warnings, kept apart from brass. Tokens: [`web/src/styles/tokens.css`](../../web/src/styles/tokens.css).

## Type
- **Archivo Expanded** (118% width, 680, OFL): the wordmark, page titles and headline figures. In CSS it is `var(--font-display)`, at `font-stretch: 112%–118%`.
- **Inter** (OFL): everything you read. Tables, labels and explanations, with tabular figures in prices.

## Rendering
The PNGs are screenshots of the HTML sources in this folder, taken at their stated size with headless Chromium. The fonts load from `web/node_modules` (`npm ci` in `web/` first).
