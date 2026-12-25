// components/shared/ActionFeedbackModal.jsx
import { useEffect, useRef } from "react";
import { CheckCircle2, XCircle } from "lucide-react";

/**
 * Centered tactile confirmation modal for action outcomes.
 *
 * - Success uses `role="status"` (never `role="dialog"`) so it coexists cleanly
 *   with form/confirm dialog assertions, and auto-dismisses via FeedbackContext.
 * - Error uses `role="alertdialog"` and stays open until explicitly dismissed.
 */
const ActionFeedbackModal = ({ feedback, onClose }) => {
  const buttonRef = useRef(null);
  const open = Boolean(feedback);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open && feedback?.type === "error") {
      buttonRef.current?.focus();
    }
  }, [open, feedback?.type]);

  if (!feedback) return null;

  const isSuccess = feedback.type === "success";
  const title = feedback.title || (isSuccess ? "Success" : "Action Failed");

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/40 dark:bg-black/60 backdrop-blur-sm flex items-center justify-center px-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        role={isSuccess ? "status" : "alertdialog"}
        aria-live={isSuccess ? "polite" : "assertive"}
        aria-modal={isSuccess ? undefined : "true"}
        aria-labelledby="action-feedback-title"
        aria-describedby={feedback.message ? "action-feedback-message" : undefined}
        className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl p-6 w-full max-w-sm text-center border border-gray-200 dark:border-gray-700 transition-all"
      >
        <div className="flex flex-col items-center space-y-3">
          <div
            className={`w-11 h-11 flex items-center justify-center rounded-full ${
              isSuccess
                ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                : "bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400"
            }`}
          >
            {isSuccess ? (
              <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
            ) : (
              <XCircle className="w-6 h-6" aria-hidden="true" />
            )}
          </div>

          <h2
            id="action-feedback-title"
            className="text-base font-semibold tracking-tight text-gray-900 dark:text-gray-100"
          >
            {title}
          </h2>

          {feedback.message && (
            <p
              id="action-feedback-message"
              className="text-sm text-gray-600 dark:text-gray-300 break-words"
            >
              {feedback.message}
            </p>
          )}

          <button
            ref={buttonRef}
            type="button"
            onClick={onClose}
            className={`mt-2 min-h-10 min-w-24 px-5 rounded-lg text-sm font-semibold text-white shadow-xs transition-colors ${
              isSuccess
                ? "bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600"
                : "bg-red-600 hover:bg-red-700"
            }`}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
};

export default ActionFeedbackModal;
