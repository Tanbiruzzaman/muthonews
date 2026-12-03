import assert from "node:assert/strict";
import { after, before, test } from "node:test";
process.env.PUBLIC_SITE_REBUILD_WEBHOOK_URL ??= "https://rebuild.test/hook";
const rebuildCalls: { idempotencyKey: string | undefined }[] = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (_input, init) => {
  const headers = new Headers(init?.headers);
  rebuildCalls.push({ idempotencyKey: headers.get("Idempotency-Key") ?? undefined });
  return new Response(null, { status: 204 });
};
const [{ buildApp }, { prisma }, { hashPassword }, { processNextEvent }] = await Promise.all([
  import("../src/app.js"), import("../src/db/prisma.js"), import("../src/utils/password.js"), import("../src/events/event-worker.js"),
]);
const [{ permissionNames }, { userHasPermission }] = await Promise.all([
  import("../src/constants/permissions.js"), import("../src/middleware/require-permission.js"),
]);
const app = buildApp();
let adminToken = "";
let adminId = "";
let articleId = "";
let submittedArticleId = "";
let reporterToken = "";
const unique = `production-audit-${Date.now()}`;

async function request(method: string, url: string, payload?: unknown, token = adminToken) {
  return app.inject({ method, url, ...(payload === undefined ? {} : { payload }), headers: token ? { authorization: `Bearer ${token}` } : {} });
}

before(async () => {
  assert.match(process.env.DATABASE_URL ?? "", /test/i, "integration tests refuse a non-test database");
  await prisma.$connect();
  await app.ready();
  const response = await request("POST", "/api/v1/auth/login", { email: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD }, "");
  assert.equal(response.statusCode, 200, response.body);
  const body = response.json();
  adminToken = body.accessToken;
  adminId = body.user.id;
});

after(async () => {
  try {
    await app.close();
    const keys = rebuildCalls.map((call) => call.idempotencyKey);
    assert.ok(keys.length > 0, "the event worker should request a public rebuild after content commits");
    assert.ok(keys.every(Boolean), "every rebuild request should carry an idempotency key");
    assert.equal(new Set(keys).size, keys.length, "a committed event should not trigger duplicate rebuilds");
  } finally {
    globalThis.fetch = originalFetch;
    await prisma.$disconnect();
  }
});

test("configurable login throttling, lockout expiry, audit, and generic failures", async () => {
  const priorApi = await prisma.apiSettings.findUnique({ where: { id: 1 } });
  const priorSecurity = await prisma.securitySettings.findUnique({ where: { id: 1 } });
  await prisma.apiSettings.upsert({ where: { id: 1 }, create: { id: 1, publicApiEnabled: true, rateLimitWindowSeconds: 3, rateLimitMaxRequests: 4, corsOrigins: [] }, update: { rateLimitWindowSeconds: 3, rateLimitMaxRequests: 4 } });
  await prisma.securitySettings.upsert({ where: { id: 1 }, create: { id: 1, maximumFailedLoginAttempts: 1 }, update: { maximumFailedLoginAttempts: 1 } });
  try {
    const injectLogin = (email: string, password: string) => app.inject({ method: "POST", url: "/api/v1/auth/login", remoteAddress: "192.0.2.91", payload: { email, password } });
    const unknown = await injectLogin("nobody@example.test", "Wrong-Test-Password");
    const knownWrong = await injectLogin(process.env.SUPER_ADMIN_EMAIL!, "Wrong-Test-Password");
    const locked = await injectLogin(process.env.SUPER_ADMIN_EMAIL!, "Wrong-Test-Password");
    assert.equal(unknown.statusCode, 401);
    assert.equal(knownWrong.statusCode, 401);
    assert.equal(locked.statusCode, 401);
    assert.equal(unknown.body, knownWrong.body, "invalid credentials must not reveal account existence");
    await new Promise((resolve) => setTimeout(resolve, 3_100));
    const unlocked = await injectLogin(process.env.SUPER_ADMIN_EMAIL!, process.env.SUPER_ADMIN_PASSWORD!);
    assert.equal(unlocked.statusCode, 200, unlocked.body);
    for (let i = 0; i < 3; i += 1) assert.equal((await injectLogin(process.env.SUPER_ADMIN_EMAIL!, process.env.SUPER_ADMIN_PASSWORD!)).statusCode, 200);
    const limited = await injectLogin(process.env.SUPER_ADMIN_EMAIL!, process.env.SUPER_ADMIN_PASSWORD!);
    assert.equal(limited.statusCode, 429, limited.body);
    assert.ok(Number(limited.headers["retry-after"]) >= 1);
    assert.ok(await prisma.auditLog.count({ where: { action: "auth.login_failure" } }));
    assert.ok(await prisma.auditLog.count({ where: { action: "auth.account_locked" } }));
  } finally {
    if (priorApi) await prisma.apiSettings.upsert({ where: { id: 1 }, create: priorApi, update: { rateLimitWindowSeconds: priorApi.rateLimitWindowSeconds, rateLimitMaxRequests: priorApi.rateLimitMaxRequests } });
    else await prisma.apiSettings.deleteMany({ where: { id: 1 } });
    if (priorSecurity) await prisma.securitySettings.upsert({ where: { id: 1 }, create: priorSecurity, update: { maximumFailedLoginAttempts: priorSecurity.maximumFailedLoginAttempts } });
    else await prisma.securitySettings.deleteMany({ where: { id: 1 } });
  }
});

test("complete editorial workflow and search across bilingual content", async () => {
  const authorRes = await request("POST", "/api/v1/authors", { slug: `${unique}-author`, englishName: "Audit Reporter", bengaliName: "নিরীক্ষা প্রতিবেদক", type: "PERSON" });
  assert.equal(authorRes.statusCode, 201, authorRes.body);
  const authorId = authorRes.json().id;
  assert.equal((await request("POST", `/api/v1/authors/${authorId}/users/${adminId}`, {})).statusCode, 201);

  const categoryRes = await request("POST", "/api/v1/categories", { slug: `${unique}-category`, name_en: "Audit Category", name_bn: "নিরীক্ষা বিভাগ" });
  assert.equal(categoryRes.statusCode, 201, categoryRes.body);
  const categoryId = categoryRes.json().id;
  assert.equal((await request("POST", `/api/v1/categories/${categoryId}/approve`, {})).statusCode, 200);

  const boundary = `----mutho-${Date.now()}`;
  const png = Buffer.concat([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4L8AAAAASUVORK5CYII=", "base64"), Buffer.from(unique)]);
  const multipart = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audit.png"\r\nContent-Type: image/png\r\n\r\n`),
    png,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const mediaRes = await app.inject({ method: "POST", url: "/api/v1/media", headers: { authorization: `Bearer ${adminToken}`, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: multipart });
  assert.equal(mediaRes.statusCode, 201, mediaRes.body);
  const mediaId = mediaRes.json().id;
  assert.equal((await request("POST", `/api/v1/media/${mediaId}/approve`, {})).statusCode, 200);

  const articleRes = await request("POST", "/api/v1/articles", { authorId, categoryIds: [categoryId], featuredMediaSharedId: mediaId, translations: {
    en: { title: `${unique} newsroom story`, slug: `${unique}-story`, summary: "Transaction audit", body: "An integration test story." },
    bn: { title: "সম্পাদকীয় পরীক্ষা সংবাদ", slug: `${unique}-bn-story`, summary: "লেনদেন পরীক্ষা", body: "এটি একটি সমন্বিত পরীক্ষা।" },
  } });
  assert.equal(articleRes.statusCode, 201, articleRes.body);
  articleId = articleRes.json().id;
  const edited = await request("PATCH", `/api/v1/articles/${articleId}`, { translations: { en: { title: `${unique} edited story` } } });
  assert.equal(edited.statusCode, 200, edited.body);
  assert.equal((await request("POST", `/api/v1/articles/${articleId}/submit`, {})).statusCode, 200);
  submittedArticleId = articleId;
  assert.equal((await request("POST", `/api/v1/articles/${articleId}/approve`, {})).statusCode, 200);
  assert.equal((await request("POST", `/api/v1/articles/${articleId}/publish`, {})).statusCode, 200);
  // Republish follows the existing post-publication edit/review workflow.
  assert.equal((await request("PATCH", `/api/v1/articles/${articleId}`, { translations: { en: { title: `${unique} republished story` } } })).statusCode, 200);
  // Editing a published article returns it to review as SUBMITTED.
  const afterEdit = await prisma.article.findUniqueOrThrow({ where: { id: articleId }, select: { status: true } });
  assert.equal(afterEdit.status, "SUBMITTED");
  assert.equal((await request("POST", `/api/v1/articles/${articleId}/approve`, {})).statusCode, 200);
  assert.equal((await request("POST", `/api/v1/articles/${articleId}/publish`, {})).statusCode, 200);
  assert.equal((await request("POST", `/api/v1/articles/${articleId}/archive`, {})).statusCode, 200);
  // An archived story remains non-editable by contract. Republish is verified
  // through the normal edit -> submit -> approve -> publish path before archive.
  assert.equal((await request("POST", `/api/v1/articles/${articleId}/archive`, {})).statusCode, 409);

  const pageRes = await request("POST", "/api/v1/pages", { slug: `${unique}-page`, titleEn: "Audit Page", titleBn: "নিরীক্ষা পাতা", contentEn: "Page content.", contentBn: "পাতার বিষয়বস্তু।" });
  assert.equal(pageRes.statusCode, 201, pageRes.body);
  const pageId = pageRes.json().id;
  const pagePublished = await request("PATCH", `/api/v1/pages/${pageId}`, { status: "PUBLISHED" });
  assert.equal(pagePublished.statusCode, 200, pagePublished.body);

  const menusRes = await request("GET", "/api/v1/menus");
  assert.equal(menusRes.statusCode, 200, menusRes.body);
  let menu = menusRes.json().find((item: { type: string }) => item.type === "TOP");
  if (!menu) { const created = await request("POST", "/api/v1/menus", { name: `${unique} menu`, type: "TOP", items: [{ labelEn: "Home", labelBn: "নীড়পাতা", internalRoute: "/" }] }); assert.equal(created.statusCode, 200, created.body); menu = created.json(); }
  const patched = await request("PATCH", `/api/v1/menus/${menu.id}`, { name: `${unique} edited menu` });
  assert.equal(patched.statusCode, 200, patched.body);

  const searchEn = await request("GET", `/api/v1/search?q=${encodeURIComponent(unique)}&types=articles,pages,authors,categories&limit=1&page=1`);
  assert.equal(searchEn.statusCode, 200, searchEn.body);
  const resultsEn = searchEn.json().results;
  for (const type of ["articles", "pages", "authors", "categories"]) assert.ok(resultsEn[type]?.total >= 1, `search should include ${type}`);
  assert.equal(resultsEn.articles.limit, 1);
  assert.ok(resultsEn.articles.pages >= 1);
  const searchBn = await request("GET", `/api/v1/search?q=${encodeURIComponent("সম্পাদকীয়")}&types=articles&limit=10`);
  assert.equal(searchBn.statusCode, 200, searchBn.body);
  assert.ok(searchBn.json().results.articles.total >= 1);

  for (let i = 0; i < 100; i += 1) if (!(await processNextEvent())) break;
  const pageNotice = await prisma.notification.findFirst({ where: { type: "page.published", payload: { path: ["pageId"], equals: pageId } }, include: { recipients: true } });
  assert.ok(pageNotice, "page publication should create an in-app notification event");
  assert.ok(pageNotice.recipients.some((recipient) => recipient.channel === "IN_APP"), "page publication should reach at least one authorized in-app recipient");
  const generated = await prisma.notification.findMany({ where: { type: { in: ["article.submitted", "article.approved", "article.published", "media.approved", "page.published"] } }, include: { recipients: true } });
  for (const type of ["article.submitted", "article.approved", "article.published", "media.approved", "page.published"]) {
    const notice = generated.find((row) => row.type === type);
    assert.ok(notice, `notification ${type} should be generated`);
    assert.ok(notice.recipients.some((recipient) => recipient.channel === "IN_APP"), `${type} should reach the in-app channel`);
    assert.ok(notice.recipients.some((recipient) => recipient.channel === "EMAIL"), `${type} should enqueue optional email when preference is enabled`);
  }
});

test("permission enforcement rejects approval by a reporter role", async () => {
  const role = await prisma.role.findUniqueOrThrow({ where: { name: "Reporter" } });
  const permissions = await prisma.permission.findMany({ where: { name: { in: ["article.view", "article.create", "article.edit", "article.submit"] } } });
  await prisma.$transaction(permissions.map((permission) => prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } }, create: { roleId: role.id, permissionId: permission.id }, update: {} })));
  const reporter = await prisma.user.create({ data: { username: `${unique}-reporter`, email: `${unique}@example.test`, passwordHash: await hashPassword("Report-Only-Test-Password-92") } });
  await prisma.userRole.create({ data: { userId: reporter.id, roleId: role.id } });
  const login = await request("POST", "/api/v1/auth/login", { email: reporter.email, password: "Report-Only-Test-Password-92" }, "");
  assert.equal(login.statusCode, 200, login.body);
  reporterToken = login.json().accessToken;
  const denied = await request("POST", `/api/v1/articles/${submittedArticleId}/approve`, {}, reporterToken);
  assert.equal(denied.statusCode, 403, denied.body);
});

test("every catalog permission resolves consistently for every built-in role at runtime", async () => {
  const roles = await prisma.role.findMany({ where: { status: "ACTIVE" }, include: { permissions: { include: { permission: true } } }, orderBy: { name: "asc" } });
  assert.ok(roles.some(({ name }) => name === "Super Admin"));
  const catalog = new Set(permissionNames);
  const unknownAssignments = roles.flatMap((role) => role.permissions.filter(({ permission }) => !catalog.has(permission.name as never)).map(({ permission }) => `${role.name}:${permission.name}`));
  assert.deepEqual(unknownAssignments, [], "roles must not receive permissions absent from the current catalog");

  for (const role of roles) {
    const user = await prisma.user.create({ data: { username: `${unique}-${role.id}`, email: `${unique}-${role.id}@example.test`, passwordHash: await hashPassword("Role-Matrix-Test-Password-92") } });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    const assigned = new Set(role.permissions.filter(({ permission }) => permission.status === "ACTIVE").map(({ permission }) => permission.name));
    for (const permission of permissionNames) assert.equal(await userHasPermission(user.id, permission), assigned.has(permission), `${role.name} effective permission ${permission}`);
  }
});

test("role and permission assignment cannot grant privileges the actor does not hold", async () => {
  const limitedRole = await prisma.role.create({ data: { name: `${unique} limited manager` } });
  const managementPermissions = await prisma.permission.findMany({ where: { name: { in: ["role.assign", "permission.assign"] } } });
  await prisma.rolePermission.createMany({ data: managementPermissions.map(({ id }) => ({ roleId: limitedRole.id, permissionId: id })) });
  const actorUser = await prisma.user.create({ data: { username: `${unique}-limited-manager`, email: `${unique}-limited-manager@example.test`, passwordHash: await hashPassword("Limited-Manager-Test-Password-92") } });
  await prisma.userRole.create({ data: { userId: actorUser.id, roleId: limitedRole.id } });
  const login = await request("POST", "/api/v1/auth/login", { email: actorUser.email, password: "Limited-Manager-Test-Password-92" }, "");
  assert.equal(login.statusCode, 200, login.body);
  const limitedToken = login.json().accessToken;
  const superAdmin = await prisma.role.findUniqueOrThrow({ where: { name: "Super Admin" } });
  const selfElevation = await request("POST", `/api/v1/users/${actorUser.id}/roles/${superAdmin.id}`, {}, limitedToken);
  assert.equal(selfElevation.statusCode, 403, selfElevation.body);
  const publishPermission = await prisma.permission.findUniqueOrThrow({ where: { name: "article.publish" } });
  const grantUnheld = await request("POST", `/api/v1/roles/${limitedRole.id}/permissions/${publishPermission.id}`, {}, limitedToken);
  assert.equal(grantUnheld.statusCode, 403, grantUnheld.body);
});

test("domain-event failure rolls the content and audit log back", async () => {
  await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION test_reject_article_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type = 'article.created' THEN RAISE EXCEPTION 'intentional integration rollback'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER test_reject_article_event_trigger BEFORE INSERT ON domain_events FOR EACH ROW EXECUTE FUNCTION test_reject_article_event()`);
  try {
    const beforeAudit = await prisma.auditLog.count({ where: { action: "article.created" } });
    const response = await request("POST", "/api/v1/articles", { translations: { en: { title: `${unique} rollback`, slug: `${unique}-rollback`, body: "Rollback test" } } });
    assert.equal(response.statusCode, 500);
    assert.equal(await prisma.article.count({ where: { translations: { some: { slug: `${unique}-rollback` } } } }), 0);
    assert.equal(await prisma.auditLog.count({ where: { action: "article.created" } }), beforeAudit);
  } finally {
    await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS test_reject_article_event_trigger ON domain_events");
    await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS test_reject_article_event()");
  }
});

test("all content creates roll back when domain-event persistence fails", async () => {
  const started = new Date();
  await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION test_reject_content_events() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.type ~ '^(article|author|category|media|menu|page)\\.' THEN RAISE EXCEPTION 'intentional content rollback'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER test_reject_content_events_trigger BEFORE INSERT ON domain_events FOR EACH ROW EXECUTE FUNCTION test_reject_content_events()`);
  const boundary = `----mutho-rollback-${Date.now()}`;
  const png = Buffer.concat([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j4L8AAAAASUVORK5CYII=", "base64"), Buffer.from(`${unique}-content-rollback`)]);
  const multipart = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${unique}-rollback.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  const usedMenuTypes = new Set((await prisma.menu.findMany({ select: { type: true } })).map(({ type }) => type));
  const menuType = (["MAIN", "TOP", "FOOTER", "MOBILE"] as const).find((type) => !usedMenuTypes.has(type));
  assert.ok(menuType, "a free menu type should be available in the test database");
  try {
    const responses = await Promise.all([
      request("POST", "/api/v1/articles", { translations: { en: { title: `${unique} rejected create`, slug: `${unique}-atomic-article`, body: "rollback" } } }),
      request("POST", "/api/v1/authors", { slug: `${unique}-atomic-author`, englishName: "Atomic Author", bengaliName: "লেনদেন লেখক" }),
      request("POST", "/api/v1/categories", { slug: `${unique}-atomic-category`, name_en: "Atomic Category", name_bn: "লেনদেন বিভাগ" }),
      app.inject({ method: "POST", url: "/api/v1/media", headers: { authorization: `Bearer ${adminToken}`, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: multipart }),
      request("POST", "/api/v1/menus", { name: `${unique}-atomic-menu`, type: menuType, items: [] }),
      request("POST", "/api/v1/pages", { slug: `${unique}-atomic-page`, titleEn: "Atomic Page", titleBn: "লেনদেন পাতা", contentEn: "x", contentBn: "x" }),
    ]);
    for (const response of responses) assert.equal(response.statusCode, 500, response.body);
    assert.equal(await prisma.article.count({ where: { translations: { some: { slug: `${unique}-atomic-article` } } } }), 0);
    assert.equal(await prisma.author.count({ where: { slug: `${unique}-atomic-author` } }), 0);
    assert.equal(await prisma.category.count({ where: { slug: `${unique}-atomic-category` } }), 0);
    assert.equal(await prisma.media.count({ where: { originalFilename: `${unique}-rollback.png` } }), 0);
    assert.equal(await prisma.menu.count({ where: { name: `${unique}-atomic-menu` } }), 0);
    assert.equal(await prisma.page.count({ where: { slug: `${unique}-atomic-page` } }), 0);
    assert.equal(await prisma.domainEventRecord.count({ where: { createdAt: { gte: started }, type: { in: ["article.created", "author.created", "category.created", "media.uploaded", "menu.created", "page.created"] } } }), 0);
    assert.equal(await prisma.auditLog.count({ where: { createdAt: { gte: started }, action: { in: ["article.created", "author.created", "category.created", "media.uploaded", "menu.created", "page.created"] } } }), 0);
  } finally {
    await prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS test_reject_content_events_trigger ON domain_events");
    await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS test_reject_content_events()");
  }
});
