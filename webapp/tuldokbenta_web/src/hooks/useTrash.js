// hooks/useTrash.js
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTrash, restoreTrashItem } from "../api";
import { queryKeys, staleTimes } from "../queryClient";
import { useActiveShopId } from "./useActiveShop";

/**
 * Maps a trash item's entity_type to the shop-scoped cache keys that become
 * stale as soon as that row is restored.
 */
const keysForRestoredEntity = (shopId, entityType, item) => {
  switch (entityType) {
    case "open_sales":
      return [
        queryKeys.openSales(shopId),
        queryKeys.inventory(shopId),
        queryKeys.nextInvoice(shopId),
      ];
    case "closed_sales": {
      const keys = [
        queryKeys.closedSales(shopId),
        queryKeys.nextInvoice(shopId),
      ];
      // Restoring a closed sale that restocked inventory on delete re-deducts
      // stock server-side, so the inventory cache must refresh too.
      if (!item || item?.metadata?.restocked_on_delete) {
        keys.push(queryKeys.inventory(shopId));
      }
      return keys;
    }
    case "inventory":
      return [queryKeys.inventory(shopId)];
    case "services":
      return [queryKeys.services(shopId)];
    case "payment_methods":
      return [queryKeys.paymentMethods(shopId)];
    case "expenses":
      return [queryKeys.expenses(shopId), queryKeys.expenseCategories(shopId)];
    case "expense_categories":
      return [queryKeys.expenseCategories(shopId), queryKeys.expenses(shopId)];
    default:
      return [];
  }
};

/**
 * Recently deleted items for the active shop, plus restore mutation.
 *
 * @param {{ type?: string, limit?: number, offset?: number }} [options]
 */
export const useTrash = ({ type = "all", limit = 50, offset = 0 } = {}) => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: queryKeys.trashList(shopId, type, limit, offset),
    queryFn: ({ signal }) => getTrash({ type, limit, offset, signal }),
    staleTime: staleTimes.trash,
    enabled: Boolean(shopId),
  });

  const items = Array.isArray(data) ? data : (data?.items ?? []);
  const total = typeof data?.total === "number" ? data.total : null;
  const hasMore =
    typeof data?.hasMore === "boolean"
      ? data.hasMore
      : total !== null
        ? offset + items.length < total
        : items.length >= limit;

  const restoreMutation = useMutation({
    mutationFn: ({ entityType, id }) => restoreTrashItem(entityType, id),
    onSuccess: (_data, { entityType, item }) => {
      const keys = [
        queryKeys.trash(shopId),
        ...keysForRestoredEntity(shopId, entityType, item),
      ];
      return Promise.all(
        keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))
      );
    },
  });

  const restoreItem = async (entityType, id, item = null) => {
    try {
      const result = await restoreMutation.mutateAsync({ entityType, id, item });
      return { ok: true, message: null, status: 200, data: result };
    } catch (err) {
      console.error("Failed to restore trash item:", err);
      return {
        ok: false,
        message: err?.message || "Failed to restore item.",
        status: err?.status ?? null,
        data: err?.data ?? null,
      };
    }
  };

  return {
    items,
    total,
    hasMore,
    isLoading,
    isFetching,
    error: error?.message ?? null,
    restoreItem,
    isRestoring: restoreMutation.isPending,
  };
};
