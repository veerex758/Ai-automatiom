type TermiiSendResponse = {
  message_id?: unknown;
  message?: unknown;
};

export function getTermiiAcceptedMessageId(httpOk: boolean, payload: unknown): string | null {
  if (!httpOk || typeof payload !== 'object' || payload === null || Array.isArray(payload)) return null;
  const result = payload as TermiiSendResponse;
  if (typeof result.message_id !== 'string' || !result.message_id.trim()) return null;
  if (typeof result.message !== 'string' || !/successfully\\s+sent|message\\s+sent|sent\\s+successfully/i.test(result.message.trim())) return null;
  return result.message_id;
}
