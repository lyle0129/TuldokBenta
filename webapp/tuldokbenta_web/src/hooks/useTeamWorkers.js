// hooks/useTeamWorkers.js
// Shop-scoped worker account management for managers with `workers.manage`.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createTeamWorker,
  deactivateTeamWorker,
  getTeamWorkers,
  reactivateTeamWorker,
  resetTeamWorkerPassword,
  updateTeamWorker,
} from "../api";
import { queryKeys } from "../queryClient";
import { useActiveShopId } from "./useActiveShop";

export const useTeamWorkers = () => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();
  const key = queryKeys.teamWorkers(shopId);

  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getTeamWorkers({ signal }),
    enabled: Boolean(shopId),
    staleTime: 0,
  });

  const workers = Array.isArray(data) ? data : (data?.workers ?? []);

  const invalidate = () =>
    shopId
      ? queryClient.invalidateQueries({ queryKey: key })
      : Promise.resolve();

  const createMutation = useMutation({
    mutationFn: (worker) => createTeamWorker(worker),
    onSuccess: invalidate,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, updates }) => updateTeamWorker(id, updates),
    onSuccess: invalidate,
  });

  const activeMutation = useMutation({
    mutationFn: ({ id, active }) =>
      active ? reactivateTeamWorker(id) : deactivateTeamWorker(id),
    onSuccess: invalidate,
  });

  const passwordMutation = useMutation({
    mutationFn: ({ id, password }) => resetTeamWorkerPassword(id, password),
    onSuccess: invalidate,
  });

  const mutations = [
    createMutation,
    updateMutation,
    activeMutation,
    passwordMutation,
  ];

  const resetErrors = () => mutations.forEach((m) => m.reset());

  const run = async (mutation, args, context) => {
    resetErrors();
    try {
      await mutation.mutateAsync(args);
      return true;
    } catch (err) {
      console.error(context, err);
      return false;
    }
  };

  return {
    workers,
    isLoading: Boolean(shopId) && isLoading,
    error: error?.message ?? null,
    mutationError: mutations.find((m) => m.error)?.error?.message ?? null,
    isMutating: mutations.some((m) => m.isPending),
    resetErrors,

    createWorker: (worker) =>
      run(createMutation, worker, "Error creating worker:"),
    updateWorker: (id, updates) =>
      run(updateMutation, { id, updates }, "Error updating worker:"),
    setWorkerActive: (id, active) =>
      run(activeMutation, { id, active }, "Error changing worker status:"),
    resetWorkerPassword: (id, password) =>
      run(
        passwordMutation,
        { id, password },
        "Error resetting worker password:"
      ),
  };
};
