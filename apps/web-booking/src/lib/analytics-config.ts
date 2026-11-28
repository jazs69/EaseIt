/**
 * Which measurement tools the booking site may load, read on the server.
 *
 * Runtime settings, not build-time: changing or removing an ID is a restart
 * of the booking site, not a new image. A missing or malformed ID switches
 * that tool off; with neither, the site loads no third-party script, shows no
 * consent banner and sets no analytics cookie.
 *
 *   GA_MEASUREMENT_ID   Google Analytics 4, e.g. G-AB12CD34EF
 *   META_PIXEL_ID       Meta Pixel, e.g. 1234567890123456
 *
 * Both IDs are public by design (they end up in every visitor's browser).
 */

export interface AnalyticsConfig {
  gaId: string | null;
  metaPixelId: string | null;
}

const GA_ID = /^G-[A-Z0-9]{4,20}$/;
const PIXEL_ID = /^\d{6,20}$/;

function read(name: string, shape: RegExp): string | null {
  const value = process.env[name]?.trim();
  if (value === undefined || value === '') return null;
  if (!shape.test(value)) {
    console.warn(`[analytics] ${name} is not a valid ID; that tool stays off.`);
    return null;
  }
  return value;
}

export function analyticsConfig(): AnalyticsConfig {
  return {
    gaId: read('GA_MEASUREMENT_ID', GA_ID),
    metaPixelId: read('META_PIXEL_ID', PIXEL_ID),
  };
}

export function analyticsEnabled(config: AnalyticsConfig): boolean {
  return config.gaId !== null || config.metaPixelId !== null;
}
