// hooks/usePayroll.js
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createPayrollAdjustment as createPayrollAdjustmentApi,
  createPayslip as createPayslipApi,
  deletePayrollAdjustment as deletePayrollAdjustmentApi,
  deletePayslip as deletePayslipApi,
  getMyPayslips,
  getPayrollAdjustments,
  getPayslipById,
  getPayslips,
  previewPayslip as previewPayslipApi,
  updatePayslipStatus as updatePayslipStatusApi,
} from "../api";
import { queryKeys, staleTimes } from "../queryClient";
import { useActiveShopId } from "./useActiveShop";

export const ADJUSTMENT_TYPE_META = {
  cash_advance: {
    label: "Cash Advance (CA)",
    shortLabel: "CA",
    isAddition: false,
    badgeClass:
      "bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200",
  },
  shortage: {
    label: "Cashier Shortage",
    shortLabel: "Shortage",
    isAddition: false,
    badgeClass:
      "bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200",
  },
  bonus: {
    label: "Bonus",
    shortLabel: "Bonus",
    isAddition: true,
    badgeClass:
      "bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200",
  },
  other_deduction: {
    label: "Other Deduction",
    shortLabel: "Deduction",
    isAddition: false,
    badgeClass:
      "bg-orange-100 text-orange-800 dark:bg-orange-900/60 dark:text-orange-200",
  },
};

export const PAYSLIP_STATUS_META = {
  draft: {
    label: "Draft",
    badgeClass:
      "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
  },
  finalized: {
    label: "Finalized",
    badgeClass:
      "bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200",
  },
  paid: {
    label: "Paid",
    badgeClass:
      "bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200",
  },
};

const round2 = (value) => {
  const r = Math.round(Number(value) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
};

/**
 * Recomputes additions, deductions, and net_pay live when a manager toggles
 * adjustment checkboxes ("2 gives" CA splitting) inside a payslip preview.
 */
export const computeLivePreviewTotals = (preview, selectedIds) => {
  if (!preview) {
    return { total_additions: 0, total_deductions: 0, net_pay: 0 };
  }
  const selectedSet = new Set(
    Array.isArray(selectedIds) ? selectedIds.map(Number) : []
  );
  const available = Array.isArray(preview.available_adjustments)
    ? preview.available_adjustments
    : [];

  let additions = 0;
  let deductions = 0;
  for (const adj of available) {
    if (!selectedSet.has(Number(adj.id))) continue;
    const amt = Number(adj.amount) || 0;
    if (amt <= 0) continue;
    if (adj.type === "bonus") additions += amt;
    else deductions += amt;
  }

  const total_additions = round2(additions);
  const total_deductions = round2(deductions);
  const net_pay = round2(
    Number(preview.gross_pay || 0) + total_additions - total_deductions
  );
  return { total_additions, total_deductions, net_pay };
};

const wrapMutation = async (fn, fallback) => {
  try {
    const result = await fn();
    return { ok: true, data: result };
  } catch (err) {
    return {
      ok: false,
      message: err?.message || fallback,
      status: err?.status ?? null,
      data: err?.data ?? null,
    };
  }
};

/**
 * Manager / super_admin payroll adjustments (cash advances, shortages, bonuses,
 * other deductions) hook for the active shop.
 */
export const usePayrollAdjustments = ({
  user_id = "",
  settled = "all",
  from = "",
  to = "",
} = {}) => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();
  const filters = {
    user_id: user_id || "",
    settled: settled || "all",
    from: from || "",
    to: to || "",
  };
  const key = queryKeys.payrollAdjustmentsList(shopId, filters);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getPayrollAdjustments({ ...filters, signal }),
    staleTime: staleTimes.payroll,
    enabled: Boolean(shopId),
  });

  const invalidateExpenseCaches = () =>
    shopId
      ? Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.expenses(shopId) }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.expenseCategories(shopId),
          }),
        ])
      : Promise.resolve();

  const createMutation = useMutation({
    mutationFn: (payload) => createPayrollAdjustmentApi(payload),
    onSuccess: async (result, variables) => {
      if (!shopId) return;
      const tasks = [
        queryClient.invalidateQueries({
          queryKey: queryKeys.payrollAdjustments(shopId),
        }),
      ];
      if (
        variables?.post_to_expenses ||
        result?.linked_expense ||
        result?.adjustment?.linked_expense_id
      ) {
        tasks.push(invalidateExpenseCaches());
      }
      await Promise.all(tasks);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }) => deletePayrollAdjustmentApi(id, reason),
    onSuccess: async () => {
      if (!shopId) return;
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.payrollAdjustments(shopId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trash(shopId) }),
      ]);
    },
  });

  const resetError = () => {
    createMutation.reset();
    deleteMutation.reset();
  };

  return {
    adjustments: data?.adjustments ?? [],
    isLoading,
    isFetching,
    error: error?.message ?? null,
    mutationError:
      createMutation.error?.message || deleteMutation.error?.message || null,
    isSaving: createMutation.isPending || deleteMutation.isPending,
    resetError,
    createAdjustment: (payload) => {
      resetError();
      return wrapMutation(
        () => createMutation.mutateAsync(payload),
        "Could not log payroll adjustment."
      );
    },
    deleteAdjustment: (id, reason) => {
      resetError();
      return wrapMutation(
        () => deleteMutation.mutateAsync({ id, reason }),
        "Could not delete payroll adjustment."
      );
    },
  };
};

/**
 * Manager / super_admin payslip list, live preview, creation, status updates,
 * and draft soft-delete hook for the active shop.
 */
export const usePayslips = ({
  user_id = "",
  status = "all",
  from = "",
  to = "",
} = {}) => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();
  const filters = {
    user_id: user_id || "",
    status: status || "all",
    from: from || "",
    to: to || "",
  };
  const key = queryKeys.payslipsList(shopId, filters);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getPayslips({ ...filters, signal }),
    staleTime: staleTimes.payroll,
    enabled: Boolean(shopId),
  });

  const invalidateExpenseCaches = () =>
    shopId
      ? Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.expenses(shopId) }),
          queryClient.invalidateQueries({
            queryKey: queryKeys.expenseCategories(shopId),
          }),
        ])
      : Promise.resolve();

  const previewMutation = useMutation({
    mutationFn: (payload) => previewPayslipApi(payload),
  });

  const createMutation = useMutation({
    mutationFn: (payload) => createPayslipApi(payload),
    onSuccess: async () => {
      if (!shopId) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.payslips(shopId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.payrollAdjustments(shopId),
        }),
      ]);
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, payload }) => updatePayslipStatusApi(id, payload),
    onSuccess: async (result, variables) => {
      if (!shopId) return;
      const tasks = [
        queryClient.invalidateQueries({ queryKey: queryKeys.payslips(shopId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.myPayslips(shopId),
        }),
      ];
      if (
        variables?.payload?.post_to_expenses ||
        result?.linked_expense ||
        result?.payslip?.linked_expense_id
      ) {
        tasks.push(invalidateExpenseCaches());
      }
      await Promise.all(tasks);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }) => deletePayslipApi(id, reason),
    onSuccess: async () => {
      if (!shopId) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.payslips(shopId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.payrollAdjustments(shopId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trash(shopId) }),
      ]);
    },
  });

  const resetError = () => {
    previewMutation.reset();
    createMutation.reset();
    statusMutation.reset();
    deleteMutation.reset();
  };

  return {
    payslips: data?.payslips ?? [],
    isLoading,
    isFetching,
    error: error?.message ?? null,
    mutationError:
      previewMutation.error?.message ||
      createMutation.error?.message ||
      statusMutation.error?.message ||
      deleteMutation.error?.message ||
      null,
    isPreviewing: previewMutation.isPending,
    isSaving:
      createMutation.isPending ||
      statusMutation.isPending ||
      deleteMutation.isPending,
    resetError,
    previewPayslip: (payload) => {
      previewMutation.reset();
      return wrapMutation(
        () => previewMutation.mutateAsync(payload),
        "Could not compute payslip preview."
      );
    },
    createPayslip: (payload) => {
      createMutation.reset();
      return wrapMutation(
        () => createMutation.mutateAsync(payload),
        "Could not create draft payslip."
      );
    },
    updatePayslipStatus: (id, payload) => {
      statusMutation.reset();
      return wrapMutation(
        () => statusMutation.mutateAsync({ id, payload }),
        "Could not update payslip status."
      );
    },
    deletePayslip: (id, reason) => {
      deleteMutation.reset();
      return wrapMutation(
        () => deleteMutation.mutateAsync({ id, reason }),
        "Could not delete draft payslip."
      );
    },
  };
};

/**
 * Fetches a single payslip and its settled adjustments for the View / Print modal.
 */
export const usePayslipDetail = (id) => {
  const shopId = useActiveShopId();
  const key = queryKeys.payslipDetail(shopId, id);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getPayslipById(id, { signal }),
    staleTime: staleTimes.payroll,
    enabled: Boolean(shopId && id),
  });

  return {
    payslip: data?.payslip ?? null,
    adjustments: data?.adjustments ?? [],
    isLoading,
    isFetching,
    error: error?.message ?? null,
  };
};

/**
 * Worker self-service hook returning all finalized & paid payslips across shops.
 */
export const useMyPayslips = () => {
  const shopId = useActiveShopId();
  const key = queryKeys.myPayslips(shopId);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getMyPayslips({ signal }),
    staleTime: staleTimes.payroll,
    enabled: Boolean(shopId),
  });

  return {
    payslips: data?.payslips ?? [],
    isLoading,
    isFetching,
    error: error?.message ?? null,
  };
};
