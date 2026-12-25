// hooks/useExpenses.js
import { useMemo } from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { pageSlice } from "../utils/sortRows";
import {
  checkExpenseImportHashes as checkExpenseImportHashesApi,
  createExpense as createExpenseApi,
  createExpenseCategory as createExpenseCategoryApi,
  deleteExpense as deleteExpenseApi,
  deleteExpenseCategory as deleteExpenseCategoryApi,
  getExpenseCategories,
  getExpenses,
  importExpenses as importExpensesApi,
  reorderExpenseCategories as reorderExpenseCategoriesApi,
  seedExpenseCategories as seedExpenseCategoriesApi,
  updateExpense as updateExpenseApi,
  updateExpenseCategory as updateExpenseCategoryApi,
} from "../api";
import { queryKeys, staleTimes } from "../queryClient";
import { useActiveShopId } from "./useActiveShop";

const normalizeCategories = (data) =>
  Array.isArray(data) ? data : (data?.categories ?? data?.items ?? []);

const normalizeExpenses = (data) =>
  Array.isArray(data) ? data : (data?.expenses ?? data?.items ?? []);

const computeExpenseSummary = (rows) => {
  let total = 0;
  let regularTotal = 0;
  let regularCount = 0;
  let adjustmentTotal = 0;
  let adjustmentCount = 0;

  for (const exp of rows) {
    const amt = Number(exp.amount) || 0;
    total += amt;
    if (exp.is_adjustment) {
      adjustmentTotal += amt;
      adjustmentCount += 1;
    } else {
      regularTotal += amt;
      regularCount += 1;
    }
  }

  return {
    total,
    count: rows.length,
    regularTotal,
    regularCount,
    adjustmentTotal,
    adjustmentCount,
  };
};

const IMPORT_CHECK_BATCH_SIZE = 2000;
const IMPORT_COMMIT_BATCH_SIZE = 200;

const chunkArray = (items, size) => {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
};

/**
 * Expense categories for the active shop, including inactive categories so
 * historical filters remain readable.
 */
export const useExpenseCategories = () => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();
  const key = queryKeys.expenseCategories(shopId);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getExpenseCategories({ signal }),
    staleTime: staleTimes.expenseCategories,
    enabled: Boolean(shopId),
  });

  const categories = useMemo(() => normalizeCategories(data), [data]);

  const activeCategories = useMemo(
    () => categories.filter((c) => c.is_active),
    [categories]
  );

  const invalidateCategories = () =>
    queryClient.invalidateQueries({ queryKey: key });

  const invalidateCategoriesAndExpenses = () =>
    Promise.all([
      invalidateCategories(),
      queryClient.invalidateQueries({ queryKey: queryKeys.expenses(shopId) }),
    ]);

  const createMutation = useMutation({
    mutationFn: (category) => createExpenseCategoryApi(category),
    onSuccess: invalidateCategories,
  });

  const seedMutation = useMutation({
    mutationFn: (template) => seedExpenseCategoriesApi(template),
    onSuccess: invalidateCategories,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, updates }) => updateExpenseCategoryApi(id, updates),
    onSuccess: invalidateCategoriesAndExpenses,
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }) => deleteExpenseCategoryApi(id, reason),
    onSuccess: () =>
      Promise.all([
        invalidateCategories(),
        queryClient.invalidateQueries({ queryKey: queryKeys.expenses(shopId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trash(shopId) }),
      ]),
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds) => reorderExpenseCategoriesApi(orderedIds),
    onMutate: async (orderedIds) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData(key);
      const list = normalizeCategories(previous);

      if (Array.isArray(previous) && list.length > 0) {
        const byId = new Map(list.map((cat) => [cat.id, cat]));
        const next = orderedIds.map((id) => byId.get(id)).filter(Boolean);
        const missing = list.filter((c) => !orderedIds.includes(c.id));
        queryClient.setQueryData(key, [...next, ...missing]);
      }

      return { previous };
    },
    onError: (_err, _orderedIds, context) => {
      if (context?.previous !== undefined) {
        queryClient.setQueryData(key, context.previous);
      }
    },
    onSettled: invalidateCategories,
  });

  const mutations = [
    createMutation,
    seedMutation,
    updateMutation,
    deleteMutation,
    reorderMutation,
  ];

  const resetErrors = () => mutations.forEach((m) => m.reset());

  const createCategory = async (category) => {
    resetErrors();
    try {
      await createMutation.mutateAsync(category);
      return true;
    } catch (err) {
      console.error("Error creating expense category:", err);
      return false;
    }
  };

  const seedCategories = async (template) => {
    resetErrors();
    try {
      await seedMutation.mutateAsync(template);
      return true;
    } catch (err) {
      console.error("Error seeding expense categories:", err);
      return false;
    }
  };

  const updateCategory = async (id, updates) => {
    resetErrors();
    try {
      await updateMutation.mutateAsync({ id, updates });
      return true;
    } catch (err) {
      console.error("Error updating expense category:", err);
      return false;
    }
  };

  const reorderCategories = async (orderedIds) => {
    resetErrors();
    try {
      await reorderMutation.mutateAsync(orderedIds);
      return true;
    } catch (err) {
      console.error("Error reordering expense categories:", err);
      return false;
    }
  };

  const deleteCategory = async (id, reason) => {
    resetErrors();
    try {
      await deleteMutation.mutateAsync({ id, reason });
      return true;
    } catch (err) {
      console.error("Error deleting expense category:", err);
      return false;
    }
  };

  return {
    categories,
    activeCategories,
    isLoading,
    isFetching,
    error: error?.message ?? null,
    mutationError: mutations.find((m) => m.error)?.error?.message ?? null,
    isMutating: mutations.some((m) => m.isPending),
    createCategory,
    seedCategories,
    updateCategory,
    reorderCategories,
    deleteCategory,
  };
};

/**
 * Filtered expense ledger for the active shop, plus CRUD mutations.
 *
 * @param {{ from?: string, to?: string, category_id?: string|number, source?: string, q?: string, page?: number, pageSize?: number|null, paginated?: boolean }} [filters]
 */
export const useExpenses = (filters = {}) => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();

  const isPaginated = Boolean(filters?.paginated || filters?.pageSize);
  const limit = isPaginated ? Number(filters?.pageSize) || 20 : null;
  const safePage = isPaginated ? Math.max(1, Number(filters?.page) || 1) : 1;
  const offset = isPaginated ? (safePage - 1) * limit : 0;

  const normalizedFilters = useMemo(
    () => ({
      from: filters?.from || "",
      to: filters?.to || "",
      category_id:
        filters?.category_id !== undefined &&
        filters?.category_id !== null &&
        filters?.category_id !== ""
          ? String(filters.category_id)
          : "",
      source: filters?.source || "all",
      q: typeof filters?.q === "string" ? filters.q.trim() : "",
      ...(isPaginated ? { limit, offset, paginated: true } : {}),
    }),
    [
      filters?.from,
      filters?.to,
      filters?.category_id,
      filters?.source,
      filters?.q,
      isPaginated,
      limit,
      offset,
    ]
  );

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: queryKeys.expensesList(shopId, normalizedFilters),
    queryFn: ({ signal }) => getExpenses({ ...normalizedFilters, signal }),
    staleTime: staleTimes.expenses,
    enabled: Boolean(shopId),
    ...(isPaginated ? { placeholderData: keepPreviousData } : {}),
  });

  const { expenses, total, summary } = useMemo(() => {
    if (
      data &&
      !Array.isArray(data) &&
      Array.isArray(data.items) &&
      typeof data.total === "number"
    ) {
      return {
        expenses: data.items,
        total: data.total,
        summary: data.summary ?? computeExpenseSummary(data.items),
      };
    }

    const allRows = normalizeExpenses(data);
    return {
      expenses: isPaginated ? pageSlice(allRows, safePage, limit).rows : allRows,
      total: allRows.length,
      summary: computeExpenseSummary(allRows),
    };
  }, [data, isPaginated, safePage, limit]);

  const invalidateExpensesAndCategories = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.expenses(shopId) }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.expenseCategories(shopId),
      }),
    ]);

  const createMutation = useMutation({
    mutationFn: (expense) => createExpenseApi(expense),
    onSuccess: invalidateExpensesAndCategories,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, updates }) => updateExpenseApi(id, updates),
    onSuccess: invalidateExpensesAndCategories,
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }) => deleteExpenseApi(id, reason),
    onSuccess: () =>
      Promise.all([
        invalidateExpensesAndCategories(),
        queryClient.invalidateQueries({ queryKey: queryKeys.trash(shopId) }),
      ]),
  });

  const checkHashesMutation = useMutation({
    mutationFn: (hashes) => checkExpenseImportHashesApi(hashes),
  });

  const importMutation = useMutation({
    mutationFn: (rows) => importExpensesApi(rows),
    onSuccess: invalidateExpensesAndCategories,
  });

  const mutations = [
    createMutation,
    updateMutation,
    deleteMutation,
    checkHashesMutation,
    importMutation,
  ];
  const resetErrors = () => mutations.forEach((m) => m.reset());

  const createExpense = async (expense) => {
    resetErrors();
    try {
      await createMutation.mutateAsync(expense);
      return true;
    } catch (err) {
      console.error("Error creating expense:", err);
      return false;
    }
  };

  const updateExpense = async (id, updates) => {
    resetErrors();
    try {
      await updateMutation.mutateAsync({ id, updates });
      return true;
    } catch (err) {
      console.error("Error updating expense:", err);
      return false;
    }
  };

  const deleteExpense = async (id, reason) => {
    resetErrors();
    try {
      await deleteMutation.mutateAsync({ id, reason });
      return true;
    } catch (err) {
      console.error("Error deleting expense:", err);
      return false;
    }
  };

  const checkImportHashes = async (hashes) => {
    resetErrors();
    if (!Array.isArray(hashes) || hashes.length === 0) return [];
    const existing = [];
    for (const batch of chunkArray(hashes, IMPORT_CHECK_BATCH_SIZE)) {
      const res = await checkHashesMutation.mutateAsync(batch);
      if (Array.isArray(res?.existingHashes)) {
        existing.push(...res.existingHashes);
      }
    }
    return existing;
  };

  const importExpenses = async (rows, { onProgress } = {}) => {
    resetErrors();
    if (!Array.isArray(rows) || rows.length === 0) {
      return { importedCount: 0, totalAmount: 0, categoriesCreated: [] };
    }
    const batches = chunkArray(rows, IMPORT_COMMIT_BATCH_SIZE);
    let importedCount = 0;
    let totalAmount = 0;
    const categoriesCreated = [];
    const seenCategoryIds = new Set();

    for (let i = 0; i < batches.length; i += 1) {
      const res = await importMutation.mutateAsync(batches[i]);
      importedCount += res?.importedCount ?? batches[i].length;
      totalAmount += Number(res?.totalAmount) || 0;
      for (const cat of res?.categoriesCreated || []) {
        if (!seenCategoryIds.has(cat.id ?? cat.name)) {
          seenCategoryIds.add(cat.id ?? cat.name);
          categoriesCreated.push(cat);
        }
      }
      onProgress?.({
        completedBatches: i + 1,
        totalBatches: batches.length,
        importedCount,
      });
    }

    return {
      importedCount,
      totalAmount: Number(totalAmount.toFixed(2)) || 0,
      categoriesCreated,
    };
  };

  return {
    expenses,
    total,
    summary,
    isLoading,
    isFetching,
    error: error?.message ?? null,
    mutationError: mutations.find((m) => m.error)?.error?.message ?? null,
    isMutating: mutations.some((m) => m.isPending),
    createExpense,
    updateExpense,
    deleteExpense,
    checkImportHashes,
    importExpenses,
  };
};
