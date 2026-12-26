export function isPlatformOperator(userId: string, configuredIds = process.env.COMMERCE_PLATFORM_OPERATOR_USER_IDS ?? '') {
  if (!userId) return false;
  return configuredIds.split(',').map(value => value.trim()).filter(Boolean).includes(userId);
}
