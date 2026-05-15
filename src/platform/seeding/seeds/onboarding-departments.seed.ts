/** NG-099 — secondary department keys (additive OR with intents). */
export const ONBOARDING_DEPARTMENT_KEYS = [
  'DEVELOPMENT',
  'IT',
  'OPERATIONS',
  'PRODUCT',
  'FINANCE',
  'HR',
  'MARKETING',
  'SUPPORT',
  'OTHER',
] as const;

export type OnboardingDepartmentKey = (typeof ONBOARDING_DEPARTMENT_KEYS)[number];

export const ONBOARDING_DEPARTMENTS: { key: OnboardingDepartmentKey; label: string }[] = [
  { key: 'DEVELOPMENT', label: 'Development' },
  { key: 'IT', label: 'IT' },
  { key: 'OPERATIONS', label: 'Operations' },
  { key: 'PRODUCT', label: 'Product' },
  { key: 'FINANCE', label: 'Finance' },
  { key: 'HR', label: 'HR' },
  { key: 'MARKETING', label: 'Marketing' },
  { key: 'SUPPORT', label: 'Support' },
  { key: 'OTHER', label: 'Other' },
];
