type WebhookEvent = {
  id: string;
  provider: "paystack" | "flutterwave";
  event_id: string;
  transaction_id: string;
  event_type: string;
  reference: string;
  payment_status: "succeeded" | "failed";
  payload_sha256: string;
  provider_metadata: Record<string, unknown> | null;
  processed_at: string | null;
};

type ExpectedPayment = { id: string; amount_minor: number | string; currency: string; provider_environment: 'sandbox' | 'production' | 'unknown' };
type ExpectedSubscriptionPayment = ExpectedPayment;
type QueueMessage = { message_id: number; read_count: number; message: { event_row_id?: string } };

const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const vaultSecretCache = new Map<string, string | null>();

async function getVaultSecret(name: string): Promise<string | null> {
  if (vaultSecretCache.has(name)) return vaultSecretCache.get(name) ?? null;
  const value = await rpc<string | null>("commerce_get_worker_secret", { p_name: name });
  const secret = typeof value === "string" && value.length > 0 ? value : null;
  vaultSecretCache.set(name, secret);
  return secret;
}

function paymentSecretName(provider: "paystack" | "flutterwave", environment: string) {
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error("Payment attempt has no verified provider environment; reconciliation is paused.");
  }
  const suffix = environment === "sandbox" ? "preview" : "production";
  return provider === "paystack"
    ? `commerce_paystack_${suffix}_secret`
    : `commerce_flutterwave_${suffix}_secret`;
}

function constantTimeEqual(a: string, b: string) {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

async function api(path: string, init: RequestInit = {}) {
  if (!supabaseUrl || !supabaseKey) throw new Error("Worker Supabase credentials are missing.");
  const headers = new Headers(init.headers);
  headers.set("apikey", supabaseKey);
  headers.set("Authorization", `Bearer ${supabaseKey}`);
  headers.set("Content-Type", "application/json");
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...init,
    headers,
    redirect: 'error',
    signal: init.signal ?? AbortSignal.timeout(12000)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Database request failed (${response.status}).`);
  return text ? JSON.parse(text) : null;
}

async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  return await api(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) }) as T;
}

async function getEvent(id: string): Promise<WebhookEvent | null> {
  const query = new URLSearchParams({
    id: `eq.${id}`,
    select: "id,provider,event_id,transaction_id,event_type,reference,payment_status,payload_sha256,provider_metadata,processed_at",
    limit: "1"
  });
  const rows = await api(`commerce_payment_webhook_events?${query.toString()}`) as WebhookEvent[];
  return rows[0] ?? null;
}

async function getExpectedPayment(event: WebhookEvent): Promise<ExpectedPayment | null> {
  const query = new URLSearchParams({
    provider: `eq.${event.provider}`,
    provider_reference: `eq.${event.reference}`,
    status: "in.(pending,failed)",
    select: "id,amount_minor,currency,provider_environment",
    limit: "1"
  });
  const rows = await api(`commerce_payment_attempts?${query.toString()}`) as ExpectedPayment[];
  return rows[0] ?? null;
}

async function getExpectedSubscriptionPayment(event: WebhookEvent): Promise<ExpectedSubscriptionPayment | null> {
  const query = new URLSearchParams({
    provider: `eq.${event.provider}`,
    provider_reference: `eq.${event.reference}`,
    status: "in.(pending,failed)",
    select: "id,amount_minor,currency,provider_environment",
    limit: "1"
  });
  const rows = await api(`commerce_subscription_payment_attempts?${query.toString()}`) as ExpectedSubscriptionPayment[];
  return rows[0] ?? null;
}

function amountToMinor(value: unknown): number | null {
  const text = typeof value === "number" && Number.isFinite(value) ? String(value)
    : typeof value === "string" ? value : "";
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const minor = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}

async function verifyTransaction(event: WebhookEvent, expected: ExpectedPayment): Promise<boolean> {
  const amountExpected = Number(expected.amount_minor);
  const currencyExpected = String(expected.currency).toUpperCase();
  if (!Number.isSafeInteger(amountExpected) || amountExpected < 0 || !/^[A-Z]{3}$/.test(currencyExpected)) {
    throw new Error("Stored payment expectation is invalid.");
  }

  const secret = await getVaultSecret(paymentSecretName(event.provider, expected.provider_environment));
  if (!secret) throw new Error(`${event.provider} verification secret for ${expected.provider_environment} is not configured in Commerce Vault.`);

  const url = event.provider === "paystack"
    ? `https://api.paystack.co/transaction/verify/${encodeURIComponent(event.reference)}`
    : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(event.reference)}`;
  const response = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${secret}` },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`${event.provider} verification API returned ${response.status}.`);

  const result = await response.json() as {
    status?: string | boolean;
    data?: { id?: unknown; reference?: unknown; tx_ref?: unknown; status?: unknown; amount?: unknown; currency?: unknown };
  };
  const data = result.data;
  if (!data) return false;

  const providerStatus = String(data.status ?? "").toLowerCase();
  const normalizedStatus = event.provider === "paystack"
    ? providerStatus === "success" ? "succeeded" : providerStatus === "failed" ? "failed" : null
    : providerStatus === "successful" || providerStatus === "succeeded" ? "succeeded"
      : providerStatus === "failed" ? "failed" : null;
  const amountMinor = event.provider === "paystack"
    ? (typeof data.amount === "number" && Number.isSafeInteger(data.amount) ? data.amount : null)
    : amountToMinor(data.amount);
  const returnedReference = event.provider === "paystack" ? String(data.reference ?? "") : String(data.tx_ref ?? "");

  return (event.provider === "paystack" ? result.status === true : result.status === "success")
    && String(data.id ?? "") === event.transaction_id
    && returnedReference === event.reference
    && amountMinor === amountExpected
    && String(data.currency ?? "").toUpperCase() === currencyExpected
    && normalizedStatus === event.payment_status;
}


type RecurringContract = {
  id: string;
  workspace_id: string;
  subscription_id: string;
  provider: "paystack" | "flutterwave";
  provider_environment: "sandbox" | "production";
  provider_plan_id: string;
  provider_subscription_id: string | null;
  provider_customer_id: string | null;
  provider_customer_email: string;
  next_payment_at: string | null;
  amount_minor: number | string;
  currency: string;
  status: string;
};

function metadataString(event: WebhookEvent, key: string): string | null {
  const value = event.provider_metadata?.[key];
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = String(value).trim();
  return normalized.length > 0 && normalized.length <= 180 ? normalized : null;
}

async function findPaystackRecurringContract(event: WebhookEvent): Promise<RecurringContract | null> {
  const planId = metadataString(event, "provider_plan_id");
  const subscriptionId = metadataString(event, "provider_subscription_id");
  const environment = metadataString(event, "provider_environment");
  if ((!planId && !subscriptionId) || (environment !== "sandbox" && environment !== "production")) return null;

  const query = new URLSearchParams({
    provider: "eq.paystack",
    provider_environment: "eq." + environment,
    status: "in.(pending,active,past_due,cancel_at_period_end)",
    select: "id,workspace_id,subscription_id,provider,provider_environment,provider_plan_id,provider_subscription_id,provider_customer_id,provider_customer_email,next_payment_at,amount_minor,currency,status",
    limit: "2"
  });
  if (subscriptionId) query.set("provider_subscription_id", "eq." + subscriptionId);
  else query.set("provider_plan_id", "eq." + planId);
  const customerId = metadataString(event, "provider_customer_id");
  if (customerId) query.set("provider_customer_id", "eq." + customerId);
  const rows = await api("commerce_subscription_provider_contracts?" + query.toString()) as RecurringContract[];
  if (rows.length !== 1) return null;
  if (planId && rows[0].provider_plan_id !== planId) return null;
  return rows[0];
}

type FlutterwaveSubscription = {
  id: string;
  email: string;
  planId: string;
  amountMinor: number;
  nextPaymentAt: string | null;
};

async function listFlutterwaveSubscriptions(input: {
  transactionId?: string | null;
  email?: string | null;
  planId?: string | null;
  secret: string;
}): Promise<FlutterwaveSubscription[]> {
  async function query(params: Record<string,string>) {
    const url = new URL("https://api.flutterwave.com/v3/subscriptions");
    for (const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
    const response = await fetch(url, {
      headers: { Authorization: "Bearer " + input.secret },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error("Flutterwave subscription lookup returned HTTP " + response.status + ".");
    const result = await response.json() as {
      status?: string;
      data?: Array<{
        id?: unknown;
        amount?: unknown;
        plan?: unknown;
        next_payment_date?: unknown;
        customer?: { customer_email?: unknown };
      }>;
    };
    if (result.status !== "success" || !Array.isArray(result.data)) {
      throw new Error("Flutterwave subscription lookup response was incomplete.");
    }
    return result.data;
  }

  let rows: Array<{
    id?: unknown; amount?: unknown; plan?: unknown; next_payment_date?: unknown;
    customer?: { customer_email?: unknown };
  }> = [];

  if (input.transactionId) {
    rows = await query({ transaction_id: input.transactionId });
  }
  const matchingRows = (candidates: typeof rows) => candidates.filter((row) => {
    const email = String(row.customer?.customer_email ?? "").toLowerCase();
    const planId = String(row.plan ?? "");
    return (!input.email || email === input.email.toLowerCase())
      && (!input.planId || planId === input.planId);
  });

  let matches = matchingRows(rows);
  // Flutterwave's recurring charge webhook can carry the new charge transaction ID,
  // while its subscription record may be indexed by the original enrollment transaction.
  // If transaction lookup yields no exact subscription, query all subscriptions for the
  // billing email and match the provider plan ID against Commerce's own contract rows.
  if (matches.length === 0 && input.email) {
    rows = await query({ email: input.email });
    matches = matchingRows(rows);
  }

  return matches.flatMap((row) => {
    const id = String(row.id ?? "");
    const email = String(row.customer?.customer_email ?? "").toLowerCase();
    const planId = String(row.plan ?? "");
    const amountMinor = amountToMinor(row.amount);
    if (!id || !email || !planId || amountMinor === null) return [];
    const nextPaymentAtValue = row.next_payment_date == null ? null : String(row.next_payment_date);
    const nextPaymentDate = nextPaymentAtValue ? new Date(nextPaymentAtValue) : null;
    const nextPaymentAt = nextPaymentDate && Number.isFinite(nextPaymentDate.getTime())
      ? nextPaymentDate.toISOString() : null;
    return [{ id, email, planId, amountMinor, nextPaymentAt }];
  });
}

async function findFlutterwaveSubscriptionByTransaction(input: {
  transactionId: string;
  email?: string | null;
  planId?: string | null;
  secret: string;
}): Promise<FlutterwaveSubscription | null> {
  const matches = await listFlutterwaveSubscriptions(input);
  return matches.length === 1 ? matches[0] : null;
}

async function findFlutterwaveRecurringContract(event: WebhookEvent): Promise<RecurringContract | null> {
  const environment = metadataString(event, "provider_environment");
  const email = metadataString(event, "provider_customer_email");
  if ((environment !== "sandbox" && environment !== "production") || !email) return null;
  const secret = await getVaultSecret(paymentSecretName("flutterwave", environment));
  if (!secret) throw new Error("Flutterwave recurring billing verification secret is unavailable.");

  const query = new URLSearchParams({
    provider: "eq.flutterwave",
    provider_environment: "eq." + environment,
    provider_customer_email: "eq." + email,
    status: "in.(pending,active,past_due,cancel_at_period_end)",
    select: "id,workspace_id,subscription_id,provider,provider_environment,provider_plan_id,provider_subscription_id,provider_customer_id,provider_customer_email,next_payment_at,amount_minor,currency,status",
    limit: "100"
  });
  const localContracts = await api("commerce_subscription_provider_contracts?" + query.toString()) as RecurringContract[];
  if (!localContracts.length) return null;

  const subscriptions = await listFlutterwaveSubscriptions({
    transactionId: event.transaction_id,
    email,
    planId: metadataString(event, "provider_plan_id"),
    secret
  });

  const pairs: Array<{ contract: RecurringContract; subscription: FlutterwaveSubscription }> = [];
  for (const subscription of subscriptions) {
    for (const contract of localContracts) {
      if (contract.provider_plan_id === subscription.planId
        && contract.provider_customer_email.toLowerCase() === subscription.email
        && Number(contract.amount_minor) === subscription.amountMinor) {
        pairs.push({ contract, subscription });
      }
    }
  }
  if (pairs.length !== 1) return null;
  return {
    ...pairs[0].contract,
    provider_subscription_id: pairs[0].subscription.id,
    next_payment_at: pairs[0].subscription.nextPaymentAt
  };
}

async function activateInitialRecurringContract(
  event: WebhookEvent,
  paymentAttemptId: string,
  environment: "sandbox" | "production"
) {
  const attemptQuery = new URLSearchParams({
    id: "eq." + paymentAttemptId,
    select: "workspace_id,subscription_id",
    limit: "1"
  });
  const attempts = await api("commerce_subscription_payment_attempts?" + attemptQuery.toString()) as Array<{
    workspace_id: string; subscription_id: string;
  }>;
  const attempt = attempts[0];
  if (!attempt) throw new Error("Initial recurring subscription payment attempt could not be resolved.");

  const contractQuery = new URLSearchParams({
    workspace_id: "eq." + attempt.workspace_id,
    subscription_id: "eq." + attempt.subscription_id,
    provider: "eq." + event.provider,
    provider_environment: "eq." + environment,
    status: "in.(pending,active,past_due)",
    select: "provider_plan_id,provider_customer_email,provider_subscription_id,status",
    limit: "2"
  });
  const contracts = await api("commerce_subscription_provider_contracts?" + contractQuery.toString()) as Array<{
    provider_plan_id: string;
    provider_customer_email: string;
    provider_subscription_id: string | null;
    status: string;
  }>;
  if (!contracts.length) return;
  if (contracts.length !== 1) throw new Error("Initial payment maps to more than one recurring contract.");
  const contract = contracts[0];
  const planId = metadataString(event, "provider_plan_id") ?? contract.provider_plan_id;
  let providerSubscriptionId = metadataString(event, "provider_subscription_id") ?? contract.provider_subscription_id;
  const customerId = metadataString(event, "provider_customer_id");
  const email = metadataString(event, "provider_customer_email") ?? contract.provider_customer_email;
  let nextPaymentAt = metadataString(event, "next_payment_at");

  if (contract.status === "past_due") {
    // This is a verified one-time Paystack recovery payment. Re-enable the
    // existing mandate only after the replacement invoice has been paid.
    if (!providerSubscriptionId) throw new Error("The existing provider mandate is not available for recovery.");
    const secret = await getVaultSecret(paymentSecretName(event.provider, environment));
    if (!secret) throw new Error("Provider subscription reactivation secret is unavailable.");

    if (event.provider === "paystack") {
      const lookup = await fetch("https://api.paystack.co/subscription/" + encodeURIComponent(providerSubscriptionId), {
        headers: { Authorization: "Bearer " + secret },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(12000)
      });
      const lookupResult = await lookup.json() as { status?: boolean; data?: { email_token?: unknown; next_payment_date?: unknown } };
      const token = typeof lookupResult.data?.email_token === "string" ? lookupResult.data.email_token : "";
      if (!lookup.ok || lookupResult.status !== true || !token) {
        throw new Error("Paystack could not verify the saved subscription authorization.");
      }
      const enabled = await fetch("https://api.paystack.co/subscription/enable", {
        method: "POST",
        headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
        body: JSON.stringify({ code: providerSubscriptionId, token: token }),
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(12000)
      });
      const enabledResult = await enabled.json() as { status?: boolean; data?: { next_payment_date?: unknown } };
      if (!enabled.ok || enabledResult.status !== true) throw new Error("Paystack did not reactivate the subscription.");
      if (typeof enabledResult.data?.next_payment_date === "string") nextPaymentAt = enabledResult.data.next_payment_date;
    } else {
      const enabled = await fetch("https://api.flutterwave.com/v3/subscriptions/" + encodeURIComponent(providerSubscriptionId) + "/activate", {
        method: "PUT",
        headers: { Authorization: "Bearer " + secret },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(12000)
      });
      const enabledResult = await enabled.json() as { status?: string };
      if (!enabled.ok || enabledResult.status !== "success") throw new Error("Flutterwave did not reactivate the subscription.");
    }
  } else if (event.provider === "flutterwave" && !providerSubscriptionId) {
    const secret = await getVaultSecret(paymentSecretName("flutterwave", environment));
    if (!secret || !email) throw new Error("Flutterwave subscription could not be resolved after the initial payment.");
    const resolved = await findFlutterwaveSubscriptionByTransaction({
      transactionId: event.transaction_id,
      email: email,
      planId: planId,
      secret: secret
    });
    if (!resolved) throw new Error("Flutterwave did not return exactly one subscription for the initial charge.");
    providerSubscriptionId = resolved.id;
    nextPaymentAt = resolved.nextPaymentAt ?? nextPaymentAt;
  }

  await rpc("activate_commerce_subscription_provider_contract", {
    p_payment_attempt_id: paymentAttemptId,
    p_provider_customer_id: customerId,
    p_provider_subscription_id: providerSubscriptionId,
    p_next_payment_at: nextPaymentAt
  });
}


async function reconcileProcessedInitialSubscription(event: WebhookEvent) {
  if (event.payment_status !== "succeeded" || !/^commerce_sub_[0-9a-f]{32}$/.test(event.reference)) return;
  const query = new URLSearchParams({
    provider: "eq." + event.provider,
    provider_reference: "eq." + event.reference,
    status: "eq.succeeded",
    select: "id,provider_environment",
    limit: "2"
  });
  const attempts = await api("commerce_subscription_payment_attempts?" + query.toString()) as Array<{
    id: string;
    provider_environment: "sandbox" | "production" | "unknown";
  }>;
  if (attempts.length === 0) return;
  if (attempts.length !== 1) throw new Error("Processed initial checkout maps to multiple subscription payment attempts.");
  const environment = attempts[0].provider_environment;
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error("Processed initial checkout has an invalid provider environment.");
  }
  await activateInitialRecurringContract(event, attempts[0].id, environment);
}

async function archive(messageId: number) {
  await rpc<boolean>("archive_commerce_payment_webhook_job", { p_message_id: messageId });
}

async function processMessage(message: QueueMessage) {
  const eventRowId = message.message?.event_row_id;
  if (!eventRowId || !/^[0-9a-f-]{36}$/i.test(eventRowId)) {
    await archive(message.message_id);
    return "archived_invalid_message";
  }

  if (message.read_count >= 8) {
    await rpc("fail_commerce_payment_webhook_job", {
      p_message_id: message.message_id,
      p_event_row_id: eventRowId,
      p_read_count: message.read_count,
      p_error: "Retry limit exhausted after worker restart."
    });
    return "dead_letter";
  }

  try {
    const event = await getEvent(eventRowId);
    if (!event) {
      await archive(message.message_id);
      return "archived_missing_event";
    }
    if (event.processed_at) {
      // The payment and journal may have committed just before a worker restart.
      // Reconcile the provider contract link idempotently before acknowledging.
      await reconcileProcessedInitialSubscription(event);
      await archive(message.message_id);
      return "archived_processed";
    }

    // Explicit subscription checkout attempts are reconciled before provider-managed
    // recurring charges. This ensures the first payment activates the provider contract.
    const subscriptionExpected = await getExpectedSubscriptionPayment(event);
    if (subscriptionExpected) {
      const verified = await verifyTransaction(event, subscriptionExpected);
      if (!verified) throw new Error("Provider transaction did not match the stored subscription payment expectation.");

      const processed = await rpc<boolean>("process_commerce_subscription_payment_v1", {
        p_provider: event.provider,
        p_event_id: event.event_id,
        p_reference: event.reference,
        p_payment_status: event.payment_status,
        p_amount_minor: Number(subscriptionExpected.amount_minor),
        p_currency: String(subscriptionExpected.currency).toUpperCase(),
        p_payload_sha256: event.payload_sha256,
        p_transaction_id: event.transaction_id
      });

      const updated = await getEvent(eventRowId);
      if (!updated?.processed_at) throw new Error("Subscription payment event was not marked processed.");
      if (!processed) {
        await archive(message.message_id);
        return "subscription_rejected";
      }

      const attemptQuery = new URLSearchParams({
        id: "eq." + subscriptionExpected.id,
        select: "status,reconciliation_status",
        limit: "1"
      });
      const attemptRows = await api("commerce_subscription_payment_attempts?" + attemptQuery.toString()) as Array<{status:string;reconciliation_status:string}>;
      if (attemptRows[0]?.status !== event.payment_status || attemptRows[0]?.reconciliation_status !== "resolved") {
        throw new Error("Verified subscription payment did not reach its expected terminal state.");
      }

      if (event.payment_status === "succeeded") {
        const environment = metadataString(event, "provider_environment")
          ?? (subscriptionExpected.provider_environment === "sandbox" || subscriptionExpected.provider_environment === "production"
            ? subscriptionExpected.provider_environment : null);
        if (environment !== "sandbox" && environment !== "production") {
          throw new Error("Initial recurring payment has no valid provider environment.");
        }
        // The provider may omit its plan ID or subscription code on the first
        // charge event. Resolve the attached Commerce contract by the verified
        // payment attempt, then look up the provider subscription where needed.
        await activateInitialRecurringContract(event, subscriptionExpected.id, environment);
      }
      await archive(message.message_id);
      return "subscription_processed";
    }

    // Paystack's invoice.payment_failed webhook is a signed subscription event,
    // not a successful charge. Paystack does not retry that debit; it requires a
    // separate recovery payment. Other failed charge events are verified directly.
    const isPaystackInvoiceFailure = event.provider === "paystack"
      && event.event_type === "invoice.payment_failed";
    const recurringContract = event.provider === "paystack"
      ? await findPaystackRecurringContract(event)
      : await findFlutterwaveRecurringContract(event);

    if (recurringContract) {
      if (event.payment_status === "failed") {
        if (!isPaystackInvoiceFailure) {
          const verifiedFailure = await verifyByReference({
            payment_attempt_id: recurringContract.id,
            provider: recurringContract.provider,
            provider_reference: event.reference,
            amount_minor: recurringContract.amount_minor,
            currency: recurringContract.currency,
            reconciliation_attempts: 0,
            provider_environment: recurringContract.provider_environment
          });
          if (verifiedFailure.status !== "failed"
            || verifiedFailure.transactionId !== event.transaction_id) {
            throw new Error("Recurring provider failure could not be verified against its transaction.");
          }
        }
        await rpc("process_commerce_recurring_subscription_failure_v1", {
          p_provider: recurringContract.provider,
          p_provider_environment: recurringContract.provider_environment,
          p_event_id: event.event_id,
          p_payload_sha256: event.payload_sha256,
          p_provider_plan_id: metadataString(event, "provider_plan_id"),
          p_provider_subscription_id: metadataString(event, "provider_subscription_id"),
          p_provider_customer_id: metadataString(event, "provider_customer_id"),
          p_provider_customer_email: recurringContract.provider_customer_email,
          p_error_code: isPaystackInvoiceFailure ? "provider_invoice_payment_failed" : "provider_recurring_charge_failed"
        });
        await archive(message.message_id);
        return "recurring_subscription_payment_failed";
      }

      const verifiedRenewal = await verifyByReference({
        payment_attempt_id: recurringContract.id,
        provider: recurringContract.provider,
        provider_reference: event.reference,
        amount_minor: recurringContract.amount_minor,
        currency: recurringContract.currency,
        reconciliation_attempts: 0,
        provider_environment: recurringContract.provider_environment
      });
      if (verifiedRenewal.status !== "succeeded"
        || verifiedRenewal.transactionId !== event.transaction_id) {
        throw new Error("Recurring provider charge did not pass transaction, amount and currency verification.");
      }

      const paidAtText = metadataString(event, "paid_at");
      const paidAtDate = paidAtText ? new Date(paidAtText) : new Date();
      const paidAt = Number.isFinite(paidAtDate.getTime()) ? paidAtDate.toISOString() : new Date().toISOString();
      const result = await rpc<{processed:boolean;duplicate?:boolean}>("process_commerce_recurring_subscription_charge_v1", {
        p_provider: recurringContract.provider,
        p_provider_environment: recurringContract.provider_environment,
        p_event_id: event.event_id,
        p_payload_sha256: event.payload_sha256,
        p_provider_plan_id: metadataString(event, "provider_plan_id") ?? recurringContract.provider_plan_id,
        p_provider_subscription_id: metadataString(event, "provider_subscription_id") ?? recurringContract.provider_subscription_id,
        p_provider_customer_id: metadataString(event, "provider_customer_id") ?? recurringContract.provider_customer_id,
        p_provider_customer_email: recurringContract.provider_customer_email,
        p_reference: event.reference,
        p_transaction_id: event.transaction_id,
        p_amount_minor: verifiedRenewal.amountMinor,
        p_currency: verifiedRenewal.currency,
        p_paid_at: paidAt,
        p_next_payment_at: metadataString(event, "next_payment_at")
          ?? (recurringContract.provider === "flutterwave" ? recurringContract.next_payment_at : null)
      });
      if (!result?.processed) throw new Error("Recurring subscription charge did not reach a committed state.");
      await archive(message.message_id);
      return result.duplicate ? "recurring_subscription_duplicate" : "recurring_subscription_renewed";
    }

    const expected = await getExpectedPayment(event);
    if (!expected) {
      // A provider may notify before the attempt is visible. Retry rather than
      // marking the event consumed or letting the order RPC misclassify it.
      throw new Error("Matching order or subscription payment attempt is not visible yet; retry scheduled.");
    }

    const verified = await verifyTransaction(event, expected);
    if (!verified) throw new Error("Provider transaction did not match the stored payment expectation.");

    await rpc("process_commerce_payment_webhook_v2", {
      p_provider: event.provider,
      p_event_id: event.event_id,
      p_reference: event.reference,
      p_payment_status: event.payment_status,
      p_amount_minor: Number(expected.amount_minor),
      p_currency: String(expected.currency).toUpperCase(),
      p_payload_sha256: event.payload_sha256
    });

    const updated = await getEvent(eventRowId);
    if (!updated?.processed_at) throw new Error("Payment state update did not complete.");
    await rpc("complete_commerce_payment_reconciliation", {
      p_payment_attempt_id: expected.id
    });
    await archive(message.message_id);
    return "processed";
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Unknown payment worker failure.";
    await rpc("fail_commerce_payment_webhook_job", {
      p_message_id: message.message_id,
      p_event_row_id: eventRowId,
      p_read_count: message.read_count,
      p_error: detail
    });
    return "retry_or_dead_letter";
  }
}


type ReconciliationJob = {
  payment_attempt_id: string;
  provider: "paystack" | "flutterwave";
  provider_reference: string;
  amount_minor: number | string;
  currency: string;
  reconciliation_attempts: number;
  provider_environment: "sandbox" | "production" | "unknown";
};

type VerifiedTransaction = {
  transactionId: string;
  reference: string;
  status: "succeeded" | "failed" | null;
  amountMinor: number | null;
  currency: string;
};

async function sha256Hex(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function verifyByReference(job: ReconciliationJob): Promise<VerifiedTransaction> {
  const secret = await getVaultSecret(paymentSecretName(job.provider, job.provider_environment));
  if (!secret) throw new Error(`${job.provider} verification secret for ${job.provider_environment} is not configured in Commerce Vault.`);

  const url = job.provider === "paystack"
    ? `https://api.paystack.co/transaction/verify/${encodeURIComponent(job.provider_reference)}`
    : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(job.provider_reference)}`;
  const response = await fetch(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${secret}` },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`${job.provider} reconciliation API returned ${response.status}.`);

  const result = await response.json() as {
    status?: string | boolean;
    data?: { id?: unknown; reference?: unknown; tx_ref?: unknown; status?: unknown; amount?: unknown; currency?: unknown };
  };
  const data = result.data;
  if (!data || (job.provider === "paystack" ? result.status !== true : result.status !== "success")) {
    throw new Error(`${job.provider} did not return a verifiable transaction.`);
  }

  const returnedReference = job.provider === "paystack" ? String(data.reference ?? "") : String(data.tx_ref ?? "");
  const providerStatus = String(data.status ?? "").toLowerCase();
  const status = providerStatus === "success" || providerStatus === "successful" || providerStatus === "succeeded"
    ? "succeeded"
    : providerStatus === "failed" ? "failed" : null;
  const amountMinor = job.provider === "paystack"
    ? typeof data.amount === "number" && Number.isSafeInteger(data.amount) ? data.amount : null
    : amountToMinor(data.amount);

  if (!String(data.id ?? "")) throw new Error("Provider response omitted its transaction ID.");
  if (returnedReference !== job.provider_reference) throw new Error("Reconciliation reference did not match.");
  if (amountMinor !== Number(job.amount_minor)) throw new Error("Reconciliation amount did not exactly match the expected payment.");
  if (String(data.currency ?? "").toUpperCase() !== String(job.currency).toUpperCase()) {
    throw new Error("Reconciliation currency did not match the order.");
  }

  return {
    transactionId: String(data.id ?? ""),
    reference: returnedReference,
    status,
    amountMinor,
    currency: String(data.currency ?? "").toUpperCase()
  };
}


type ClaimedShipment = {
  id: string;
  workspace_id: string;
  origin_workspace_id: string;
  order_id: string;
  shipping_quote_id: string;
  provider: string;
  courier_id: string;
  courier_name: string;
  service_code: string;
  service_type: string;
  booking_attempts: number;
};

type ShipbubbleShipment = {
  order_id?: string;
  status?: string;
  tracking_url?: string | null;
  courier?: {
    name?: string;
    tracking_code?: string | null;
    tracking_message?: string | null;
  } | null;
  events?: Array<{ location?: string | null; message?: string | null; captured?: string | null; status?: string }>;
  package_status?: Array<{ status?: string; datetime?: string }>;
};

class ShipmentBookingError extends Error {
  readonly disposition: "ambiguous" | "permanent" | "retryable";
  constructor(message: string, disposition: ShipmentBookingError["disposition"]) {
    super(message);
    this.disposition = disposition;
  }
}

function normalizeShipbubbleStatus(value: unknown): string | null {
  const status = String(value ?? "").trim().toLowerCase();
  switch (status) {
    case "pending":
    case "confirmed":
      return "booked";
    case "picked_up":
    case "picked up":
      return "picked_up";
    case "in_transit":
    case "in transit":
      return "in_transit";
    case "out_for_delivery":
    case "out for delivery":
      return "out_for_delivery";
    case "completed":
    case "delivered":
      return "delivered";
    case "delivery_failed":
    case "failed_delivery":
      return "delivery_failed";
    case "cancelled":
    case "canceled":
      return "cancelled";
    case "exception":
    case "delivery_exception":
      return "exception";
    default:
      return null;
  }
}

async function bookClaimedShipment(shipment: ClaimedShipment, apiKey: string): Promise<string> {
  if (shipment.provider !== "shipbubble") {
    throw new ShipmentBookingError("permanent: Unsupported shipment provider.", "permanent");
  }

  const quoteQuery = new URLSearchParams({
    id: `eq.${shipment.shipping_quote_id}`,
    workspace_id: `eq.${shipment.workspace_id}`,
    select: "provider_request_token",
    limit: "1"
  });
  const quoteRows = await api(`commerce_shipping_quotes?${quoteQuery.toString()}`) as Array<{ provider_request_token: string }>;
  const requestToken = quoteRows[0]?.provider_request_token;
  if (!requestToken) {
    throw new ShipmentBookingError("permanent: The consumed delivery quote could not be found.", "permanent");
  }

  let response: Response;
  try {
    response = await fetch("https://api.shipbubble.com/v1/shipping/labels", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        request_token: requestToken,
        service_code: shipment.service_code,
        courier_id: shipment.courier_id
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    throw new ShipmentBookingError(
      "ambiguous: Courier request timed out; verify the carrier dashboard before retrying.",
      "ambiguous"
    );
  }

  if (!response.ok) {
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      throw new ShipmentBookingError(
        `ambiguous: Courier returned HTTP ${response.status}; verify booking state before retrying.`,
        "ambiguous"
      );
    }
    throw new ShipmentBookingError(
      `permanent: Courier rejected shipment booking (HTTP ${response.status}).`,
      "permanent"
    );
  }

  let payload: { status?: string; data?: ShipbubbleShipment } | null = null;
  try {
    payload = await response.json() as { status?: string; data?: ShipbubbleShipment };
  } catch {
    throw new ShipmentBookingError(
      "ambiguous: Courier response could not be read; verify booking state before retrying.",
      "ambiguous"
    );
  }

  if (payload?.status !== "success") {
    throw new ShipmentBookingError("permanent: Courier did not accept the shipment booking.", "permanent");
  }

  const data = payload.data;
  if (!data?.order_id || !data.status) {
    throw new ShipmentBookingError(
      "ambiguous: Courier response omitted its shipment ID; verify booking state before retrying.",
      "ambiguous"
    );
  }

  const trackingUrl = typeof data.tracking_url === "string" && data.tracking_url.startsWith("https://")
    ? data.tracking_url
    : null;
  const confirmed = await rpc<boolean>("complete_commerce_shipment_booking", {
    p_shipment_id: shipment.id,
    p_provider_shipment_id: String(data.order_id),
    p_tracking_reference: data.courier?.tracking_code ?? null,
    p_tracking_url: trackingUrl,
    p_courier_name: data.courier?.name ?? shipment.courier_name,
    p_provider_status: data.status
  });

  if (confirmed !== true) {
    throw new ShipmentBookingError(
      "ambiguous: Courier confirmed a shipment but Commerce could not commit the confirmation; verify the carrier dashboard.",
      "ambiguous"
    );
  }
  return "booked";
}

async function bookPendingShipments() {
  const apiKey = await getVaultSecret("commerce_shipbubble_api_key");
  if (!apiKey) return { claimed: 0, outcomes: { skipped_missing_shipbubble_secret: 1 } };

  const shipments = await rpc<ClaimedShipment[]>("claim_commerce_shipments_for_booking", { p_batch_size: 5 });
  const outcomes: Record<string, number> = {};
  for (const shipment of shipments ?? []) {
    try {
      const result = await bookClaimedShipment(shipment, apiKey);
      outcomes[result] = (outcomes[result] ?? 0) + 1;
    } catch (error) {
      const disposition = error instanceof ShipmentBookingError ? error.disposition : "ambiguous";
      const detail = error instanceof Error ? error.message : "ambiguous: Unknown courier booking outcome.";
      const prefixed = detail.startsWith("ambiguous:") || detail.startsWith("permanent:")
        ? detail
        : `${disposition}: ${detail}`;
      await rpc("fail_commerce_shipment_booking", {
        p_shipment_id: shipment.id,
        p_error: prefixed
      });
      outcomes[disposition] = (outcomes[disposition] ?? 0) + 1;
    }
  }
  return { claimed: shipments?.length ?? 0, outcomes };
}

async function syncShipmentTracking() {
  const apiKey = await getVaultSecret("commerce_shipbubble_api_key");
  if (!apiKey) return { checked: 0, outcomes: { skipped_missing_shipbubble_secret: 1 } };

  const activeQuery = new URLSearchParams({
    provider: "eq.shipbubble",
    provider_shipment_id: "not.is.null",
    status: "in.(booked,picked_up,in_transit,out_for_delivery)",
    select: "id,provider_shipment_id,tracking_reference,tracking_url,courier_name",
    limit: "100"
  });
  const active = await api(`commerce_shipments?${activeQuery.toString()}`) as Array<{
    id: string;
    provider_shipment_id: string;
    tracking_reference: string | null;
    tracking_url: string | null;
    courier_name: string | null;
  }>;
  if (!active.length) return { checked: 0, outcomes: {} };

  const providerRows: ShipbubbleShipment[] = [];
  for (let page = 1; page <= 5; page++) {
    const url = new URL("https://api.shipbubble.com/v1/shipping/labels");
    url.searchParams.set("Page", String(page));
    url.searchParams.set("PerPage", "100");
    const response = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error(`Shipbubble tracking API returned HTTP ${response.status}.`);
    const payload = await response.json() as { status?: string; data?: { results?: ShipbubbleShipment[]; pagination?: { next?: number } } };
    if (payload.status !== "success" || !Array.isArray(payload.data?.results)) {
      throw new Error("Shipbubble tracking response was incomplete.");
    }
    providerRows.push(...payload.data.results);
    if (!payload.data.pagination?.next) break;
  }

  const providerById = new Map(providerRows.filter((row) => row.order_id).map((row) => [String(row.order_id), row]));
  const outcomes: Record<string, number> = {};
  for (const shipment of active) {
    const row = providerById.get(shipment.provider_shipment_id);
    if (!row) continue;

    const trackingUrl = typeof row.tracking_url === "string" && row.tracking_url.startsWith("https://")
      ? row.tracking_url
      : shipment.tracking_url;
    const courierName = row.courier?.name ?? shipment.courier_name;
    const trackingReference = row.courier?.tracking_code ?? shipment.tracking_reference;
    const candidates: Array<{ status: unknown; message?: string | null; location?: string | null; happened?: string | null }> = [];

    for (const event of row.events ?? []) {
      candidates.push({
        status: event.status,
        message: event.message,
        location: event.location,
        happened: event.captured
      });
    }
    for (const event of row.package_status ?? []) {
      candidates.push({ status: event.status, happened: event.datetime });
    }
    if (!candidates.length && row.status) {
      candidates.push({ status: row.status, message: row.courier?.tracking_message ?? null });
    }

    for (const event of candidates) {
      const normalized = normalizeShipbubbleStatus(event.status);
      if (!normalized) continue;
      const happenedDate = event.happened ? new Date(event.happened) : null;
      const happenedAt = happenedDate && Number.isFinite(happenedDate.getTime()) ? happenedDate.toISOString() : null;
      const fingerprint = await sha256Hex(JSON.stringify({
        provider: "shipbubble",
        shipment_id: shipment.provider_shipment_id,
        status: String(event.status ?? ""),
        message: event.message ?? "",
        location: event.location ?? "",
        happened_at: happenedAt
      }));
      await rpc("record_commerce_shipment_event", {
        p_shipment_id: shipment.id,
        p_event_fingerprint: fingerprint,
        p_provider_event_id: null,
        p_provider_status: String(event.status ?? ""),
        p_normalized_status: normalized,
        p_location: event.location ?? null,
        p_message: event.message ?? null,
        p_happened_at: happenedAt,
        p_tracking_reference: trackingReference,
        p_tracking_url: trackingUrl,
        p_courier_name: courierName
      });
      outcomes[normalized] = (outcomes[normalized] ?? 0) + 1;
    }
  }
  return { checked: active.length, outcomes };
}


async function reconcilePendingSubscriptionPayments() {
  const jobs = await rpc<ReconciliationJob[]>("claim_commerce_subscription_reconciliation_jobs", { p_batch_size: 5 });
  const outcomes: Record<string, number> = {};

  for (const job of jobs ?? []) {
    try {
      const verified = await verifyByReference(job);
      if (!verified.status) {
        await rpc("record_commerce_subscription_reconciliation_error", {
          p_payment_attempt_id: job.payment_attempt_id,
          p_error: "Provider subscription transaction remains non-terminal."
        });
        outcomes.pending = (outcomes.pending ?? 0) + 1;
        continue;
      }

      const eventId = `subscription_reconcile_${job.payment_attempt_id}_${verified.status}`;
      const eventHash = await sha256Hex(JSON.stringify({
        provider: job.provider,
        transaction_id: verified.transactionId,
        reference: verified.reference,
        status: verified.status,
        amount_minor: verified.amountMinor,
        currency: verified.currency
      }));
      await rpc("process_commerce_subscription_payment_v1", {
        p_provider: job.provider,
        p_event_id: eventId,
        p_reference: job.provider_reference,
        p_payment_status: verified.status,
        p_amount_minor: verified.amountMinor,
        p_currency: verified.currency,
        p_payload_sha256: eventHash,
        p_transaction_id: verified.transactionId
      });

      const attemptQuery = new URLSearchParams({
        id: `eq.${job.payment_attempt_id}`,
        select: "status,reconciliation_status",
        limit: "1"
      });
      const attempts = await api(`commerce_subscription_payment_attempts?${attemptQuery.toString()}`) as Array<{status:string;reconciliation_status:string}>;
      if (attempts[0]?.status !== verified.status || attempts[0]?.reconciliation_status !== "resolved") {
        throw new Error("Verified subscription reconciliation did not reach its expected terminal state.");
      }
      outcomes[verified.status] = (outcomes[verified.status] ?? 0) + 1;
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown subscription reconciliation failure.";
      await rpc("record_commerce_subscription_reconciliation_error", {
        p_payment_attempt_id: job.payment_attempt_id,
        p_error: detail
      });
      outcomes.retry_scheduled = (outcomes.retry_scheduled ?? 0) + 1;
    }
  }
  return { count: jobs?.length ?? 0, outcomes };
}

async function reconcilePendingPayments() {
  const jobs = await rpc<ReconciliationJob[]>("claim_commerce_payment_reconciliation_jobs", { p_batch_size: 5 });
  const outcomes: Record<string, number> = {};

  for (const job of jobs ?? []) {
    try {
      const verified = await verifyByReference(job);
      if (!verified.status) {
        await rpc("record_commerce_payment_reconciliation_error", {
          p_payment_attempt_id: job.payment_attempt_id,
          p_error: "Provider transaction remains non-terminal."
        });
        outcomes.pending = (outcomes.pending ?? 0) + 1;
        continue;
      }

      const eventId = `reconcile_${job.payment_attempt_id}_${verified.status}`;
      const eventHash = await sha256Hex(JSON.stringify({
        provider: job.provider,
        transaction_id: verified.transactionId,
        reference: verified.reference,
        status: verified.status,
        amount_minor: verified.amountMinor,
        currency: verified.currency
      }));

      await rpc("process_commerce_payment_webhook_v2", {
        p_provider: job.provider,
        p_event_id: eventId,
        p_reference: job.provider_reference,
        p_payment_status: verified.status,
        p_amount_minor: verified.amountMinor,
        p_currency: verified.currency,
        p_payload_sha256: eventHash
      });

      const attemptQuery = new URLSearchParams({
        id: `eq.${job.payment_attempt_id}`,
        select: "status",
        limit: "1"
      });
      const attempts = await api(`commerce_payment_attempts?${attemptQuery.toString()}`) as Array<{ status: string }>;
      if (attempts[0]?.status !== verified.status) {
        throw new Error("Verified reconciliation did not update the payment attempt.");
      }

      await rpc("complete_commerce_payment_reconciliation", {
        p_payment_attempt_id: job.payment_attempt_id
      });
      outcomes[verified.status] = (outcomes[verified.status] ?? 0) + 1;
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Unknown reconciliation failure.";
      await rpc("record_commerce_payment_reconciliation_error", {
        p_payment_attempt_id: job.payment_attempt_id,
        p_error: detail
      });
      outcomes.retry_scheduled = (outcomes.retry_scheduled ?? 0) + 1;
    }
  }

  return { count: jobs?.length ?? 0, outcomes };
}

Deno.serve(async (request: Request) => {
  const workerStartedAt = Date.now();
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!supabaseUrl || !supabaseKey) return Response.json({ error: "Worker is not configured." }, { status: 503 });

  let workerSecret: string | null = null;
  try {
    workerSecret = await getVaultSecret("commerce_worker_header_secret");
  } catch {
    return Response.json({ error: "Worker Vault secret is unavailable." }, { status: 503 });
  }
  if (!workerSecret) return Response.json({ error: "Worker Vault secret is not configured." }, { status: 503 });
  if (!constantTimeEqual(request.headers.get("x-worker-secret") ?? "", workerSecret)) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const messages = await rpc<QueueMessage[]>("read_commerce_payment_webhook_jobs", {
      p_visibility_timeout_seconds: 300,
      p_batch_size: 5
    });
    const counts: Record<string, number> = {};
    for (const message of messages ?? []) {
      const result = await processMessage(message);
      counts[result] = (counts[result] ?? 0) + 1;
    }
    const reconciliation = await reconcilePendingPayments();
    const subscriptionReconciliation = await reconcilePendingSubscriptionPayments();
    const subscriptionLifecycle = await rpc("expire_commerce_subscription_lifecycle", {});
    const subscriptionRevenueRecognition = await rpc("recognize_due_commerce_subscription_revenue", {});
    const shipmentBooking = await bookPendingShipments();
    let shipmentTracking: { checked: number; outcomes: Record<string, number> } = { checked: 0, outcomes: {} };
    try {
      shipmentTracking = await syncShipmentTracking();
    } catch {
      shipmentTracking = { checked: 0, outcomes: { tracking_sync_retry: 1 } };
    }
    const workerMetadata = {
      queued_count: messages?.length ?? 0,
      queue_outcomes: counts,
      reconciliation,
      subscription_reconciliation: subscriptionReconciliation,
      subscription_lifecycle: subscriptionLifecycle,
      subscription_revenue_recognition: subscriptionRevenueRecognition,
      shipment_booking: shipmentBooking,
      shipment_tracking: shipmentTracking
    };
    try {
      await rpc("report_commerce_worker_heartbeat", {
        p_worker_name: "payment-webhook",
        p_success: true,
        p_duration_ms: Date.now() - workerStartedAt,
        p_error_code: null,
        p_metadata: workerMetadata
      });
    } catch {
      // Heartbeat telemetry is best-effort; never acknowledge or reject payments based on it.
    }
    return Response.json({ received: true, ...workerMetadata });
  } catch {
    // No queue rows are acknowledged on a batch-level failure; visibility timeout recovers them.
    try {
      await rpc("report_commerce_worker_heartbeat", {
        p_worker_name: "payment-webhook",
        p_success: false,
        p_duration_ms: Date.now() - workerStartedAt,
        p_error_code: "worker_batch_failed",
        p_metadata: {}
      });
    } catch {
      // A missing monitoring migration must not mask the underlying worker failure.
    }
    return Response.json({ error: "Commerce worker could not read its queues." }, { status: 503 });
  }
});
