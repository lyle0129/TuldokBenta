// hooks/useCommissions.js
import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createCommissionType as createCommissionTypeApi,
  deleteCommissionType as deleteCommissionTypeApi,
  getCommissionTypes,
  updateCommissionType as updateCommissionTypeApi,
} from "../api";
import { queryKeys, staleTimes } from "../queryClient";
import { useActiveShopId } from "./useActiveShop";

export const SPLIT_MODE_META = {
  even_on_duty: {
    label: "Even split (on duty)",
    shortLabel: "Even split",
    description:
      "Divides the shop's daily total evenly among eligible on-duty workers.",
    badgeClass:
      "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200",
  },
  proportional_day_fraction: {
    label: "Proportional (day fraction)",
    shortLabel: "Proportional",
    description:
      "Weights each eligible worker's share by their shift day fraction (half-day = half share).",
    badgeClass:
      "bg-cyan-100 text-cyan-800 dark:bg-cyan-900/60 dark:text-cyan-200",
  },
  manual: {
    label: "Manual per shift",
    shortLabel: "Manual",
    description:
      "Not pooled from sales; managers enter or trigger counts directly on a shift in Attendance.",
    badgeClass:
      "bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200",
  },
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
    };
  }
};

/**
 * Shop-scoped commission types registry hook.
 */
export const useCommissions = ({ enabled = true } = {}) => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();
  const key = queryKeys.commissions(shopId);

  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getCommissionTypes({ signal }),
    staleTime: staleTimes.commissions,
    enabled: Boolean(shopId && enabled),
  });

  const invalidateDependents = () =>
    shopId
      ? Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.commissions(shopId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.services(shopId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.payProfiles(shopId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.attendance(shopId) }),
          queryClient.invalidateQueries({ queryKey: queryKeys.payslips(shopId) }),
        ])
      : Promise.resolve();

  const createMutation = useMutation({
    mutationFn: (payload) => createCommissionTypeApi(payload),
    onSuccess: invalidateDependents,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }) => updateCommissionTypeApi(id, payload),
    onSuccess: invalidateDependents,
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }) => deleteCommissionTypeApi(id, reason),
    onSuccess: invalidateDependents,
  });

  const resetError = () => {
    createMutation.reset();
    updateMutation.reset();
    deleteMutation.reset();
  };

  const commissions = useMemo(() => data?.commissions ?? [], [data?.commissions]);
  const activeCommissions = useMemo(
    () => commissions.filter((c) => c.is_active !== false),
    [commissions]
  );

  return {
    commissions,
    activeCommissions,
    isLoading,
    isFetching,
    error: error?.message ?? null,
    mutationError:
      createMutation.error?.message ||
      updateMutation.error?.message ||
      deleteMutation.error?.message ||
      null,
    isSaving:
      createMutation.isPending ||
      updateMutation.isPending ||
      deleteMutation.isPending,
    resetError,
    createCommission: (payload) => {
      createMutation.reset();
      return wrapMutation(
        () => createMutation.mutateAsync(payload),
        "Could not create commission type."
      );
    },
    updateCommission: (id, payload) => {
      updateMutation.reset();
      return wrapMutation(
        () => updateMutation.mutateAsync({ id, payload }),
        "Could not update commission type."
      );
    },
    toggleCommissionActive: (commission) => {
      updateMutation.reset();
      return wrapMutation(
        () =>
          updateMutation.mutateAsync({
            id: commission.id,
            payload: { is_active: !commission.is_active },
          }),
        "Could not toggle commission status."
      );
    },
    deleteCommission: (id, reason) => {
      deleteMutation.reset();
      return wrapMutation(
        () => deleteMutation.mutateAsync({ id, reason }),
        "Could not delete commission type."
      );
    },
  };
};
