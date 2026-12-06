import { shiftCalendarDate } from "./dates.ts";

export function calculateStreaks(completedDates: string[], today: string) {
  const uniqueDates = [...new Set(completedDates)].sort();
  const completed = new Set(uniqueDates);

  let best = 0;
  let run = 0;
  let previous: string | null = null;
  for (const date of uniqueDates) {
    run = previous && shiftCalendarDate(previous, 1) === date ? run + 1 : 1;
    best = Math.max(best, run);
    previous = date;
  }

  let cursor = completed.has(today)
    ? today
    : shiftCalendarDate(today, -1);
  let current = 0;
  while (completed.has(cursor)) {
    current += 1;
    cursor = shiftCalendarDate(cursor, -1);
  }
  return { current, best };
}

export function completionRate(
  completedDates: string[],
  startDate: string,
  periodStart: string,
  periodEnd: string,
  today: string,
): number | null {
  const firstEligible = periodStart > startDate ? periodStart : startDate;
  const lastEligible = periodEnd < today ? periodEnd : today;
  if (firstEligible > lastEligible) return null;

  const start = new Date(`${firstEligible}T00:00:00.000Z`);
  const end = new Date(`${lastEligible}T00:00:00.000Z`);
  const eligibleDays = Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
  const completed = new Set(completedDates.filter((date) => date >= firstEligible && date <= lastEligible));
  return Math.round((completed.size / eligibleDays) * 100);
}
