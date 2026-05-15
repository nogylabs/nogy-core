import { ONBOARDING_DEPARTMENTS } from '../../../platform/seeding/seeds/onboarding-departments.seed.js';

/**
 * NG-099 — tags for onboarding sub-tasks from "Which teams do you work with?"
 * - Row with `departments[]` → intersection with profile keys (matrix).
 * - Universal row (`departments: []`) → all selected profile department labels on the sub-task.
 */
export function resolveOnboardingDepartmentTags(
  rowDepartments: string[],
  profileDepartmentKeys: string[],
): string[] {
  if (profileDepartmentKeys.length === 0) return [];
  const profile = new Set(profileDepartmentKeys);
  const out: string[] = [];
  if (rowDepartments.length === 0) {
    for (const d of ONBOARDING_DEPARTMENTS) {
      if (profile.has(d.key)) out.push(d.label);
    }
    return out;
  }
  const row = new Set(rowDepartments);
  for (const d of ONBOARDING_DEPARTMENTS) {
    if (profile.has(d.key) && row.has(d.key)) out.push(d.label);
  }
  return out;
}
