# MultiPOS Accepted Gaps

Known limitations accepted during the MultiPOS cutover and hardening (Ticket 12), documented so future maintainers know they are deliberate design decisions rather than accidental omissions.

---

## 1. Reporting is not enforced server-side

- **What it is:** There is no dedicated reporting endpoint on the backend. The Reporting page derives all totals and breakdowns in the browser from closed sales and open sales, both of which `worker` accounts are permitted to read for till operations and reprints. Hiding the Reporting navigation link from workers is a UI convenience, not an authorization boundary.
- **Why it was accepted:** Workers must be able to read open and closed sales at the counter (to manage active orders, reprint receipts, and revert payments), and introducing a separate aggregate reporting endpoint was outside the MultiPOS cutover scope.
- **What closing it would take:** Either restrict workers' access to historical closed-sales lists (e.g., limiting workers to recent/today sales only) or build a manager-and-up aggregate reporting endpoint on the backend and move calculation off the client.

---

## 2. User deactivation is not immediate for active access tokens

- **What it is:** `requireAuth` verifies the JWT signature and claims without querying PostgreSQL. Consequently, a deactivated user's existing access token remains valid until its TTL expires (up to 60 minutes under the default `ACCESS_TOKEN_TTL=60m`).
- **Why it was accepted:** Keeping `requireAuth` database-free preserves a single-query hot path for till operations. Deactivation immediately bumps `token_version` and rejects any `/api/auth/refresh` attempt, bounding the remaining window to the access token lifetime.
- **What closing it would take:** Check `users.is_active` and `token_version` against the database (or a short-lived in-memory/Redis revocation cache) inside `requireAuth` on every request, or shorten `ACCESS_TOKEN_TTL`.

---

## 3. Sale lines reference inventory by name string

- **What it is:** Line items stored in `open_sales.items` and `closed_sales.items` (JSONB) reference inventory items by `item_name` string rather than an `inventory.id` foreign key. Renaming an inventory item orphans historical sale line references and prevents stock updates from matching renamed historical lines.
- **Why it was accepted:** This schema predates MultiPOS and changing it requires migrating live historical JSONB payloads across production sales rows, which was deliberately kept out of scope to guarantee zero-data-loss cutover.
- **What closing it would take:** Add `inventory_id` references into sale line items, run a backfill migration matching existing JSONB item names per `shop_id` to `inventory.id`, and update sale creation/update/revert/reporting paths to key off `inventory_id`.

---

## 4. The default receipt logo is hotlinked

- **What it is:** When a shop has not uploaded an embedded logo, printed receipts fall back to an external URL (or configurable URL), meaning receipt rendering depends on that external image host being reachable at print time.
- **Why it was accepted:** Ticket 09 added per-shop logo upload/storage (`shops.logo` binary / configurable shop profile) so shops can store logos directly in the database, which serves as the precondition without altering the legacy default fallback URL.
- **What closing it would take:** Replace the default external fallback URL with an embedded local asset or data URI bundled with the frontend, or require uploaded per-shop logos during onboarding.
