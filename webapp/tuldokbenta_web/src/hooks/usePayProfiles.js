// hooks/usePayProfiles.js
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getPayProfiles, upsertPayProfile } from "../api";
import { queryKeys, staleTimes } from "../queryClient";
import { useActiveShopId } from "./useActiveShop";

/**
 * Shop-scoped worker pay profiles for managers and super admins.
 */
export const usePayProfiles = () => {
  const queryClient = useQueryClient();
  const shopId = useActiveShopId();
  const key = queryKeys.payProfiles(shopId);

  const {
    data: profiles = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getPayProfiles({ signal }),
    staleTime: staleTimes.payProfiles,
    enabled: Boolean(shopId),
  });

  const invalidate = () =>
    shopId
      ? queryClient.invalidateQueries({ queryKey: key })
      : Promise.resolve();

  const upsertMutation = useMutation({
    mutationFn: ({ userId, profile }) => upsertPayProfile(userId, profile),
    onSuccess: invalidate,
  });

  const saveProfile = async (userId, profile) => {
    upsertMutation.reset();
    try {
      const updated = await upsertMutation.mutateAsync({ userId, profile });
      return { ok: true, data: updated };
    } catch (err) {
      return {
        ok: false,
        message: err?.message || "Could not save pay profile.",
      };
    }
  };

  return {
    profiles,
    isLoading,
    error: error?.message ?? null,
    mutationError: upsertMutation.error?.message ?? null,
    isSaving: upsertMutation.isPending,
    resetError: () => upsertMutation.reset(),
    saveProfile,
  };
};
