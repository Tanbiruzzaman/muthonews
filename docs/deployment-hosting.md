# GitHub Actions deployment to Hosting.com

The workflow at `.github/workflows/deploy-hosting.yml` builds on pushes to
`main` and on manual dispatch. GitHub Actions installs dependencies, generates
the Prisma client, builds the API, Newsroom, and Web, and packages the
production artifacts. It creates missing destination directories, uploads
files over SSH with `rsync`, then activates the API Node.js environment and
runs `prisma migrate deploy` from the API directory. It does not install
software or start, restart, or reload apps on
the server. After each successful workflow run, restart the API and Newsroom
using the Hosting.com Node.js Application controls as described under
[Restart procedure](#restart-procedure). This panel action is required for
the deployed Node.js processes to load the uploaded files.

## Hosting.com setup

This setup assumes the Hosting.com account exposes its built-in Node.js
Applications feature for both subdomains. In the control panel, create one
application for each app, select Node.js 24 (or the newest version supported
by the account), and use Production mode. Set the application URL to the
specified subdomain root. The application root/working directory must be the
same absolute path as the corresponding GitHub Actions path below.

| Setting | API | Newsroom | Public website |
| --- | --- | --- | --- |
| URL | `https://api.muthonews.com/` | `https://newsroom.muthonews.com/` | `https://muthonews.com/` |
| Hosting target | Node.js Application | Node.js Application | Static document root (not a Node.js Application) |
| Application root / upload destination | Exact `HOSTING_API_PATH`, e.g. `/home/ACCOUNT/apps/muthonews-api` | Exact `HOSTING_NEWSROOM_PATH`, e.g. `/home/ACCOUNT/apps/muthonews-newsroom` | Exact `HOSTING_WEB_PATH`, e.g. `/home/ACCOUNT/public_html` |
| Startup file | `dist/server.js` | `server.js` | None; static files are served by the web server |
| Uploaded build output | `apps/api/dist/` copied to `<HOSTING_API_PATH>/dist/` | `apps/newsroom/dist/` copied to `<HOSTING_NEWSROOM_PATH>/dist/` | Contents of `apps/web/dist/` copied directly into `<HOSTING_WEB_PATH>/` |
| Mode / runtime | Production, Node.js 24 or newest available | Production, Node.js 24 or newest available | Static hosting |

If the panel asks for an entry/startup file, enter the path shown in the table.
If it asks for a command instead, use `node dist/server.js` for the API and
`node server.js` for the Newsroom, with the matching application root as the
working directory.

The API starts its compiled Fastify server. The Newsroom is a static Astro
site served by Astro Preview; `apps/newsroom/server.js` launches the packaged
Astro CLI and passes through the port supplied by Hosting.com. Do not set a
fixed `PORT` in the application settings. The API binds to `0.0.0.0` and uses
the platform's `PORT` when provided (otherwise its application default).

### Environment variables

Set these in the Node.js Application settings or in a server-side API `.env`
file. Keep the API `.env` outside any repository checkout and never upload it
from GitHub Actions. Application settings are recommended so Hosting.com
passes them to the app process.

**API (`api.muthonews.com`):**

| Name | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `HOST` | `0.0.0.0` |
| `DATABASE_URL` | PostgreSQL connection URL for the production database |
| `JWT_SECRET` | Private random value of at least 32 characters |
| `SUPER_ADMIN_EMAIL` | Production super-admin email address |
| `SUPER_ADMIN_PASSWORD` | Production super-admin password (at least 12 characters) |
| `CORS_ORIGINS` | `https://muthonews.com,https://newsroom.muthonews.com` (add any other browser origins that should call the API) |
| `MUTHO_MEDIA_STORAGE_PATH` | Absolute path to a persistent writable directory, e.g. `/home/ACCOUNT/data/muthonews-media` |

Hosting.com supplies `PORT` to the application; do not enter a hard-coded port.
The database, media directory, and all environment settings must exist before
the first deployment. The deployment account must be able to write the media
directory.

**Newsroom (`newsroom.muthonews.com`):**

| Name | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `PUBLIC_API_URL` | `https://api.muthonews.com/api/v1` |

`PUBLIC_API_URL` is embedded into the browser app during the GitHub Actions
build. Set the matching `PUBLIC_API_URL` Actions variable as described below;
the Node.js application variable documents the public runtime configuration
and is not a substitute for the build variable. Hosting.com supplies
`PORT`; do not enter a hard-coded port.

## Restart procedure

After every successful GitHub Actions run, open the Hosting.com Node.js
Applications page and use its **Restart** action once for the API app and once
for the Newsroom app. This is a required manual action because the workflow
does not call an officially documented Hosting.com restart API. The public
website is static and needs no process restart. Confirm the API health endpoint
and newsroom login after restarting.

## GitHub configuration

Add the following under the repository's **Settings → Secrets and variables →
Actions**. Use repository or environment scoped values as appropriate.

### Required Actions secrets

| Name | Value |
| --- | --- |
| `HOSTING_HOST` | Hosting.com SSH hostname, without `ssh://` or a username. |
| `HOSTING_USER` | SSH account that can write the application and web directories and run the packaged Prisma CLI. |
| `HOSTING_SSH_KEY` | Private key for that account, in OpenSSH format. Add the matching public key to `authorized_keys`. Do not commit the key. |
| `HOSTING_KNOWN_HOSTS` | Pinned SSH host key line(s). Obtain the fingerprint through Hosting.com or another trusted channel, verify it, then store the matching `known_hosts` entry here. |
| `HOSTING_API_PATH` | Absolute API application root, e.g. `/home/ACCOUNT/apps/muthonews-api`. Must match the API Node.js Application root. |
| `HOSTING_NEWSROOM_PATH` | Absolute Newsroom application root, e.g. `/home/ACCOUNT/apps/muthonews-newsroom`. Must match the Newsroom Node.js Application root. |
| `HOSTING_WEB_PATH` | Absolute public website document root, e.g. `/home/ACCOUNT/public_html`. The workflow copies the contents of the Web build output directly into this directory. |
| `HOSTING_NODE_VERSION` | Node.js major version selected for the API in Hosting.com's Node.js Application settings, e.g. `24`. The workflow activates `$HOME/nodevenv/<API_PATH relative to $HOME>/<version>/bin/activate` before running Prisma over SSH. |

Paths must be absolute and contain only letters, numbers, dots, underscores,
hyphens, and slashes. Keep the API and Newsroom roots outside the public Web
document root where possible. The workflow creates these three directories if
they do not exist. It does not create or change the Node.js Applications in
the Hosting.com panel.

### Optional Actions secrets and variables

| Name | Type | Value |
| --- | --- | --- |
| `HOSTING_SSH_PORT` | Secret | SSH port; defaults to `22`. |
| `PUBLIC_API_URL` | Variable | `https://api.muthonews.com/api/v1`, embedded into Web and Newsroom builds. |
| `PUBLIC_SITE_URL` | Variable | `https://muthonews.com`, used for the Web sitemap and canonical URLs. |

Public build URLs belong in Actions variables. Keep credentials and private
keys in Actions secrets. `PUBLIC_API_URL` is needed at build time by both the
Web and Newsroom; `PUBLIC_SITE_URL` is used by the Web build. The Web build
is `apps/web/dist/`, and its contents are uploaded to the root named by
`HOSTING_WEB_PATH` (commonly the domain's `public_html` directory).

## Persistent data and deployment behavior

Deployments are additive: `rsync` transfers changed or new files without
`--delete`, so unrelated existing files are left in place. The workflow
excludes `.env`, `uploads/`, `media/`, and `data/` from transfers at every
destination. The API package contains no repository uploads; configure
`MUTHO_MEDIA_STORAGE_PATH` to point to persistent storage outside the deployed
package. PostgreSQL retains articles, authors, users, and other records. Keep
any other persistent data outside generated package paths. Review and remove
obsolete release files manually only after confirming they are not persistent
data.

After upload, GitHub Actions activates the API's configured cPanel/CloudLinux
Node.js environment before running
`./node_modules/.bin/prisma migrate deploy --schema prisma/schema.prisma` in
the API root. Ordinary non-interactive SSH sessions do not necessarily include
the Node.js Application runtime in `PATH`; the workflow therefore sources the
per-application activation script under `$HOME/nodevenv/` and verifies that
`node` is available before invoking Prisma. Set `HOSTING_NODE_VERSION` to the
same major version selected for the API application in cPanel. The production
artifact includes the Prisma CLI, schema, and checked-in migrations, so the
server does not install dependencies or generate a client. The migration
command applies pending migrations and does nothing when the database is
current. Commit each schema change and migration under `apps/api/prisma`; never
run `prisma migrate reset` against production.

## First deployment

Create the persistent database and media directory, configure the two
Node.js Applications and their environment variables, and set up the SSH
secrets and Actions variables above. Then push to `main` or run **Actions →
Deploy to Hosting.com → Run workflow**. The workflow serializes production
deployments so concurrent runs cannot upload over each other. Once the run
succeeds, restart both applications from the Hosting.com Node.js Applications
page and verify the public site, `https://api.muthonews.com/api/v1/health`, and
Newsroom login.
