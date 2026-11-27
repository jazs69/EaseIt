'use client';

/**
 * A failure inside one hotel's site. This boundary sits below the hotel's
 * layout, so its footer (address, phone, email) stays on screen: a guest who
 * cannot book online can still reach the hotel.
 */
export default function PropertyError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-[40vh] max-w-xl flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="text-sm text-muted-foreground">
        We could not complete that just now. If you were booking, check your email before trying
        again: a confirmation means the booking was made. You can also contact the hotel using the
        details below.
      </p>
      <button
        type="button"
        onClick={reset}
        className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
      >
        Try again
      </button>
    </main>
  );
}
