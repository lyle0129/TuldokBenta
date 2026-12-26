// components/shared/ShopPicker.jsx
import { Store } from "lucide-react";
import { Select } from "../ui";
import { useActiveShop, setShop } from "../../hooks/useActiveShop";
import { isCartDirty } from "../../utils/cartDirty";

const SWITCH_WARNING =
  "There is a sale in progress. Switching shops will discard it. Continue?";

/**
 * Which shop the till is ringing into, and — when there is a choice — the
 * control for changing it.
 *
 * Replaces the hardcoded "Spincredible" wordmark that used to sit in the navbar
 * and again in the drawer header. That string was the only thing on screen
 * naming a shop, and with more than one shop it would have been a lie on every
 * page but one.
 *
 * With exactly one available shop this renders plain text, never a control
 * (requirement 5.3): a dropdown holding a single option invites a click that
 * does nothing, and most staff have exactly one shop.
 *
 * @param {{ variant?: "bar" | "drawer" }} props
 */
const ShopPicker = ({ variant = "bar" }) => {
  const { shopId, shop, shops } = useActiveShop();

  // Signed out, or on a page reached before a shop is resolved. The navbar does
  // not render for signed-out users, so this is mostly the /select-shop moment.
  if (shops.length === 0) return null;

  const label = shop?.name ?? "No shop selected";

  const handleChange = (event) => {
    const next = Number(event.target.value);
    if (next === shopId) return;

    // The cart lives in page state that this component cannot see; cartDirty.js
    // is how it finds out. Cancelling must leave the select showing the shop
    // still in force, which it does because `value` is driven by shopId and
    // nothing was written.
    if (isCartDirty() && !window.confirm(SWITCH_WARNING)) return;

    setShop(next);
  };

  if (shops.length === 1) {
    return (
      <span
        className={
          variant === "drawer"
            ? "font-semibold text-gray-900 dark:text-gray-100 tracking-tight truncate"
            : "hidden sm:block font-semibold text-sm text-gray-900 dark:text-gray-100 tracking-tight truncate max-w-40 xl:max-w-48"
        }
      >
        {label}
      </span>
    );
  }

  return (
    <label className="flex items-center gap-1.5 min-w-0">
      <Store
        size={15}
        aria-hidden="true"
        className="flex-shrink-0 text-gray-500 dark:text-gray-400"
      />
      {/* Visually hidden rather than absent: the select is the only control in
          the bar with no visible text of its own explaining what it changes. */}
      <span className="sr-only">Active shop</span>
      <Select
        tone="subtle"
        size={variant === "drawer" ? "sm" : "xs"}
        wrapperClassName={variant === "drawer" ? "w-full" : "w-full max-w-36 sm:max-w-44"}
        className="font-semibold"
        value={shopId ?? ""}
        onChange={handleChange}
      >
        {shopId === null && (
          <option value="" disabled>
            Choose a shop…
          </option>
        )}
        {shops.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </Select>
    </label>
  );
};

export default ShopPicker;
