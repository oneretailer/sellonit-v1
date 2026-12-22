# Sellonit Backend

Sellonit is a B2B commerce and supply-chain platform. This repository contains a
TypeScript/Express REST API backed by PostgreSQL and Prisma. The implemented
backend currently covers identity, business onboarding, supplier catalogue
management, supplier review, subscription administration, and selected commerce
rules. It is not yet a complete ordering, payment, inventory, or fulfilment
platform.

## Backend highlights

- **Identity and account security:** registration, password login, email and
  phone verification, password reset by one-time code, and database-backed
  sessions. Passwords are hashed with bcrypt; verification tokens are stored as
  hashes and expire. Authenticated requests accept the HttpOnly access-token
  cookie or a Bearer token.
- **Businesses and access control:** retailer/supplier businesses, memberships,
  owner/manager access checks, role/permission guards, and business-scoped data
  access.
- **Supplier onboarding and administration:** profile creation and submission,
  configurable status transitions, admin approval/rejection/suspension and
  reinstatement, review history, and plan assignment. Review changes use
  PostgreSQL transactions and lock the supplier profile row.
- **Supplier catalogue:** product creation with server-generated, business-unique
  SKUs, optional supplier-owned product codes, paginated search, pricing-rule
  configuration in Nigerian kobo, R2-backed product images, and guarded product
  publishing. Images are JPEG/PNG files up to 5 MB, with up to 8 images per
  product; publishing requires an approved supplier, a valid priced variant,
  at least one image, and a default warehouse. Products can be archived and
  restored without deleting their product, variant, stock, or ledger history.
  Publishing and archive/restore transitions are recorded in the audit log.
- **Supplier warehouses and stock:** every business receives a default `MAIN`
  warehouse; the warehouse migration backfills existing businesses. Warehouses
  have business-unique codes, optional addresses and states, and can be
  suspended but not deleted. Active warehouse capacity comes from the
  subscription plan (`maxWarehouses`, currently 1 on both plans); downgrades
  suspend excess warehouses with `PLAN_LIMIT`, and eligible warehouses are
  restored when capacity increases. Suspended warehouses retain stock but
  report zero available quantity and reject adjustments. Suspending a supplier
  suspends its inventory; reinstatement reactivates it. Stock adjustments and
  ledger entries are atomic, including concurrent updates. CSV imports are
  queued as background jobs, set absolute stock totals, checkpoint every
  200-row transaction, and retain row-level errors without blocking valid rows.
- **Commerce rules:** unit-tested retail-price floor/ceiling validation and
  pure order lifecycle guards for payment, fulfilment, shipment, settlement,
  escrow, and final order completion. These guards define allowed state
  changes; they do not execute payments. Supplier-scoped order snapshots,
  guarded state transitions, and plan-gated sales analytics are implemented;
  checkout/payment orchestration is not.

Supplier review events are emitted through an in-process event emitter, not a
durable queue. The readiness endpoint currently returns a static response and
does not check database or Redis connectivity.

## API surface

All routes are mounted under `/api/v1`.

| Area               | Routes                                                                                                                                                                                                                                                                                                                              | Access / capability                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Health             | `GET /health`, `GET /health/ready`                                                                                                                                                                                                                                                                                                  | Liveness and readiness responses                                                                            |
| Identity           | `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `POST /auth/verify-email`, `POST /auth/verify-email-and-login`, `GET /auth/verify-email/:token`, `POST /auth/verify-phone`, `POST /auth/send-phone-verification`, `POST /auth/forgot-password`, `POST /auth/verification-codes/verify`, `POST /auth/reset-password` | Registration, login/logout, session revocation, verification, and password reset                            |
| Current user       | `GET /me`, `PATCH /auth/me`, `PUT /auth/business-intent`                                                                                                                                                                                                                                                                            | Authenticated profile and onboarding intent                                                                 |
| Businesses         | `GET /businesses`, `POST /businesses`                                                                                                                                                                                                                                                                                               | Authenticated user's business memberships                                                                   |
| Supplier profile   | `GET/PUT /supplier/profile`, `POST /supplier/profile/submit`; also available under `/supplier/:businessId/profile` and `/supplier/:businessId/profile/submit`                                                                                                                                                                       | Supplier membership required                                                                                |
| Supplier analytics | `GET /supplier/analytics?from=YYYY-MM-DD&to=YYYY-MM-DD`; also available under `/supplier/:businessId/analytics`                                                                                                                                                                                                                     | Supplier owner/manager; active Enterprise or Enterprise Plus subscription                                   |
| Supplier products  | `GET/POST /supplier/products`, `GET/PATCH /supplier/products/:id`, `PUT /supplier/products/:id/pricing-rule`, `POST /supplier/products/:id/{archive,restore}`, `POST /supplier/products/:productId/publish`, `POST /supplier/uploads/product-images`, `DELETE /supplier/uploads/product-images/:imageId`                            | Requires `X-Business-Id` (or request `businessId` where supported) and product/pricing permissions          |
| Warehouses         | `GET/POST /supplier/warehouses`, `PATCH /supplier/warehouses/:warehouseId`, `POST .../:warehouseId/{suspend,activate}`                                                                                                                                                                                                              | Plan-limited active warehouses; `MAIN` is default and cannot be suspended                                   |
| Inventory          | `GET /supplier/inventory`, `POST /supplier/inventory/adjustments`, `GET /supplier/inventory/:variantId/ledger`, `POST /supplier/inventory/import`, `GET /supplier/inventory/imports/:jobId`                                                                                                                                         | CSV uploads return `202`; BullMQ worker sets absolute counts in 200-row transactions and reports row errors |
| Admin              | `GET /admin/suppliers`, `GET /admin/suppliers/:id`, `POST /admin/suppliers/:id/{approve,reject,suspend,reinstate}`, `POST /admin/businesses/:id/subscription/change`                                                                                                                                                                | Requires the corresponding admin read/write permission                                                      |

Protected endpoints use session authentication. Admin and catalogue routes also
apply permission checks; supplier operations additionally verify business
membership or ownership. See the route files for the exact HTTP methods and
request shapes.

Product creation requires a positive integer `basePriceKobo` in the
`defaultVariant` object. Sellonit generates `defaultVariant.sku` and returns it
with the product; clients must not send or change that SKU. Suppliers may
optionally include their existing product code as `defaultVariant.supplierSku`.
It is unique within the supplier's business and can be omitted or set to `null`
when clearing it. Existing variant SKUs are preserved during migration and
copied into `supplierSku` for continuity. Pricing rule amounts are also integer
kobo; `maxMarkupKobo: null` means no ceiling and zero means the retailer price
must equal the base price. The API contract is
[`docs/openapi.yaml`](../../docs/openapi.yaml), and its shared TypeScript types
are generated into `packages/shared/src/api.d.ts` with `npm run generate:api`.

## Current scope and next work

The API does **not** yet provide checkout, payment-provider webhook,
inventory-reservation, shipment, or settlement endpoints. Trusted commerce
services can persist supplier order snapshots through
`modules/supplier-analytics/supplier-orders.service.ts`; no public endpoint
accepts supplier-submitted sales. Until checkout/settlement calls that service,
the analytics endpoint correctly reports no order sales. Inventory CSV imports
update on-hand quantities but do not reserve stock for orders. The root OpenAPI
contract should be kept aligned as the implemented route surface evolves.

CSV uploads use local disk storage by default (`.data/inventory-imports` from
the repository root). Docker Compose shares a volume between the API and worker.
For production, set `IMPORT_STORAGE_DRIVER=s3` and configure the `IMPORT_S3_*`
environment variables; an S3-compatible endpoint can be supplied for MinIO or
other compatible object stores.

Supplier product images use Cloudflare R2 through its S3-compatible API. Create
a bucket and a bucket-scoped Object Read & Write token, then set
`R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and
`R2_PUBLIC_BASE_URL` in the API environment. The public base URL should be an
HTTPS custom domain in production; uploaded images are read directly from that
public URL. Never commit the credentials or put them in the frontend.

## Resume-ready summary

**Sellonit — Backend Engineering**

- Built a TypeScript/Express REST API with PostgreSQL and Prisma for account
  management, retailer/supplier onboarding, supplier catalogue operations, and
  administrative workflows.
- Implemented cookie/Bearer session authentication, email and phone
  verification, password recovery, business-scoped authorization, and
  role/permission checks.
- Developed transactional supplier approval workflows with validated state
  transitions, reviewer audit history, and subscription-plan assignment.
- Added supplier product publishing requirements and kobo-based pricing limits,
  plus unit-tested commerce lifecycle rules for multi-supplier settlement and
  order completion.

Adjust these bullets to reflect your specific contribution and ownership.

## Local development

From the repository root, install dependencies and configure the root `.env`
using [`.env.example`](../../.env.example). PostgreSQL is required for the API;
the repository's local infrastructure can be started with `npm run infra:up`.

```bash
npm run db:generate
npm run db:deploy
npm run db:seed
npm run dev:api
```

The API listens on `API_HOST` and `API_PORT` (defaults are documented in
`.env.example`). Email verification uses Resend when configured; phone
verification uses Twilio. Relevant scripts can also be run from this workspace:

| Script                                     | Purpose                                                        |
| ------------------------------------------ | -------------------------------------------------------------- |
| `npm run dev`                              | Run the API in `tsx` watch mode                                |
| `npm run build` / `npm start`              | Compile TypeScript / run the compiled API                      |
| `npm run typecheck`                        | Type-check the API                                             |
| `npm test`                                 | Run API unit tests                                             |
| `npm run test:integration`                 | Run integration tests                                          |
| `npm run db:generate`                      | Generate the Prisma client                                     |
| `npm run db:migrate` / `npm run db:deploy` | Create development migrations / apply committed migrations     |
| `npm run db:seed`                          | Seed roles, permissions, plans, transitions, and admin account |

## Implementation layout

```text
src/
  http/                 Express routes and authentication/permission middleware
  infrastructure/       Prisma PostgreSQL client
  modules/
    admin/               Supplier review and subscription administration
    auth/                Registration, sessions, verification, password reset
    businesses/          Business creation and membership listing
    orders/              Pure commercial lifecycle guards and tests
    supplier-analytics/  Supplier order snapshots and plan-gated analytics
    pricing/             Retail price validation and tests
    supplier-products/   Catalogue, pricing rules, and publishing
    supplier-warehouses/ Supplier warehouse management and business limit
    inventory/           Stock adjustments, availability, and append-only ledger
    suppliers/           Supplier profiles, approval workflow, events
    tenancy/             Business membership and ownership checks
prisma/
  schema/                Multi-file Prisma schema
  migrations/            Versioned PostgreSQL migrations
```

The API package uses Express 5, TypeScript, Prisma 7, PostgreSQL, Vitest,
Resend, and Twilio. The Prisma client is generated into `src/generated/prisma`.
