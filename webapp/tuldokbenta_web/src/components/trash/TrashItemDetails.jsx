// components/trash/TrashItemDetails.jsx
import { displayLines, isFreeLine } from "../../utils/buildSaleItems";
import { formatCurrency, formatDateTime } from "../../utils/format";

const DetailField = ({ label, children, className = "" }) => (
  <div className={className}>
    <dt className="text-xs font-medium text-gray-500 dark:text-gray-400">
      {label}
    </dt>
    <dd className="mt-0.5 text-sm font-medium text-gray-900 dark:text-gray-100 break-words">
      {children}
    </dd>
  </div>
);

const renderFreebieLabel = (entry) => {
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object") {
    const name = entry.item_name || entry.name || entry.classification || "Freebie";
    return entry.qty && Number(entry.qty) !== 1 ? `${name} ×${entry.qty}` : name;
  }
  return String(entry);
};

const SaleDetails = ({ entityType, metadata }) => {
  const isClosed = entityType === "closed_sales";
  const rawItems = Array.isArray(metadata.items) ? metadata.items : [];
  const lines = displayLines(rawItems);

  const computedTotal = lines.reduce(
    (sum, line) => sum + (Number(line?.qty) || 1) * (Number(line?.price) || 0),
    0
  );
  const total =
    metadata.total !== undefined && metadata.total !== null
      ? Number(metadata.total)
      : computedTotal;

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <DetailField label="Customer">
          {metadata.customer_name || "Walk-in"}
        </DetailField>
        <DetailField label="Created">
          {metadata.created_at ? formatDateTime(metadata.created_at) : "—"}
        </DetailField>
        {isClosed && (
          <>
            <DetailField label="Payment Method">
              {metadata.paid_using || "—"}
            </DetailField>
            <DetailField label="Paid At">
              {metadata.paid_at ? formatDateTime(metadata.paid_at) : "—"}
            </DetailField>
            <DetailField label="Stock on Delete">
              {metadata.restocked_on_delete ? "Restocked" : "Not restocked"}
            </DetailField>
          </>
        )}
      </dl>

      {lines.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400 italic">
          No line items recorded.
        </p>
      ) : (
        <div className="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded-lg">
          <table className="min-w-full text-xs sm:text-sm divide-y divide-gray-200 dark:divide-gray-700">
            <thead className="bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200">
              <tr>
                <th className="px-3 py-2 text-left font-medium">
                  Item / Service
                </th>
                <th className="px-3 py-2 text-right font-medium">Qty</th>
                <th className="px-3 py-2 text-right font-medium">Unit Price</th>
                <th className="px-3 py-2 text-right font-medium">Subtotal</th>
              </tr>
            </thead>
            <tbody className="bg-white dark:bg-gray-900/60 text-gray-800 dark:text-gray-100 divide-y divide-gray-200 dark:divide-gray-700">
              {lines.map((line, idx) => {
                const name =
                  line?.service_name ||
                  line?.item_name ||
                  line?.name ||
                  "Item";
                const isService = line?.type === "service";
                const qty = Number(line?.qty) || 1;
                const price = Number(line?.price) || 0;
                const subtotal = qty * price;
                const free = !isService && isFreeLine(line);

                return (
                  <tr key={`${name}-${idx}`}>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-gray-900 dark:text-gray-100">
                          {name}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[11px] font-medium bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">
                          {isService ? "Service" : "Item"}
                        </span>
                        {free && (
                          <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200">
                            Free
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{qty}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                      {formatCurrency(price)}
                    </td>
                    <td className="px-3 py-2 text-right font-medium whitespace-nowrap tabular-nums text-gray-900 dark:text-white">
                      {formatCurrency(subtotal)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-gray-50 dark:bg-gray-800/90 text-gray-900 dark:text-white font-semibold border-t border-gray-200 dark:border-gray-700">
              <tr>
                <td colSpan={3} className="px-3 py-2 text-right">
                  Total
                </td>
                <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                  {formatCurrency(total)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
};

const TrashItemDetails = ({ item }) => {
  if (!item) return null;
  const metadata =
    item.metadata && typeof item.metadata === "object" ? item.metadata : {};

  let body;

  switch (item.entity_type) {
    case "open_sales":
    case "closed_sales":
      body = <SaleDetails entityType={item.entity_type} metadata={metadata} />;
      break;

    case "inventory":
      body = (
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <DetailField label="Item Name">{item.label}</DetailField>
          <DetailField label="Classification">
            {metadata.item_classification || "Uncategorized"}
          </DetailField>
          <DetailField label="Price">
            {formatCurrency(metadata.price ?? 0)}
          </DetailField>
          <DetailField label="Stock at Delete">
            {metadata.stock ?? 0}
          </DetailField>
        </dl>
      );
      break;

    case "services": {
      const freebies = Array.isArray(metadata.freebies) ? metadata.freebies : [];
      body = (
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <DetailField label="Service Name">{item.label}</DetailField>
          <DetailField label="Price">
            {formatCurrency(metadata.price ?? 0)}
          </DetailField>
          <DetailField label="Freebies Included">
            {freebies.length === 0 ? (
              <span className="text-gray-500 dark:text-gray-400 font-normal">
                None
              </span>
            ) : (
              <div className="flex flex-wrap gap-1.5 mt-0.5">
                {freebies.map((entry, idx) => (
                  <span
                    key={idx}
                    className="px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200 border border-green-200 dark:border-green-700"
                  >
                    {renderFreebieLabel(entry)}
                  </span>
                ))}
              </div>
            )}
          </DetailField>
        </dl>
      );
      break;
    }

    case "payment_methods":
      body = (
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <DetailField label="Label">{metadata.label || item.label}</DetailField>
          <DetailField label="Code">{metadata.code || "—"}</DetailField>
          <DetailField label="Icon">{metadata.icon || "—"}</DetailField>
          <DetailField label="Status at Delete">
            {metadata.is_active ? "Active" : "Inactive"}
          </DetailField>
        </dl>
      );
      break;

    case "expenses":
      body = (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <DetailField label="Expense Date">
              {metadata.expense_date || "—"}
            </DetailField>
            <DetailField label="Category">
              {metadata.category_name || "—"}
            </DetailField>
            <DetailField label="Amount">
              {formatCurrency(metadata.amount ?? 0)}
            </DetailField>
            <DetailField label="Source">
              {metadata.source || "manual"}
            </DetailField>
            <DetailField label="Adjustment">
              {metadata.is_adjustment ? "Yes" : "No"}
            </DetailField>
          </dl>
          {metadata.notes && (
            <div>
              <div className="text-xs font-medium text-gray-500 dark:text-gray-400">
                Notes
              </div>
              <p className="mt-1 text-sm text-gray-900 dark:text-gray-100 whitespace-pre-wrap break-words rounded-md bg-white dark:bg-gray-900/60 border border-gray-200 dark:border-gray-700 px-3 py-2">
                {metadata.notes}
              </p>
            </div>
          )}
        </div>
      );
      break;

    case "expense_categories":
      body = (
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <DetailField label="Name">{metadata.name || item.label}</DetailField>
          <DetailField label="Code">{metadata.code || "—"}</DetailField>
          <DetailField label="Status at Delete">
            {metadata.is_active ? "Active" : "Inactive"}
          </DetailField>
        </dl>
      );
      break;

    default: {
      const entries = Object.entries(metadata);
      body =
        entries.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 italic">
            No additional details available.
          </p>
        ) : (
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {entries.map(([key, value]) => (
              <DetailField key={key} label={key}>
                {value === null || value === undefined
                  ? "—"
                  : typeof value === "object"
                    ? JSON.stringify(value)
                    : String(value)}
              </DetailField>
            ))}
          </dl>
        );
      break;
    }
  }

  return (
    <div className="space-y-3">
      {body}
      <div className="pt-2.5 border-t border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
        <span>
          {item.delete_reason ? (
            <>
              <span className="font-medium text-gray-700 dark:text-gray-300">
                Delete Reason:
              </span>{" "}
              {item.delete_reason}
            </>
          ) : (
            "No delete reason recorded"
          )}
        </span>
        <span className="font-mono">Record ID: #{item.id}</span>
      </div>
    </div>
  );
};

export default TrashItemDetails;
