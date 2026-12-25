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
        className={`bg-white dark:bg-gray-900 rounded-2xl shadow-2xl p-6 sm:p-7 w-full max-w-sm text-center border border-gray-200 dark:border-gray-700 border-t-4 transition-all ${
          isSuccess ? "border-t-green-600" : "border-t-red-600"
        }`}
      >
        <div className="flex flex-col items-center space-y-3">
          <div
            className={`w-12 h-12 flex items-center justify-center rounded-full shadow-inner ${
              isSuccess
                ? "bg-green-100 dark:bg-green-900/70 text-green-600 dark:text-green-300"
                : "bg-red-100 dark:bg-red-900/70 text-red-600 dark:text-red-300"
            }`}
          >
            {isSuccess ? (
              <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
            ) : (
              <XCircle className="w-7 h-7" aria-hidden="true" />
            )}
          </div>

          <h2
            id="action-feedback-title"
            className={`text-lg font-semibold ${
              isSuccess
                ? "text-green-700 dark:text-green-400"
                : "text-red-700 dark:text-red-400"
            }`}
          >
            {title}
          </h2>

          {feedback.message && (
            <p
              id="action-feedback-message"
              className="text-sm text-gray-700 dark:text-gray-200 break-words"
            >
              {feedback.message}
            </p>
          )}

          <button
            ref={buttonRef}
            type="button"
            onClick={onClose}
            className={`mt-2 min-h-10 min-w-24 px-5 rounded-md text-sm font-medium text-white transition-colors ${
              isSuccess
                ? "bg-green-600 hover:bg-green-700"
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
