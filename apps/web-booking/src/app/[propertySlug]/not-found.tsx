/**
 * Inside a hotel's site: most often a booking link that is incomplete or was
 * copied wrongly (the access token is part of it). The hotel's footer stays
 * visible below.
 */
export default function PropertyNotFound() {
  return (
    <main className="mx-auto flex min-h-[40vh] max-w-xl flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">We could not find that</h1>
      <p className="text-sm text-muted-foreground">
        If you are looking for a booking, open the link in your confirmation email exactly as it was
        sent. Otherwise, contact the hotel using the details below.
      </p>
    </main>
  );
}
