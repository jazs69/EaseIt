'use client';

import { Laptop, Moon, Sun } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useRef, useSyncExternalStore } from 'react';
import type { KeyboardEvent } from 'react';

import { cn } from '../../lib/utils';

type Mode = 'light' | 'dark' | 'system';

const MODES: readonly { value: Mode; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Auto', icon: Laptop },
];

const noopSubscribe = (): (() => void) => () => undefined;

/**
 * Light / Dark / Auto as a segmented radio group. Arrow keys move and select
 * (roving tabindex), as a native radio group would. "Auto" is next-themes'
 * `system`, which tracks prefers-color-scheme live.
 */
export function ModeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  // next-themes only knows the stored mode after mount; render no selection
  // on the server so hydration matches.
  const mounted = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  const current: Mode | undefined = mounted
    ? (MODES.find((m) => m.value === theme)?.value ?? 'system')
    : undefined;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const delta =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (delta === 0) return;
    event.preventDefault();
    const index = MODES.findIndex((m) => m.value === current);
    const next = (index + delta + MODES.length) % MODES.length;
    const mode = MODES[next];
    if (mode === undefined) return;
    setTheme(mode.value);
    refs.current[next]?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label="Colour mode"
      onKeyDown={onKeyDown}
      className={cn('grid grid-cols-3 gap-1 rounded-lg bg-muted p-1', className)}
    >
      {MODES.map(({ value, label, icon: Icon }, i) => {
        const checked = current === value;
        return (
          <button
            key={value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked || (current === undefined && i === 0) ? 0 : -1}
            onClick={() => {
              setTheme(value);
            }}
            className={cn(
              'inline-flex h-8 items-center justify-center gap-1.5 rounded-md text-sm font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              checked
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
