// components/shared/navItems.js
import {
  Banknote,
  BarChart3,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  FileSpreadsheet,
  Package,
  Receipt,
  ScrollText,
  ShoppingCart,
  Store,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
  WifiOff,
  Wrench,
} from "lucide-react";
import { PERMISSIONS, hasPermission } from "../../utils/permissions";

/** The three roles, matching the CHECK on `users.role` and the token's claim. */
export const ROLES = {
  WORKER: "worker",
  MANAGER: "manager",
  SUPER_ADMIN: "super_admin",
};

const ALL = [ROLES.WORKER, ROLES.MANAGER, ROLES.SUPER_ADMIN];
const MANAGERS = [ROLES.MANAGER, ROLES.SUPER_ADMIN];
const SUPER = [ROLES.SUPER_ADMIN];

/**
 * Every destination in the navbar, in one place, with who may reach it.
 *
 * The seven links used to be written out twice — once for the desktop row and
 * once for the mobile menu — so adding Offline Sales meant remembering to edit
 * both, and the two lists had already started to drift in styling.
 *
 * Grouping is what keeps the bar uniform: three slots on desktop no matter how
 * many pages exist. A group holding a single item renders as a plain link
 * rather than a dropdown, so Reporting stays one click away.
 *
 * `roles` used to be an `adminOnly` boolean that mirrored, by hand, the routes
 * wrapped in ProtectedRoute over in App.jsx — two lists that could disagree
 * about what was protected. App.jsx now derives its guards from `rolesForPath`
 * below, so this array is the only list. The roles themselves come from the
 * permission matrix in docs/specs/multipos/00-overview.md.
 */
export const NAV_GROUPS = [
  {
    id: "sales",
    label: "Sales",
    roles: ALL,
    items: [
      { to: "/open-sales", label: "Open Sales", icon: ShoppingCart },
      { to: "/open-sales-offline", label: "Offline Sales", icon: WifiOff },
      { to: "/closed-sales", label: "Closed Sales", icon: CheckCircle2 },
      {
        to: "/daily-overview",
        label: "Daily Overview",
        icon: ClipboardCheck,
        roles: ALL,
      },
    ],
  },
  {
    id: "my-work",
    label: "My Work",
    roles: ALL,
    items: [
      { to: "/time-clock", label: "Time Clock", icon: Clock, requiresTimeClock: true },
      { to: "/my-schedule", label: "My Schedule", icon: Calendar },
      { to: "/my-attendance", label: "My Attendance", icon: Clock },
      { to: "/my-payslips", label: "My Payslips", icon: FileSpreadsheet },
    ],
  },
  {
    id: "manage",
    label: "Manage",
    roles: MANAGERS,
    items: [
      { to: "/inventory", label: "Inventory", icon: Package },
      { to: "/services", label: "Services", icon: Wrench },
      { to: "/payment-methods", label: "Payment Methods", icon: CreditCard },
      {
        to: "/expenses",
        label: "Expenses",
        icon: Wallet,
        roles: MANAGERS,
        permission: PERMISSIONS.EXPENSES_MANAGE,
      },
      // A manager's own shop only. The super admin edits any shop's receipt from
      // the console instead, which is why this is manager-and-up rather than
      // super-admin-only: it is the one receipt surface a manager can reach
      // without one.
      { to: "/shop-settings", label: "Receipt Settings", icon: Receipt },
      {
        to: "/team",
        label: "Workers & Team",
        icon: Users,
        roles: MANAGERS,
        permission: PERMISSIONS.WORKERS_MANAGE,
      },
      {
        to: "/trash",
        label: "Recently Deleted",
        icon: Trash2,
        permission: PERMISSIONS.TRASH_VIEW,
      },
      {
        to: "/audit",
        label: "Audit Log",
        icon: ScrollText,
        roles: MANAGERS,
        permission: PERMISSIONS.AUDIT_VIEW,
      },
    ],
  },
  {
    id: "workforce",
    label: "Workforce",
    roles: MANAGERS,
    items: [
      { to: "/schedules", label: "Duty Schedule", icon: CalendarDays },
      { to: "/attendance", label: "Attendance", icon: ClipboardList },
      { to: "/payroll", label: "Payroll & Profiles", icon: Banknote },
    ],
  },
  {
    // Hidden from workers as a convenience, NOT as a control. This page derives
    // every figure in the browser from GET /api/closed-sales and
    // GET /api/open-sales, both of which are worker-accessible by design — so a
    // worker with a valid token can fetch the same rows and compute the same
    // totals whether or not the link is on screen. Do not describe this entry as
    // protecting anything. See the permission matrix in
    // docs/specs/multipos/00-overview.md.
    id: "report",
    label: "Reporting",
    roles: MANAGERS,
    items: [
      { to: "/reporting", label: "Reporting", icon: BarChart3 },
      {
        to: "/financial-report",
        label: "Financial P&L",
        icon: TrendingUp,
        roles: MANAGERS,
        permission: PERMISSIONS.REPORTS_PNL,
      },
    ],
  },
  {
    // The console. Unlike Reporting above, this group's roles ARE a control:
    // every route below sits on /api/admin, which mounts requireAuth and
    // requireRole("super_admin") at the router level, so a manager following a
    // bookmark here is refused by the server as well as by RequireRole.
    //
    // These screens act across shops and deliberately send no X-Shop-Id —
    // api.js exempts /admin/* from the header entirely.
    id: "admin",
    label: "Admin",
    roles: SUPER,
    items: [
      { to: "/admin/shops", label: "Shops", icon: Store },
      { to: "/admin/users", label: "Users", icon: Users },
      { to: "/admin/audit", label: "Audit Log", icon: ScrollText },
    ],
  },
];

const toUserLike = (userOrRole) => {
  if (!userOrRole) return null;
  if (typeof userOrRole === "string") return { role: userOrRole };
  return userOrRole;
};

/**
 * Whether a user (or role string) may access a nav item or route descriptor.
 *
 * Checks both `item.roles` (if provided) and `item.permission` (if provided).
 */
export const canAccessItem = (userOrRole, item) => {
  const user = toUserLike(userOrRole);
  if (!user || !user.role || !item) return false;
  if (Array.isArray(item.roles) && !item.roles.includes(user.role)) return false;
  if (item.permission && !hasPermission(user, item.permission)) return false;
  if (
    item.requiresTimeClock &&
    user.role === ROLES.WORKER &&
    user.can_use_time_clock === false
  ) {
    return false;
  }
  return true;
};

/**
 * The groups and items a given user (or role string) may see.
 * Filters individual items by `canAccessItem` and drops empty groups.
 */
export const visibleGroups = (userOrRole) => {
  const user = toUserLike(userOrRole);
  if (!user || !user.role) return [];

  return NAV_GROUPS.filter((group) => group.roles.includes(user.role))
    .map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        canAccessItem(user, { ...item, roles: item.roles ?? group.roles })
      ),
    }))
    .filter((group) => group.items.length > 0);
};

/**
 * Returns `{ roles, permission }` required to reach `path` for App.jsx's route guards.
 *
 * Returns `{ roles: [], permission: null }` for an unknown path so routes fail closed.
 */
export const accessForPath = (path) => {
  for (const group of NAV_GROUPS) {
    const item = group.items.find((entry) => entry.to === path);
    if (item) {
      return {
        roles: item.roles ?? group.roles,
        permission: item.permission ?? null,
      };
    }
  }
  return { roles: [], permission: null };
};

/**
 * The roles permitted to reach a path, for App.jsx's route guards and tests.
 *
 * Returns `[]` for a path no group owns, which denies everyone rather than
 * admitting everyone — a route added to App.jsx and forgotten here fails closed
 * and is noticed immediately.
 */
export const rolesForPath = (path) => accessForPath(path).roles;

/** Icon-and-label row, shared by the desktop dropdowns and the mobile drawer. */
export const navRowClass = (isActive) =>
  `flex items-center gap-3 px-3 min-h-11 rounded-lg text-sm font-medium transition-colors ${
    isActive
      ? "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300 font-semibold"
      : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
  }`;
