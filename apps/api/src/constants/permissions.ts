export const Permissions = {
  user: ["user.view", "user.create", "user.edit", "user.delete", "user.block", "user.reset_password"],
  role: ["role.view", "role.create", "role.edit", "role.delete", "role.assign", "role.revoke"],
  permission: ["permission.view", "permission.create", "permission.edit", "permission.delete", "permission.assign"],
  author: ["author.view", "author.create", "author.edit", "author.delete", "author.assign", "author.revoke"],
  article: ["article.view", "article.create", "article.edit", "article.delete", "article.submit", "article.approve", "article.reject", "article.publish"],
  category: ["category.view", "category.create", "category.edit", "category.delete", "category.approve"],
  media: ["media.view", "media.upload", "media.edit", "media.delete", "media.approve"],
  settings: ["settings.view", "settings.manage"],
  audit: ["logs.view", "logs.view_hidden", "logs.delete", "logs.manage_retention", "logs.export"],
} as const;

export const permissionNames = Object.values(Permissions).flat();
export type PermissionName = typeof permissionNames[number];

/** Permission strings retained from earlier seed releases and the canonical permission they grant. */
export const legacyPermissionAliases: ReadonlyArray<readonly [string, PermissionName | null]> = [
  ["users.list", "user.view"], ["users.create", "user.create"], ["users.update", "user.edit"], ["users.delete", "user.delete"],
  ["roles.list", "role.view"], ["roles.create", "role.create"], ["roles.update", "role.edit"], ["roles.delete", "role.delete"],
  ["permissions.list", "permission.view"], ["role.rename", "role.edit"], ["role.block", "role.edit"],
  ["article.unpublish", "article.publish"], ["article.schedule", "article.publish"], ["article.archive", "article.edit"], ["article.restore", "article.edit"],
  ["logs.hide", null], ["logs.restore", null],
];
