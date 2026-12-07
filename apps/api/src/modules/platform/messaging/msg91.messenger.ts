/**
 * SMS through MSG91's Flow API (NO-06): one DLT-registered template.
 *
 *   POST https://control.msg91.com/api/v5/flow
 *   authkey: <MSG91_AUTH_KEY>
 *
 * The flow (MSG91_TEMPLATE_ID) is linked in MSG91 to a template registered
 * on DLT, with its variables named var1..var5 in the order guest-messenger.ts
 * lists. MSG91 can answer 200 with `type: "error"`, so the body decides.
 */

import type { FetchLike } from '../../../common/observability/traced-fetch.js';
import {
  classifyHttpFailure,
  MessagingPermanentError,
  MessagingRetryableError,
  type BookingConfirmationMessage,
  type GuestMessenger,
} from './guest-messenger.js';

export interface Msg91Config {
  baseUrl: string;
  authKey: string;
  templateId: string;
  timeoutMs: number;
}

export class Msg91Messenger implements GuestMessenger {
  readonly channel = 'sms' as const;

  constructor(
    private readonly fetchImpl: FetchLike,
    private readonly config: Msg91Config,
  ) {}

  async sendBookingConfirmation(
    message: BookingConfirmationMessage,
  ): Promise<{ providerMessageId: string }> {
    const c = this.config;
    // DLT variables are short (30 characters each by default).
    const v = (text: string) => text.slice(0, 30);
    let response: Response;
    try {
      response = await this.fetchImpl(`${c.baseUrl.replace(/\/$/, '')}/api/v5/flow`, {
        method: 'POST',
        headers: {
          authkey: c.authKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          template_id: c.templateId,
          short_url: '0',
          recipients: [
            {
              mobiles: message.to,
              var1: v(message.guestName),
              var2: v(message.propertyName),
              var3: v(message.bookingCode),
              var4: v(message.arrival),
              var5: v(message.departure),
            },
          ],
        }),
        signal: AbortSignal.timeout(c.timeoutMs),
      });
    } catch {
      throw new MessagingRetryableError('MSG91 could not be reached (timeout or network).');
    }
    const body = (await response.json().catch(() => null)) as {
      type?: string;
      message?: string;
    } | null;
    if (!response.ok) throw classifyHttpFailure('MSG91', response.status, null);
    if (body?.type !== 'success' || typeof body.message !== 'string') {
      // Its own refusal (template, sender, number): repeating it changes nothing.
      throw new MessagingPermanentError('MSG91 refused the message.');
    }
    return { providerMessageId: body.message };
  }
}
