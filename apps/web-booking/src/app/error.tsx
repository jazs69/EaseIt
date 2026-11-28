'use client';

/**
 * The hotel's details could not be loaded at all (the API is unreachable, or
 * failed). Nothing about the hotel is known here, so the guest gets a plain
 * apology and a retry, never a stack trace or the framework's default page.
 */
export default function RootError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-4 px-6 py-20 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Booking is unavailable just now</h1>
      <p className="text-sm text-muted-foreground">
        We could not load this page. Nothing has been booked or charged. Please try again in a few
        minutes.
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
