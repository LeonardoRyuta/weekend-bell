# Weekend Bell styles (plan v3)

Inter everywhere, neutral greys, one blue for "do this", green/red only for up/down and won/lost.
Entry: `app.css` (imported by `main.tsx`). Don't import CSS from components unless it is truly local.

## Tokens (`tokens.css`, dark default, `[data-theme='light']`)

| token | use |
|---|---|
| `--bg` | page |
| `--surface` | cards, trade panel, modals |
| `--surface-2` / `--surface-3` | inputs, hovered rows / pressed |
| `--border` / `--border-strong` | 1px borders / hover borders |
| `--text` / `--muted` | text / labels, secondary |
| `--brand` / `--brand-hover` / `--brand-soft` | links, active tab, selection / filled hover / selected wash |
| `--brand-fill` + `--on-brand` | **filled** blue backgrounds with white text (AA). Use this, not `--brand`, behind text |
| `--up` / `--up-strong` / `--up-soft` / `--up-fill` + `--on-up` | up/yes/won text / strong / wash / filled bg + its text |
| `--down` / `--down-strong` / `--down-soft` / `--down-fill` + `--on-down` | same for down/no/lost |
| `--warn` / `--warn-soft` | practice, stale |
| `--radius-card` 12px, `--radius-btn` 10px, `--radius-chip` 8px, `--radius-modal` 16px, `--radius-pill` | |
| `--s-1..--s-6` | 4/8/12/16/24/32 spacing |
| `--font`, `--font-mono`, `--fast` (150ms), `--ease`, `--header-h` (64px), `--gutter` | |

Old Blue Hour names (`--text-2`, `--bronze`, `--sp-*`, `--t-*` …) are aliased at the bottom of tokens.css
only so unported CSS keeps resolving. Don't use them in new code.

## Type

Body 14/20. `.small` 12/16. Card titles 15–16 600. Page titles `.page-title` 28/34 700. Big money 28–32 600
(`.stat-lg`, `.input-lg`). Add `.num` to any figure that isn't in a `td`/`.stat-value`/input (tabular + cv11).

## Primitives (`components.css`)

- Layout: `.container` (1440 max, 24px gutters, 16 on phones), `.page` (container + vertical rhythm),
  `.page-head`, `.page-title`, `.page-sub`, `.section`, `.section-title`, `.row`, `.grow`.
- `.card` (+ `.card-lg`, `a.card` hover).
- Buttons: `.btn` + `.btn-primary` `.btn-secondary` `.btn-ghost` `.btn-up` `.btn-down` `.btn-up-outline`
  `.btn-down-outline` (outline ones fill on hover and when `aria-pressed="true"`), sizes `.btn-lg` (48) `.btn-sm` (32),
  `.btn-block`, `.btn-icon`, plus `.btn-text` / `.link` for text buttons. Legacy `.btn-act` = primary, `.btn-calm` = secondary.
- `.chips` > `.chip` (amount shortcuts; `aria-pressed="true"` = selected).
- `.pill` + `.pill-live` `.pill-practice` `.pill-muted` `.pill-brand` `.pill-down` (`.pill-dot` adds a dot). Status tags only.
- `.tag-won` / `.tag-lost` (and `Label` tones `.label-*`).
- `.tabs` > `.tab` (underline; `aria-selected` or `aria-current`; `.tab-count`), `.segmented` > `.seg`
  (`aria-pressed`/`aria-selected`/`aria-current`; `.segmented-block` stretches).
- `.stats` > `.stat` > `.stat-label` + `.stat-value` (+ `.stat-sub`; `.stat-lg` for 32px).
- `.table-wrap` > `table.table` (hover rows, `tr[aria-selected=true]`, `.r` right-align).
- `.field` > `.field-label` + `.input`/`.select` + `.field-hint`/`.field-error`;
  money: `<label class="input-money"><span class="input-prefix">$</span><input class="input input-lg"></label>`.
- `.avatar` (+ `.avatar-sm` `.avatar-lg`); set colour with `style={{'--avatar': color}}`. React: `ui/Avatar.tsx`.
- `.details` (summary with chevron), `.accordion` > `details` (FAQ rows).
- `dialog.modal` (440px, 16px radius) with `.modal-head` `.modal-title` `.modal-close` `.modal-foot`; `.list-row` for option rows.
- `.toast-stack` > `.toast`/`.status-toast` (existing StatusToast markup is styled).
- `.skeleton`, `.notice` (+ `-error` `-warn`), `.empty` + `.empty-title`, `.sheet*` (phone sheet), `.credit` (Pyth).
- Utilities: `.muted` `.small` `.up` `.down` `.warn` `.sr-only` `.num`/`.fig` `.mono`.

Focus: `:focus-visible` gets a 2px brand ring globally. Motion: 150ms hover/active only; reduced motion is honoured globally.

## Files

`tokens.css` `base.css` `components.css` (primitives) `shell.css` (header, banner, footer, tab bar) and `pages.css`
(Markets, Learn, Leaderboard) are the design lead's. `market.css` and `portfolio.css` belong to the market/portfolio
pages and are imported from those pages. Phones (≤860px) get a fixed 60px bottom tab bar; `body` already has the
bottom padding and `.sheet` sits above it.
