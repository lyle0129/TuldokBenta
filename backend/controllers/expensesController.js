import { sql as defaultSql } from "../config/db.js";
import {
  recordAudit as defaultRecordAudit,
  auditQuery as defaultAuditQuery,
  makeAuditQuery,
  diff,
  ACTIONS,
} from "../utils/audit.js";
import { badRequest } from "../utils/saleItems.js";
import { normalizeDeleteReason } from "../utils/softDelete.js";
import {
  normalizeCategoryName,
  parsePositiveIntId,
  parseCategoryIdInput,
  parseExpenseDate,
  parseIsAdjustment,
  parseExpenseAmount,
  normalizeExpenseNotes,
  parseExpenseSource,
  assertExpenseCategoryExists,
  parseExpenseListQuery,
  parsePaginatedFlag,
  DEFAULT_EXPENSE_PAGE_SIZE,
  escapeLikePattern,
  parseImportCheckHashes,
  allocateUniqueCategoryCode,
  parseBulkImportRows,
  toExpenseErrorResponse,
} from "../utils/expenses.js";

const formatExpenseLabel = (row) =>
  `${row.category_name} (₱${Number(row.amount).toFixed(2)})`;

const toAuditSnapshot = (row) => ({
  expense_date: row.expense_date,
  category_id:
    row.category_id === undefined || row.category_id === null
      ? null
      : Number(row.category_id),
  category_name: row.category_name,
  amount: Number(row.amount),
  notes: row.notes ?? null,
  is_adjustment: Boolean(row.is_adjustment),
});

/**
 * Builds expense ledger route handlers around injected `sql`, `recordAudit`,
 * and `auditQuery` dependencies so routes and controllers can be unit-tested
 * without a live DB.
 */
export const makeExpenseHandlers = (
  sql,
  recordAudit,
  auditQuery = sql === defaultSql ? defaultAuditQuery : makeAuditQuery(sql)
) => {
  // GET /api/expenses
  const getExpenses = async (req, res) => {
    try {
      const { from, to, category_id: categoryId, source, q, limit, offset } =
        parseExpenseListQuery(req.query);
      const paginated = parsePaginatedFlag(req.query?.paginated);

      const likePattern = q ? `%${escapeLikePattern(q)}%` : null;

      if (paginated) {
        const pageLimit = limit ?? DEFAULT_EXPENSE_PAGE_SIZE;
        const pageQuery = sql`
          SELECT
            e.id,
            e.shop_id,
            TO_CHAR(e.expense_date, 'YYYY-MM-DD') AS expense_date,
            e.recorded_at,
            e.category_id,
            e.category_name,
            e.amount,
            e.notes,
            e.is_adjustment,
            e.source,
            e.import_hash,
            e.created_by,
            u.username AS created_by_username,
            e.created_at,
            e.updated_at
          FROM expenses e
          LEFT JOIN users u ON u.id = e.created_by
          WHERE e.shop_id = ${req.shopId}
            AND e.deleted_at IS NULL
            AND (${from}::date IS NULL OR e.expense_date >= ${from}::date)
            AND (${to}::date IS NULL OR e.expense_date <= ${to}::date)
            AND (${categoryId}::int IS NULL OR e.category_id = ${categoryId})
            AND (${source}::text IS NULL OR e.source = ${source})
            AND (
              ${likePattern}::text IS NULL
              OR e.category_name ILIKE ${likePattern} ESCAPE '!'
              OR COALESCE(e.notes, '') ILIKE ${likePattern} ESCAPE '!'
            )
          ORDER BY e.expense_date DESC, e.id DESC
          LIMIT ${pageLimit} OFFSET ${offset}
        `;

        const summaryQuery = sql`
          SELECT
            COUNT(*)::int AS total_count,
            COALESCE(SUM(e.amount), 0)::float8 AS total_amount,
            COUNT(*) FILTER (WHERE NOT e.is_adjustment)::int AS regular_count,
            COALESCE(SUM(e.amount) FILTER (WHERE NOT e.is_adjustment), 0)::float8 AS regular_total,
            COUNT(*) FILTER (WHERE e.is_adjustment)::int AS adjustment_count,
            COALESCE(SUM(e.amount) FILTER (WHERE e.is_adjustment), 0)::float8 AS adjustment_total
          FROM expenses e
          WHERE e.shop_id = ${req.shopId}
            AND e.deleted_at IS NULL
            AND (${from}::date IS NULL OR e.expense_date >= ${from}::date)
            AND (${to}::date IS NULL OR e.expense_date <= ${to}::date)
            AND (${categoryId}::int IS NULL OR e.category_id = ${categoryId})
            AND (${source}::text IS NULL OR e.source = ${source})
            AND (
              ${likePattern}::text IS NULL
              OR e.category_name ILIKE ${likePattern} ESCAPE '!'
              OR COALESCE(e.notes, '') ILIKE ${likePattern} ESCAPE '!'
            )
        `;

        const [rows, summaryRows] = await Promise.all([pageQuery, summaryQuery]);
        const agg = summaryRows?.[0] ?? {};
        const totalCount = Number(agg.total_count) || 0;
        const round2 = (v) => Number((Number(v) || 0).toFixed(2)) || 0;

        return res.status(200).json({
          items: rows,
          total: totalCount,
          limit: pageLimit,
          offset,
          summary: {
            total: round2(agg.total_amount),
            count: totalCount,
            regularTotal: round2(agg.regular_total),
            regularCount: Number(agg.regular_count) || 0,
            adjustmentTotal: round2(agg.adjustment_total),
            adjustmentCount: Number(agg.adjustment_count) || 0,
          },
        });
      }

      const rows =
        limit === null
          ? await sql`
              SELECT
                e.id,
                e.shop_id,
                TO_CHAR(e.expense_date, 'YYYY-MM-DD') AS expense_date,
                e.recorded_at,
                e.category_id,
                e.category_name,
                e.amount,
                e.notes,
                e.is_adjustment,
                e.source,
                e.import_hash,
                e.created_by,
                u.username AS created_by_username,
                e.created_at,
                e.updated_at
              FROM expenses e
              LEFT JOIN users u ON u.id = e.created_by
              WHERE e.shop_id = ${req.shopId}
                AND e.deleted_at IS NULL
                AND (${from}::date IS NULL OR e.expense_date >= ${from}::date)
                AND (${to}::date IS NULL OR e.expense_date <= ${to}::date)
                AND (${categoryId}::int IS NULL OR e.category_id = ${categoryId})
                AND (${source}::text IS NULL OR e.source = ${source})
                AND (
                  ${likePattern}::text IS NULL
                  OR e.category_name ILIKE ${likePattern} ESCAPE '!'
                  OR COALESCE(e.notes, '') ILIKE ${likePattern} ESCAPE '!'
                )
              ORDER BY e.expense_date DESC, e.id DESC
            `
          : await sql`
              SELECT
                e.id,
                e.shop_id,
                TO_CHAR(e.expense_date, 'YYYY-MM-DD') AS expense_date,
                e.recorded_at,
                e.category_id,
                e.category_name,
                e.amount,
                e.notes,
                e.is_adjustment,
                e.source,
                e.import_hash,
                e.created_by,
                u.username AS created_by_username,
                e.created_at,
                e.updated_at
              FROM expenses e
              LEFT JOIN users u ON u.id = e.created_by
              WHERE e.shop_id = ${req.shopId}
                AND e.deleted_at IS NULL
                AND (${from}::date IS NULL OR e.expense_date >= ${from}::date)
                AND (${to}::date IS NULL OR e.expense_date <= ${to}::date)
                AND (${categoryId}::int IS NULL OR e.category_id = ${categoryId})
                AND (${source}::text IS NULL OR e.source = ${source})
                AND (
                  ${likePattern}::text IS NULL
                  OR e.category_name ILIKE ${likePattern} ESCAPE '!'
                  OR COALESCE(e.notes, '') ILIKE ${likePattern} ESCAPE '!'
                )
              ORDER BY e.expense_date DESC, e.id DESC
              LIMIT ${limit} OFFSET ${offset}
            `;

      res.status(200).json(rows);
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(error);
      if (status === 500) console.error("Error fetching expenses", error);
      res.status(status).json({ message });
    }
  };

  // POST /api/expenses
  const createExpense = async (req, res) => {
    try {
      const body = req.body ?? {};
      const expenseDate = parseExpenseDate(body.expense_date);
      const isAdjustment = parseIsAdjustment(body.is_adjustment, false);
      const amount = parseExpenseAmount(body.amount, { isAdjustment });
      const notes = normalizeExpenseNotes(body.notes);
      const source = parseExpenseSource(body.source, "manual");

      let resolvedCategoryId = null;
      let resolvedCategoryName;

      const hasCategoryId =
        body.category_id !== undefined &&
        body.category_id !== null &&
        body.category_id !== "";

      if (hasCategoryId) {
        const categoryId = parseCategoryIdInput(body.category_id);
        const categoryRows = await sql`
          SELECT id, name
          FROM expense_categories
          WHERE id = ${categoryId} AND shop_id = ${req.shopId} AND deleted_at IS NULL
        `;
        const category = assertExpenseCategoryExists(categoryRows);
        resolvedCategoryId = category.id;
        resolvedCategoryName = category.name;
      } else if (
        body.category_name !== undefined &&
        body.category_name !== null &&
        String(body.category_name).trim() !== ""
      ) {
        resolvedCategoryName = normalizeCategoryName(
          body.category_name,
          "Category name"
        );
      } else {
        throw badRequest("Category is required");
      }

      const [created] = await sql`
        INSERT INTO expenses (
          shop_id, expense_date, category_id, category_name,
          amount, notes, is_adjustment, source, created_by
        )
        VALUES (
          ${req.shopId},
          ${expenseDate}::date,
          ${resolvedCategoryId},
          ${resolvedCategoryName},
          ${amount},
          ${notes},
          ${isAdjustment},
          ${source},
          ${req.user?.id ?? null}
        )
        RETURNING
          id,
          shop_id,
          TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
          recorded_at,
          category_id,
          category_name,
          amount,
          notes,
          is_adjustment,
          source,
          import_hash,
          created_by,
          created_at,
          updated_at
      `;

      res.status(201).json(created);

      recordAudit(req, {
        action: ACTIONS.expense.create,
        entity_type: "expense",
        entity_id: created.id,
        entity_label: formatExpenseLabel(created),
        changes: {
          ...toAuditSnapshot(created),
          source: created.source,
        },
      });
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(error);
      if (status === 500) console.error("Error creating expense", error);
      res.status(status).json({ message });
    }
  };

  // PUT /api/expenses/:id
  const updateExpense = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(404).json({ message: "Expense not found" });
      }

      const [before] = await sql`
        SELECT
          id,
          shop_id,
          TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
          category_id,
          category_name,
          amount,
          notes,
          is_adjustment,
          source
        FROM expenses
        WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
      `;
      if (!before) {
        return res.status(404).json({ message: "Expense not found" });
      }

      const body = req.body ?? {};
      const has = (key) => Object.hasOwn(body, key);

      const nextExpenseDate = has("expense_date")
        ? parseExpenseDate(body.expense_date)
        : before.expense_date;

      const nextIsAdjustment = has("is_adjustment")
        ? parseIsAdjustment(body.is_adjustment)
        : Boolean(before.is_adjustment);

      const nextAmount = parseExpenseAmount(
        has("amount") ? body.amount : Number(before.amount),
        { isAdjustment: nextIsAdjustment }
      );

      const nextNotes = has("notes")
        ? normalizeExpenseNotes(body.notes)
        : before.notes ?? null;

      let nextCategoryId = before.category_id ?? null;
      let nextCategoryName = before.category_name;

      if (has("category_id")) {
        if (body.category_id === null || body.category_id === "") {
          if (!has("category_name") || !String(body.category_name ?? "").trim()) {
            throw badRequest(
              "category_name is required when clearing category_id"
            );
          }
          nextCategoryId = null;
          nextCategoryName = normalizeCategoryName(
            body.category_name,
            "Category name"
          );
        } else {
          const categoryId = parseCategoryIdInput(body.category_id);
          const categoryRows = await sql`
            SELECT id, name
            FROM expense_categories
            WHERE id = ${categoryId} AND shop_id = ${req.shopId} AND deleted_at IS NULL
          `;
          const category = assertExpenseCategoryExists(categoryRows);
          nextCategoryId = category.id;
          nextCategoryName = category.name;
        }
      } else if (has("category_name")) {
        nextCategoryName = normalizeCategoryName(
          body.category_name,
          "Category name"
        );
        if (nextCategoryName !== before.category_name) {
          nextCategoryId = null;
        }
      }

      const updated = await sql`
        UPDATE expenses
        SET expense_date = ${nextExpenseDate}::date,
            category_id = ${nextCategoryId},
            category_name = ${nextCategoryName},
            amount = ${nextAmount},
            notes = ${nextNotes},
            is_adjustment = ${nextIsAdjustment},
            updated_at = NOW()
        WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
        RETURNING
          id,
          shop_id,
          TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
          recorded_at,
          category_id,
          category_name,
          amount,
          notes,
          is_adjustment,
          source,
          import_hash,
          created_by,
          created_at,
          updated_at
      `;
      if (updated.length === 0) {
        return res.status(404).json({ message: "Expense not found" });
      }

      res.status(200).json(updated[0]);

      recordAudit(req, {
        action: ACTIONS.expense.update,
        entity_type: "expense",
        entity_id: updated[0].id,
        entity_label: formatExpenseLabel(updated[0]),
        changes: diff(toAuditSnapshot(before), toAuditSnapshot(updated[0]), [
          "expense_date",
          "category_id",
          "category_name",
          "amount",
          "notes",
          "is_adjustment",
        ]),
      });
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(error);
      if (status === 500) console.error("Error updating expense", error);
      res.status(status).json({ message });
    }
  };

  // DELETE /api/expenses/:id
  const deleteExpense = async (req, res) => {
    try {
      const id = parsePositiveIntId(req.params?.id);
      if (!id) {
        return res.status(404).json({ message: "Expense not found" });
      }

      const deleteReason = normalizeDeleteReason(req.body);
      const deleted = await sql`
        UPDATE expenses
        SET deleted_at = NOW(),
            deleted_by = ${req.user?.id ?? null},
            delete_reason = ${deleteReason}
        WHERE id = ${id} AND shop_id = ${req.shopId} AND deleted_at IS NULL
        RETURNING
          id,
          shop_id,
          TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
          category_id,
          category_name,
          amount,
          notes,
          is_adjustment,
          source,
          delete_reason
      `;
      if (deleted.length === 0) {
        return res.status(404).json({ message: "Expense not found" });
      }

      res.status(200).json({ message: "Expense deleted successfully" });

      recordAudit(req, {
        action: ACTIONS.expense.delete,
        entity_type: "expense",
        entity_id: deleted[0].id,
        entity_label: formatExpenseLabel(deleted[0]),
        changes: {
          ...toAuditSnapshot(deleted[0]),
          source: deleted[0].source,
          delete_reason: deleted[0].delete_reason ?? deleteReason,
        },
      });
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(error);
      if (status === 500) console.error("Error deleting expense", error);
      res.status(status).json({ message });
    }
  };

  // POST /api/expenses/import/check
  const checkExpenseImportHashes = async (req, res) => {
    try {
      const hashes = parseImportCheckHashes(req.body?.hashes);
      const rows = await sql`
        SELECT import_hash
        FROM expenses
        WHERE shop_id = ${req.shopId}
          AND import_hash = ANY(${hashes})
          AND deleted_at IS NULL
      `;

      res.status(200).json({
        existingHashes: rows.map((r) => r.import_hash).filter(Boolean),
      });
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(error);
      if (status === 500) console.error("Error checking import hashes", error);
      res.status(status).json({ message });
    }
  };

  // POST /api/expenses/import
  const importExpenses = async (req, res) => {
    try {
      const { rows, totalAmount, dateRange } = parseBulkImportRows(
        req.body?.rows
      );

      const existingCategories = await sql`
        SELECT id, code, name, sort_order
        FROM expense_categories
        WHERE shop_id = ${req.shopId} AND deleted_at IS NULL
        ORDER BY sort_order ASC, id ASC
      `;

      const byLowerName = new Map();
      const usedCodes = new Set();
      let maxSortOrder = 0;

      for (const cat of existingCategories) {
        const key = String(cat.name || "").trim().toLowerCase();
        if (key && !byLowerName.has(key)) {
          byLowerName.set(key, { id: Number(cat.id), name: cat.name });
        }
        if (cat.code) usedCodes.add(cat.code);
        const sortOrder = Number(cat.sort_order) || 0;
        if (sortOrder > maxSortOrder) maxSortOrder = sortOrder;
      }

      const missingSpecs = [];
      const pendingByLowerName = new Map();

      for (const row of rows) {
        const lower = row.category_name.toLowerCase();
        if (byLowerName.has(lower) || pendingByLowerName.has(lower)) {
          continue;
        }
        const code = allocateUniqueCategoryCode(row.category_name, usedCodes);
        maxSortOrder += 1;
        const spec = {
          lower,
          code,
          name: row.category_name,
          sort_order: maxSortOrder,
          id: null,
        };
        missingSpecs.push(spec);
        pendingByLowerName.set(lower, spec);
      }

      if (missingSpecs.length > 0) {
        const allocated = await sql`
          SELECT nextval(pg_get_serial_sequence('expense_categories', 'id'))::int AS id
          FROM generate_series(1, ${missingSpecs.length})
        `;
        for (let i = 0; i < missingSpecs.length; i += 1) {
          const id = Number(allocated[i]?.id);
          if (!Number.isSafeInteger(id) || id <= 0) {
            throw new Error("Failed to allocate expense category id");
          }
          missingSpecs[i].id = id;
          byLowerName.set(missingSpecs[i].lower, {
            id,
            name: missingSpecs[i].name,
          });
        }
      }

      const categoryInsertQueries = missingSpecs.map(
        (cat) => sql`
          INSERT INTO expense_categories (
            id, shop_id, code, name, sort_order, is_active
          )
          VALUES (
            ${cat.id},
            ${req.shopId},
            ${cat.code},
            ${cat.name},
            ${cat.sort_order},
            TRUE
          )
          RETURNING id, shop_id, code, name, sort_order, is_active, created_at
        `
      );

      const expenseInsertQueries = rows.map((row) => {
        const resolved = byLowerName.get(row.category_name.toLowerCase());
        return sql`
          INSERT INTO expenses (
            shop_id,
            expense_date,
            recorded_at,
            category_id,
            category_name,
            amount,
            notes,
            is_adjustment,
            source,
            import_hash,
            created_by
          )
          VALUES (
            ${req.shopId},
            ${row.expense_date}::date,
            COALESCE(${row.recorded_at}::timestamp, NOW()),
            ${resolved.id},
            ${resolved.name},
            ${row.amount},
            ${row.notes},
            ${row.is_adjustment},
            'csv_import',
            ${row.import_hash},
            ${req.user?.id ?? null}
          )
          RETURNING
            id,
            shop_id,
            TO_CHAR(expense_date, 'YYYY-MM-DD') AS expense_date,
            recorded_at,
            category_id,
            category_name,
            amount,
            notes,
            is_adjustment,
            source,
            import_hash,
            created_by,
            created_at,
            updated_at
        `;
      });

      const categoriesCreatedNames = missingSpecs.map((c) => c.name);
      const auditInsert = auditQuery(req, {
        action: ACTIONS.expense.bulkImport,
        entity_type: "expense",
        entity_id: null,
        entity_label: `CSV import (${rows.length} ${rows.length === 1 ? "row" : "rows"})`,
        changes: {
          count: rows.length,
          total_amount: totalAmount,
          date_range: dateRange,
          categories_created: categoriesCreatedNames,
        },
      });

      const results = await sql.transaction([
        ...categoryInsertQueries,
        ...expenseInsertQueries,
        auditInsert,
      ]);

      const createdCategories = results
        .slice(0, missingSpecs.length)
        .map((r) => (Array.isArray(r) ? r[0] : r))
        .filter(Boolean);
      const createdExpenses = results
        .slice(missingSpecs.length, missingSpecs.length + rows.length)
        .map((r) => (Array.isArray(r) ? r[0] : r))
        .filter(Boolean);

      res.status(201).json({
        importedCount: createdExpenses.length || rows.length,
        totalAmount,
        dateRange,
        categoriesCreated: createdCategories,
        expenses: createdExpenses,
      });
    } catch (error) {
      const { status, message } = toExpenseErrorResponse(
        error,
        "One or more rows have already been imported into this shop"
      );
      if (status === 500) console.error("Error importing expenses", error);
      res.status(status).json({ message });
    }
  };

  return {
    getExpenses,
    createExpense,
    updateExpense,
    deleteExpense,
    checkExpenseImportHashes,
    importExpenses,
  };
};

export const {
  getExpenses,
  createExpense,
  updateExpense,
  deleteExpense,
  checkExpenseImportHashes,
  importExpenses,
} = makeExpenseHandlers(defaultSql, defaultRecordAudit, defaultAuditQuery);
