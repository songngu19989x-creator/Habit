export type User = {
  id: string;
  email: string;
  displayName: string | null;
  timezone: string;
};

export type Habit = {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  color: string;
  startDate: string;
  isActive: number;
  createdAt: string;
};

export type HabitLog = {
  habitId: string;
  completedDate: string;
};

export type AuthResponse = {
  user: User;
  csrfToken: string;
};

export type ApiError = Error & { code?: string };
