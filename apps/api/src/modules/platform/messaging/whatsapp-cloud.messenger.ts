/**
 * WhatsApp through Meta's Cloud API (NO-06): one approved template message.
 *
 *   POST https://graph.facebook.com/<version>/<phone number id>/messages
 *   Authorization: Bearer <access token>
 *
 * The template (WHATSAPP_TEMPLATE_NAME, Utility category, language
 * WHATSAPP_TEMPLATE_LANGUAGE) must take five body variables, {{1}}..{{5}}, in
 * the order guest-messenger.ts lists. Mapping only; no rules here.
 */

import type { FetchLike } from '../../../common/observability/traced-fetch.js';
import {
  classifyHttpFailure,
  MessagingRetryableError,
  type BookingConfirmationMessage,
  type GuestMessenger,
} from './guest-messenger.js';

export interface WhatsAppCloudConfig {
  baseUrl: string;
  apiVersion: string;
  phoneNumberId: string;
  accessToken: string;
  templateName: string;
  templateLanguage: string;
  timeoutMs: number;
}

export class WhatsAppCloudMessenger implements GuestMessenger {
  readonly channel = 'whatsapp' as const;

  constructor(
    private readonly fetchImpl: FetchLike,
    private readonly config: WhatsAppCloudConfig,
  ) {}

  async sendBookingConfirmation(
    message: BookingConfirmationMessage,
  ): Promise<{ providerMessageId: string }> {
    const c = this.config;
    const url = `${c.baseUrl.replace(/\/$/, '')}/${c.apiVersion}/${encodeURIComponent(c.phoneNumberId)}/messages`;
    const values = [
      message.guestName,
      message.propertyName,
      message.bookingCode,
      message.arrival,
      message.departure,
    ];
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${c.accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: message.to,
          type: 'template',
          template: {
            name: c.templateName,
            language: { code: c.templateLanguage },
            components: [
              {
                type: 'body',
                parameters: values.map((text) => ({ type: 'text', text: text.slice(0, 200) })),
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(c.timeoutMs),
      });
    } catch {
      throw new MessagingRetryableError('WhatsApp could not be reached (timeout or network).');
    }
    const body = (await response.json().catch(() => null)) as {
      messages?: { id?: string }[];
      error?: { code?: number };
    } | null;
    if (!response.ok) {
      throw classifyHttpFailure(
        'WhatsApp',
        response.status,
        body?.error?.code === undefined ? null : `code ${String(body.error.code)}`,
      );
    }
    const id = body?.messages?.[0]?.id;
    if (typeof id !== 'string' || id === '') {
      throw new MessagingRetryableError(
        'WhatsApp accepted the request but returned no message id.',
      );
    }
    return { providerMessageId: id };
  }
}
