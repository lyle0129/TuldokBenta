// context/FeedbackContext.jsx
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ActionFeedbackModal from "../components/shared/ActionFeedbackModal";

export const SUCCESS_AUTO_DISMISS_MS = 2000;

const NOOP = () => {};
const DEFAULT_CONTEXT = {
  showSuccess: NOOP,
  showError: NOOP,
  clearFeedback: NOOP,
};

const FeedbackContext = createContext(DEFAULT_CONTEXT);

export const FeedbackProvider = ({ children }) => {
  const [feedback, setFeedback] = useState(null);
  const timerRef = useRef(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearFeedback = useCallback(() => {
    clearTimer();
    setFeedback(null);
  }, [clearTimer]);

  const showSuccess = useCallback(
    (message, title = "Success") => {
      clearTimer();
      setFeedback({ type: "success", title, message });
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setFeedback(null);
      }, SUCCESS_AUTO_DISMISS_MS);
    },
    [clearTimer]
  );

  const showError = useCallback(
    (message, title = "Action Failed") => {
      clearTimer();
      setFeedback({ type: "error", title, message });
    },
    [clearTimer]
  );

  useEffect(() => clearTimer, [clearTimer]);

  const value = useMemo(
    () => ({ showSuccess, showError, clearFeedback }),
    [showSuccess, showError, clearFeedback]
  );

  return (
    <FeedbackContext.Provider value={value}>
      {children}
      <ActionFeedbackModal feedback={feedback} onClose={clearFeedback} />
    </FeedbackContext.Provider>
  );
};

export const useFeedback = () => useContext(FeedbackContext) ?? DEFAULT_CONTEXT;
