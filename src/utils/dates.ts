import { addDays, format, startOfWeek } from "date-fns";

export function todayInTimezone(timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function toCalendarDate(value: string): Date {
  return new Date(`${value}T12:00:00`);
}

export function dateKey(value: Date): string {
  return format(value, "yyyy-MM-dd");
}

export function shiftCalendarDate(value: string, amount: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function weekDates(value: string): string[] {
  const monday = startOfWeek(toCalendarDate(value), { weekStartsOn: 1 });
  return Array.from({ length: 7 }, (_, index) => dateKey(addDays(monday, index)));
}

export function isCheckInAllowed(date: string, today: string, startDate: string, active: boolean) {
  return active && date >= startDate && date >= shiftCalendarDate(today, -1) && date <= today;
}

export function dayLabel(date: string, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("vi-VN", options || { weekday: "short", day: "numeric" })
    .format(toCalendarDate(date));
}
