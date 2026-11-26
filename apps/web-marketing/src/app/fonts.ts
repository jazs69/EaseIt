import { Architects_Daughter, Geist, Geist_Mono, Outfit } from 'next/font/google';

/**
 * Fonts the colour themes ask for, exposed as CSS variables on <html> (not
 * <body>): the theme stacks in packages/config/tailwind/themes are declared on
 * <html>, and a var() resolves where it is declared. Only Geist is preloaded,
 * because only the default theme (Vercel) needs it on first paint.
 */
const geistSans = Geist({ subsets: ['latin'], variable: '--font-geist-sans' });
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono', preload: false });
const outfit = Outfit({ subsets: ['latin'], variable: '--font-outfit', preload: false });
const architectsDaughter = Architects_Daughter({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-architects-daughter',
  preload: false,
});

export const fontVariables = [
  geistSans.variable,
  geistMono.variable,
  outfit.variable,
  architectsDaughter.variable,
].join(' ');
