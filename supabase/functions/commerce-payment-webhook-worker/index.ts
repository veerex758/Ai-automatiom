type WebhookEvent = {
  id: string;
  provider: "paystack" | "flutterwave";
  event_id: string;
  transaction_id: string;
  event_type: string;
  reference: string;
  payment_status: "succeeded" | "failed";
  payload_sha256: string;
  processed_at: string | null;
};

type ExpectedPayment = { amount_minor: number | string; currency: string };
type QueueMessage = { message_id: number; read_count: number; message: { event_row_id?: string } };

const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
const supabaseKey = Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const workerSecret = Deno.env.get("COMMERCE_WEBHOOK_WORKER_SECRET") ?? "";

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
  headers.set("Authorization", \`Bearer \${supabaseKey}\`);
  headers.set("Content-Type", "application/json");
  const response = await fetch(\`\${supabaseUrl}/rest/v1/\${path}\`, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(12000)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(\`Database request failed (\${response.status}).\`);
  return text ? JSON.parse(text) : null;
}

async function rpc<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  return await api(\`rpc/\${name}\`, { method: "POST", body: JSON.stringify(args) }) as T;
}

async function getEvent(id: string): Promise<WebhookEvent | null> {
  const query = new URLSearchParams({
    id: \`eq.\${id}\`,
    select: "id,provider,event_id,transaction_id,event_type,reference,payment_status,payload_sha256,processed_at",
    limit: "1"
  });
  const rows = await api(\`commerce_payment_webhook_events?\${query.toString()}\`) as WebhookEvent[];
  return rows[0] ?? null;
}

async function getExpectedPayment(event: WebhookEvent): Promise<ExpectedPayment | null> {
  const query = new URLSearchParams({
    provider: \`eq.\${event.provider}\`,
    provider_reference: \`eq.\${event.reference}\`,
    status: "in.(pending,failed)",
    select: "amount_minor,currency",
    limit: "1"
  });
  const rows = await api(\`commerce_payment_attempts?\${query.toString()}\`) as ExpectedPayment[];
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

  const secret = event.provider === "paystack"
    ? Deno.env.get("PAYSTACK_SECRET_KEY")
    : Deno.env.get("FLUTTERWAVE_SECRET_KEY");
  if (!secret) throw new Error(\`\${event.provider} verification secret is not configured.\`);

  const url = event.provider === "paystack"
    ? \`https://api.paystack.co/transaction/verify/\${encodeURIComponent(event.reference)}\`
    : \`https://api.flutterwave.com/v3/transactions/\${encodeURIComponent(event.transaction_id)}/verify\`;
  const response = await fetch(url, {
    method: "GET",
    headers: { Authorization: \`Bearer \${secret}\` },
    cache: "no-store",
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(\`\${event.provider} verification API returned \${response.status}.\`);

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
      await archive(message.message_id);
      return "archived_processed";
    }

    const expected = await getExpectedPayment(event);
    if (!expected) {
      await rpc("mark_commerce_payment_webhook_terminal", {
        p_event_row_id: eventRowId,
        p_result: "unmatched_payment_reference"
      });
      await archive(message.message_id);
      return "unmatched";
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

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (!workerSecret || !constantTimeEqual(request.headers.get("x-worker-secret") ?? "", workerSecret)) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!supabaseUrl || !supabaseKey) return Response.json({ error: "Worker is not configured." }, { status: 503 });

  try {
    const messages = await rpc<QueueMessage[]>("read_commerce_payment_webhook_jobs", {
      p_visibility_timeout_seconds: 90,
      p_batch_size: 10
    });
    const counts: Record<string, number> = {};
    for (const message of messages ?? []) {
      const result = await processMessage(message);
      counts[result] = (counts[result] ?? 0) + 1;
    }
    return Response.json({ received: true, processed_count: messages?.length ?? 0, outcomes: counts });
  } catch {
    // No queue rows are acknowledged on a batch-level failure; visibility timeout recovers them.
    return Response.json({ error: "Payment worker could not read its queue." }, { status: 503 });
  }
});
