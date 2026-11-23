import { collection, fields } from "@keystatic/core";

export const articlesKs = collection({
  label: "Articles",
  slugField: "title",
  path: "src/content/articles/*/",
  format: { contentField: "content" },
  entryLayout: "form",
  schema: {
    defaultLanguage: fields.select({ label: "Default language", options: [{ label: "English", value: "en" }, { label: "Bengali", value: "bn" }], defaultValue: "en" }),
    bn: fields.object({
      title: fields.text({ label: "Bengali title" }), description: fields.text({ label: "Bengali description", multiline: true }),
      content: fields.text({ label: "Bengali article content", multiline: true }),
      category: fields.relationship({ label: "Bengali category", collection: "categories" }),
      image: fields.image({ label: "Bengali image", directory: "src/assets/images/articles", publicPath: "@assets/images/articles/" }),
      tags: fields.array(fields.text({ label: "Tag" }), { label: "Bengali tags", itemLabel: (props) => props.value }),
      authors: fields.array(fields.relationship({ label: "Author", collection: "authors" }), { label: "Bengali authors", itemLabel: (props) => props.value ?? "" }),
    }, { label: "Bengali content" }),
    en: fields.object({
      title: fields.text({ label: "English title" }), description: fields.text({ label: "English description", multiline: true }),
      content: fields.text({ label: "English article content", multiline: true }),
      category: fields.relationship({ label: "English category", collection: "categories" }),
      image: fields.image({ label: "English image", directory: "src/assets/images/articles", publicPath: "@assets/images/articles/" }),
      tags: fields.array(fields.text({ label: "Tag" }), { label: "English tags", itemLabel: (props) => props.value }),
      authors: fields.array(fields.relationship({ label: "Author", collection: "authors" }), { label: "English authors", itemLabel: (props) => props.value ?? "" }),
    }, { label: "English content" }),
    isDraft: fields.checkbox({
      label: "Is this a draft?",
      defaultValue: false,
    }),
    isMainHeadline: fields.checkbox({
      label: "Is this a main headline?",
      defaultValue: false,
    }),
    isSubHeadline: fields.checkbox({
      label: "Is this a sub headline?",
      defaultValue: false,
    }),
    description: fields.text({
      label: "Description",
      validation: { isRequired: true, length: { max: 160 } },
    }),
    title: fields.slug({
      name: { label: "Title", validation: { length: { max: 60 } } },
    }),
    cover: fields.image({
      label: "Cover",
      directory: "src/assets/images/articles",
      publicPath: "@assets/images/articles/",
    }),
    category: fields.relationship({
      label: "Category",
      collection: "categories",
    }),
    publishedTime: fields.datetime({
      label: "Published Time",
      validation: { isRequired: true },
    }),
    authors: fields.array(
      fields.relationship({
        label: "Authors",
        collection: "authors",
      }),
      {
        label: "Authors",
        itemLabel: (props) => props.value ?? "",
        validation: {
          length: {
            min: 1,
          },
        },
      }
    ),
    content: fields.mdx({
      label: "Content",
      options: {
        image: {
          directory: "src/assets/images/articles",
          publicPath: "@assets/images/articles",
        },
      },
    }),
  },
});
