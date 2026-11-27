'use client';

/**
 * The reservation drawer's MODIFY menu.
 *
 * ===========================================================================
 * Rendered in a portal, which is the only way it is not clipped.
 *
 * The drawer panel is `overflow-y-auto` — it has to be, the cards are taller
 * than the viewport. A scroll container clips its absolutely-positioned
 * descendants no matter what z-index they carry, so a menu nested inside the
 * drawer gets its lower half cut off and no amount of `z-50` fixes it. The
 * panel is therefore portalled to `document.body` and positioned from the
 * trigger's measured rect.
 *
 * NO DROPDOWN LIBRARY, AND NO ANIMATION LIBRARY
 * `@radix-ui/react-dropdown-menu` and `framer-motion` are both absent from
 * this workspace, and a menu is not a reason to add either (CLAUDE.md section
 * 6.4). What they would bring is the entrance curve and roving focus; the
 * curve is six lines of CSS in the Tailwind preset, and the keyboard handling
 * is implemented below against the same convention `MoreAppsPopover` and
 * `AccountPopover` already use — Escape listener torn down with the panel, a
 * transparent click-away sibling, no global handler to leak.
 *
 * ONLY WHAT WORKS IS LISTED
 * Each item opens the same dialog the folio's Booking actions menu uses:
 * changing dates (RS-11/12), moving or assigning a room (FD-05), a no-show
 * (RS-13) and cancellation (RS-04). Hold, lock, edit and split were listed
 * here as disabled placeholders until 2026-11-28; they have no write path,
 * so they are gone rather than shown and refused.
 * ===========================================================================
 */

import { cn } from '@repo/ui';
import {
  ArrowLeftRight,
  Ban,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  SquarePen,
  UserX,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { CancelBookingDialog } from '@/components/folio/cancel-booking-dialog';
import { ChangeDatesDialog } from '@/components/folio/change-dates-dialog';
import { RoomMoveSheet } from '@/components/folio/room-move-sheet';

type ModifyActionId = 'dates' | 'room' | 'no-show' | 'cancel';

interface ModifyAction {
  id: ModifyActionId;
  label: string;
  icon: LucideIcon;
  /** Rose hover tint: this one ends a booking or forfeits money. */
  destructive?: boolean;
  title: string;
}

/** Ordered by how far each goes: changes to the stay first, endings last. */
const ACTIONS: readonly ModifyAction[] = [
  {
    id: 'dates',
    label: 'Change dates',
    icon: CalendarClock,
    title: 'Extend or shorten the stay; nights are re-priced and inventory re-checked.',
  },
  {
    id: 'room',
    label: 'Move or assign room',
    icon: ArrowLeftRight,
    title: 'Assign a room, or move the stay to another one.',
  },
  {
    id: 'no-show',
    label: 'Mark no-show',
    icon: UserX,
    destructive: true,
    title: 'The guest never arrived: releases the nights.',
  },
  {
    id: 'cancel',
    label: 'Cancel booking',
    icon: Ban,
    destructive: true,
    title: 'Releases the nights and records the cancellation. No fee is calculated.',
  },
];

export interface ModifyMenuProps {
  /** Named in the menu's accessible label, so it is clear what is being modified. */
  guestName: string;
  hotelId: string;
  reservationId: string;
  bookingCode?: string | null;
  /** The stay as it is, for the date-change dialog. */
  stay: { status: string; arrivalDate: string; departureDate: string };
  /** Called after a successful cancellation or no-show so the timeline can refetch. */
  onCancelled?: () => void;
  /** Called after the dates or the room changed, so the timeline can refetch. */
  onChanged?: () => void;
}

export function ModifyMenu({
  guestName,
  hotelId,
  reservationId,
  bookingCode,
  stay,
  onCancelled,
  onChanged,
}: ModifyMenuProps) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<ModifyActionId | null>(null);
  // As on the folio: dates change only for a confirmed or in-house stay.
  const datesAllowed = stay.status === 'CONFIRMED' || stay.status === 'CHECKED_IN';
  const actions = ACTIONS.filter((action) => action.id !== 'dates' || datesAllowed);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ top: number; right: number } | null>(null);

  /**
   * Measure the trigger before the browser paints the panel.
   *
   * `useLayoutEffect`, not `useEffect`: with an effect the panel renders once
   * at the top-left of the window and then jumps, which is visible and looks
   * like a bug. Measuring in the layout phase means the first painted frame is
   * already in the right place — and the entrance animation then runs from
   * there rather than from the corner of the screen.
   */
  useLayoutEffect(() => {
    if (!open) return;

    const measure = (): void => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (rect === undefined) return;
      setAnchor({
        // 6px below the trigger, matching the reference's sideOffset.
        top: rect.bottom + 6,
        // Anchored to the trigger's right edge, so the panel grows leftwards
        // and never runs off the side of a drawer pinned to the window edge.
        right: window.innerWidth - rect.right,
      });
    };

    measure();

    // The drawer scrolls and the window resizes; a portalled panel is not
    // carried along by either, so it follows or it closes.
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;

      /**
       * Swallow it, or Escape closes the drawer behind this as well.
       *
       * The drawer also listens for Escape on `document`, so one keypress
       * reaches both handlers and the operator loses the whole panel when
       * they meant to dismiss a menu. `stopPropagation` would not help —
       * both listeners are on the same node, and it does not stop siblings.
       *
       * So this listens in the **capture** phase, which runs before every
       * bubble-phase listener on `document`, and stops the event dead there.
       * The drawer's handler never sees it, and no shared state or prop had
       * to be threaded between the two components to arrange that.
       */
      event.stopImmediatePropagation();
      event.preventDefault();

      setOpen(false);
      // Focus goes back where it came from, or a keyboard user is dropped at
      // the top of the document.
      triggerRef.current?.focus();
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setOpen((current) => !current);
        }}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cn(
          'flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border px-3',
          'bg-card/60 text-[11px] font-semibold tracking-wider text-foreground uppercase',
          'transition-all hover:bg-muted',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        )}
      >
        <SquarePen className="size-3.5 text-muted-foreground" aria-hidden="true" />
        Modify
        {open ? (
          <ChevronUp className="size-3" aria-hidden="true" />
        ) : (
          <ChevronDown className="size-3" aria-hidden="true" />
        )}
      </button>

      {!open || anchor === null
        ? null
        : createPortal(
            <>
              {/* Click-away as a sibling rather than a document listener: no
                  global handler to leak, and it cannot swallow focus. */}
              <button
                type="button"
                aria-label="Close modify menu"
                onClick={() => {
                  setOpen(false);
                }}
                className="fixed inset-0 z-[60] cursor-default"
              />

              <div
                ref={panelRef}
                role="menu"
                aria-label={`Modify the reservation for ${guestName}`}
                style={{ top: anchor.top, right: anchor.right }}
                className={cn(
                  'fixed z-[61] min-w-[13rem] rounded-xl p-1.5',
                  'border border-border bg-card/95 shadow-2xl backdrop-blur-md',
                  'origin-top-right animate-menu-in focus:outline-none',
                )}
              >
                {actions.map((action) => {
                  const Icon = action.icon;
                  const destructive = action.destructive === true;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      role="menuitem"
                      title={action.title}
                      onClick={() => {
                        setOpen(false);
                        setDialog(action.id);
                      }}
                      className={cn(
                        'group flex w-full items-center gap-2.5 rounded-lg px-3 py-2',
                        'text-left text-xs font-medium transition-colors duration-150 outline-none select-none',
                        destructive
                          ? 'text-destructive hover:bg-destructive/10'
                          : 'text-foreground hover:bg-foreground/[0.06]',
                      )}
                    >
                      <Icon
                        className={cn(
                          'size-4 shrink-0',
                          destructive ? 'text-destructive' : 'text-foreground/80',
                        )}
                        aria-hidden="true"
                      />
                      <span>{action.label}</span>
                    </button>
                  );
                })}
              </div>
            </>,
            document.body,
          )}

      {dialog === 'cancel' || dialog === 'no-show' ? (
        <CancelBookingDialog
          mode={dialog}
          hotelId={hotelId}
          reservationId={reservationId}
          guestName={guestName}
          confirmationCode={bookingCode ?? null}
          onClose={() => {
            setDialog(null);
          }}
          onCancelled={() => {
            setDialog(null);
            onCancelled?.();
          }}
        />
      ) : null}

      {dialog === 'dates' && datesAllowed ? (
        <ChangeDatesDialog
          hotelId={hotelId}
          reservationId={reservationId}
          status={stay.status}
          arrivalDate={stay.arrivalDate}
          departureDate={stay.departureDate}
          guestName={guestName}
          confirmationCode={bookingCode ?? null}
          onClose={() => {
            setDialog(null);
          }}
          onChanged={() => {
            setDialog(null);
            onChanged?.();
          }}
        />
      ) : null}

      {dialog === 'room' ? (
        <RoomMoveSheet
          hotelId={hotelId}
          reservationId={reservationId}
          onClose={() => {
            setDialog(null);
          }}
          onMoved={() => {
            setDialog(null);
            onChanged?.();
          }}
        />
      ) : null}
    </>
  );
}
