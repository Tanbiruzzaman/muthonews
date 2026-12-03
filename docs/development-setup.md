# Development setup

## Prerequisites

Install Node.js 22 or newer and pnpm 9.15.9. Install PostgreSQL locally using your operating system's package manager or the [official PostgreSQL downloads](https://www.postgresql.org/download/). On Debian or Ubuntu, for example:

```sh
sudo apt update
sudo apt install postgresql postgresql-contrib
sudo systemctl enable --now postgresql
```

Make sure the PostgreSQL service is running before continuing.

## Create the development database

Create a PostgreSQL role and database for local development. For a local installation using the default `postgres` role:

```sh
sudo -u postgres createuser --createdb postgres
sudo -u postgres psql -c "ALTER USER postgres WITH PASSWORD 'postgres';"
sudo -u postgres createdb --owner=postgres muthonews
```

If the `postgres` role already exists, skip `createuser`. You can use a different role, password, or database; make the connection string below match those values.

## Configure environment files

From the repository root, copy the examples:

```sh
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

Set `DATABASE_URL` in `apps/api/.env` to your PostgreSQL connection string. The example value is:

```dotenv
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/muthonews?schema=public"
```

Set `JWT_SECRET` to a private random value of at least 32 characters. Set `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` to the account details for your local seeded administrator; the password must be at least 12 characters. These four API values are required when starting the API. `CORS_ORIGINS` in `apps/api/.env` controls browser origins allowed to call the API. `PUBLIC_API_URL` in `apps/web/.env` and `apps/newsroom/.env` points each frontend at the versioned API. `PUBLIC_SITE_URL` in `apps/web/.env` controls canonical URLs, feeds, robots.txt, and sitemap generation; use `http://localhost:4321` for local development and `https://muthonews.com` in production. The production newsroom and API origins are `https://newsroom.muthonews.com` and `https://api.muthonews.com`.

## Install dependencies, migrate, and seed

From the repository root:

```sh
pnpm install
pnpm --filter @muthonews/api prisma:generate
pnpm --filter @muthonews/api prisma:deploy
pnpm --filter @muthonews/api prisma:seed
```

`prisma:deploy` applies checked-in migrations that have not yet run. Use it for normal local setup and deployments; it does not create a shadow database. After changing the Prisma schema, create a migration separately with `prisma migrate dev` in an environment where the database role can create a shadow database, then commit the migration before applying it elsewhere. Run the seed after migrations so its tables and columns exist. The seed creates the default roles and permissions, then creates or activates the configured super admin and assigns the Super Admin role.

The canonical permission catalog uses singular resource names: `user.view/create/edit/delete/block/reset_password`; `role.view/create/edit/delete/assign/revoke`; `permission.view/create/edit/delete/assign`; `author.view/create/edit/delete/assign/revoke`; `article.view/create/edit/delete/submit/approve/reject/publish`; `category.view/create/edit/delete/approve`; `media.view/upload/edit/delete/approve`; `settings.view/manage`; and `logs.view/view_hidden/delete/manage_retention/export`. The seed migrates legacy aliases into canonical permissions while preserving role grants, then removes the aliases. The Super Admin role receives every canonical permission. Audit logs older than 30 days are removed at API startup and every 24 hours. Manual permanent deletion is exposed through the authenticated `DELETE /api/v1/audit-logs` endpoint and requires `logs.delete`; deletion and retention cleanup each write an audit event. The database trigger continues to reject content edits and permits deletes only when the application sets its transaction-local authorization marker as part of these flows. Only `hidden_at` and `hidden_by` may be changed on an existing row.

User management is available under `/api/v1/users`. User deletion is a soft delete (`deleted_at` plus inactive status) so audit records and author assignments retain their references. The module preserves the last active Super Admin and last active user with `permission.assign`; block, delete, and role-revoke operations serialize these checks with a PostgreSQL advisory transaction lock. Apply the `20261128000000_user_soft_deletion` migration before deploying the user profile API.

Domain events are stored in `domain_events` and processed by the API worker. See [event processing](./event-processing.md) for retries, consumer idempotency, and operations.

Start the API and frontend in separate terminals:

```sh
pnpm --filter @muthonews/api dev
pnpm --filter @muthonews/web dev
```

The API listens on `http://localhost:3001` by default. Its versioned health endpoint is `GET /api/v1/health`; the legacy `GET /health` alias remains available.
