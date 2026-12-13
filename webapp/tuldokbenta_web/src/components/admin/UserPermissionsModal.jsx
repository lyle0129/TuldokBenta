// components/admin/UserPermissionsModal.jsx
import { useEffect, useState } from "react";
import Modal from "../shared/Modal";
import {
  PERMISSION_DEFINITIONS,
  initialPermissionMap,
} from "../../utils/permissions";
import {
  alertClass,
  cancelButtonClass,
  noticeClass,
  submitButtonClass,
} from "../shared/fieldStyles";

/**
 * Super-admin capability editor for a manager account.
 *
 * Lets the super admin toggle any of the 7 delegable capabilities on or off
 * (including revoking manager defaults). Changes are applied via
 * `PUT /api/admin/users/:id/permissions` and take effect on the manager's next
 * token refresh or sign-in.
 */
const UserPermissionsModal = ({
  user,
  onClose,
  onSubmit,
  isSubmitting = false,
  errorMessage = null,
}) => {
  const [permissions, setPermissions] = useState({});

  useEffect(() => {
    if (user) {
      setPermissions(initialPermissionMap(user));
    }
  }, [user]);

  if (!user) return null;

  const toggle = (key) => {
    setPermissions((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const submit = () => {
    if (isSubmitting) return;
    onSubmit(user.id, permissions);
  };

  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      title={`Permissions · ${user.full_name || user.username}`}
      accent="blue"
      size="lg"
      variant="sheet"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className={cancelButtonClass}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={isSubmitting}
            className={submitButtonClass("bg-blue-600 hover:bg-blue-700")}
          >
            {isSubmitting ? "Saving…" : "Save Permissions"}
          </button>
        </div>
      }
    >
      {errorMessage && (
        <div role="alert" className={`${alertClass} mb-4`}>
          {errorMessage}
        </div>
      )}

      <p className={`${noticeClass} mb-4`}>
        These permissions apply across{" "}
        <span className="font-semibold">{user.username}</span>&rsquo;s assigned
        shops. Saving refreshes their access claims on next sign-in or token
        refresh.
      </p>

      <div className="space-y-2">
        {PERMISSION_DEFINITIONS.map((def) => {
          const checked = Boolean(permissions[def.key]);
          const checkboxId = `perm-${def.key}`;
          return (
            <label
              key={def.key}
              htmlFor={checkboxId}
              className="flex items-start gap-3 p-3 rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer transition-colors"
            >
              <input
                id={checkboxId}
                type="checkbox"
                checked={checked}
                onChange={() => toggle(def.key)}
                className="w-5 h-5 mt-0.5 accent-blue-600 flex-shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                    {def.label}
                  </span>
                  {def.defaultForManager && (
                    <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200 border border-blue-200 dark:border-blue-700">
                      (Default)
                    </span>
                  )}
                  <span className="text-xs font-mono text-gray-500 dark:text-gray-400">
                    {def.key}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 mt-1">
                  {def.description}
                </p>
              </div>
            </label>
          );
        })}
      </div>
    </Modal>
  );
};

export default UserPermissionsModal;
