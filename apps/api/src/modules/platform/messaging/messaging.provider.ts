/**
 * Which guest messenger this process uses (NO-06), from configuration.
 * `validateEnv` has already refused a provider without its credentials.
 */

import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { MetricsService } from '../../../common/observability/metrics.service.js';
import { tracedFetch } from '../../../common/observability/traced-fetch.js';
import { DISABLED_MESSENGER, GUEST_MESSENGER, type GuestMessenger } from './guest-messenger.js';
import { Msg91Messenger } from './msg91.messenger.js';
import { WhatsAppCloudMessenger } from './whatsapp-cloud.messenger.js';

export function createGuestMessenger(
  config: ConfigService,
  metrics: MetricsService | null,
): GuestMessenger {
  const provider = config.get<string>('GUEST_MESSAGING_PROVIDER') ?? 'none';
  const timeoutMs = config.get<number>('GUEST_MESSAGING_TIMEOUT_MS') ?? 8_000;
  const required = (key: string): string => {
    const value = config.get<string>(key);
    if (value === undefined || value === '')
      throw new Error(`${key} is required for GUEST_MESSAGING_PROVIDER=${provider}.`);
    return value;
  };
  switch (provider) {
    case 'whatsapp':
      return new WhatsAppCloudMessenger(tracedFetch('whatsapp', metrics), {
        baseUrl: config.get<string>('WHATSAPP_BASE_URL') ?? 'https://graph.facebook.com',
        apiVersion: config.get<string>('WHATSAPP_API_VERSION') ?? 'v21.0',
        phoneNumberId: required('WHATSAPP_PHONE_NUMBER_ID'),
        accessToken: required('WHATSAPP_ACCESS_TOKEN'),
        templateName: config.get<string>('WHATSAPP_TEMPLATE_NAME') ?? 'booking_confirmation',
        templateLanguage: config.get<string>('WHATSAPP_TEMPLATE_LANGUAGE') ?? 'en',
        timeoutMs,
      });
    case 'msg91':
      return new Msg91Messenger(tracedFetch('msg91', metrics), {
        baseUrl: config.get<string>('MSG91_BASE_URL') ?? 'https://control.msg91.com',
        authKey: required('MSG91_AUTH_KEY'),
        templateId: required('MSG91_TEMPLATE_ID'),
        timeoutMs,
      });
    default:
      return DISABLED_MESSENGER;
  }
}

export const guestMessengerProvider: Provider = {
  provide: GUEST_MESSENGER,
  inject: [ConfigService, { token: MetricsService, optional: true }],
  useFactory: (config: ConfigService, metrics: MetricsService | undefined): GuestMessenger =>
    createGuestMessenger(config, metrics ?? null),
};
