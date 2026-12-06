import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  addMonths,
  addWeeks,
  addYears,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  endOfYear,
  format,
  isSameMonth,
  startOfMonth,
  startOfWeek,
  startOfYear,
  subMonths,
  subWeeks,
  subYears,
} from "date-fns";
import { vi } from "date-fns/locale";
import {
  Activity,
  Archive,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Flame,
  LayoutDashboard,
  Leaf,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Mail,
  Menu,
  MoreHorizontal,
  Plus,
  Settings,
  Sparkles,
  Target,
  TrendingUp,
  Undo2,
  UserRound,
  X,
} from "lucide-react";
import {
  Link,
  Navigate,
  NavLink,
  Outlet,
  Route,
  Routes,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, jsonBody, setCsrfToken } from "./api";
import type { AuthResponse, Habit, HabitLog, User } from "./types";
import { calculateStreaks, completionRate } from "./utils/streak";
import { dateKey, dayLabel, isCheckInAllowed, todayInTimezone, toCalendarDate } from "./utils/dates";

const WeeklyChart = lazy(() => import("./components/WeeklyChart"));

type AuthState = {
  user: User | null;
  csrfToken: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  setUser: (user: User) => void;
};

const AuthContext = createContext<AuthState | null>(null);

function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("AuthContext is missing");
  return context;
}

function App({ queryClient }: { queryClient: ReturnType<typeof useQueryClient> }) {
  const authQuery = useQuery({
    queryKey: ["auth"],
    queryFn: () => api<{ user: User | null; csrfToken: string | null }>("/auth/me"),
    retry: false,
  });
  const auth = authQuery.data;

  useEffect(() => {
    setCsrfToken(auth?.csrfToken || null);
  }, [auth?.csrfToken]);

  const login = async (email: string, password: string) => {
    const response = await api<AuthResponse>("/auth/login", {
      method: "POST",
      body: jsonBody({ email, password }),
    });
    await queryClient.cancelQueries();
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
    setCsrfToken(response.csrfToken);
    queryClient.setQueryData(["auth"], response);
  };

  const register = async (email: string, password: string) => {
    const response = await api<AuthResponse | { verificationRequired: boolean }>("/auth/register", {
      method: "POST",
      body: jsonBody({ email, password }),
    });
    if ("verificationRequired" in response) return true;
    await queryClient.cancelQueries();
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
    setCsrfToken(response.csrfToken);
    queryClient.setQueryData(["auth"], response);
    return false;
  };

  const logout = async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      setCsrfToken(null);
      await queryClient.cancelQueries();
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
      queryClient.setQueryData(["auth"], { user: null, csrfToken: null });
    }
  };

  const setUser = useCallback((user: User) => {
    queryClient.setQueryData(["auth"], (previous: { csrfToken: string | null } | undefined) => ({
      user,
      csrfToken: previous?.csrfToken || null,
    }));
  }, [queryClient]);

  const contextValue: AuthState = {
    user: auth?.user || null,
    csrfToken: auth?.csrfToken || null,
    loading: authQuery.isLoading,
    login,
    register,
    logout,
    setUser,
  };

  return (
    <AuthContext.Provider value={contextValue}>
      <Routes>
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route path="/forgot-password" element={<AuthPage mode="forgot" />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route element={<ProtectedLayout />}>
          <Route index element={<DashboardPage />} />
          <Route path="/tracking" element={<TrackingPage />} />
          <Route path="/habits" element={<HabitsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthContext.Provider>
  );
}

function ProtectedLayout() {
  const { user, loading } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <div className="app-shell">
      {mobileOpen && <button className="mobile-backdrop" aria-label="Đóng menu" onClick={() => setMobileOpen(false)} />}
      <aside className={`sidebar ${mobileOpen ? "sidebar-open" : ""}`}>
        <Link to="/" className="brand" onClick={() => setMobileOpen(false)}>
          <span className="brand-mark"><Leaf size={21} strokeWidth={2.5} /></span>
          <span>habit<span className="brand-period">.</span></span>
        </Link>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Điều hướng chính">
          <NavLink to="/" end onClick={() => setMobileOpen(false)}><LayoutDashboard size={18} /> Tổng quan</NavLink>
          <NavLink to="/tracking" onClick={() => setMobileOpen(false)}><CalendarDays size={18} /> Theo dõi</NavLink>
          <NavLink to="/habits" onClick={() => setMobileOpen(false)}><Target size={18} /> Thói quen</NavLink>
        </nav>
        <div className="sidebar-label sidebar-label-lower">CÁ NHÂN</div>
        <nav className="side-nav">
          <NavLink to="/settings" onClick={() => setMobileOpen(false)}><Settings size={18} /> Cài đặt</NavLink>
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-quote">
            <span className="quote-icon"><Sparkles size={16} /></span>
            <p>Mỗi ngày một chút, bạn sẽ đi rất xa.</p>
            <span className="quote-caption">— Hành trình của bạn</span>
          </div>
          <ProfileMenu />
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <button className="icon-button mobile-menu" aria-label="Mở menu" onClick={() => setMobileOpen(true)}><Menu size={21} /></button>
          <div className="breadcrumb"><span>Không gian của bạn</span><ChevronRight size={14} /><strong>Hôm nay</strong></div>
          <div className="topbar-right">
            <span className="date-chip"><CalendarDays size={15} /> {new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "numeric", month: "long" }).format(toCalendarDate(todayInTimezone(user.timezone)))}</span>
            <span className="avatar">{(user.displayName || user.email).slice(0, 1).toUpperCase()}</span>
          </div>
        </header>
        <div className="page-content"><Outlet /></div>
      </main>
    </div>
  );
}

function ProfileMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <div className="profile-wrap">
      {open && <button className="menu-dismiss" aria-label="Đóng menu tài khoản" onClick={() => setOpen(false)} />}
      {open && <div className="profile-popover">
        <Link to="/settings" onClick={() => setOpen(false)}><Settings size={16} /> Cài đặt tài khoản</Link>
        <button onClick={async () => { await logout(); navigate("/login"); }}><LogOut size={16} /> Đăng xuất</button>
      </div>}
      <button className="profile-button" onClick={() => setOpen((value) => !value)}>
        <span className="avatar avatar-small">{(user?.displayName || user?.email || "H").slice(0, 1).toUpperCase()}</span>
        <span className="profile-name"><strong>{user?.displayName || "Xin chào bạn"}</strong><small>{user?.email}</small></span>
        <MoreHorizontal size={18} className="profile-more" />
      </button>
    </div>
  );
}

function LoadingScreen() {
  return <div className="loading-screen"><span className="loader-brand"><Leaf size={22} /></span><LoaderCircle className="spin" size={20} /><span>Đang chuẩn bị không gian của bạn...</span></div>;
}

function PageHeading({ eyebrow, title, description, action }: {
  eyebrow?: string; title: string; description?: string; action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}

function useHabits(archived = false) {
  return useQuery({
    queryKey: ["habits", archived],
    queryFn: () => api<{ habits: Habit[] }>(`/habits?archived=${archived}`).then((result) => result.habits),
  });
}

function useLogs(from: string, to: string) {
  return useQuery({
    queryKey: ["logs", from, to],
    queryFn: () => api<{ logs: HabitLog[] }>(`/logs?from=${from}&to=${to}`).then((result) => result.logs),
  });
}

function useCheckIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ habitId, date, completed }: { habitId: string; date: string; completed: boolean }) =>
      completed
        ? api(`/habits/${habitId}/check-in?date=${date}`, { method: "DELETE" })
        : api(`/habits/${habitId}/check-in`, { method: "POST", body: jsonBody({ date }) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["logs"] });
    },
  });
}

function DashboardPage() {
  const { user } = useAuth();
  const today = todayInTimezone(user?.timezone || "Asia/Ho_Chi_Minh");
  const headingDate = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "numeric", month: "long" })
    .format(toCalendarDate(today));
  const { data: habits = [], isLoading: habitsLoading } = useHabits();
  const { data: logs = [], isLoading: logsLoading } = useLogs("1970-01-01", today);
  const checkIn = useCheckIn();
  const todayLogs = new Set(logs.filter((log) => log.completedDate === today).map((log) => log.habitId));
  const completed = habits.filter((habit) => todayLogs.has(habit.id)).length;
  const percentage = habits.length ? Math.round((completed / habits.length) * 100) : 0;
  const allDates = useMemo(() => {
    const values = new Map<string, Set<string>>();
    for (const log of logs) {
      const current = values.get(log.habitId) || new Set<string>();
      current.add(log.completedDate);
      values.set(log.habitId, current);
    }
    return values;
  }, [logs]);
  const activeHabitIds = new Set(habits.map((habit) => habit.id));
  const chartData = Array.from({ length: 7 }, (_, index) => {
    const monday = startOfWeek(toCalendarDate(today), { weekStartsOn: 1 });
    const day = dateKey(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index, 12));
    const count = logs.filter((log) => log.completedDate === day && activeHabitIds.has(log.habitId)).length;
    return { day: dayLabel(day, { weekday: "short" }), value: habits.length ? Math.round((count / habits.length) * 100) : 0 };
  });
  const loading = habitsLoading || logsLoading;

  return (
    <>
      <PageHeading eyebrow={headingDate} title={`Chào ${user?.displayName || "bạn"} 👋`} description="Một ngày mới để tiến gần hơn đến phiên bản tốt nhất của bạn." action={<Link className="button button-primary" to="/habits"><Plus size={17} /> Tạo thói quen</Link>} />
      <section className="hero-card">
        <div className="hero-copy">
          <span className="hero-kicker"><Sparkles size={14} /> MỖI NGÀY ĐỀU LÀ MỘT KHỞI ĐẦU</span>
          <h2>{completed === habits.length && habits.length ? "Bạn đã hoàn thành tất cả!" : "Những điều nhỏ bé tạo nên"}<br />{completed === habits.length && habits.length ? "Tuyệt vời lắm ✨" : <em>phiên bản tốt nhất của bạn.</em>}</h2>
          <p>Tiến bộ không cần phải hoàn hảo. Chỉ cần bạn tiếp tục xuất hiện.</p>
          <Link to="/tracking" className="hero-link">Xem hành trình của bạn <ArrowRight size={16} /></Link>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="sun-orbit orbit-one" /><div className="sun-orbit orbit-two" />
          <div className="sun"><Sparkles size={29} /></div>
          <div className="art-leaf leaf-one">✦</div><div className="art-leaf leaf-two">✦</div><div className="art-leaf leaf-three">✧</div>
        </div>
        <span className="hero-number">01<span> / 07</span></span>
      </section>
      <section className="stats-grid">
        <StatCard label="Thói quen đang theo đuổi" value={loading ? "—" : habits.length} note="Mỗi hành trình bắt đầu từ một bước" icon={<Target size={19} />} tone="green" />
        <StatCard label="Đã hoàn thành hôm nay" value={loading ? "—" : `${completed}/${habits.length}`} note={habits.length ? `${Math.max(habits.length - completed, 0)} thói quen đang chờ bạn` : "Hãy bắt đầu với một thói quen"} icon={<CheckCircle2 size={19} />} tone="blue" />
        <StatCard label="Tiến độ hôm nay" value={loading ? "—" : `${percentage}%`} note="Bạn đang làm rất tốt, cứ tiếp tục nhé" icon={<TrendingUp size={19} />} tone="orange" />
        <StatCard label="Chuỗi tốt nhất" value={loading ? "—" : `${Math.max(0, ...habits.map((habit) => calculateStreaks([...(allDates.get(habit.id) || [])], today).best))} ngày`} note="Từng ngày một, từng bước một" icon={<Flame size={19} />} tone="pink" />
      </section>
      <div className="dashboard-grid">
        <section className="panel today-panel">
          <div className="panel-heading"><div><h2>Thói quen hôm nay</h2><p>{new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "long" }).format(toCalendarDate(today))} · {completed} trên {habits.length} hoàn thành</p></div><Link to="/tracking" className="text-link">Xem lịch <ArrowRight size={15} /></Link></div>
          {loading ? <div className="empty-loading"><LoaderCircle className="spin" size={19} /> Đang tải thói quen...</div> : habits.length === 0 ? <EmptyState icon={<Leaf />} title="Bắt đầu hành trình của bạn" detail="Tạo thói quen đầu tiên và dành thời gian cho điều quan trọng." action={<Link to="/habits" className="button button-primary"><Plus size={16} /> Tạo thói quen</Link>} /> : (
            <div className="today-list">{habits.slice(0, 6).map((habit) => {
              const done = todayLogs.has(habit.id);
              const streak = calculateStreaks([...(allDates.get(habit.id) || [])], today).current;
              return <div className="today-row" key={habit.id}>
                <span className="habit-emoji" style={{ backgroundColor: `${habit.color}18` }}>{habit.icon || "🌱"}</span>
                <div className="today-habit"><strong>{habit.name}</strong><span>{habit.description || (streak ? `${streak} ngày liên tiếp` : "Sẵn sàng cho hôm nay")}</span></div>
                {streak > 0 && <span className="streak-mini"><Flame size={13} /> {streak}</span>}
                <button className={`check-button ${done ? "checked" : ""}`} aria-label={`${done ? "Bỏ đánh dấu" : "Hoàn thành"} ${habit.name}`} disabled={checkIn.isPending} onClick={() => checkIn.mutate({ habitId: habit.id, date: today, completed: done })}>{done ? <Check size={17} /> : <Circle size={19} />}</button>
              </div>;
            })}</div>
          )}
          {habits.length > 6 && <Link className="panel-footer-link" to="/tracking">Xem thêm {habits.length - 6} thói quen <ArrowRight size={14} /></Link>}
        </section>
        <section className="panel chart-panel">
          <div className="panel-heading"><div><h2>Nhịp điệu tuần này</h2><p>Tỷ lệ hoàn thành theo ngày</p></div><span className="chart-period">7 ngày</span></div>
          {habits.length === 0 ? <div className="chart-empty"><Activity size={26} /><span>Biểu đồ sẽ xuất hiện khi bạn bắt đầu</span></div> : (
            <Suspense fallback={<div className="chart-loading">Đang tải biểu đồ...</div>}><WeeklyChart data={chartData} /></Suspense>
          )}
          <div className="chart-legend"><span className="legend-dot" /> Tiến độ hoàn thành <span className="legend-note">Mục tiêu: mỗi ngày một chút</span></div>
        </section>
      </div>
      <section className="bottom-note"><span className="note-icon"><Sparkles size={17} /></span><span><strong>Nhắc nhẹ cho hôm nay</strong><small>Thói quen không phải để hoàn hảo — mà để bạn quay lại, hết lần này đến lần khác.</small></span><span className="note-flower">✳</span></section>
    </>
  );
}

function StatCard({ label, value, note, icon, tone }: { label: string; value: ReactNode; note: string; icon: ReactNode; tone: string }) {
  return <div className="stat-card"><div className="stat-top"><span>{label}</span><span className={`stat-icon ${tone}`}>{icon}</span></div><strong className="stat-value">{value}</strong><small>{note}</small></div>;
}

function EmptyState({ icon, title, detail, action }: { icon: ReactNode; title: string; detail: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon">{icon}</span><h3>{title}</h3><p>{detail}</p>{action}</div>;
}

function TrackingPage() {
  const { user } = useAuth();
  const today = todayInTimezone(user?.timezone || "Asia/Ho_Chi_Minh");
  const [view, setView] = useState<"week" | "month" | "year">("week");
  const [period, setPeriod] = useState(() => toCalendarDate(today));
  const [showArchived, setShowArchived] = useState(false);
  const { data: activeHabits = [], isLoading: activeLoading } = useHabits();
  const { data: archivedHabits = [] } = useHabits(true);
  const habits = showArchived ? [...activeHabits, ...archivedHabits] : activeHabits;
  const selectedStart = view === "week"
    ? startOfWeek(period, { weekStartsOn: 1 })
    : view === "month"
      ? startOfWeek(startOfMonth(period), { weekStartsOn: 1 })
      : startOfYear(period);
  const selectedEnd = view === "week"
    ? endOfWeek(period, { weekStartsOn: 1 })
    : view === "month"
      ? endOfWeek(endOfMonth(period), { weekStartsOn: 1 })
      : endOfYear(period);
  const from = dateKey(selectedStart);
  const to = dateKey(selectedEnd);
  const { data: logs = [], isLoading: logsLoading } = useLogs(from, to);
  const checkIn = useCheckIn();
  const logSet = useMemo(() => new Set(logs.map((log) => `${log.habitId}:${log.completedDate}`)), [logs]);
  const [focusDate, setFocusDate] = useState(today);

  const movePeriod = (direction: -1 | 1) => {
    setPeriod((current) => view === "week"
      ? direction < 0 ? subWeeks(current, 1) : addWeeks(current, 1)
      : view === "month"
        ? direction < 0 ? subMonths(current, 1) : addMonths(current, 1)
        : direction < 0 ? subYears(current, 1) : addYears(current, 1));
  };
  const title = view === "week"
    ? `${format(selectedStart, "d MMM", { locale: vi })} – ${format(selectedEnd, "d MMM, yyyy", { locale: vi })}`
    : view === "month"
      ? format(period, "MMMM yyyy", { locale: vi })
      : format(period, "yyyy");
  const trackingDates = view === "week"
    ? eachDayOfInterval({ start: selectedStart, end: selectedEnd }).map(dateKey)
    : [];
  const monthDates = view === "month"
    ? eachDayOfInterval({ start: selectedStart, end: selectedEnd }).map(dateKey)
    : [];
  const monthActualStart = dateKey(startOfMonth(period));
  const monthActualEnd = dateKey(endOfMonth(period));
  const monthLogs = logs.filter((log) => log.completedDate >= monthActualStart && log.completedDate <= monthActualEnd);
  const rateStart = view === "week" ? from : view === "month" ? monthActualStart : dateKey(startOfYear(period));
  const rateEnd = view === "week" ? to : view === "month" ? monthActualEnd : dateKey(endOfYear(period));

  return (
    <>
      <PageHeading eyebrow="HÀNH TRÌNH CỦA BẠN" title="Theo dõi tiến độ" description="Mỗi dấu tích là một lời hứa bạn đã giữ với chính mình." action={<Link className="button button-primary" to="/habits"><Plus size={17} /> Thêm thói quen</Link>} />
      <section className="panel tracking-panel">
        <div className="tracking-toolbar">
          <div className="view-tabs" role="tablist" aria-label="Chế độ xem">
            {(["week", "month", "year"] as const).map((item) => <button key={item} role="tab" aria-selected={view === item} className={view === item ? "selected" : ""} onClick={() => setView(item)}>{item === "week" ? "Tuần" : item === "month" ? "Tháng" : "Năm"}</button>)}
          </div>
          <div className="period-control"><button className="icon-button" aria-label="Kỳ trước" onClick={() => movePeriod(-1)}><ChevronLeft size={18} /></button><strong>{title}</strong><button className="icon-button" aria-label="Kỳ tiếp theo" onClick={() => movePeriod(1)}><ChevronRight size={18} /></button></div>
          <label className="archive-toggle"><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} /> <Archive size={15} /> Hiện đã lưu trữ</label>
        </div>
        {activeLoading || logsLoading ? <div className="empty-loading"><LoaderCircle className="spin" size={19} /> Đang tải lịch...</div> : habits.length === 0 ? <EmptyState icon={<CalendarDays />} title="Lịch của bạn đang chờ" detail="Tạo thói quen đầu tiên để bắt đầu theo dõi tiến độ." action={<Link to="/habits" className="button button-primary"><Plus size={16} /> Tạo thói quen</Link>} /> : view === "week" ? (
          <div className="table-scroll"><table className="tracking-table"><thead><tr><th className="habit-col">THÓI QUEN</th>{trackingDates.map((date) => <th key={date} className={date === today ? "today-col" : ""}><span>{dayLabel(date, { weekday: "short" })}</span><strong>{format(toCalendarDate(date), "d")}</strong></th>)}</tr></thead><tbody>{habits.map((habit) => <tr key={habit.id}><td className="habit-name-cell"><span className="habit-emoji small" style={{ backgroundColor: `${habit.color}18` }}>{habit.icon || "🌱"}</span><span><strong>{habit.name}</strong><small>{habit.isActive ? "Đang thực hiện" : "Đã lưu trữ"}</small></span></td>{trackingDates.map((date) => {
            const done = logSet.has(`${habit.id}:${date}`);
            const allowed = isCheckInAllowed(date, today, habit.startDate, Boolean(habit.isActive));
            const beforeStart = date < habit.startDate;
            return <td key={date} className={date === today ? "today-col" : ""}><button className={`track-cell ${done ? "done" : ""} ${allowed && !done ? "can-check" : ""}`} aria-label={`${habit.name}, ${dayLabel(date)}, ${done ? "đã hoàn thành" : beforeStart ? "chưa bắt đầu" : "chưa hoàn thành"}`} disabled={!allowed || checkIn.isPending} onClick={() => checkIn.mutate({ habitId: habit.id, date, completed: done })}>{done ? <Check size={15} /> : beforeStart ? <span className="before-start">·</span> : <span />}</button></td>;
          })}</tr>)}</tbody></table></div>
        ) : view === "month" ? (
          <div className="month-tracking">
            <div className="month-summary"><span className="month-summary-icon"><CalendarDays size={18} /></span><span><strong>{format(period, "MMMM yyyy", { locale: vi })}</strong><small>{monthLogs.length} lần hoàn thành trong tháng này</small></span><div className="month-summary-end"><strong>{new Set(monthLogs.map((log) => log.completedDate)).size}</strong><small>ngày hoạt động</small></div></div>
            <div className="month-calendar"><div className="calendar-weekdays">{["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((day) => <span key={day}>{day}</span>)}</div><div className="calendar-grid">{monthDates.map((date) => {
              const dayLogs = logs.filter((log) => log.completedDate === date);
              const inMonth = isSameMonth(toCalendarDate(date), period);
              const eligibleCount = habits.filter((habit) => habit.isActive && date >= habit.startDate).length;
              const canMark = date >= monthActualStart && isCheckInAllowed(date, today, monthActualStart, true) && eligibleCount > 0;
              return <button key={date} className={`calendar-day ${inMonth ? "" : "outside-month"} ${date === today ? "is-today" : ""} ${focusDate === date ? "is-focused" : ""}`} onClick={() => setFocusDate(date)}>
                <span className="calendar-day-number">{format(toCalendarDate(date), "d")}</span>
                {dayLogs.length > 0 && <span className="calendar-dots">{dayLogs.slice(0, 4).map((log) => <i key={log.habitId} style={{ backgroundColor: habits.find((habit) => habit.id === log.habitId)?.color || "#6d9c79" }} />)}</span>}
                {canMark && <span className="calendar-mark">{dayLogs.length}/{eligibleCount}</span>}
              </button>;
            })}</div></div>
            <div className="focus-day"><div className="focus-day-heading"><strong>{dayLabel(focusDate, { weekday: "long", day: "numeric", month: "long" })}</strong><span>{logs.filter((log) => log.completedDate === focusDate).length} hoàn thành</span></div>{habits.map((habit) => {
              const done = logSet.has(`${habit.id}:${focusDate}`);
              const allowed = isCheckInAllowed(focusDate, today, habit.startDate, Boolean(habit.isActive));
              return <div className="focus-habit" key={habit.id}><span className="habit-emoji mini" style={{ backgroundColor: `${habit.color}18` }}>{habit.icon || "🌱"}</span><span>{habit.name}</span><button className={`mini-check ${done ? "done" : ""}`} aria-label={`${habit.name}: ${done ? "bỏ đánh dấu" : "đánh dấu"}`} disabled={!allowed || checkIn.isPending} onClick={() => checkIn.mutate({ habitId: habit.id, date: focusDate, completed: done })}>{done ? <Check size={14} /> : <Circle size={16} />}</button></div>;
            })}</div>
          </div>
        ) : (
          <div className="year-overview"><div className="year-intro"><span className="year-intro-icon"><Sparkles size={17} /></span><span><strong>Một năm của những điều tốt đẹp</strong><small>Chọn tháng để khám phá lịch sử thói quen của bạn.</small></span></div><div className="year-month-grid">{Array.from({ length: 12 }, (_, monthIndex) => {
            const month = new Date(period.getFullYear(), monthIndex, 1, 12);
            const monthStart = dateKey(startOfMonth(month));
            const monthEnd = dateKey(endOfMonth(month));
            const visibleLogs = logs.filter((log) => log.completedDate >= monthStart && log.completedDate <= monthEnd);
            const eligible = habits.reduce((total, habit) => {
              const start = habit.startDate > monthStart ? habit.startDate : monthStart;
              const end = today < monthEnd ? today : monthEnd;
              if (!habit.isActive || start > end) return total;
              return total + Math.floor((new Date(`${end}T00:00:00Z`).getTime() - new Date(`${start}T00:00:00Z`).getTime()) / 86_400_000) + 1;
            }, 0);
            const progress = eligible ? Math.min(100, Math.round((visibleLogs.length / eligible) * 100)) : 0;
            return <button className={`year-month ${monthIndex === period.getMonth() ? "current-month" : ""}`} key={monthIndex} onClick={() => { setPeriod(month); setView("month"); }}>
              <span className="year-month-title">{format(month, "MMMM", { locale: vi })}{monthIndex === period.getMonth() && <i>HIỆN TẠI</i>}</span>
              <div className="year-mini-grid">{Array.from({ length: 14 }, (_, dayIndex) => <i key={dayIndex} className={dayIndex < Math.round(progress / 7.15) ? "filled" : ""} />)}</div>
              <span className="year-month-stats"><strong>{visibleLogs.length}</strong> lần hoàn thành <ChevronRight size={14} /></span>
            </button>;
          })}</div></div>
        )}
        {checkIn.isError && <p className="inline-error">{checkIn.error.message}</p>}
        <div className="tracking-legend"><span><i className="legend-swatch filled" /> Đã hoàn thành</span><span><i className="legend-swatch empty" /> Chưa hoàn thành</span><span><i className="legend-swatch disabled" /> Chưa bắt đầu / không thể đánh dấu</span></div>
      </section>
      {view === "week" && habits.length > 0 && <div className="tracking-tip"><span><Sparkles size={16} /></span><p><strong>Một ghi chú nhỏ</strong> Bạn có thể đánh dấu cho hôm qua nếu hôm nay mới có thời gian cập nhật.</p></div>}
      {habits.length > 0 && <section className="panel completion-panel"><div className="panel-heading"><div><h2>Tỷ lệ hoàn thành</h2><p>Theo từng thói quen trong kỳ đang xem</p></div><span className="chart-period">{view === "week" ? "Tuần" : view === "month" ? "Tháng" : "Năm"}</span></div><div className="completion-list">{habits.map((habit) => {
        const dates = logs.filter((log) => log.habitId === habit.id).map((log) => log.completedDate);
        const rate = completionRate(dates, habit.startDate, rateStart, rateEnd, today);
        return <div className="completion-row" key={habit.id}><span className="habit-emoji mini" style={{ backgroundColor: `${habit.color}18` }}>{habit.icon || "🌱"}</span><strong>{habit.name}</strong><div className="completion-track"><i style={{ width: `${rate ?? 0}%`, backgroundColor: habit.color }} /></div><span className="completion-value">{rate === null ? "N/A" : `${rate}%`}</span></div>;
      })}</div></section>}
    </>
  );
}

function HabitsPage() {
  const queryClient = useQueryClient();
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Habit | null | "new">(null);
  const { data: activeHabits = [], isLoading } = useHabits();
  const { data: archivedHabits = [] } = useHabits(true);
  const habits = showArchived ? archivedHabits : activeHabits;

  const toggleArchive = useMutation({
    mutationFn: ({ habit, isActive }: { habit: Habit; isActive: boolean }) =>
      api(`/habits/${habit.id}`, { method: "PATCH", body: jsonBody({ isActive }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["habits"] }),
  });
  const removeHabit = useMutation({
    mutationFn: (id: string) => api(`/habits/${id}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["habits"] }),
  });

  return (
    <>
      <PageHeading eyebrow="XÂY DỰNG NHỊP ĐIỆU RIÊNG" title="Thói quen của bạn" description="Tạo không gian cho những điều bạn muốn dành thời gian mỗi ngày." action={<button className="button button-primary" onClick={() => setEditing("new")}><Plus size={17} /> Thêm thói quen</button>} />
      <div className="habits-toolbar"><div className="view-tabs"><button className={!showArchived ? "selected" : ""} onClick={() => setShowArchived(false)}>Đang thực hiện <span className="tab-count">{activeHabits.length}</span></button><button className={showArchived ? "selected" : ""} onClick={() => setShowArchived(true)}>Đã lưu trữ <span className="tab-count">{archivedHabits.length}</span></button></div><span className="habit-count-note">{habits.length} thói quen</span></div>
      {isLoading ? <div className="empty-loading"><LoaderCircle className="spin" size={19} /> Đang tải thói quen...</div> : habits.length === 0 ? <section className="panel"><EmptyState icon={showArchived ? <Archive /> : <Leaf />} title={showArchived ? "Chưa có thói quen lưu trữ" : "Bắt đầu từ một điều nhỏ"} detail={showArchived ? "Những thói quen bạn lưu trữ sẽ xuất hiện tại đây." : "Chọn một điều bạn muốn làm thường xuyên hơn. Phần còn lại, cứ để từng ngày dẫn lối."} action={!showArchived ? <button className="button button-primary" onClick={() => setEditing("new")}><Plus size={16} /> Tạo thói quen đầu tiên</button> : undefined} /></section> : (
        <div className="habit-cards">{habits.map((habit, index) => <article className="habit-manage-card" key={habit.id} style={{ animationDelay: `${index * 40}ms` }}>
          <div className="manage-card-top"><span className="habit-emoji large" style={{ backgroundColor: `${habit.color}18` }}>{habit.icon || "🌱"}</span><button className="icon-button card-menu" aria-label={`Sửa ${habit.name}`} onClick={() => setEditing(habit)}><MoreHorizontal size={19} /></button></div>
          <h2>{habit.name}</h2><p>{habit.description || "Mỗi bước nhỏ là một phần trong hành trình của bạn."}</p>
          <div className="manage-card-meta"><span><CalendarDays size={14} /> Bắt đầu {new Intl.DateTimeFormat("vi-VN", { day: "numeric", month: "short", year: "numeric" }).format(toCalendarDate(habit.startDate))}</span><span className="color-indicator" style={{ backgroundColor: habit.color }} /></div>
          <div className="manage-card-actions">
            <button className="button button-light button-small" onClick={() => setEditing(habit)}><Settings size={14} /> Chỉnh sửa</button>
            <button className="icon-button" title={showArchived ? "Khôi phục" : "Lưu trữ"} aria-label={showArchived ? "Khôi phục thói quen" : "Lưu trữ thói quen"} disabled={toggleArchive.isPending} onClick={() => toggleArchive.mutate({ habit, isActive: showArchived })}>{showArchived ? <Undo2 size={17} /> : <Archive size={17} />}</button>
            <button className="icon-button danger-hover" title="Xóa vĩnh viễn" aria-label={`Xóa ${habit.name}`} disabled={removeHabit.isPending} onClick={() => { if (window.confirm(`Xóa vĩnh viễn “${habit.name}” và toàn bộ lịch sử?`)) removeHabit.mutate(habit.id); }}><X size={17} /></button>
          </div>
        </article>)}</div>
      )}
      {(toggleArchive.isError || removeHabit.isError) && <p className="inline-error">{toggleArchive.error?.message || removeHabit.error?.message}</p>}
      {editing !== null && <HabitFormModal habit={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function HabitFormModal({ habit, onClose }: { habit: Habit | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(habit?.name || "");
  const [description, setDescription] = useState(habit?.description || "");
  const [icon, setIcon] = useState(habit?.icon || "🌱");
  const [color, setColor] = useState(habit?.color || "#6D9C79");
  const { user } = useAuth();
  const startDate = habit?.startDate || todayInTimezone(user?.timezone || "Asia/Ho_Chi_Minh");
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      await api(habit ? `/habits/${habit.id}` : "/habits", {
        method: habit ? "PATCH" : "POST",
        body: jsonBody({ name, description, icon, color, ...(!habit ? { startDate } : {}) }),
      });
      await queryClient.invalidateQueries({ queryKey: ["habits"] });
      onClose();
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="habit-modal-title">
        <div className="modal-heading"><div><span className="eyebrow">{habit ? "CHĂM CHÚT HÀNH TRÌNH" : "BẮT ĐẦU ĐIỀU MỚI"}</span><h2 id="habit-modal-title">{habit ? "Chỉnh sửa thói quen" : "Thói quen mới"}</h2></div><button className="icon-button" onClick={onClose} aria-label="Đóng"><X size={19} /></button></div>
        <form className="form-stack" onSubmit={save}>
          <label className="field-label">Tên thói quen <input autoFocus maxLength={100} required value={name} onChange={(event) => setName(event.target.value)} placeholder="Ví dụ: Đọc sách 20 phút" /></label>
          <label className="field-label">Mô tả <textarea maxLength={2000} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Thêm một chút động lực cho chính mình..." /></label>
          <div className="form-row"><label className="field-label">Biểu tượng <input maxLength={8} value={icon} onChange={(event) => setIcon(event.target.value)} placeholder="🌱" /></label><label className="field-label">Màu sắc <span className="color-picker"><input type="color" value={color} onChange={(event) => setColor(event.target.value)} /><span>{color}</span></span></label></div>
          {error && <p className="form-error">{error}</p>}
          <div className="modal-actions"><button type="button" className="button button-light" onClick={onClose}>Hủy</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}{habit ? "Lưu thay đổi" : "Tạo thói quen"}</button></div>
        </form>
      </div>
    </div>
  );
}

function SettingsPage() {
  const { user, setUser } = useAuth();
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState(user?.displayName || "");
  const [timezone, setTimezone] = useState(user?.timezone || "Asia/Ho_Chi_Minh");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setMessage("");
    setError("");
    setSaving(true);
    try {
      const result = await api<{ user: User }>("/profile", {
        method: "PUT",
        body: jsonBody({ displayName, timezone }),
      });
      setUser(result.user);
      setDisplayName(result.user.displayName || "");
      setTimezone(result.user.timezone);
      setMessage("Thông tin của bạn đã được lưu.");
      queryClient.invalidateQueries({ queryKey: ["logs"] });
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageHeading eyebrow="KHÔNG GIAN RIÊNG" title="Cài đặt" description="Điều chỉnh thông tin để hành trình này thật sự là của bạn." />
      <div className="settings-layout">
        <nav className="settings-nav"><a className="active" href="#profile"><UserRound size={17} /> Hồ sơ cá nhân</a><a href="#preferences"><Settings size={17} /> Tùy chọn</a><a href="#security"><LockKeyhole size={17} /> Tài khoản & bảo mật</a></nav>
        <div className="settings-main">
          <form className="panel settings-card" onSubmit={save}>
            <div className="settings-section-head"><div className="settings-icon"><UserRound size={18} /></div><div><h2>Hồ sơ cá nhân</h2><p>Chỉ bạn mới có thể xem những thông tin này.</p></div></div>
            <div className="settings-avatar-row"><span className="avatar avatar-large">{(displayName || user?.email || "H").slice(0, 1).toUpperCase()}</span><div><strong>Ảnh đại diện</strong><small>Chữ cái đầu tên của bạn sẽ được hiển thị.</small></div></div>
            <div className="settings-fields"><label className="field-label">Tên hiển thị <input maxLength={100} value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Bạn muốn được gọi là gì?" /></label><label className="field-label">Địa chỉ email <input value={user?.email || ""} readOnly /><small>Email được dùng để đăng nhập và không thể thay đổi tại đây.</small></label><label className="field-label">Múi giờ <select value={timezone} onChange={(event) => setTimezone(event.target.value)}><option value="Asia/Ho_Chi_Minh">Việt Nam (Asia/Ho_Chi_Minh)</option><option value="Asia/Bangkok">Bangkok (Asia/Bangkok)</option><option value="Asia/Singapore">Singapore (Asia/Singapore)</option><option value="Asia/Tokyo">Tokyo (Asia/Tokyo)</option><option value="Europe/London">London (Europe/London)</option><option value="America/New_York">New York (America/New_York)</option><option value="America/Los_Angeles">Los Angeles (America/Los_Angeles)</option></select><small>Ngày check-in được tính theo múi giờ bạn chọn.</small></label></div>
            {message && <p className="form-success"><CheckCircle2 size={16} />{message}</p>}{error && <p className="form-error">{error}</p>}
            <div className="settings-actions"><button className="button button-primary" disabled={saving}>{saving ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} Lưu thay đổi</button></div>
          </form>
          <section className="panel security-card" id="security"><div className="settings-section-head"><div className="settings-icon blue"><LockKeyhole size={18} /></div><div><h2>Tài khoản & bảo mật</h2><p>Thông tin bảo mật tài khoản của bạn.</p></div></div><div className="security-line"><span><Mail size={17} /> Email đăng nhập</span><strong>{user?.email}</strong><span className="verified-tag"><Check size={12} /> Đã xác nhận</span></div><div className="security-note"><LockKeyhole size={15} /><span>Mật khẩu được mã hóa an toàn. Bạn có thể đặt lại mật khẩu tại màn hình đăng nhập.</span><Link to="/forgot-password">Đặt lại</Link></div></section>
        </div>
      </div>
      <div className="settings-footer"><span>habit. — Một ngày, một thói quen.</span><span>Được tạo nên để bạn tiến xa hơn 🌿</span></div>
    </>
  );
}

function AuthPage({ mode }: { mode: "login" | "register" | "forgot" }) {
  const { login, register, user, loading } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [submitting, setSubmitting] = useState(false);
  if (!loading && user && mode !== "forgot") return <Navigate to="/" replace />;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setSuccess("");
    setSubmitting(true);
    try {
      if (mode === "forgot") {
        const result = await api<{ message: string }>("/auth/forgot-password", { method: "POST", body: jsonBody({ email }) });
        setSuccess(result.message);
      } else if (mode === "register") {
        const verificationRequired = await register(email, password);
        if (verificationRequired) setSuccess("Tài khoản đã được tạo. Hãy mở liên kết xác nhận được gửi đến email của bạn.");
        else navigate("/");
      } else {
        await login(email, password);
        navigate("/");
      }
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setSubmitting(false);
    }
  };
  const isLogin = mode === "login";
  const isRegister = mode === "register";
  return (
    <div className="auth-page">
      <div className="auth-decoration"><div className="auth-brand"><span className="brand-mark"><Leaf size={21} /></span><span>habit<span className="brand-period">.</span></span></div><div className="auth-art"><span className="auth-star star-a">✦</span><span className="auth-star star-b">✧</span><div className="auth-sun"><Leaf size={42} /></div><div className="auth-hill hill-back" /><div className="auth-hill hill-front" /></div><div className="auth-quote"><span>“</span><h2>Không cần vội.<br />Chỉ cần <em>không dừng lại.</em></h2><p>Những thay đổi lớn nhất bắt đầu từ những thói quen nhỏ nhất.</p></div><div className="auth-deco-footer"><span>✳</span> NUÔI DƯỠNG NHỮNG ĐIỀU TỐT ĐẸP</div></div>
      <div className="auth-main"><div className="auth-card">
        <Link to="/" className="auth-mobile-brand"><span className="brand-mark"><Leaf size={21} /></span> habit<span className="brand-period">.</span></Link>
        <div className="auth-icon">{mode === "forgot" ? <LockKeyhole size={21} /> : mode === "register" ? <Sparkles size={21} /> : <Leaf size={21} />}</div>
        <div className="eyebrow">{mode === "forgot" ? "KHÔI PHỤC TÀI KHOẢN" : isRegister ? "BẮT ĐẦU HÀNH TRÌNH" : "CHÀO MỪNG TRỞ LẠI"}</div>
        <h1>{mode === "forgot" ? "Quên mật khẩu?" : isRegister ? "Tạo tài khoản mới" : "Thật vui khi gặp lại."}</h1>
        <p className="auth-subtitle">{mode === "forgot" ? "Nhập email và chúng mình sẽ gửi hướng dẫn đặt lại mật khẩu." : isRegister ? "Một hành trình tốt đẹp bắt đầu từ đây." : "Đăng nhập để tiếp tục hành trình của bạn."}</p>
        <form className="auth-form" onSubmit={submit}>
          <label className="field-label">Email<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="ten@email.com" /></label>
          {mode !== "forgot" && <label className="field-label">Mật khẩu<input type="password" autoComplete={isRegister ? "new-password" : "current-password"} required minLength={isRegister ? 10 : 1} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={isRegister ? "Ít nhất 10 ký tự, có chữ và số" : "Nhập mật khẩu của bạn"} />{isRegister && <small>Ít nhất 10 ký tự, bao gồm chữ cái và chữ số.</small>}</label>}
          {isLogin && <div className="forgot-link"><Link to="/forgot-password">Quên mật khẩu?</Link></div>}
          {error && <p className="form-error">{error}</p>}{success && <p className="form-success"><CheckCircle2 size={16} />{success}</p>}
          <button className="button button-primary auth-submit" disabled={submitting}>{submitting ? <LoaderCircle className="spin" size={17} /> : <>{mode === "forgot" ? "Gửi hướng dẫn" : isRegister ? "Tạo tài khoản" : "Đăng nhập"} <ArrowRight size={16} /></>}</button>
        </form>
        {mode !== "forgot" ? <p className="auth-switch">{isLogin ? "Chưa có tài khoản?" : "Đã có tài khoản?"} <Link to={isLogin ? "/register" : "/login"}>{isLogin ? "Tạo tài khoản" : "Đăng nhập"}</Link></p> : <p className="auth-switch"><Link to="/login"><ArrowLeft size={14} /> Quay lại đăng nhập</Link></p>}
        <div className="auth-privacy"><LockKeyhole size={13} /> Thông tin của bạn luôn được bảo vệ riêng tư.</div>
      </div><span className="auth-bottom-caption">MỖI NGÀY MỘT CHÚT, BẠN SẼ ĐI RẤT XA.</span></div>
    </div>
  );
}

function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token") || "";
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      await api("/auth/reset-password", { method: "POST", body: jsonBody({ token, password }) });
      setDone(true);
      window.setTimeout(() => navigate("/login"), 1800);
    } catch (requestError) {
      setError((requestError as Error).message);
    } finally {
      setSubmitting(false);
    }
  };
  return <AuthFrame><div className="auth-icon"><LockKeyhole size={21} /></div><div className="eyebrow">BẢO MẬT TÀI KHOẢN</div><h1>Đặt lại mật khẩu</h1><p className="auth-subtitle">Chọn một mật khẩu mới để tiếp tục hành trình.</p>{done ? <p className="form-success"><CheckCircle2 size={16} />Đổi mật khẩu thành công. Đang chuyển đến đăng nhập...</p> : <form className="auth-form" onSubmit={submit}><label className="field-label">Mật khẩu mới<input type="password" autoComplete="new-password" required minLength={10} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Ít nhất 10 ký tự, có chữ và số" /></label>{error && <p className="form-error">{error}</p>}<button className="button button-primary auth-submit" disabled={submitting || !token}>{submitting ? <LoaderCircle className="spin" size={17} /> : <>Lưu mật khẩu mới <ArrowRight size={16} /></>}</button></form>}</AuthFrame>;
}

function VerifyEmailPage() {
  const [params] = useSearchParams();
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [status, setStatus] = useState("Đang xác nhận email của bạn...");
  const [error, setError] = useState("");
  useEffect(() => {
    const token = params.get("token");
    if (!token) {
      setError("Liên kết xác nhận không hợp lệ.");
      return;
    }
    api<AuthResponse>("/auth/verify", { method: "POST", body: jsonBody({ token }) })
      .then((response) => {
        setCsrfToken(response.csrfToken);
        setUser(response.user);
        setStatus("Email đã được xác nhận. Đang mở không gian của bạn...");
        window.setTimeout(() => navigate("/"), 1200);
      })
      .catch((requestError: Error) => setError(requestError.message));
  }, [params, navigate, setUser]);
  return <AuthFrame><div className="auth-icon"><Mail size={21} /></div><div className="eyebrow">XÁC NHẬN EMAIL</div><h1>{error ? "Chưa thể xác nhận" : "Chỉ còn một bước nhỏ."}</h1><p className={error ? "form-error" : "auth-subtitle"}>{error || status}</p>{error && <Link className="button button-primary auth-submit" to="/login">Quay lại đăng nhập <ArrowRight size={16} /></Link>}</AuthFrame>;
}

function AuthFrame({ children }: { children: ReactNode }) {
  return <div className="auth-page"><div className="auth-decoration"><div className="auth-brand"><span className="brand-mark"><Leaf size={21} /></span><span>habit<span className="brand-period">.</span></span></div><div className="auth-art"><span className="auth-star star-a">✦</span><span className="auth-star star-b">✧</span><div className="auth-sun"><Leaf size={42} /></div><div className="auth-hill hill-back" /><div className="auth-hill hill-front" /></div><div className="auth-quote"><span>“</span><h2>Không cần vội.<br />Chỉ cần <em>không dừng lại.</em></h2><p>Những thay đổi lớn nhất bắt đầu từ những thói quen nhỏ nhất.</p></div></div><div className="auth-main"><div className="auth-card"><Link to="/" className="auth-mobile-brand"><span className="brand-mark"><Leaf size={21} /></span> habit<span className="brand-period">.</span></Link>{children}</div><span className="auth-bottom-caption">MỖI NGÀY MỘT CHÚT, BẠN SẼ ĐI RẤT XA.</span></div></div>;
}

export default App;
