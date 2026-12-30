import { DEFAULT_BUILD_TOKEN_LIMIT, type BuildBudgetPolicy } from '@shared/types/build-mode';

// Older browser clients send a number for a fixed cap and null for unlimited.
export type WebAllowance = number | BuildBudgetPolicy | null;

export function allowancePolicy(value: WebAllowance = DEFAULT_BUILD_TOKEN_LIMIT): BuildBudgetPolicy {
  if (value === null) return { mode: 'unlimited', limit: DEFAULT_BUILD_TOKEN_LIMIT };
  return typeof value === 'number' ? { mode: 'fixed', limit: value } : value;
}

export function budgetDescription(value?: WebAllowance) {
  const policy = allowancePolicy(value);
  if (policy.mode === 'unlimited') return 'Unlimited';
  const amount = policy.limit.toLocaleString() + ' tokens';
  if (policy.mode === 'warn') return 'Warn only at ' + amount + ' · No task spending cap';
  if (policy.mode === 'auto')
    return (
      amount +
      ' · Automatic increases of ' +
      policy.increment!.toLocaleString() +
      ' up to a maximum of ' +
      policy.maximum!.toLocaleString() +
      ' tokens'
    );
  return amount + ' · Fixed limit';
}

export function spendingCeiling(value: WebAllowance) {
  const policy = allowancePolicy(value);
  if (policy.mode === 'fixed') return policy.limit;
  if (policy.mode === 'auto') return policy.maximum;
  return undefined;
}
