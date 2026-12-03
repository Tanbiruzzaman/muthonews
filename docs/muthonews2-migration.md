# Mutho News 2 content migration

## Source inventory and mapping

The source is the local `../muthonews2` Astro/Keystatic project. It has 13 article entries, 10 author entries, 7 categories, article cover images, author avatars, and legacy view/layout copy. It has no database dump, structured navigation collection, or editable page collection. The current API has no `Page` model, so legacy Astro view files are not imported as page records. The migration derives main/footer navigation from the source category list and link configuration, and maps the source's main headline to the homepage hero block.

`muthonews2-import.json` is the prepared source manifest, with original English copy, Bengali translations, relationships, dates, headline selection, and paths to source media. `muthonews2-translations.json` holds the human-readable Bengali translation mapping. The old source bodies contain literal `...` placeholders; these were preserved as source omissions and translated as part of the displayed text. No missing paragraphs were fabricated.

| Source | Current schema | Mapping |
| --- | --- | --- |
| Article MDX | `articles`, `article_translations` | Published; English slug kept; Bengali slug receives `-bn`; source category and author links retained; first author is the primary author; cover is shared featured media and attached media |
| Authors | `authors` | Names transliterated to Bengali; bios translated; source job title retained in English bio; profile avatar attached |
| Categories | `categories`, `category_translations` | Stable source slug; English/Bengali names; Bengali descriptions; active |
| Cover/avatar files | `media`, `media_translations`, API upload storage | Copied under `muthonews2/`; SHA-256, MIME type and byte size recorded; active and approved by existing Super Admin |
| Navigation config | `menus`, `menu_items` | Main menu includes home, categories and key routes; footer includes source links; all labels have English and Bengali values |
| Main headline flag | `homepage_blocks` | Manual hero block references the selected source article; latest-news block is also created |
| Keystatic views | No current Page API/model | Not imported as editable pages; page workflows require a new schema/API/CMS feature |

## Reset and import

This is a destructive content-only reset. It deletes menu items/menus, homepage blocks, articles and their translations/relations, categories and translations, authors and media records. It removes old media files referenced by the database after the database transaction succeeds. It preserves users, authentication, roles, permissions, settings, and audit history. A valid active Super Admin is required and becomes the importer/publisher/uploader attribution.

Use a database backup before applying this on any environment with valuable data. The script refuses to run without an explicit flag:

```sh
pnpm --filter @muthonews/api prisma:import:muthonews2 -- --confirm-reset
```

Set `MUTHONEWS2_SOURCE` if the source project is not at `../muthonews2`; set `MUTHO_MEDIA_STORAGE_PATH` if API uploads use a non-default directory. The importer is repeatable: each confirmed run replaces the content domain with the prepared manifest. It does not call `prisma migrate reset` and does not alter the schema.

## Validation checklist

After PostgreSQL and the API are available, verify record counts and bilingual completeness, then query the public endpoints for both languages:

- `GET /api/v1/public/homepage?lang=bn`
- `GET /api/v1/public/articles?lang=bn`
- `GET /api/v1/public/categories?lang=bn`
- `GET /api/v1/public/authors?lang=bn`
- `GET /api/v1/public/menus?lang=bn`
- Open a returned article and media URL; sign in to newsroom and edit the imported article.

The importer preserves both language variants so API fallback is only used if a later editor removes a translation. English technical names, proper names and code samples remain in English where they are names or code. The source has no author email/contact identity, page records, or separate menu tree; those details cannot be reconstructed from the source project.

## Execution report

The migration was executed against the configured local PostgreSQL database after correcting a malformed `DATABASE_URL` password encoding. A pre-migration custom-format backup was saved at `/tmp/muthonews-pre-muthonews2.dump`.

The first reset removed the pre-existing content (3 articles, 2 authors, 3 categories, 3 menus, 24 menu items, and 11 homepage blocks; media rows were empty). A second confirmed reset was used while completing the coauthor schema support; it removed the interim import (13 articles, 26 article translations, 13 article-category joins, 13 article-media joins, 10 authors, 7 categories, 23 media records, 46 media translations, 2 menus, 19 menu items, and 2 homepage blocks). Users, roles, permissions, and audit/configuration data were preserved.

Final imported inventory: 13 published articles, 10 authors, 7 categories, 23 media records (13 article covers and 10 author avatars), 2 menus with 19 links, and 2 homepage blocks. There are 17 article-author links (13 primary author links plus 4 coauthor links). All article/category/author/media/menu/homepage relations were checked for orphan records. Imported author profiles are assigned to the existing Super Admin as CMS owners so the newsroom can manage them.

The Bengali translation completeness check passed for all user-facing imported fields in the translation manifest. API checks returned all 13 articles in Bengali and English with no fallback, 7 categories, 10 authors, working menu/homepage data, and successful Bengali search results. Media URLs returned image data. Newsroom authentication and content lists/options were checked; an article edit request including its coauthor assignments succeeded. API, newsroom, and web builds completed successfully. The static web build generated 200 pages, including localized article, category, and author pages.

The remaining limitation is legacy informational/view content: this repository has no Page model or newsroom page editor, and the source contains no editable page collection. Existing About/contact/policy/site view copy therefore remains Astro-managed and cannot be imported, translated, or edited through newsroom as page records in this migration. Those routes are outside the imported article/category/author API routes. Source article bodies also contain literal `...` omissions, which were retained and translated rather than inventing missing text. Production builds must set `PUBLIC_API_URL` to the deployed API origin; the successful local build used the local API.
