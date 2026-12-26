'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getCommerceSiteUrl } from '@/lib/site-url';

function field(formData: FormData, name: string) {
  return String(formData.get(name) ?? '').trim();
}
function integer(formData: FormData, name: string, minimum = 0, maximum = 2_000_000_000) {
  const raw = field(formData, name);
  if (!/^-?\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : null;
}
function validUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
type ProviderApiResponse = {
  status?: unknown;
  data?: {
    authorization_url?: unknown;
    link?: unknown;
    reference?: unknown;
    tx_ref?: unknown;
    id?: unknown;
    status?: unknown;
    amount?: unknown;
    currency?: unknown;
  } | null;
};

function safeErrorCode(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/permission|not permitted|not authorised|not authorized/i.test(message)) return 'permission';
  if (/already|duplicate|exists/i.test(message)) return 'conflict';
  if (/invalid|must|exceed|balance|mismatch|not found/i.test(message)) return 'invalid';
  return 'save';
}

function isMissingSchemaObject(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const code = String((error as { code?: unknown }).code ?? '');
  return ['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'].includes(code);
}

export async function createSupplierAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const displayName = field(formData, 'display_name');
  const paymentTerms = integer(formData, 'payment_terms_days', 0, 365);
  if (displayName.length < 2 || paymentTerms === null) redirect('/suppliers?error=invalid');
  const { error } = await supabase.rpc('create_commerce_supplier', {
    p_workspace_id: workspace.id,
    p_display_name: displayName,
    p_legal_name: field(formData, 'legal_name') || null,
    p_email: field(formData, 'email') || null,
    p_phone: field(formData, 'phone') || null,
    p_website: field(formData, 'website') || null,
    p_tax_id: field(formData, 'tax_id') || null,
    p_payment_terms_days: paymentTerms,
    p_notes: field(formData, 'notes') || null
  });
  if (error) redirect('/suppliers?error=' + safeErrorCode(error));
  revalidatePath('/suppliers');
  revalidatePath('/purchasing');
  redirect('/suppliers?created=1');
}

export async function updateSupplierAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const supplierId = field(formData, 'supplier_id');
  const displayName = field(formData, 'display_name');
  const paymentTerms = integer(formData, 'payment_terms_days', 0, 365);
  const status = field(formData, 'status');
  if (!validUuid(supplierId) || displayName.length < 2 || paymentTerms === null
    || !['active', 'inactive', 'blocked'].includes(status)) redirect('/suppliers?error=invalid');
  const address = { line1: field(formData, 'address_line').slice(0, 240) };
  const { error } = await supabase.rpc('update_commerce_supplier', {
    p_workspace_id: workspace.id, p_supplier_id: supplierId,
    p_display_name: displayName, p_legal_name: field(formData, 'legal_name') || null,
    p_email: field(formData, 'email') || null, p_phone: field(formData, 'phone') || null,
    p_website: field(formData, 'website') || null, p_tax_id: field(formData, 'tax_id') || null,
    p_address: address, p_payment_terms_days: paymentTerms,
    p_preferred_payment_method: field(formData, 'preferred_payment_method') || null,
    p_status: status, p_notes: field(formData, 'notes') || null
  });
  if (error) redirect('/suppliers?error=' + safeErrorCode(error));
  revalidatePath('/suppliers');
  revalidatePath('/purchasing');
  redirect('/suppliers?updated=1');
}

export async function createPurchaseOrderAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const supplierId = field(formData, 'supplier_id');
  const locationId = field(formData, 'destination_location_id');
  const variantIds = formData.getAll('variant_id').map((value) => String(value).trim());
  const quantities = formData.getAll('quantity').map((value) => String(value).trim());
  const unitCosts = formData.getAll('unit_cost_minor').map((value) => String(value).trim());
  if (!validUuid(supplierId) || !validUuid(locationId)
    || variantIds.length < 1 || variantIds.length > 100
    || variantIds.length !== quantities.length || variantIds.length !== unitCosts.length) {
    redirect('/purchasing?error=invalid');
  }
  const lines: Array<{ variant_id: string; quantity: number; unit_cost_minor: number }> = [];
  for (let index = 0; index < variantIds.length; index += 1) {
    const variantId = variantIds[index];
    if (!variantId) continue;
    const quantity = Number(quantities[index]);
    const unitCost = Number(unitCosts[index]);
    if (!validUuid(variantId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000
      || !Number.isSafeInteger(unitCost) || unitCost < 0 || unitCost > 2_000_000_000) {
      redirect('/purchasing?error=invalid');
    }
    lines.push({ variant_id: variantId, quantity, unit_cost_minor: unitCost });
  }
  if (!lines.length || new Set(lines.map((line) => line.variant_id)).size !== lines.length) {
    redirect('/purchasing?error=invalid');
  }
  const { data, error } = await supabase.rpc('create_commerce_purchase_order', {
    p_workspace_id: workspace.id,
    p_supplier_id: supplierId,
    p_destination_location_id: locationId,
    p_expected_at: field(formData, 'expected_at') || null,
    p_notes: field(formData, 'notes') || null,
    p_lines: lines
  });
  if (error || !data) redirect('/purchasing?error=' + safeErrorCode(error));
  revalidatePath('/purchasing');
  redirect('/purchasing?created=1');
}

export async function createPurchaseOrderFromReplenishmentAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const supplierId = field(formData, 'supplier_id');
  const locationId = field(formData, 'location_id');
  const variantId = field(formData, 'variant_id');
  const quantity = integer(formData, 'quantity', 1, 1_000_000);
  const leadTimeDays = integer(formData, 'lead_time_days', 0, 365);
  if (!validUuid(supplierId) || !validUuid(locationId) || !validUuid(variantId)
    || quantity === null || leadTimeDays === null) redirect('/inventory?error=replenishment_invalid');

  const { data: variant, error: variantError } = await supabase.from('commerce_product_variants')
    .select('cost_minor').eq('workspace_id', workspace.id).eq('id', variantId).maybeSingle();
  if (variantError || !variant || !Number.isSafeInteger(Number(variant.cost_minor)) || Number(variant.cost_minor) <= 0) {
    redirect('/inventory?error=unit_cost_missing');
  }
  const expected = new Date();
  expected.setDate(expected.getDate() + leadTimeDays);
  const expectedAt = expected.toISOString().slice(0, 10);
  const { data, error } = await supabase.rpc('create_commerce_purchase_order', {
    p_workspace_id: workspace.id, p_supplier_id: supplierId,
    p_destination_location_id: locationId, p_expected_at: expectedAt,
    p_notes: 'Created from inventory replenishment suggestion.',
    p_lines: [{ variant_id: variantId, quantity, unit_cost_minor: Number(variant.cost_minor) }]
  });
  if (error || !data) redirect('/inventory?error=replenishment_po');
  revalidatePath('/inventory');
  revalidatePath('/purchasing');
  revalidatePath('/reports');
  redirect('/purchasing?created=1&source=replenishment');
}

export async function submitPurchaseOrderAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const id = field(formData, 'purchase_order_id');
  if (!validUuid(id)) redirect('/purchasing?error=invalid');
  const { error } = await supabase.rpc('submit_commerce_purchase_order', {
    p_workspace_id: workspace.id, p_purchase_order_id: id
  });
  if (error) redirect('/purchasing?error=' + safeErrorCode(error));
  revalidatePath('/purchasing');
  redirect('/purchasing?submitted=1');
}

export async function decidePurchaseOrderAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const id = field(formData, 'purchase_order_id');
  const decision = field(formData, 'decision');
  if (!validUuid(id) || !['approved', 'rejected'].includes(decision)) redirect('/purchasing?error=invalid');
  const { error } = await supabase.rpc('decide_commerce_purchase_order', {
    p_workspace_id: workspace.id, p_purchase_order_id: id,
    p_decision: decision, p_note: field(formData, 'note') || null
  });
  if (error) redirect('/purchasing?error=' + safeErrorCode(error));
  revalidatePath('/purchasing');
  redirect('/purchasing?decision=1');
}

export async function receivePurchaseOrderAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const poId = field(formData, 'purchase_order_id');
  const itemIds = formData.getAll('item_id').map((value) => String(value).trim());
  const quantities = formData.getAll('quantity').map((value) => String(value).trim());
  if (!validUuid(poId) || itemIds.length < 1 || itemIds.length !== quantities.length) redirect('/purchasing?error=invalid');
  const lines: Array<{ item_id: string; quantity: number }> = [];
  for (let index = 0; index < itemIds.length; index += 1) {
    const itemId = itemIds[index];
    const raw = quantities[index];
    if (!validUuid(itemId) || !/^\d+$/.test(raw)) redirect('/purchasing?error=invalid');
    const quantity = Number(raw);
    if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > 1_000_000) redirect('/purchasing?error=invalid');
    if (quantity > 0) lines.push({ item_id: itemId, quantity });
  }
  if (!lines.length || new Set(lines.map((line) => line.item_id)).size !== lines.length) redirect('/purchasing?error=invalid');
  const { error } = await supabase.rpc('receive_commerce_purchase_order', {
    p_workspace_id: workspace.id, p_purchase_order_id: poId,
    p_lines: lines,
    p_notes: field(formData, 'notes') || null
  });
  if (error) redirect('/purchasing?error=' + safeErrorCode(error));
  revalidatePath('/purchasing');
  revalidatePath('/inventory');
  revalidatePath('/finance');
  redirect('/purchasing?received=1');
}

export async function createSupplierInvoiceAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const poId = field(formData, 'purchase_order_id');
  const amount = integer(formData, 'amount_minor', 1);
  if (!validUuid(poId) || amount === null || !field(formData, 'invoice_number')) redirect('/purchasing?error=invalid');
  const { error } = await supabase.rpc('record_commerce_supplier_invoice', {
    p_workspace_id: workspace.id, p_purchase_order_id: poId,
    p_invoice_number: field(formData, 'invoice_number'),
    p_invoice_date: field(formData, 'invoice_date') || null,
    p_due_date: field(formData, 'due_date') || null,
    p_amount_minor: amount
  });
  if (error) redirect('/purchasing?error=' + safeErrorCode(error));
  revalidatePath('/purchasing');
  revalidatePath('/finance');
  redirect('/purchasing?invoice=1');
}

export async function paySupplierInvoiceAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const invoiceId = field(formData, 'invoice_id');
  const accountId = field(formData, 'cash_account_id');
  const amount = integer(formData, 'amount_minor', 1);
  const reference = field(formData, 'transaction_reference');
  const method = field(formData, 'payment_method');
  if (!validUuid(invoiceId) || !validUuid(accountId) || amount === null || !reference
    || !['bank_transfer', 'cash', 'card', 'other'].includes(method)) redirect('/purchasing?error=invalid');
  const { error } = await supabase.rpc('record_commerce_supplier_payment', {
    p_workspace_id: workspace.id, p_invoice_id: invoiceId, p_amount_minor: amount,
    p_payment_method: method, p_transaction_reference: reference, p_cash_account_id: accountId
  });
  if (error) redirect('/purchasing?error=' + safeErrorCode(error));
  revalidatePath('/purchasing');
  revalidatePath('/finance');
  redirect('/purchasing?payment=1');
}

export async function addCustomerActivityAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const customerId = field(formData, 'customer_id');
  const type = field(formData, 'activity_type');
  const subject = field(formData, 'subject');
  if (!validUuid(customerId) || subject.length < 1) redirect('/crm?error=invalid');
  const { error } = await supabase.rpc('add_commerce_customer_activity', {
    p_workspace_id: workspace.id, p_customer_id: customerId,
    p_activity_type: type, p_subject: subject,
    p_details: field(formData, 'details') || null
  });
  if (error) redirect('/crm?error=' + safeErrorCode(error));
  revalidatePath('/crm');
  revalidatePath('/customers');
  redirect('/crm?activity=1');
}

export async function createCustomerSegmentAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const name = field(formData, 'name');
  const mode = field(formData, 'match_mode');
  if (name.length < 2 || !['manual', 'tags', 'lifecycle_stage'].includes(mode)) redirect('/crm?error=invalid');
  const { error } = await supabase.rpc('create_commerce_customer_segment', {
    p_workspace_id: workspace.id, p_name: name,
    p_description: field(formData, 'description') || null,
    p_match_mode: mode, p_match_value: field(formData, 'match_value') || null
  });
  if (error) redirect('/crm?error=' + safeErrorCode(error));
  revalidatePath('/crm');
  redirect('/crm?segment=1');
}

export async function createExpenseAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const category = field(formData, 'category_account_id');
  const payment = field(formData, 'payment_account_id');
  const amount = integer(formData, 'amount_minor', 1);
  const description = field(formData, 'description');
  if (!validUuid(category) || !validUuid(payment) || amount === null || description.length < 2) redirect('/finance?error=invalid');
  const { error } = await supabase.rpc('create_commerce_expense', {
    p_workspace_id: workspace.id, p_expense_date: field(formData, 'expense_date') || null,
    p_vendor: field(formData, 'vendor') || null, p_description: description,
    p_category_account_id: category, p_payment_account_id: payment,
    p_amount_minor: amount, p_receipt_reference: field(formData, 'receipt_reference') || null
  });
  if (error) redirect('/finance?error=' + safeErrorCode(error));
  revalidatePath('/finance');
  redirect('/finance?expense=1');
}

export async function approveExpenseAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const expenseId = field(formData, 'expense_id');
  if (!validUuid(expenseId)) redirect('/finance?error=invalid');
  const { error } = await supabase.rpc('approve_and_post_commerce_expense', {
    p_workspace_id: workspace.id, p_expense_id: expenseId
  });
  if (error) redirect('/finance?error=' + safeErrorCode(error));
  revalidatePath('/finance');
  revalidatePath('/reports');
  redirect('/finance?approved=1');
}

export async function createJournalEntryAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  let lines: unknown;
  try { lines = JSON.parse(field(formData, 'lines')); } catch { redirect('/finance?error=invalid'); }
  if (!Array.isArray(lines) || lines.length < 2 || lines.length > 20) redirect('/finance?error=invalid');
  const { error } = await supabase.rpc('create_commerce_journal_entry', {
    p_workspace_id: workspace.id, p_entry_date: field(formData, 'entry_date') || null,
    p_description: field(formData, 'description'), p_reference: field(formData, 'reference') || null,
    p_lines: lines
  });
  if (error) redirect('/finance?error=' + safeErrorCode(error));
  revalidatePath('/finance');
  revalidatePath('/reports');
  redirect('/finance?journal=1');
}

export async function reverseJournalEntryAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const id = field(formData, 'journal_entry_id');
  if (!validUuid(id)) redirect('/finance?error=invalid');
  const { error } = await supabase.rpc('reverse_commerce_journal_entry', {
    p_workspace_id: workspace.id, p_journal_entry_id: id, p_reason: field(formData, 'reason')
  });
  if (error) redirect('/finance?error=' + safeErrorCode(error));
  revalidatePath('/finance');
  revalidatePath('/reports');
  redirect('/finance?reversed=1');
}

export async function createBankAccountAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const accountId = field(formData, 'ledger_account_id');
  const name = field(formData, 'name');
  const currency = field(formData, 'currency') || workspace.default_currency;
  if (!validUuid(accountId) || name.length < 2 || !/^[A-Z]{3}$/.test(currency)) redirect('/finance?error=invalid');
  const { error } = await supabase.rpc('create_commerce_bank_account', {
    p_workspace_id: workspace.id, p_name: name, p_bank_name: field(formData, 'bank_name') || null,
    p_account_last4: field(formData, 'account_last4') || null, p_ledger_account_id: accountId, p_currency: currency
  });
  if (error) redirect('/finance?error=' + safeErrorCode(error));
  revalidatePath('/finance');
  redirect('/finance?bank=1');
}

export async function createBankReconciliationAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const bankId = field(formData, 'bank_account_id');
  const opening = integer(formData, 'opening_minor', -2_000_000_000);
  const closing = integer(formData, 'closing_minor', -2_000_000_000);
  if (!validUuid(bankId) || opening === null || closing === null) redirect('/finance?error=invalid');
  const { error } = await supabase.rpc('create_commerce_bank_reconciliation', {
    p_workspace_id: workspace.id, p_bank_account_id: bankId,
    p_period_start: field(formData, 'period_start'), p_period_end: field(formData, 'period_end'),
    p_opening_minor: opening, p_closing_minor: closing
  });
  if (error) redirect('/finance?error=' + safeErrorCode(error));
  revalidatePath('/finance');
  redirect('/finance?reconciliation=1');
}

export async function addBankStatementLineAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const id = field(formData, 'reconciliation_id');
  const amount = integer(formData, 'amount_minor', -2_000_000_000);
  if (!validUuid(id) || amount === null || amount === 0) redirect('/finance?error=invalid');
  const { error } = await supabase.rpc('add_commerce_bank_statement_line', {
    p_workspace_id: workspace.id, p_reconciliation_id: id,
    p_transaction_date: field(formData, 'transaction_date'), p_description: field(formData, 'description'),
    p_amount_minor: amount, p_transaction_reference: field(formData, 'transaction_reference') || null
  });
  if (error) redirect('/finance?error=' + safeErrorCode(error));
  revalidatePath('/finance');
  redirect('/finance?statement=1');
}

export async function matchBankStatementLineAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const statementId = field(formData, 'statement_line_id');
  const journalLineId = field(formData, 'journal_line_id');
  if (!validUuid(statementId) || !validUuid(journalLineId)) redirect('/finance?error=invalid');
  const { error } = await supabase.rpc('match_commerce_bank_statement_line', {
    p_workspace_id: workspace.id, p_statement_line_id: statementId, p_journal_line_id: journalLineId
  });
  if (error) redirect('/finance?error=' + safeErrorCode(error));
  revalidatePath('/finance');
  redirect('/finance?matched=1');
}

export async function completeBankReconciliationAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const id = field(formData, 'reconciliation_id');
  if (!validUuid(id)) redirect('/finance?error=invalid');
  const { error } = await supabase.rpc('complete_commerce_bank_reconciliation', {
    p_workspace_id: workspace.id, p_reconciliation_id: id
  });
  if (error) redirect('/finance?error=' + safeErrorCode(error));
  revalidatePath('/finance');
  redirect('/finance?reconciled=1');
}

export async function saveIntegrationSettingsAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const provider = field(formData, 'provider');
  const environment = field(formData, 'environment');
  if (!['paystack', 'flutterwave', 'whatsapp', 'outbound_webhooks'].includes(provider)
    || !['sandbox', 'production'].includes(environment)) redirect('/integrations?error=invalid');
  const { error } = await supabase.rpc('save_commerce_integration_settings', {
    p_workspace_id: workspace.id, p_provider: provider, p_environment: environment,
    p_credential_reference: field(formData, 'credential_reference') || null,
    p_webhook_url: field(formData, 'webhook_url') || null
  });
  if (error) redirect('/integrations?error=' + (isMissingSchemaObject(error) ? 'storage' : safeErrorCode(error)));
  revalidatePath('/integrations');
  redirect('/integrations?saved=1');
}

export async function startProviderSandboxTestAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const provider = field(formData, 'provider');
  const amount = integer(formData, 'amount_minor', 100, 100_000);
  if (!['paystack', 'flutterwave'].includes(provider) || amount === null) redirect('/integrations?error=invalid');

  const { data: testRunId, error: createError } = await supabase.rpc('create_commerce_integration_test_run', {
    p_workspace_id: workspace.id, p_provider: provider, p_environment: 'sandbox', p_amount_minor: amount
  });
  if (createError || !testRunId) redirect('/integrations?error=' + (isMissingSchemaObject(createError) ? 'storage' : 'permission'));

  const { data: run, error: runError } = await supabase.from('commerce_integration_test_runs')
    .select('id,amount_minor,currency')
    .eq('id', testRunId).eq('workspace_id', workspace.id).single();
  if (runError || !run) redirect('/integrations?error=run');

  const secret = provider === 'paystack'
    ? process.env.PAYSTACK_SANDBOX_SECRET_KEY
    : process.env.FLUTTERWAVE_SANDBOX_SECRET_KEY;
  const email = process.env.COMMERCE_SANDBOX_CUSTOMER_EMAIL;
  const admin = createCommerceAdminClient();

  const finish = async (
    status: 'initialized' | 'failed', reference: string | null, transactionId: string | null,
    url: string | null, requestId: string | null, responseCode: string | null, errorCode: string | null
  ) => {
    const { error } = await admin.rpc('finish_commerce_integration_test_run', {
      p_test_run_id: testRunId, p_status: status, p_provider_reference: reference,
      p_transaction_id: transactionId, p_payment_url: url, p_request_id: requestId,
      p_response_code: responseCode, p_error_code: errorCode
    });
    if (error) throw new Error('Integration test state could not be stored.');
  };

  if (!secret || !email) {
    await finish('failed', null, null, null, null, null, 'sandbox_credentials_missing');
    redirect('/integrations?error=sandbox_config');
  }

  const reference = 'commerce_sandbox_' + randomUUID().replace(/-/g, '');
  const callback = getCommerceSiteUrl() + '/integrations/return?test_run_id=' + encodeURIComponent(testRunId);
  const endpoint = provider === 'paystack'
    ? 'https://api.paystack.co/transaction/initialize'
    : 'https://api.flutterwave.com/v3/payments';
  const payload = provider === 'paystack'
    ? { email, amount, currency: run.currency, reference, callback_url: callback, metadata: { commerce_test_run_id: testRunId, purpose: 'sandbox_verification' } }
    : { tx_ref: reference, amount: (amount / 100).toFixed(2), currency: run.currency, redirect_url: callback, customer: { email }, customizations: { title: 'Commerce sandbox verification', description: 'Provider integration verification' }, meta: { commerce_test_run_id: testRunId, purpose: 'sandbox_verification' } };

  let initialized = false;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store'
    });
    const result = await response.json() as ProviderApiResponse;
    const paymentUrl = provider === 'paystack' ? result.data?.authorization_url : result.data?.link;
    const providerReference = provider === 'paystack' ? result.data?.reference : result.data?.tx_ref;
    const safePaymentUrl = typeof paymentUrl === 'string' ? paymentUrl : null;
    const safeProviderReference = typeof providerReference === 'string' ? providerReference : null;
    initialized = response.ok
      && (provider === 'paystack' ? result.status === true : result.status === 'success')
      && safePaymentUrl !== null && safeProviderReference !== null;
    await finish(
      initialized ? 'initialized' : 'failed',
      initialized ? safeProviderReference : null,
      null,
      initialized ? safePaymentUrl : null,
      response.headers.get('x-request-id'),
      String(response.status),
      initialized ? null : 'provider_initialization_failed'
    );
  } catch {
    await finish('failed', null, null, null, null, 'network_error', 'provider_request_failed');
  }

  if (!initialized) redirect('/integrations?error=provider_init');
  revalidatePath('/integrations');
  redirect('/integrations/return?test_run_id=' + encodeURIComponent(testRunId));
}

export async function verifyProviderSandboxTestAction(formData: FormData) {
  const { workspace } = await getMerchantContext();
  const testRunId = field(formData, 'test_run_id');
  if (!validUuid(testRunId)) redirect('/integrations?error=invalid');
  const admin = createCommerceAdminClient();
  const { data: run, error } = await admin.from('commerce_integration_test_runs')
    .select('id,workspace_id,provider,environment,status,provider_reference,transaction_id,amount_minor,currency')
    .eq('id', testRunId).eq('workspace_id', workspace.id).single();
  if (error || !run || run.environment !== 'sandbox' || !['initialized', 'webhook_received'].includes(run.status)) {
    redirect('/integrations?error=run');
  }
  if (run.status !== 'webhook_received' || !run.provider_reference || !run.transaction_id) {
    redirect('/integrations/return?test_run_id=' + encodeURIComponent(testRunId) + '&error=webhook_pending');
  }
  const secret = run.provider === 'paystack'
    ? process.env.PAYSTACK_SANDBOX_SECRET_KEY
    : run.provider === 'flutterwave'
      ? process.env.FLUTTERWAVE_SANDBOX_SECRET_KEY
      : undefined;
  if (!secret) redirect('/integrations/return?test_run_id=' + encodeURIComponent(testRunId) + '&error=sandbox_config');

  let verified = false;
  let amountMinor = 0;
  let currency = '';
  try {
    const endpoint = run.provider === 'paystack'
      ? 'https://api.paystack.co/transaction/verify/' + encodeURIComponent(run.provider_reference)
      : 'https://api.flutterwave.com/v3/transactions/' + encodeURIComponent(run.transaction_id) + '/verify';
    const response = await fetch(endpoint, {
      headers: { Authorization: 'Bearer ' + secret },
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store'
    });
    const result = await response.json() as ProviderApiResponse;
    const data = result.data ?? {};
    const reference = run.provider === 'paystack' ? data.reference : data.tx_ref;
    const transactionId = String(data.id ?? '');
    const status = String(data.status ?? '').toLowerCase();
    amountMinor = run.provider === 'paystack' ? Number(data.amount) : Math.round(Number(data.amount) * 100);
    currency = String(data.currency ?? '').toUpperCase();
    verified = response.ok
      && (run.provider === 'paystack' ? result.status === true : result.status === 'success')
      && status === 'success'
      && reference === run.provider_reference
      && transactionId === String(run.transaction_id)
      && Number.isSafeInteger(amountMinor) && amountMinor === run.amount_minor
      && currency === run.currency;
  } catch {
    redirect('/integrations/return?test_run_id=' + encodeURIComponent(testRunId) + '&error=verification_request');
  }
  if (!verified) redirect('/integrations/return?test_run_id=' + encodeURIComponent(testRunId) + '&error=verification_failed');

  const { data: completed, error: completeError } = await admin.rpc('complete_commerce_integration_test_verification', {
    p_test_run_id: testRunId, p_provider_reference: run.provider_reference,
    p_transaction_id: run.transaction_id, p_amount_minor: amountMinor, p_currency: currency
  });
  if (completeError || completed !== true) {
    redirect('/integrations/return?test_run_id=' + encodeURIComponent(testRunId) + '&error=verification_pending');
  }

  revalidatePath('/integrations');
  redirect('/integrations/return?test_run_id=' + encodeURIComponent(testRunId) + '&verified=1');
}

export async function setAutomationScheduleAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const key = field(formData, 'schedule_key');
  const active = field(formData, 'active') === 'true';
  if (!['reservation_recovery', 'purchase_order_review', 'replenishment_scan', 'finance_integrity_check', 'business_intelligence_scan'].includes(key)) {
    redirect('/automation?error=invalid');
  }
  const { error } = await supabase.rpc('set_commerce_automation_schedule', {
    p_workspace_id: workspace.id, p_schedule_key: key, p_is_active: active
  });
  if (error) redirect('/automation?error=' + safeErrorCode(error));
  revalidatePath('/automation');
  redirect('/automation?saved=1');
}

export async function retryAutomationJobAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const id = field(formData, 'job_id');
  if (!validUuid(id)) redirect('/automation?error=invalid');
  const { error } = await supabase.rpc('retry_commerce_operations_job', {
    p_workspace_id: workspace.id, p_job_id: id
  });
  if (error) redirect('/automation?error=' + safeErrorCode(error));
  revalidatePath('/automation');
  redirect('/automation?retried=1');
}

export async function setWorkspaceMemberRoleAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const userId = field(formData, 'user_id');
  const role = field(formData, 'role');
  const customRoleId = field(formData, 'custom_role_id');
  if (!validUuid(userId)) redirect('/team?error=invalid');
  const { error } = await supabase.rpc('set_commerce_workspace_member_role', {
    p_workspace_id: workspace.id, p_user_id: userId, p_role: role,
    p_custom_role_id: customRoleId || null
  });
  if (error) redirect('/team?error=' + safeErrorCode(error));
  revalidatePath('/team');
  redirect('/team?role=updated');
}

export async function createWorkspaceCustomRoleAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const permissions = formData.getAll('permissions').map((value) => String(value));
  const { error } = await supabase.rpc('create_commerce_workspace_role', {
    p_workspace_id: workspace.id, p_name: field(formData, 'name'),
    p_slug: field(formData, 'slug'), p_description: field(formData, 'description') || null,
    p_permissions: permissions
  });
  if (error) redirect('/team?error=' + safeErrorCode(error));
  revalidatePath('/team');
  redirect('/team?custom=created');
}

export async function createCrmCustomerAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const fullName = field(formData, 'full_name');
  const email = field(formData, 'email').toLowerCase();
  const phone = field(formData, 'phone');
  const stage = field(formData, 'lifecycle_stage') || 'lead';
  const tags = field(formData, 'tags').split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean).slice(0, 20);
  if ((!fullName && !email && !phone) || (email && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))
    || !['lead','prospect','customer','vip','at_risk','inactive'].includes(stage)
    || tags.some((tag) => tag.length > 40)) redirect('/crm?error=invalid');
  const { error } = await supabase.from('commerce_customers').insert({
    workspace_id: workspace.id,
    full_name: fullName || null, email: email || null, phone: phone || null,
    lifecycle_stage: stage, tags,
    source: field(formData, 'source') || null
  });
  if (error) redirect('/crm?error=' + safeErrorCode(error));
  revalidatePath('/crm');
  revalidatePath('/customers');
  redirect('/crm?customer=created');
}

export async function updateCrmCustomerAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const customerId = field(formData, 'customer_id');
  const fullName = field(formData, 'full_name');
  const email = field(formData, 'email').toLowerCase();
  const phone = field(formData, 'phone');
  const stage = field(formData, 'lifecycle_stage');
  const tags = field(formData, 'tags').split(',').map((tag) => tag.trim().toLowerCase()).filter(Boolean).slice(0, 20);
  if (!validUuid(customerId) || (!fullName && !email && !phone)
    || (email && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))
    || !['lead','prospect','customer','vip','at_risk','inactive'].includes(stage)
    || tags.some((tag) => tag.length > 40)) redirect('/crm?error=invalid');
  const { error } = await supabase.from('commerce_customers').update({
    full_name: fullName || null, email: email || null, phone: phone || null,
    lifecycle_stage: stage, tags, updated_at: new Date().toISOString()
  }).eq('workspace_id', workspace.id).eq('id', customerId);
  if (error) redirect('/crm?error=' + safeErrorCode(error));
  revalidatePath('/crm');
  revalidatePath('/customers');
  redirect('/crm?customer=updated');
}

export async function addCustomerToSegmentAction(formData: FormData) {
  const { supabase, workspace } = await getMerchantContext();
  const customerId = field(formData, 'customer_id');
  const segmentId = field(formData, 'segment_id');
  if (!validUuid(customerId) || !validUuid(segmentId)) redirect('/crm?error=invalid');
  const { error } = await supabase.rpc('add_commerce_customer_to_segment', {
    p_workspace_id: workspace.id, p_customer_id: customerId, p_segment_id: segmentId
  });
  if (error) redirect('/crm?error=' + safeErrorCode(error));
  revalidatePath('/crm');
  redirect('/crm?segment=updated');
}

export async function acknowledgeOperationsNotificationAction(formData: FormData) {
  const { supabase, workspace, role } = await getMerchantContext();
  const id = field(formData, 'notification_id');
  if (!validUuid(id)) redirect('/automation?error=invalid');
  if (!['owner', 'admin', 'manager'].includes(role)) redirect('/automation?error=permission');

  const { data, error } = await supabase.rpc('acknowledge_commerce_operations_notification', {
    p_workspace_id: workspace.id,
    p_notification_id: id
  });
  if (error || data !== true) redirect('/automation?error=notification_acknowledgement');

  revalidatePath('/automation');
  redirect('/automation?acknowledged=1');
}
