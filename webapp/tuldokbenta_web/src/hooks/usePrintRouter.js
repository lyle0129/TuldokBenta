import { useCallback } from "react";
import { useBle } from "../context/BleContext";
import { buildEscPos, deriveCols } from "../utils/buildEscPos";
import { renderLogoRaster } from "../utils/escposLogo";
import { printInvoice } from "../utils/printInvoice";

/**
 * Single print entry point that routes receipts to a connected BLE thermal
 * printer, prompts to connect first when disconnected on a Web Bluetooth
 * browser, or falls back transparently to the HTML popup tab (`printInvoice`).
 *
 * Never throws or rejects: all errors are caught internally and fall back to
 * the popup path so the cashier can always hand the customer a receipt.
 *
 * @returns {{ printReceipt: (sale: Object, shop?: Object) => Promise<void> }}
 */
export function usePrintRouter() {
  const { bleState, isSupported, writeBytes, openPrintPrompt } = useBle();

  const printReceipt = useCallback(
    (sale, shop) => {
      const invokePopup = () => {
        try {
          printInvoice(sale, shop);
        } catch (err) {
          console.error("usePrintRouter: popup fallback failed", err);
        }
      };

      const printViaBle = () => {
        const sendWithLogo = (logoBytes) => {
          let bytes;
          try {
            bytes = logoBytes
              ? buildEscPos(sale, shop, { logoBytes })
              : buildEscPos(sale, shop);
          } catch (err) {
            console.warn(
              "usePrintRouter: ESC/POS build failed, falling back to popup",
              err,
            );
            invokePopup();
            return Promise.resolve();
          }

          try {
            return Promise.resolve(writeBytes(bytes)).catch((err) => {
              console.warn(
                "usePrintRouter: BLE write failed, falling back to popup",
                err,
              );
              invokePopup();
            });
          } catch (err) {
            console.warn(
              "usePrintRouter: BLE write threw synchronously, falling back to popup",
              err,
            );
            invokePopup();
            return Promise.resolve();
          }
        };

        const logoSrc = shop?.logo_data_url || shop?.logo_url || "";
        if (!logoSrc) {
          return sendWithLogo(null);
        }

        const cols = deriveCols(shop?.receipt_paper_width_mm);
        return Promise.resolve()
          .then(() => renderLogoRaster(logoSrc, cols))
          .catch(() => null)
          .then((logoBytes) => sendWithLogo(logoBytes));
      };

      if (bleState === "connected") {
        return printViaBle();
      }

      if (isSupported && typeof openPrintPrompt === "function") {
        openPrintPrompt({
          sale,
          shop,
          printViaBle,
          printViaBrowser: invokePopup,
        });
        return Promise.resolve();
      }

      // When not connected and BLE prompting is unavailable, invoke the popup
      // synchronously inside the click handler so popup blockers allow window.open().
      invokePopup();
      return Promise.resolve();
    },
    [bleState, isSupported, writeBytes, openPrintPrompt],
  );

  return { printReceipt };
}
