/**
 * The colour themes offered by the "Make it yours" customizer.
 *
 * Adding a theme is one CSS file in packages/config/tailwind/themes/ (imported
 * from its index.css) plus one entry here. The slug is the `data-theme` value
 * on <html>; the swatch is the theme's own `--primary`, light and dark.
 * Order here is the order of the customizer grid (two columns, row-major).
 */

export interface ColorThemeDefinition {
  readonly slug: string;
  readonly name: string;
  readonly swatch: { readonly light: string; readonly dark: string };
}

export const THEMES = [
  {
    slug: 'claude',
    name: 'Claude',
    swatch: { light: 'oklch(0.6171 0.1375 39.0427)', dark: 'oklch(0.6724 0.1308 38.7559)' },
  },
  {
    slug: 'discord',
    name: 'Discord',
    swatch: { light: 'oklch(0.5772 0.2129 274)', dark: 'oklch(0.5774 0.2091 273.85)' },
  },
  {
    slug: 'supabase',
    name: 'Supabase',
    swatch: { light: 'oklch(0.8348 0.1302 160.908)', dark: 'oklch(0.4365 0.1044 156.7556)' },
  },
  { slug: 'vercel', name: 'Vercel', swatch: { light: 'oklch(0 0 0)', dark: 'oklch(1 0 0)' } },
  { slug: 'mono', name: 'Mono', swatch: { light: 'oklch(0.5555 0 0)', dark: 'oklch(0.5555 0 0)' } },
  {
    slug: 'notebook',
    name: 'Notebook',
    swatch: { light: 'oklch(0.4891 0 0)', dark: 'oklch(0.7572 0 0)' },
  },
  {
    slug: 'light-green',
    name: 'Light Green',
    swatch: { light: 'oklch(0.8871 0.2122 128.5041)', dark: 'oklch(0.8871 0.2122 128.5041)' },
  },
  {
    slug: 'zen',
    name: 'Zen',
    swatch: { light: 'oklch(0.3012 0 0)', dark: 'oklch(0.852 0.0205 100.6306)' },
  },
  {
    slug: 'astro-vista',
    name: 'Astro Vista',
    swatch: { light: 'oklch(0.642 0.1691 38.5815)', dark: 'oklch(0.642 0.1691 38.5815)' },
  },
  {
    slug: 'whatsapp',
    name: 'WhatsApp',
    swatch: { light: 'oklch(0.4335 0.0754 182.2315)', dark: 'oklch(0.6509 0.1283 170.4258)' },
  },
] as const satisfies readonly ColorThemeDefinition[];

export type ColorTheme = (typeof THEMES)[number]['slug'];

/** Matches the upstream starter's default. */
export const DEFAULT_COLOR_THEME: ColorTheme = 'vercel';

/** localStorage key and cookie name for the colour theme. */
export const COLOR_THEME_STORAGE_KEY = 'color-theme';
/** localStorage key (next-themes' default) and cookie name for light/dark/system. */
export const MODE_STORAGE_KEY = 'theme';

const SLUGS: ReadonlySet<string> = new Set(THEMES.map((t) => t.slug));

export function isColorTheme(value: unknown): value is ColorTheme {
  return typeof value === 'string' && SLUGS.has(value);
}

/**
 * Blocking script for <head>: sets `data-theme` on <html> from localStorage
 * (falling back to the cookie, then the default) before first paint, so a
 * reload never flashes the wrong palette. Light/dark is next-themes' own
 * script. Kept dependency-free and wrapped in try: private-mode storage can
 * throw, and a theme is never worth a broken page.
 */
export const COLOR_THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(
  COLOR_THEME_STORAGE_KEY,
)},a=${JSON.stringify([...SLUGS])},t=null;try{t=localStorage.getItem(k)}catch(e){}if(a.indexOf(t)<0){var m=document.cookie.match(new RegExp('(?:^|; )'+k+'=([^;]*)'));t=m?decodeURIComponent(m[1]):null}if(a.indexOf(t)<0)t=${JSON.stringify(
  DEFAULT_COLOR_THEME,
)};document.documentElement.setAttribute('data-theme',t)}catch(e){}})();`;

/** One year, Lax: readable by server-rendered pages, never sent cross-site. */
export function writePreferenceCookie(name: string, value: string): void {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
}
