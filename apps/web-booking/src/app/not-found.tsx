import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false, follow: false },
};

/** An unknown hotel, or any address outside a hotel's site. */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-3 px-6 py-20 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">We could not find that page</h1>
      <p className="text-sm text-muted-foreground">
        Please check the address, or use the booking link from the hotel’s own website.
      </p>
    </main>
  );
}
