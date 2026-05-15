/** NG-099 Phase 4b — parent rollup planning window (30 days). */
export function onboardingParentPlanningWindow(now = new Date()): { startDate: Date; dueDate: Date } {
  const startDate = new Date(now);
  startDate.setUTCHours(0, 0, 0, 0);
  const dueDate = new Date(startDate);
  dueDate.setUTCDate(dueDate.getUTCDate() + 30);
  return { startDate, dueDate };
}

export function formatOnboardingParentSummary(user: { fullName: string | null; email: string }, now = new Date()): string {
  const who = user.fullName?.trim() || user.email;
  const datePart = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  return `Onboarding Task for ${who} on ${datePart}`;
}
