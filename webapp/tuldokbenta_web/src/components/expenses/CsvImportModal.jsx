// components/expenses/CsvImportModal.jsx
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import Modal from "../shared/Modal";
import { formatCurrency } from "../../utils/format";
import {
  applyExistingHashes,
  parseExpenseCsv,
  reclassifyImportRow,
  summarizeImportRows,
} from "../../utils/expenseCsvParser";
import {
  alertClass,
  cancelButtonClass,
  inputClass,
  noticeClass,
  submitButtonClass,
} from "../shared/fieldStyles";

const MAPPING_FIELDS = [
  { key: "expense_date", label: "Date of Expense *" },
  { key: "category_name", label: "Type of Expense *" },
  { key: "amount", label: "Amount *" },
  { key: "recorded_at", label: "Timestamp (optional)" },
  { key: "notes", label: "Notes (optional)" },
];

const readFileAsText = (file) => {
  if (typeof file?.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read CSV file"));
    reader.readAsText(file);
  });
};

/**
 * Two-step RFC-4180 CSV importer modal:
 * 1. Upload/paste CSV -> parse, detect date/reversal anomalies, check duplicates.
 * 2. Fix inline / uncheck rows -> commit selected rows in atomic batches.
 */
const CsvImportModal = ({
  open,
  existingCategories = [],
  onCheckHashes,
  onImport,
  onClose,
}) => {
  const fileInputRef = useRef(null);
  const EMPTY_MAPPING = {
    recorded_at: null,
    expense_date: null,
    category_name: null,
    amount: null,
    notes: null,
  };
  const mappingRef = useRef(EMPTY_MAPPING);
  const parseRunRef = useRef(0);

  const [fileName, setFileName] = useState("");
  const [rawCsvInput, setRawCsvInput] = useState("");
  const [loadedCsvText, setLoadedCsvText] = useState("");
  const [headers, setHeaders] = useState([]);
  const [mapping, setMapping] = useState(EMPTY_MAPPING);
  const [showMapping, setShowMapping] = useState(false);
  const [rows, setRows] = useState([]);
  const [parseErrors, setParseErrors] = useState([]);

  const [isParsing, setIsParsing] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [checkWarning, setCheckWarning] = useState(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(null);
  const [errorMessage, setErrorMessage] = useState(null);
  const [importResult, setImportResult] = useState(null);

  const resetState = () => {
    parseRunRef.current += 1;
    mappingRef.current = EMPTY_MAPPING;
    setFileName("");
    setRawCsvInput("");
    setLoadedCsvText("");
    setHeaders([]);
    setMapping(EMPTY_MAPPING);
    setShowMapping(false);
    setRows([]);
    setParseErrors([]);
    setIsParsing(false);
    setIsChecking(false);
    setCheckWarning(null);
    setIsImporting(false);
    setImportProgress(null);
    setErrorMessage(null);
    setImportResult(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  useEffect(() => {
    if (!open) {
      resetState();
    }
  }, [open]);

  const existingCategorySet = useMemo(
    () =>
      new Set(
        existingCategories
          .map((c) => String(c?.name ?? "").trim().toLowerCase())
          .filter(Boolean)
      ),
    [existingCategories]
  );

  const summary = useMemo(
    () => summarizeImportRows(rows, existingCategories),
    [rows, existingCategories]
  );

  const runParseAndCheck = async (csvText, mappingOverride = null) => {
    const runId = ++parseRunRef.current;
    setErrorMessage(null);
    setCheckWarning(null);
    setImportResult(null);
    setIsParsing(true);

    try {
      const parsed = await parseExpenseCsv(csvText, {
        mapping: mappingOverride,
      });
      if (runId !== parseRunRef.current) return;

      setLoadedCsvText(csvText);
      setHeaders(parsed.headers);
      mappingRef.current = parsed.mapping;
      setMapping(parsed.mapping);
      setParseErrors(parsed.parseErrors);

      let nextRows = parsed.rows;
      setRows(nextRows);

      const hashes = nextRows.map((r) => r.import_hash).filter(Boolean);
      if (hashes.length > 0 && typeof onCheckHashes === "function") {
        setIsChecking(true);
        try {
          const existingHashes = await onCheckHashes(hashes);
          if (runId !== parseRunRef.current) return;
          nextRows = applyExistingHashes(nextRows, existingHashes);
          setRows(nextRows);
        } catch (err) {
          if (runId !== parseRunRef.current) return;
          setCheckWarning(
            err?.message
              ? `Could not check duplicates: ${err.message}`
              : "Could not check duplicates against existing expenses."
          );
        } finally {
          if (runId === parseRunRef.current) {
            setIsChecking(false);
          }
        }
      }
    } catch (err) {
      if (runId !== parseRunRef.current) return;
      setErrorMessage(err?.message || "Failed to parse CSV");
    } finally {
      if (runId === parseRunRef.current) {
        setIsParsing(false);
      }
    }
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    try {
      const text = await readFileAsText(file);
      setRawCsvInput(text);
      await runParseAndCheck(text);
    } catch (err) {
      setErrorMessage(err?.message || "Could not read selected file");
    }
  };

  const handlePasteParse = async () => {
    if (!rawCsvInput.trim()) {
      setErrorMessage("Paste CSV content or upload a .csv file first.");
      return;
    }
    setFileName("");
    await runParseAndCheck(rawCsvInput);
  };

  const handleMappingChange = async (field, value) => {
    const nextOverride = {
      ...mappingRef.current,
      [field]: value === "" ? null : Number(value),
    };
    mappingRef.current = nextOverride;
    setMapping(nextOverride);
    await runParseAndCheck(loadedCsvText, nextOverride);
  };

  const updateRowAt = (rowNumber, patch) => {
    setRows((prev) =>
      prev.map((row) =>
        row.rowNumber === rowNumber
          ? {
              ...reclassifyImportRow(row, patch),
              amountInput: Object.hasOwn(patch, "amount")
                ? String(patch.amount)
                : undefined,
            }
          : row
      )
    );
  };

  const handleFixDate = (row) => {
    if (!row.dateAnomaly?.suggestedDate) return;
    updateRowAt(row.rowNumber, { expense_date: row.dateAnomaly.suggestedDate });
  };

  const selectableRows = useMemo(
    () => rows.filter((r) => !r.hasError),
    [rows]
  );
  const allSelectableChecked =
    selectableRows.length > 0 && selectableRows.every((r) => r.checked);

  const handleToggleAll = (checked) => {
    setRows((prev) =>
      prev.map((row) => (row.hasError ? row : { ...row, checked }))
    );
  };

  const handleCommitImport = async () => {
    const selected = rows.filter((r) => r.checked && !r.hasError);
    if (selected.length === 0) return;

    setErrorMessage(null);
    setIsImporting(true);
    setImportProgress(null);

    const payloadRows = selected.map((row) => ({
      expense_date: row.expense_date,
      recorded_at: row.recorded_at,
      category_name: row.category_name,
      amount: row.amount,
      notes: row.notes,
      is_adjustment: row.is_adjustment,
      import_hash: row.import_hash,
    }));

    try {
      const result = await onImport(payloadRows, {
        onProgress: (progress) => setImportProgress(progress),
      });
      setImportResult(result);
    } catch (err) {
      setErrorMessage(err?.message || "Failed to import selected rows");
    } finally {
      setIsImporting(false);
    }
  };

  const hasLoadedRows = headers.length > 0;

  return (
    <Modal
      open={open}
      onClose={isImporting ? undefined : onClose}
      closeOnBackdrop={!isImporting}
      title="Import Expenses from CSV"
      accent="blue"
      size="2xl"
      variant="sheet"
      footer={
        importResult ? (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
            >
              Done
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {isImporting && importProgress
                ? `Importing batch ${importProgress.completedBatches} of ${importProgress.totalBatches}…`
                : hasLoadedRows
                  ? `${summary.readyCount} selected · Net ${formatCurrency(summary.netTotal)}`
                  : "Upload or paste a CSV export to preview rows"}
            </span>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={isImporting}
                className={cancelButtonClass}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCommitImport}
                disabled={
                  !hasLoadedRows ||
                  summary.readyCount === 0 ||
                  isParsing ||
                  isChecking ||
                  isImporting
                }
                className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
              >
                {isImporting
                  ? "Importing…"
                  : `Import Selected Rows (${summary.readyCount})`}
              </button>
            </div>
          </div>
        )
      }
    >
      {importResult ? (
        <div className="py-6 space-y-4">
          <div className="flex items-start gap-3 p-4 rounded-xl border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-950/60">
            <CheckCircle2
              size={24}
              className="text-green-600 dark:text-green-400 flex-shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h3 className="text-base font-semibold text-green-900 dark:text-green-100">
                Imported {importResult.importedCount}{" "}
                {importResult.importedCount === 1 ? "expense" : "expenses"}
              </h3>
              <p className="text-sm text-green-800 dark:text-green-200">
                Net imported total:{" "}
                <span className="font-semibold">
                  {formatCurrency(importResult.totalAmount)}
                </span>
              </p>
              {Array.isArray(importResult.categoriesCreated) &&
                importResult.categoriesCreated.length > 0 && (
                  <p className="text-sm text-green-800 dark:text-green-200">
                    New categories created:{" "}
                    <span className="font-medium">
                      {importResult.categoriesCreated
                        .map((c) => c.name)
                        .join(", ")}
                    </span>
                  </p>
                )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {errorMessage && (
            <div role="alert" className={alertClass}>
              {errorMessage}
            </div>
          )}

          {checkWarning && (
            <div role="status" className={noticeClass}>
              {checkWarning}
            </div>
          )}

          {/* Step 1A: File Upload & Paste Input */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50">
            <div className="space-y-2">
              <label
                htmlFor="csv-file-upload"
                className="block text-sm font-medium text-gray-700 dark:text-gray-200"
              >
                Upload CSV File
              </label>
              <label
                htmlFor="csv-file-upload"
                className="flex items-center justify-center gap-2 px-4 py-2.5 min-h-11 rounded-md border border-dashed border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-sm font-medium text-gray-700 dark:text-gray-200 cursor-pointer transition"
              >
                <Upload size={16} aria-hidden="true" />
                <span>{fileName || "Choose .csv file…"}</span>
              </label>
              <input
                ref={fileInputRef}
                id="csv-file-upload"
                type="file"
                accept=".csv,text/csv"
                aria-label="Upload CSV file"
                onChange={handleFileChange}
                className="sr-only"
              />
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Supports RFC-4180 multi-line quoted notes,{" "}
                <code>M/D/YYYY</code> or <code>YYYY-MM-DD</code> dates, and
                negative reversals.
              </p>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="csv-paste-input"
                className="block text-sm font-medium text-gray-700 dark:text-gray-200"
              >
                Or Paste CSV Text
              </label>
              <textarea
                id="csv-paste-input"
                aria-label="Paste CSV content"
                rows={3}
                value={rawCsvInput}
                onChange={(e) => setRawCsvInput(e.target.value)}
                placeholder="Timestamp,Date of Expense,Type of Expense,Amount,Notes"
                className={`${inputClass} text-xs font-mono min-h-20`}
              />
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handlePasteParse}
                  disabled={isParsing || isImporting}
                  className="px-3.5 py-1.5 min-h-9 rounded-md bg-gray-800 dark:bg-gray-700 hover:bg-gray-900 dark:hover:bg-gray-600 text-white text-xs font-semibold transition disabled:opacity-50"
                >
                  {isParsing ? "Parsing…" : "Parse CSV"}
                </button>
                {hasLoadedRows && (
                  <button
                    type="button"
                    onClick={() => setShowMapping((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-9 rounded-md border border-gray-300 dark:border-gray-600 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition"
                  >
                    <SlidersHorizontal size={14} aria-hidden="true" />
                    {showMapping ? "Hide Column Mapping" : "Column Mapping"}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Manual Column Mapping Override */}
          {hasLoadedRows && showMapping && (
            <div className="p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Column Mapping
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {MAPPING_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label
                      htmlFor={`csv-map-${field.key}`}
                      className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1"
                    >
                      {field.label}
                    </label>
                    <select
                      id={`csv-map-${field.key}`}
                      aria-label={`Map ${field.label}`}
                      value={
                        mapping[field.key] === null ||
                        mapping[field.key] === undefined
                          ? ""
                          : String(mapping[field.key])
                      }
                      onChange={(e) =>
                        handleMappingChange(field.key, e.target.value)
                      }
                      className={`${inputClass} min-h-9 py-1.5 text-xs`}
                    >
                      <option value="">(Unmapped)</option>
                      {headers.map((header, idx) => (
                        <option key={`${header}-${idx}`} value={String(idx)}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Parse Warnings */}
          {parseErrors.length > 0 && (
            <div role="status" className={noticeClass}>
              CSV parser reported {parseErrors.length} formatting{" "}
              {parseErrors.length === 1 ? "notice" : "notices"}. Review the
              rows below before importing.
            </div>
          )}

          {/* Summary Bar */}
          {hasLoadedRows && (
            <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 space-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-gray-800 dark:text-gray-100">
                <span className="inline-flex items-center gap-1.5">
                  <FileSpreadsheet
                    size={16}
                    className="text-blue-600 dark:text-blue-400"
                    aria-hidden="true"
                  />
                  <span>
                    {summary.readyCount}{" "}
                    {summary.readyCount === 1 ? "row" : "rows"} ready
                  </span>
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    summary.warningCount > 0
                      ? "text-amber-700 dark:text-amber-300 font-semibold"
                      : ""
                  }
                >
                  {summary.warningCount}{" "}
                  {summary.warningCount === 1 ? "warning" : "warnings"}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {summary.duplicateCount}{" "}
                  {summary.duplicateCount === 1 ? "duplicate" : "duplicates"}{" "}
                  skipped
                </span>
                {summary.errorCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-red-700 dark:text-red-300 font-semibold">
                      {summary.errorCount}{" "}
                      {summary.errorCount === 1 ? "error" : "errors"}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-semibold tabular-nums">
                  Net total: {formatCurrency(summary.netTotal)}
                </span>
                {isChecking && (
                  <span className="text-xs text-blue-700 dark:text-blue-300 animate-pulse">
                    Checking duplicates…
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300">
                <span className="font-medium">New categories to create:</span>
                {summary.newCategories.length === 0 ? (
                  <span className="italic text-gray-500 dark:text-gray-400">
                    None (all matched)
                  </span>
                ) : (
                  summary.newCategories.map((name) => (
                    <span
                      key={name}
                      className="inline-flex items-center px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200 border border-purple-200 dark:border-purple-700 font-medium"
                    >
                      {name}
                    </span>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Interactive Preview Table */}
          {hasLoadedRows && rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400 italic">
              No data rows found in this CSV.
            </p>
          ) : rows.length > 0 ? (
            <div className="border border-gray-200 dark:border-gray-700 rounded-xl overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-sm">
                <thead className="bg-gray-50 dark:bg-gray-800 text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 text-left w-10">
                      <input
                        type="checkbox"
                        aria-label="Select all valid rows"
                        checked={allSelectableChecked}
                        disabled={selectableRows.length === 0 || isImporting}
                        onChange={(e) => handleToggleAll(e.target.checked)}
                        className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-left">
                      Date
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-left">
                      Category
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right">
                      Amount
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-left">
                      Notes
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-left">
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-900">
                  {rows.map((row) => {
                    const isNewCat =
                      row.category_name &&
                      !existingCategorySet.has(
                        row.category_name.trim().toLowerCase()
                      );
                    const dateInputValue = /^\d{4}-\d{2}-\d{2}$/.test(
                      row.expense_date || ""
                    )
                      ? row.expense_date
                      : "";
                    const amountDisplayValue =
                      row.amountInput !== undefined
                        ? row.amountInput
                        : row.amount !== null && row.amount !== undefined
                          ? String(row.amount)
                          : "";

                    return (
                      <tr
                        key={`${row.rowNumber}-${row.import_hash}`}
                        className={
                          row.hasError
                            ? "bg-red-50/50 dark:bg-red-950/30"
                            : row.dateAnomaly
                              ? "bg-amber-50/40 dark:bg-amber-950/20"
                              : row.isDuplicate
                                ? "bg-gray-50/70 dark:bg-gray-800/40 opacity-75"
                                : ""
                        }
                      >
                        <td className="px-3 py-2.5 align-top">
                          <input
                            type="checkbox"
                            aria-label={`Select row ${row.rowNumber}`}
                            checked={Boolean(row.checked)}
                            disabled={row.hasError || isImporting}
                            onChange={(e) =>
                              updateRowAt(row.rowNumber, {
                                checked: e.target.checked,
                              })
                            }
                            className="mt-1.5 h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40"
                          />
                        </td>

                        <td className="px-3 py-2.5 align-top min-w-44">
                          <input
                            type="date"
                            aria-label={`Row ${row.rowNumber} date`}
                            value={dateInputValue}
                            disabled={isImporting}
                            onChange={(e) =>
                              updateRowAt(row.rowNumber, {
                                expense_date: e.target.value,
                              })
                            }
                            className={`${inputClass} min-h-9 py-1 px-2 text-xs`}
                          />
                          {!dateInputValue && row.rawDate && (
                            <p className="text-xs text-red-600 dark:text-red-400 mt-1">
                              Raw: {row.rawDate}
                            </p>
                          )}
                          {row.dateAnomaly && (
                            <div className="mt-1.5 space-y-1">
                              <p className="inline-flex items-center gap-1 text-xs text-amber-800 dark:text-amber-300">
                                <AlertTriangle
                                  size={12}
                                  className="flex-shrink-0"
                                  aria-hidden="true"
                                />
                                <span>{row.dateAnomaly.reason}</span>
                              </p>
                              {row.dateAnomaly.suggestedDate && (
                                <div>
                                  <button
                                    type="button"
                                    disabled={isImporting}
                                    onClick={() => handleFixDate(row)}
                                    className="px-2 py-0.5 rounded bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/70 dark:hover:bg-amber-800 text-amber-900 dark:text-amber-100 border border-amber-300 dark:border-amber-700 text-xs font-semibold transition"
                                  >
                                    Fix to {row.dateAnomaly.suggestedYear}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-top min-w-40">
                          <input
                            type="text"
                            aria-label={`Row ${row.rowNumber} category`}
                            value={row.category_name}
                            disabled={isImporting}
                            onChange={(e) =>
                              updateRowAt(row.rowNumber, {
                                category_name: e.target.value,
                              })
                            }
                            className={`${inputClass} min-h-9 py-1 px-2 text-xs`}
                          />
                          {isNewCat && (
                            <span className="inline-block mt-1 text-[11px] font-medium text-purple-700 dark:text-purple-300">
                              New category
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-top min-w-28">
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={`Row ${row.rowNumber} amount`}
                            value={amountDisplayValue}
                            disabled={isImporting}
                            onChange={(e) =>
                              updateRowAt(row.rowNumber, {
                                amount: e.target.value,
                              })
                            }
                            className={`${inputClass} min-h-9 py-1 px-2 text-xs text-right tabular-nums`}
                          />
                        </td>

                        <td className="px-3 py-2.5 align-top max-w-60">
                          {row.notes ? (
                            <p className="text-xs text-gray-700 dark:text-gray-300 whitespace-pre-line break-words">
                              {row.notes}
                            </p>
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-top min-w-32">
                          <div className="flex flex-wrap gap-1">
                            {row.hasError && (
                              <span
                                title={row.errors.join("; ")}
                                className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200 border border-red-200 dark:border-red-700"
                              >
                                Error
                              </span>
                            )}
                            {row.dateAnomaly && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-200 dark:border-amber-700">
                                Warning
                              </span>
                            )}
                            {row.isReversal && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200 border border-blue-200 dark:border-blue-700">
                                Reversal
                              </span>
                            )}
                            {row.isDuplicate && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200 border border-gray-300 dark:border-gray-600">
                                Duplicate
                              </span>
                            )}
                            {!row.hasError &&
                              !row.dateAnomaly &&
                              !row.isReversal &&
                              !row.isDuplicate && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200 border border-green-200 dark:border-green-700">
                                  Ready
                                </span>
                              )}
                          </div>
                          {row.hasError && (
                            <p className="text-[11px] text-red-700 dark:text-red-300 mt-1">
                              {row.errors[0]}
                            </p>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
};

export default CsvImportModal;
