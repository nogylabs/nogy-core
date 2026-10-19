function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Extract sprint numbers from `Sprint N` or `{boardName} - Sprint N` names. */
export function collectSprintNumbers(boardName: string, names: string[]): number[] {
  const trimmedBoard = boardName.trim();
  const legacyRe = /^Sprint\s+(\d+)$/i;
  const prefixedRe = new RegExp(`^${escapeRegExp(trimmedBoard)}\\s*-\\s*Sprint\\s+(\\d+)$`, 'i');
  const nums: number[] = [];

  for (const raw of names) {
    const name = raw.trim();
    const legacy = name.match(legacyRe);
    if (legacy) {
      nums.push(Number(legacy[1]));
      continue;
    }
    const prefixed = name.match(prefixedRe);
    if (prefixed) nums.push(Number(prefixed[1]));
  }

  return nums.filter((n) => Number.isFinite(n) && n > 0);
}

export function buildNextSprintName(boardName: string, existingNames: string[], closingName?: string): string {
  const allNames = closingName ? [...existingNames, closingName] : existingNames;
  const nums = collectSprintNumbers(boardName, allNames);
  const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
  return `${boardName.trim()} - Sprint ${next}`;
}

export function defaultPlannedSprintDates(): { startDate: Date; endDate: Date } {
  const start = new Date();
  start.setHours(12, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 14);
  return { startDate: start, endDate: end };
}
