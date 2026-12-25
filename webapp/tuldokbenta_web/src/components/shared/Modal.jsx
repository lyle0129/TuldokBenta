// components/shared/Modal.jsx
import { useEffect, useRef } from "react";
import { lockBodyScroll } from "../../utils/bodyScrollLock";

/**
 * The one overlay every dialog in the app renders inside.
 *
 * The same `fixed inset-0 … backdrop-blur-sm` recipe used to be copy-pasted
 * into eleven components, none of which handled Escape, backdrop clicks, body
 * scroll lock, or `role="dialog"`. Centralising it means a phone-sized fix
 * lands everywhere at once.
 */

const ACCENTS = {
  blue: "border-blue-600",
  green: "border-green-600",
  yellow: "border-yellow-500",
  purple: "border-purple-500",
  red: "border-red-600",
  gray: "border-gray-400",
};

const SIZES = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-md",
  lg: "sm:max-w-lg",
  xl: "sm:max-w-2xl",
  // Wide enough to stand a form and a receipt preview side by side. Below `sm:`
  // it is the same full-width sheet as everything else, and the two columns
  // stack.
  "2xl": "sm:max-w-4xl",
};

const Modal = ({
  open,
  onClose,
  title,
  accent = "blue",
  size = "md",
  // "sheet" fills the screen on a phone and only becomes a centred dialog from
  // `sm:` up — the app is used mostly on mobile, where a centred card with a
  // scrolling body wastes most of the viewport.
  variant = "center",
  closeOnBackdrop = true,
  children,
  footer,
}) => {
  const panelRef = useRef(null);

  // Escape closes.
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  // The page behind stops scrolling while a dialog is up.
  //
  // Kept apart from the Escape listener, and deliberately depending on `open`
  // alone: most callers pass an inline arrow as `onClose`, so a shared effect
  // tears down and re-runs on every render of the parent, releasing and
  // retaking the lock each time.
  useEffect(() => {
    if (!open) return;
    return lockBodyScroll();
  }, [open]);

  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const isSheet = variant === "sheet";

  return (
    <div
      className={`fixed inset-0 bg-black/40 dark:bg-black/65 backdrop-blur-sm z-50 flex ${
        isSheet ? "items-end sm:items-center sm:px-4" : "items-center px-4"
      } justify-center`}
      onMouseDown={(e) => {
        // Only a click that starts on the backdrop closes — dragging a text
        // selection out of the panel shouldn't dismiss the dialog.
        if (closeOnBackdrop && e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        tabIndex={-1}
        className={`bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-2xl w-full ${SIZES[size] ?? SIZES.md} flex flex-col outline-none overflow-hidden ${
          isSheet
            ? "max-h-[92dvh] sm:max-h-[85vh] rounded-t-2xl sm:rounded-2xl"
            : "max-h-[90vh] rounded-2xl"
        }`}
      >
        {isSheet && (
          <div className="sm:hidden flex justify-center pt-2 pb-0.5 flex-shrink-0">
            <span
              className="w-9 h-1 rounded-full bg-gray-300 dark:bg-gray-600"
              aria-hidden="true"
            />
          </div>
        )}

        {title && (
          <div className="flex items-start justify-between gap-3 px-4 sm:px-6 pt-3 sm:pt-5 pb-3 border-b border-gray-200 dark:border-gray-700 flex-shrink-0">
            <h2 className="text-base sm:text-lg font-semibold tracking-tight text-gray-900 dark:text-gray-100">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-1.5 -mt-1 w-9 h-9 flex items-center justify-center rounded-lg text-xl leading-none text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:text-gray-200 dark:hover:bg-gray-700 transition-colors"
            >
              &times;
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 text-gray-900 dark:text-gray-100">{children}</div>

        {footer && (
          <div className="border-t border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-900/60 px-4 sm:px-6 py-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] sm:pb-3.5 flex-shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export default Modal;
