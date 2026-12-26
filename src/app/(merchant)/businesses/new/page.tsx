import { createAdditionalWorkspaceAction } from '@/app/actions/workspace';
import { getMerchantContext } from '@/lib/merchant';

type Props = { searchParams: Promise<{ error?: string }> };

export default async function NewBusinessPage({ searchParams }: Props) {
  const { error } = await searchParams;
  const { workspace } = await getMerchantContext();

  return (
    <section className="surface-card form-card">
      <div className="page-heading">
        <div>
          <p className="eyebrow">BUSINESS MANAGEMENT</p>
          <h1>Add a business</h1>
          <p className="muted">Create a separate workspace with its own stores, catalogue, inventory, customers, orders and team permissions.</p>
        </div>
      </div>
      {error ? (
        <p className="notice-error">
          {error === 'invalid'
            ? 'Check the business name, workspace address and three-letter currency code.'
            : 'The business could not be created. The address may already be in use; check it and try again.'}
        </p>
      ) : null}
      <form action={createAdditionalWorkspaceAction} className="stack-form">
        <label>Business name
          <input name="business_name" required minLength={2} maxLength={120} placeholder="e.g. Northstar Fashion" />
        </label>
        <label>Workspace address
          <input name="slug" required maxLength={80} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="e.g. northstar-fashion" />
          <small>Use lowercase letters, numbers and hyphens. This address identifies the business workspace.</small>
        </label>
        <label>Default currency
          <select name="currency" defaultValue={workspace.default_currency}>
            <option value="NGN">NGN · Nigerian naira</option>
            <option value="GHS">GHS · Ghanaian cedi</option>
            <option value="KES">KES · Kenyan shilling</option>
            <option value="ZAR">ZAR · South African rand</option>
            <option value="USD">USD · US dollar</option>
          </select>
        </label>
        <div className="form-actions">
          <button className="primary-button" type="submit">Create business</button>
        </div>
      </form>
      <p className="fine-print">You will become the owner of this new business. Its records and team access remain separate from your other workspaces.</p>
    </section>
  );
}
