'use client';

import { cn } from '@repo/ui';
import {
  permissionsByCategory,
  UNAVAILABLE_PERMISSIONS,
  type Permission,
  type PermissionDefinition,
} from '@repo/types';
import { ShieldAlert } from 'lucide-react';

/**
 * The categorised permission grid used by the role editor.
 *
 * Sensitive permissions — anything that moves money or reduces revenue — are
 * badged, so an administrator can see what they are handing out rather than
 * reading twenty similar-looking labels.
 */

export interface PermissionMatrixProps {
  selected: ReadonlySet<Permission>;
  onToggle: (permission: Permission, next: boolean) => void;
  /** Permissions the current operator cannot grant because they lack them. */
  ungrantable?: ReadonlySet<Permission>;
  disabled?: boolean;
}

interface RowProps {
  definition: PermissionDefinition;
  checked: boolean;
  blocked: boolean;
  disabled: boolean;
  onToggle: (permission: Permission, next: boolean) => void;
}

function PermissionRow({ definition, checked, blocked, disabled, onToggle }: RowProps) {
  const inputId = `perm-${definition.key.replace(/[:_]/g, '-')}`;
  // AU-13: the feature behind it does not exist yet, so it cannot be granted.
  const unavailableReason = UNAVAILABLE_PERMISSIONS[definition.key];
  const locked = disabled || blocked || unavailableReason !== undefined;

  return (
    <label
      htmlFor={inputId}
      className={cn(
        'flex items-start gap-3 rounded-lg border border-transparent px-3 py-2.5 transition-colors',
        locked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-foreground/[0.03]',
      )}
    >
      <input
        id={inputId}
        type="checkbox"
        checked={checked}
        disabled={locked}
        onChange={(event) => {
          onToggle(definition.key, event.target.checked);
        }}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="mt-0.5 grid size-4 shrink-0 place-items-center rounded border border-foreground/15 bg-card/60 transition-colors peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring/50 peer-checked:[&>svg]:scale-100"
      >
        <svg
          viewBox="0 0 12 12"
          className="size-3 scale-0 text-foreground transition-transform"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2.5 6.5 5 9l4.5-5.5" />
        </svg>
      </span>

      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="text-sm font-medium text-foreground">{definition.label}</span>
          {definition.sensitive ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-warning/25 bg-warning/10 px-1.5 py-0.5 text-[9px] font-semibold tracking-wider text-warning uppercase">
              <ShieldAlert className="size-2.5" aria-hidden="true" />
              Sensitive
            </span>
          ) : null}
        </span>
        <span className="text-xs leading-relaxed text-muted-foreground">
          {definition.description}
        </span>
        <code className="mt-0.5 text-[10px] text-muted-foreground/60">{definition.key}</code>
        {unavailableReason !== undefined ? (
          <span className="text-[10px] text-muted-foreground">
            Not available yet — {unavailableReason}
          </span>
        ) : null}
        {blocked ? (
          <span className="text-[10px] text-warning/80">
            You cannot grant this — you do not hold it yourself.
          </span>
        ) : null}
      </span>
    </label>
  );
}

export function PermissionMatrix({
  selected,
  onToggle,
  ungrantable,
  disabled = false,
}: PermissionMatrixProps) {
  const groups = permissionsByCategory();

  return (
    <div className="flex flex-col gap-6">
      {groups.map((group) => {
        // Only grantable keys count toward "all", or a group with an unbuilt
        // feature's permission could never read as fully selected (AU-13).
        const groupKeys = group.permissions
          .map((definition) => definition.key)
          .filter((key) => UNAVAILABLE_PERMISSIONS[key] === undefined);
        const allOn = groupKeys.every((key) => selected.has(key));
        const someOn = groupKeys.some((key) => selected.has(key));

        return (
          <section key={group.category} className="flex flex-col gap-2">
            <header className="flex items-center justify-between gap-3 border-b border-border pb-2">
              <h3 className="text-xs font-semibold tracking-[0.16em] text-muted-foreground uppercase">
                {group.label}
              </h3>
              <div className="flex items-center gap-2">
                <span className="tabular text-[10px] text-muted-foreground/80">
                  {groupKeys.filter((key) => selected.has(key)).length}/{groupKeys.length}
                </span>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    for (const key of groupKeys) {
                      if (ungrantable?.has(key) === true) continue;
                      if (UNAVAILABLE_PERMISSIONS[key] !== undefined) continue;
                      onToggle(key, !allOn);
                    }
                  }}
                  className="rounded-md border border-border bg-foreground/[0.02] px-2 py-1 text-[10px] text-muted-foreground transition-colors hover:border-primary/30 hover:text-foreground disabled:opacity-50"
                >
                  {allOn ? 'Clear all' : someOn ? 'Select all' : 'Select all'}
                </button>
              </div>
            </header>

            <div className="grid gap-1 sm:grid-cols-2">
              {group.permissions.map((definition) => (
                <PermissionRow
                  key={definition.key}
                  definition={definition}
                  checked={selected.has(definition.key)}
                  blocked={ungrantable?.has(definition.key) === true}
                  disabled={disabled}
                  onToggle={onToggle}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
