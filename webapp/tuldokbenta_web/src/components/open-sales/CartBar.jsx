// components/open-sales/CartBar.jsx
import { ShoppingCart } from "lucide-react";
import { formatCurrency } from "../../utils/format";
import { cartTotal, cartCount } from "../../utils/cart";

/**
 * Sticky bar that keeps the cart reachable from anywhere on the page.
 *
 * Previously the cart was the third column of a desktop grid, which on a phone
 * meant scrolling past the whole catalog to see what you'd just added.
 */
const CartBar = ({ cart, onOpen }) => {
  if (cart.length === 0) return null;

  const count = cartCount(cart);

  return (
    <div className="fixed bottom-0 inset-x-0 z-40 border-t border-gray-200 dark:border-gray-700 bg-white/95 dark:bg-gray-800/95 backdrop-blur-md shadow-[0_-6px_20px_rgba(0,0,0,0.08)] pb-[env(safe-area-inset-bottom)]">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 sm:py-3 flex items-center gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 flex items-center justify-center flex-shrink-0">
            <ShoppingCart size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 truncate tabular-nums">
              {count} {count === 1 ? "item" : "items"}
            </p>
            <p className="text-base sm:text-lg font-bold text-gray-900 dark:text-gray-100 leading-tight tabular-nums">
              {formatCurrency(cartTotal(cart))}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpen}
          className="ml-auto flex-shrink-0 px-5 sm:px-6 min-h-11 sm:min-h-12 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 active:scale-[0.98] text-white text-sm font-semibold shadow-xs transition"
        >
          View Cart
        </button>
      </div>
    </div>
  );
};

export default CartBar;
