import { describe, expect, it } from 'vitest';
import { getTermiiAcceptedMessageId } from './termii-sms';

describe('Termii standard SMS response validation', () => {
  it('accepts the documented successful SMS response without requiring a code field', () => {
    expect(getTermiiAcceptedMessageId(true, {
      message_id: '1690896018417588518',
      message: 'Successfully Sent',
      balance: 11.5,
      user: 'Termii'
    })).toBe('1690896018417588518');
  });

  it('rejects HTTP errors, malformed payloads and provider rejection responses', () => {
    expect(getTermiiAcceptedMessageId(false, {
      message_id: 'msg-1',
      message: 'Successfully Sent'
    })).toBeNull();
    expect(getTermiiAcceptedMessageId(true, { message: 'Successfully Sent' })).toBeNull();
    expect(getTermiiAcceptedMessageId(true, { message_id: 'msg-1', message: 'Rejected' })).toBeNull();
    expect(getTermiiAcceptedMessageId(true, null)).toBeNull();
  });
});
