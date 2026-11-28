# Theming

Every web app (marketing, admin PMS, booking engine) ships the same theme system and the
floating **"Make it yours"** customizer (palette button, right edge). Two independent choices:

| Choice                     | Where it lives                      | Storage                                              |
| -------------------------- | ----------------------------------- | ---------------------------------------------------- |
| Colour theme (10 palettes) | `data-theme="<slug>"` on html       | `localStorage['color-theme']` + `color-theme` cookie |
| Mode: Light / Dark / Auto  | `.dark` class on html (next-themes) | `localStorage['theme']` + `theme` cookie             |

A blocking script in each root layout's `<head>` (`COLOR_THEME_INIT_SCRIPT`) sets `data-theme`
before first paint. next-themes does the same for `.dark`. Default: **Vercel**, **Auto**. That
default comes from the upstream starter.

## Files

- `packages/config/tailwind/themes/<slug>.css`: one file per theme (tweakcn format, OKLCH),
  `[data-theme='<slug>']` for light and `[data-theme='<slug>'].dark` for dark.
  `themes/index.css` imports them all. The values come from the MIT-licensed
  Kiranism/next-shadcn-dashboard-starter. The licence notice is at the top of each file.
- `packages/config/tailwind/preset.css`: maps tokens to Tailwind (`@theme inline`): colours,
  `--radius` → `rounded-sm…xl`, `--font-sans`/`--font-mono`, `--shadow-*`. EaseIt-only tokens
  (`success`, `warning`, `room-*`) are defined here and are not themed.
- `packages/ui/src/lib/themes.ts`: the `THEMES` list that drives the customizer grid.
- `packages/ui/src/components/theme/`: `ThemeProviders`, `useColorTheme()`, `ModeToggle`
  (reusable anywhere), `ThemeCustomizer`.
- `apps/*/src/app/fonts.ts`: `next/font` loads Geist, Geist Mono, Outfit and Architects Daughter
  as CSS variables on `<html>`.

## Adding a theme

1. Export the theme from [tweakcn](https://tweakcn.com) (or write it by hand) and save it as
   `packages/config/tailwind/themes/<slug>.css` with two blocks:
   `[data-theme='<slug>'] { … }` and `[data-theme='<slug>'].dark { … }`. Delete any nested
   `@theme inline` block, because the preset already maps every token. Leave out `--spacing`.
2. Point `--font-sans` at a loaded font variable (`var(--font-geist-sans)`, …) or a system stack.
   An undefined `var()` invalidates the whole stack. A new web font goes into each app's `fonts.ts`.
3. Add `@import './<slug>.css';` to `themes/index.css`.
4. Add `{ slug, name, swatch: { light, dark } }` to `THEMES` in `packages/ui/src/lib/themes.ts`.
   The swatches are the theme's `--primary` values.

## Writing components that theme

Use semantic tokens only: `bg-background`, `bg-card`, `bg-popover`, `bg-muted`, `text-foreground`,
`text-muted-foreground`, `bg-primary text-primary-foreground`, `bg-accent`, `border-border`,
`ring-ring`, `bg-destructive`, `bg-success`, `bg-warning`, `bg-chart-1…5`, `bg-sidebar*`. Use
`rounded-sm/md/lg/xl` for radius, and use no `font-family`. Text on a solid fill uses that fill's
`-foreground`. A subtle overlay is `bg-foreground/[0.04]`, which works in both modes. Raw palette
classes (`bg-zinc-900`, `text-white`, `bg-blue-500`) and hex values don't re-skin. The one
exception is a modal scrim (`bg-black/60`), which is deliberately the same in every theme.
In SVG, set colours through `style={{ fill: 'var(--chart-1)' }}`, because presentation
attributes don't reliably resolve `var()`.
