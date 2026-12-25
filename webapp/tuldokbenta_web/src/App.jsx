import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  Outlet,
} from "react-router-dom";
import Navbar from "./components/shared/Navbar";
import LowStockNotifier from "./components/shared/LowStockNotifier";
import Inventory from "./pages/Inventory";
import Services from "./pages/Services";
import PaymentMethods from "./pages/PaymentMethods";
import Expenses from "./pages/Expenses";
import ShopSettings from "./pages/ShopSettings";
import OpenSales from "./pages/OpenSales";
import ClosedSales from "./pages/ClosedSales";
import DailyOverview from "./pages/DailyOverview";
import Reporting from "./pages/Reporting";
import FinancialReport from "./pages/FinancialReport";
import Trash from "./pages/Trash";
import ShopAudit from "./pages/ShopAudit";
import TeamWorkers from "./pages/TeamWorkers";
import Payroll from "./pages/Payroll";
import Schedules from "./pages/Schedules";
import Attendance from "./pages/Attendance";
import TimeClock from "./pages/TimeClock";
import MySchedule from "./pages/MySchedule";
import MyAttendance from "./pages/MyAttendance";
import MyPayslips from "./pages/MyPayslips";
import Login from "./pages/Login";
import ChangePassword from "./pages/ChangePassword";
import SelectShop from "./pages/SelectShop";
import AdminShops from "./pages/AdminShops";
import AdminUsers from "./pages/AdminUsers";
import AdminAudit from "./pages/AdminAudit";
import RequireRole from "./components/shared/RequireRole";
import { accessForPath } from "./components/shared/navItems";
import Footer from "./components/shared/Footer";
import OpenSalesOffline from "./pages/OpenSalesOffline";
import { BleProvider } from "./context/BleContext";
import { FeedbackProvider } from "./context/FeedbackContext";
import { useOfflineCatalogSync } from "./hooks/useOfflineCatalogSync";

/**
 * The nav shell every signed-in page renders inside.
 *
 * A layout route rather than a Navbar mounted above <Routes>, because /login and
 * /change-password must render without it: a signed-out user has no navigation
 * to show, and a forced password change should not offer links away from itself.
 *
 * BleProvider lives here so a paired thermal printer stays connected while the
 * cashier moves between Open Sales, Closed Sales, and Offline Sales.
 */
const AppShell = () => {
  useOfflineCatalogSync();
  return (
    <BleProvider>
      <Navbar />
      <LowStockNotifier />
      <main className="px-3 sm:px-6 md:px-8 py-3 sm:py-6">
        <Outlet />
      </main>
    </BleProvider>
  );
};

/**
 * One guarded page.
 *
 * The permitted roles and optional capability permission come from
 * `accessForPath` rather than being written out here, so nav items and route
 * guards never disagree.
 */
const guarded = (path, element) => {
  const { roles, permission } = accessForPath(path);
  return (
    <Route
      key={path}
      path={path}
      element={
        <RequireRole roles={roles} permission={permission}>
          {element}
        </RequireRole>
      }
    />
  );
};

function App() {
  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 transition-colors duration-200">
      <FeedbackProvider>
        <Router>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/change-password" element={<ChangePassword />} />
            {/* Outside the shell for the same reason as the two above: it is
                where a user with no shop lands, and every link in the nav leads
                to a page that would send them straight back. */}
            <Route path="/select-shop" element={<SelectShop />} />

            <Route element={<AppShell />}>
              <Route path="/" element={<Navigate to="/open-sales" replace />} />
              {guarded("/open-sales", <OpenSales />)}
              {guarded("/open-sales-offline", <OpenSalesOffline />)}
              {guarded("/closed-sales", <ClosedSales />)}
              {guarded("/daily-overview", <DailyOverview />)}
              {guarded("/time-clock", <TimeClock />)}
              {guarded("/inventory", <Inventory />)}
              {guarded("/services", <Services />)}
              {guarded("/payment-methods", <PaymentMethods />)}
              {guarded("/expenses", <Expenses />)}
              {guarded("/shop-settings", <ShopSettings />)}
              {guarded("/team", <TeamWorkers />)}
              {guarded("/schedules", <Schedules />)}
              {guarded("/attendance", <Attendance />)}
              {guarded("/payroll", <Payroll />)}
              {guarded("/my-schedule", <MySchedule />)}
              {guarded("/my-attendance", <MyAttendance />)}
              {guarded("/my-payslips", <MyPayslips />)}
              {guarded("/trash", <Trash />)}
              {guarded("/audit", <ShopAudit />)}
              {guarded("/reporting", <Reporting />)}
              {guarded("/financial-report", <FinancialReport />)}

              {/* The console. Guarded by the same rolesForPath lookup as every
                  route above — the Admin group in navItems.js is what makes
                  these super-admin-only, on both the nav and the router. */}
              {guarded("/admin/shops", <AdminShops />)}
              {guarded("/admin/users", <AdminUsers />)}
              {guarded("/admin/audit", <AdminAudit />)}
            </Route>
          </Routes>
        </Router>
        <Footer />
      </FeedbackProvider>
    </div>
  );
}

export default App;
