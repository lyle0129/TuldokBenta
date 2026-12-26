import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useBleManager } from "../hooks/useBleManager";
import PrintConnectPromptModal from "../components/shared/PrintConnectPromptModal";

/**
 * Session-lifetime BLE printer context.
 *
 * Mounted once inside AppShell so a printer connected on one page (e.g. Open
 * Sales) stays connected when the cashier navigates to another (e.g. Closed
 * Sales or Offline Sales). Also hosts the shared connect-before-print prompt.
 */
// eslint-disable-next-line react-refresh/only-export-components
export const BleContext = createContext(null);

export const BleProvider = ({ children }) => {
  const ble = useBleManager();
  const [pendingPrint, setPendingPrint] = useState(null);

  const openPrintPrompt = useCallback((job) => {
    setPendingPrint(job);
  }, []);

  const closePrintPrompt = useCallback(() => {
    setPendingPrint(null);
  }, []);

  const value = useMemo(
    () => ({ ...ble, openPrintPrompt }),
    [ble, openPrintPrompt]
  );

  return (
    <BleContext.Provider value={value}>
      {children}
      <PrintConnectPromptModal
        pendingPrint={pendingPrint}
        onClose={closePrintPrompt}
      />
    </BleContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useBle = () => {
  const ctx = useContext(BleContext);
  if (!ctx) {
    throw new Error("useBle must be used inside BleProvider");
  }
  return ctx;
};
