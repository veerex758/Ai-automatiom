export type CommerceAiProviderFailure = {
  code: string;
  message: string;
  retryable: boolean;
};

/** Converts upstream HTTP failures into safe, actionable diagnostics.
 * Do not include the upstream response body, prompt, API key or workspace data.
 */
export function describeCommerceAiProviderFailure(status: number): CommerceAiProviderFailure {
  if (status === 401 || status === 403) {
    return {
      code: 'provider_credentials_rejected',
      message: `The AI provider rejected the configured credentials or permissions (HTTP ${status}). No action was taken.`,
      retryable: false
    };
  }
  if (status === 404) {
    return {
      code: 'provider_model_or_endpoint_not_found',
      message: 'The configured AI endpoint or model was not found (HTTP 404). No action was taken.',
      retryable: false
    };
  }
  if (status === 413) {
    return {
      code: 'provider_request_too_large',
      message: 'The AI provider rejected the request because it is too large (HTTP 413). No action was taken.',
      retryable: false
    };
  }
  if (status === 429) {
    return {
      code: 'provider_rate_limited',
      message: 'The AI provider is rate-limiting requests (HTTP 429). Wait before retrying. No action was taken.',
      retryable: true
    };
  }
  if (status === 400 || status === 422) {
    return {
      code: 'provider_request_rejected',
      message: `The AI provider rejected the model or request settings (HTTP ${status}). No action was taken.`,
      retryable: false
    };
  }
  if (status >= 500 && status <= 599) {
    return {
      code: 'provider_temporarily_unavailable',
      message: `The AI provider is temporarily unavailable (HTTP ${status}). Retry later. No action was taken.`,
      retryable: true
    };
  }
  return {
    code: 'provider_rejected_request',
    message: `The AI provider rejected the request (HTTP ${status}). No action was taken.`,
    retryable: status >= 500
  };
}

export function getCommerceAiProviderRequestId(headers: { get(name: string): string | null }): string | null {
  const candidate = headers.get('x-request-id') || headers.get('request-id');
  return candidate && /^[A-Za-z0-9._:-]{1,96}$/.test(candidate) ? candidate : null;
}

export function getCommerceAiRetryAfter(headers: { get(name: string): string | null }): number | null {
  const candidate = headers.get('retry-after');
  if (!candidate || !/^\d{1,5}$/.test(candidate)) return null;
  const seconds = Number(candidate);
  return Number.isSafeInteger(seconds) && seconds <= 86400 ? seconds : null;
}
