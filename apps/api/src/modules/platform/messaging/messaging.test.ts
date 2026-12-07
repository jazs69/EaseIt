/**
 * NO-06: phone formatting, the two providers' requests, and how their
 * failures are classified for the outbox. No network: fetch is a stub.
 */

import { describe, expect, it } from 'vitest';

import type { FetchLike } from '../../../common/observability/traced-fetch.js';
import {
  MessagingPermanentError,
  MessagingRetryableError,
  toMsisdn,
  type BookingConfirmationMessage,
} from './guest-messenger.js';
import { Msg91Messenger } from './msg91.messenger.js';
import { WhatsAppCloudMessenger } from './whatsapp-cloud.messenger.js';

const MESSAGE: BookingConfirmationMessage = {
  to: '919876543210',
  guestName: 'Asha Rao',
  propertyName: 'Grand Marine Goa',
  bookingCode: 'EST-31001-482137',
  arrival: '1 Dec 2026',
  departure: '3 Dec 2026',
};

function stub(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push({ url, init });
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { calls, fetchImpl };
}

const failing: FetchLike = () => Promise.reject(new TypeError('fetch failed'));

const whatsapp = (fetchImpl: FetchLike) =>
  new WhatsAppCloudMessenger(fetchImpl, {
    baseUrl: 'https://graph.facebook.com',
    apiVersion: 'v21.0',
    phoneNumberId: '1234567890',
    accessToken: 'EAAG-test-token-0123456789',
    templateName: 'booking_confirmation',
    templateLanguage: 'en',
    timeoutMs: 5_000,
  });

const msg91 = (fetchImpl: FetchLike) =>
  new Msg91Messenger(fetchImpl, {
    baseUrl: 'https://control.msg91.com',
    authKey: 'msg91-test-key',
    templateId: 'flow-123',
    timeoutMs: 5_000,
  });

describe('toMsisdn', () => {
  it.each([
    ['98765 43210', '919876543210'],
    ['098765-43210', '919876543210'],
    ['+91 98765 43210', '919876543210'],
    ['919876543210', '919876543210'],
    ['0044 20 7946 0958', '442079460958'],
    ['+1 (415) 555-0100', '14155550100'],
  ])('%s -> %s', (input, expected) => {
    expect(toMsisdn(input, '91')).toBe(expected);
  });

  it.each([null, '', '12345', '98765432', '+12'])('refuses to guess %s', (input) => {
    expect(toMsisdn(input, '91')).toBeNull();
  });
});

describe('WhatsApp Cloud API', () => {
  it('sends the approved template with the five values, in order', async () => {
    const { calls, fetchImpl } = stub(200, { messages: [{ id: 'wamid.ABC' }] });
    const sent = await whatsapp(fetchImpl).sendBookingConfirmation(MESSAGE);
    expect(sent.providerMessageId).toBe('wamid.ABC');
    expect(calls[0]?.url).toBe('https://graph.facebook.com/v21.0/1234567890/messages');
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe(
      'Bearer EAAG-test-token-0123456789',
    );
    const body = JSON.parse(String(calls[0]?.init.body)) as {
      to: string;
      type: string;
      template: {
        name: string;
        language: { code: string };
        components: { parameters: { text: string }[] }[];
      };
    };
    expect(body.to).toBe('919876543210');
    expect(body.type).toBe('template');
    expect(body.template.name).toBe('booking_confirmation');
    expect(body.template.components[0]?.parameters.map((p) => p.text)).toEqual([
      'Asha Rao',
      'Grand Marine Goa',
      'EST-31001-482137',
      '1 Dec 2026',
      '3 Dec 2026',
    ]);
  });

  it('a 400 (bad number, unapproved template) is permanent and names no number', async () => {
    const { fetchImpl } = stub(400, { error: { code: 132001 } });
    const failure = await whatsapp(fetchImpl)
      .sendBookingConfirmation(MESSAGE)
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(MessagingPermanentError);
    expect(String((failure as Error).message)).not.toContain('9876543210');
  });

  it.each([429, 500, 503])('HTTP %i is retried', async (status) => {
    const { fetchImpl } = stub(status, {});
    await expect(whatsapp(fetchImpl).sendBookingConfirmation(MESSAGE)).rejects.toBeInstanceOf(
      MessagingRetryableError,
    );
  });

  it('a network failure is retried', async () => {
    await expect(whatsapp(failing).sendBookingConfirmation(MESSAGE)).rejects.toBeInstanceOf(
      MessagingRetryableError,
    );
  });
});

describe('MSG91 Flow API', () => {
  it('sends the DLT flow with var1..var5', async () => {
    const { calls, fetchImpl } = stub(200, {
      type: 'success',
      message: '3763646c3058373530393831',
    });
    const sent = await msg91(fetchImpl).sendBookingConfirmation(MESSAGE);
    expect(sent.providerMessageId).toBe('3763646c3058373530393831');
    expect(calls[0]?.url).toBe('https://control.msg91.com/api/v5/flow');
    expect((calls[0]?.init.headers as Record<string, string>).authkey).toBe('msg91-test-key');
    const body = JSON.parse(String(calls[0]?.init.body)) as {
      template_id: string;
      recipients: Record<string, string>[];
    };
    expect(body.template_id).toBe('flow-123');
    expect(body.recipients[0]).toEqual({
      mobiles: '919876543210',
      var1: 'Asha Rao',
      var2: 'Grand Marine Goa',
      var3: 'EST-31001-482137',
      var4: '1 Dec 2026',
      var5: '3 Dec 2026',
    });
  });

  it('a 200 that says "error" is a permanent refusal', async () => {
    const { fetchImpl } = stub(200, { type: 'error', message: 'Template not approved' });
    await expect(msg91(fetchImpl).sendBookingConfirmation(MESSAGE)).rejects.toBeInstanceOf(
      MessagingPermanentError,
    );
  });

  it('a 5xx or a network failure is retried', async () => {
    await expect(
      msg91(stub(502, {}).fetchImpl).sendBookingConfirmation(MESSAGE),
    ).rejects.toBeInstanceOf(MessagingRetryableError);
    await expect(msg91(failing).sendBookingConfirmation(MESSAGE)).rejects.toBeInstanceOf(
      MessagingRetryableError,
    );
  });
});
