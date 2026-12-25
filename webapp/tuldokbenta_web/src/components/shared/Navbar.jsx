// components/shared/Navbar.jsx
import { useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { LogOut, Menu, Moon, Sun } from "lucide-react";
import { apiRequest } from "../../api";
import { clearQueryCache } from "../../queryClient";
import { clearSession } from "../../utils/session";
import { useAuth } from "../../hooks/useAuth";
import { forgetShopList } from "../../hooks/useActiveShop";
import { useDarkMode } from "../../hooks/useDarkMode";
import NavDrawer from "./NavDrawer";
import NavMenu from "./NavMenu";
import PrinterConnectModal, { PrinterNavButton } from "./PrinterConnectModal";
import ShopPicker from "./ShopPicker";
import { navRowClass, visibleGroups } from "./navItems";

const DRAWER_ID = "primary-navigation";

const Navbar = () => {
  const navigate = useNavigate();
  const session = useAuth();
  const [darkMode, toggleDarkMode] = useDarkMode();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [printerOpen, setPrinterOpen] = useState(false);

  const user = session?.user ?? null;
  const groups = visibleGroups(user);

  const handleLogout = async () => {
    try {
      // Server-side this only writes the audit row; there is no token blacklist.
      // Failing it must not strand the user in a session they have asked to
      // leave, which is why everything that actually signs them out is in the
      // finally.
      await apiRequest("/auth/logout", { method: "POST" });
    } catch {
      // Nothing to tell the user: they are being signed out either way.
    } finally {
      clearSession();
      // The reload below used to be enough to wipe every list from memory. Now
      // that the query cache is persisted, sales data would outlive the session
      // in localStorage unless it is dropped explicitly.
      clearQueryCache();
      // clearSession drops the active shop; this drops the super admin's cached
      // list of shops to choose from. Neither is the next cashier's business.
      forgetShopList();
      navigate("/login", { replace: true });
    }
  };

  const ThemeIcon = darkMode ? Sun : Moon;

  // Rendered in the bar and again in the drawer footer, where it also carries a
  // label — there is room for one, and an unlabelled icon in a list of labelled
  // rows reads as an oversight.
  const sessionAction = (extraClasses = "") =>
    user ? (
      <button
        type="button"
        onClick={handleLogout}
        className={`flex items-center justify-center gap-2 px-3 min-h-10 sm:min-h-11 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 hover:bg-red-50 hover:text-red-700 hover:border-red-200 dark:hover:bg-red-500/15 dark:hover:text-red-400 dark:hover:border-red-500/30 active:scale-[0.98] text-gray-700 dark:text-gray-200 text-sm font-medium whitespace-nowrap flex-shrink-0 transition-colors ${extraClasses}`}
      >
        <LogOut size={16} aria-hidden="true" />
        Logout
      </button>
    ) : null;

  // Who is signed in, so a shared terminal never leaves the previous cashier's
  // session open without saying so. The username is the fallback because
  // full_name is optional on an account.
  const signedInAs = (extraClasses = "") =>
    user ? (
      <span
        className={`text-sm text-gray-600 dark:text-gray-300 truncate ${extraClasses}`}
      >
        {user.full_name || user.username}
      </span>
    ) : null;

  return (
    <>
      <nav className="sticky top-0 z-50 bg-white/90 dark:bg-gray-900/90 backdrop-blur-md border-b border-gray-200 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-3">
          {/* The mark links home; the shop name beside it does not, because for
              a multi-shop user it is a control and a link wrapping a select
              swallows the click. */}
          <div className="flex items-center gap-2 min-w-0 flex-shrink-0">
            <Link to="/" className="flex-shrink-0">
              <img
                src="/multipos-icon.svg"
                alt="MultiPOS home"
                className="h-8 w-8 rounded-md object-contain"
              />
            </Link>
            <ShopPicker />
          </div>

          <div className="flex items-center gap-1 min-w-0">
            <div className="hidden lg:flex items-center gap-0.5 xl:gap-1">
              {groups.map((group) =>
                // A group of one is a destination, not a menu — making Reporting
                // a dropdown would cost a click to reach a single page.
                group.items.length === 1 ? (
                  <NavLink
                    key={group.id}
                    to={group.items[0].to}
                    className={({ isActive }) =>
                      `px-2.5 xl:px-3 min-h-10 rounded-lg text-sm font-medium whitespace-nowrap flex-shrink-0 transition-colors flex items-center ${
                        isActive
                          ? "bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300 font-semibold"
                          : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-gray-800 dark:hover:text-gray-100"
                      }`
                    }
                  >
                    {group.label}
                  </NavLink>
                ) : (
                  <NavMenu key={group.id} group={group} />
                )
              )}
            </div>

            {user && (
              <PrinterNavButton
                open={printerOpen}
                onClick={() => setPrinterOpen(true)}
              />
            )}

            <div className="hidden lg:flex items-center gap-1.5 flex-shrink-0">
              <span
                aria-hidden="true"
                className="mx-1 h-6 w-px bg-gray-200 dark:bg-gray-700"
              />

              <button
                type="button"
                onClick={toggleDarkMode}
                aria-label={
                  darkMode ? "Switch to light mode" : "Switch to dark mode"
                }
                className="w-11 h-11 flex items-center justify-center rounded-md text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
              >
                <ThemeIcon size={18} aria-hidden="true" />
              </button>
              {signedInAs("hidden xl:inline max-w-28 px-1")}
              {sessionAction()}
            </div>

            <button
              type="button"
              className="lg:hidden -mr-2 w-11 h-11 flex items-center justify-center rounded-md text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation"
              aria-expanded={drawerOpen}
              aria-controls={DRAWER_ID}
            >
              <Menu size={22} aria-hidden="true" />
            </button>
          </div>
        </div>
      </nav>

      {/*
        Deliberately a sibling of <nav>, not a child.

        `backdrop-blur` sets a backdrop-filter, and any element with one becomes
        the containing block for its fixed-position descendants. Nested inside,
        the drawer's `fixed inset-0` resolved against the 56px-tall bar instead
        of the viewport: a stub panel with the links crushed out of it by
        `flex-1` and the page showing through underneath.
      */}
      {user && (
        <PrinterConnectModal
          open={printerOpen}
          onClose={() => setPrinterOpen(false)}
        />
      )}

      <NavDrawer
        id={DRAWER_ID}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        groups={groups}
        footer={
          <>
            {signedInAs("block px-3 pb-1")}
            <button
              type="button"
              onClick={toggleDarkMode}
              className={`${navRowClass(false)} w-full`}
            >
              <ThemeIcon size={18} aria-hidden="true" />
              {darkMode ? "Light mode" : "Dark mode"}
            </button>
            {sessionAction("w-full")}
          </>
        }
      />
    </>
  );
};

export default Navbar;
