import { sql as defaultSql } from "../config/db.js";
import { invalidOrderedIds } from "../utils/reorder.js";
import { recordAudit as defaultRecordAudit, diff, ACTIONS } from "../utils/audit.js";
import { badRequest } from "../utils/saleItems.js";
import { normalizeDeleteReason } from "../utils/softDelete.js";
import {
  slugifyCategoryCode,
  normalizeCategoryName,
  parsePositiveIntId,
  resolveStarterTemplate,
  toExpenseErrorResponse,
} from "../utils/expenses.js";

const selectOrdered = (sql, shopId) => sql`
  SELECT ec.*,
         (SELECT COUNT(*) FROM expenses e
           WHERE e.shop_id = ec.shop_id
             AND e.category_id = ec.id
             AND e.deleted_at IS NULL)::int AS usage_count
  FROM expense_categories ec
  WHERE ec.shop_id = ${shopId} AND ec.deleted_at IS NULL
  ORDER BY ec.sort_order ASC, ec.name ASC
`;

const parseOptionalIsActive = (value) => {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw badRequest("is_active must be a boolean");
  }
  return value;
};

/**
 * Builds expense category route handlers around injected `sql` and `recordAudit`
 * dependencies so routes and controllers can be unit-tested without a live DB.
 */
export const makeExpenseCategoryHandlers = (sql, recordAudit) => {
  // GET /api/expense-categories
  const getExpenseCategories = async (req, res) => {
    try {
      const categories = await selectOrdered(sql, req.shopId);
      res.status(200).json(categories);
    } catch (error) {
      console.error("Error fetching expense categories", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  // POST /api/expense-categories
  const createExpenseCategory = async (req, res) => {
    try {
      const name = normalizeCategoryName(req.body?.name);
      const rawCode = req.body?.code;
      const codeSource =
        rawCode !== undefined && rawCode !== null && String(rawCode).trim() !== ""
          ? rawCode
          : name;
      const code = slugifyCategoryCode(codeSource);
      if (!code) {
        return res.status(400).json({
          message: "Category code must contain at least one letter or number",
        });
      }

      const isActive = parseOptionalIsActive(req.body?.is_active) ?? true;

      const created = await sql`
        INSERT INTO expense_categories (shop_id, code, name, sort_order, is_active)
        VALUES (
          ${req.shopId},
          ${code},
          ${name},
          (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM expense_categories WHERE shop_id = ${req.shopId} AND deleted_at IS NULL),
          ${isActive}
        )
        RETURNING *
      `;

      res.status(201).json({ ...created[0], usage_count: 0 });

      recordAudit(req, {
        action: ACTIONS.expenseCategory.create,
        entity_type: "expense_category",
        entity_id: created[0].id,
        entity_label: created[0].code,
        changes: {
          code: created[0].code,
          name: created[0].name,
          is_active: created[0].is_active,
        },
      });
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(
        error,
        "An expense category with that code already exists"
      );
      if (status === 500) console.error("Error creating expense category", error);
      res.status(status).json({ message });
    }
  };

  // POST /api/expense-categories/seed
  const seedExpenseCategories = async (req, res) => {
    try {
      const { key, names } = resolveStarterTemplate(req.body?.template);

      const existingRows = await sql`
        SELECT code, sort_order
        FROM expense_categories
        WHERE shop_id = ${req.shopId} AND deleted_at IS NULL
      `;

      const existingCodes = new Set(existingRows.map((row) => row.code));
      let nextSortOrder = existingRows.reduce(
        (max, row) => Math.max(max, Number(row.sort_order) || 0),
        0
      );

      const toCreate = [];
      for (const name of names) {
        const code = slugifyCategoryCode(name);
        if (!code || existingCodes.has(code)) continue;
        existingCodes.add(code);
        nextSortOrder += 1;
        toCreate.push({ code, name, sort_order: nextSortOrder });
      }

      if (toCreate.length === 0) {
        const categories = await selectOrdered(sql, req.shopId);
        return res.status(200).json({
          template: key,
          created: [],
          categories,
        });
      }

      const txResults = await sql.transaction(
        toCreate.map(
          (item) => sql`
            INSERT INTO expense_categories (shop_id, code, name, sort_order, is_active)
            VALUES (${req.shopId}, ${item.code}, ${item.name}, ${item.sort_order}, TRUE)
            ON CONFLICT (shop_id, code) WHERE deleted_at IS NULL DO NOTHING
            RETURNING *
          `
        )
      );

      const created = txResults.flatMap((rows) => (Array.isArray(rows) ? rows : []));
      const categories = await selectOrdered(sql, req.shopId);

      res.status(created.length > 0 ? 201 : 200).json({
        template: key,
        created,
        categories,
      });

      if (created.length > 0) {
        recordAudit(req, {
          action: ACTIONS.expenseCategory.create,
          entity_type: "expense_category",
          entity_label: `seed:${key}`,
          changes: {
            template: key,
            count: created.length,
            codes: created.map((row) => row.code),
          },
        });
      }
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(error);
      if (status === 500) console.error("Error seeding expense categories", error);
      res.status(status).json({ message });
    }
  };

  // PUT /api/expense-categories/reorder
  const reorderExpenseCategories = async (req, res) => {
    try {
      const { orderedIds } = req.body ?? {};
      const problem = invalidOrderedIds(orderedIds);
      if (problem) return res.status(400).json({ message: problem });

      await sql.transaction(
        orderedIds.map(
          (id, index) => sql`
            UPDATE expense_categories
            SET sort_order = ${index + 1}
            WHERE id = ${Number(id)} AND shop_id = ${req.shopId} AND deleted_at IS NULL
          `
        )
      );

      const categories = await selectOrdered(sql, req.shopId);
      res.status(200).json(categories);

      recordAudit(req, {
        action: ACTIONS.expenseCategory.reorder,
        entity_type: "expense_category",
        entity_label: `${orderedIds.length} categories`,
        changes: { orderedIds: orderedIds.map(Number) },
      });
    } catch (error) {
      console.error("Error reordering expense categories", error);
      res.status(500).json({ message: "Internal Server Error" });
    }
  };

  // PUT /api/expense-categories/:id
  const updateExpenseCategory = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(404).json({ message: "Expense category not found" });
      }

      const name =
        req.body?.name !== undefined
          ? normalizeCategoryName(req.body.name)
          : null;
      const isActive = parseOptionalIsActive(req.body?.is_active);

      const [before] = await sql`
        SELECT * FROM expense_categories
        WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
      `;
      if (!before) {
        return res.status(404).json({ message: "Expense category not found" });
      }

      const updated = await sql`
        UPDATE expense_categories
        SET name = COALESCE(${name}, name),
            is_active = COALESCE(${isActive === undefined ? null : isActive}, is_active)
        WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
        RETURNING *
      `;
      if (updated.length === 0) {
        return res.status(404).json({ message: "Expense category not found" });
      }

      res.status(200).json(updated[0]);

      recordAudit(req, {
        action: ACTIONS.expenseCategory.update,
        entity_type: "expense_category",
        entity_id: updated[0].id,
        entity_label: updated[0].code,
        changes: diff(before, updated[0], ["name", "is_active"]),
      });
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(error);
      if (status === 500) console.error("Error updating expense category", error);
      res.status(status).json({ message });
    }
  };

  // DELETE /api/expense-categories/:id
  const deleteExpenseCategory = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(404).json({ message: "Expense category not found" });
      }

      const deleteReason = normalizeDeleteReason(req.body);
      const deleted = await sql`
        UPDATE expense_categories
        SET deleted_at = NOW(),
            deleted_by = ${req.user?.id ?? null},
            delete_reason = ${deleteReason}
        WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
        RETURNING *
      `;
      if (deleted.length === 0) {
        return res.status(404).json({ message: "Expense category not found" });
      }

      res.status(200).json({ message: "Expense category deleted successfully" });

      recordAudit(req, {
        action: ACTIONS.expenseCategory.delete,
        entity_type: "expense_category",
        entity_id: deleted[0].id,
        entity_label: deleted[0].code,
        changes: {
          code: deleted[0].code,
          name: deleted[0].name,
          is_active: deleted[0].is_active,
          delete_reason: deleted[0].delete_reason ?? deleteReason,
        },
      });
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(error);
      if (status === 500) console.error("Error deleting expense category", error);
      res.status(status).json({ message });
    }
  };

  return {
    getExpenseCategories,
    createExpenseCategory,
    seedExpenseCategories,
    reorderExpenseCategories,
    updateExpenseCategory,
    deleteExpenseCategory,
  };
};

export const {
  getExpenseCategories,
  createExpenseCategory,
  seedExpenseCategories,
  reorderExpenseCategories,
  updateExpenseCategory,
  deleteExpenseCategory,
} = makeExpenseCategoryHandlers(defaultSql, defaultRecordAudit);
