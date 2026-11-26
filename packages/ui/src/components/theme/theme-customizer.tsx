'use client';

import { Check, Palette } from 'lucide-react';
import type { CSSProperties } from 'react';

import { THEMES } from '../../lib/themes';
import { cn } from '../../lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '../popover';
import { useColorTheme } from './color-theme-provider';
import { ModeToggle } from './mode-toggle';

/**
 * Floating "Make it yours" button, pinned to the right edge about a quarter
 * of the way down. Mounted once per app in the root layout. The panel is
 * drawn with the theme's own tokens, so it re-skins along with the page.
 *
 * z-40 keeps the trigger under the app's own modals (z-50 and up); the open
 * panel is z-[80] so it is never covered.
 */
export function ThemeCustomizer() {
  const { colorTheme, setColorTheme } = useColorTheme();

  return (
    <Popover modal>
      <PopoverTrigger
        aria-label="Open theme customizer"
        className={cn(
          'fixed top-[28%] right-3 z-40 grid size-11 place-items-center rounded-lg border bg-card text-card-foreground shadow-md',
          'transition-colors hover:bg-accent hover:text-accent-foreground',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          'data-[state=open]:bg-accent data-[state=open]:text-accent-foreground',
        )}
      >
        <Palette className="size-5" aria-hidden="true" />
      </PopoverTrigger>

      <PopoverContent
        side="left"
        align="start"
        sideOffset={8}
        collisionPadding={8}
        aria-label="Theme customizer"
        // Fits a 360px phone: 100vw minus the trigger, its offset and margins.
        className="w-[min(340px,calc(100vw-5rem))] rounded-xl p-5 font-sans shadow-lg"
      >
        <h2 className="text-base font-semibold">Make it yours</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Every theme re-skins this page live. Pick one.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2.5">
          {THEMES.map((theme) => {
            const selected = theme.slug === colorTheme;
            return (
              <button
                key={theme.slug}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setColorTheme(theme.slug);
                }}
                style={
                  {
                    '--swatch-light': theme.swatch.light,
                    '--swatch-dark': theme.swatch.dark,
                  } as CSSProperties
                }
                className={cn(
                  'flex h-11 min-w-0 items-center gap-2.5 rounded-lg border px-3 text-left text-sm transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  selected
                    ? 'border-foreground/25 bg-accent text-accent-foreground'
                    : 'hover:bg-accent/50',
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-4 shrink-0 rounded-full bg-[var(--swatch-light)] ring-1 ring-foreground/15 dark:bg-[var(--swatch-dark)]"
                />
                <span className="min-w-0 flex-1 truncate font-medium">{theme.name}</span>
                {selected ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>

        <ModeToggle className="mt-4" />
      </PopoverContent>
    </Popover>
  );
}
