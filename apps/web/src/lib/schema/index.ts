import { reference, z } from "astro:content";
import type { ImageFunction } from "astro:content";

export const articleSchema = (image: ImageFunction) =>
  z.object({
    defaultLanguage: z.enum(["bn", "en"]).default("en"),
    bn: z.object({
      title: z.string().optional(), description: z.string().optional(), content: z.string().optional(),
      category: reference("categories").optional(), image: image().optional(), tags: z.array(z.string()).optional(), authors: z.array(reference("authors")).optional(),
    }).optional(),
    en: z.object({
      title: z.string().optional(), description: z.string().optional(), content: z.string().optional(),
      category: reference("categories").optional(), image: image().optional(), tags: z.array(z.string()).optional(), authors: z.array(reference("authors")).optional(),
    }).optional(),
    tags: z.array(z.string()).optional(),
    isDraft: z.boolean().default(false),
    isMainHeadline: z.boolean().default(false),
    isSubHeadline: z.boolean().default(false),
    cover: image(),
    covert_alt: z.string().optional(),
    title: z.string().max(60, "Too long, max 60 characters"),
    description: z.string().max(160, "Too long, max 160 characters"),
    category: reference("categories"),
    authors: z.array(reference("authors")).min(1),
    publishedTime: z.string().datetime().or(z.date()),
  });

export const viewSchema = z.object({
  title: z.string(),
  description: z.string(),
  blocks: z.array(z.any()),
});

export const categorySchema = z.object({
  title: z.string(),
  titleBn: z.string().optional(),
  titleEn: z.string().optional(),
  path: z
    .string()
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "The string must be a slug (only lowercase letters, numbers, and hyphens)."
    ),
});

export const authorSchema = (Image: ImageFunction) =>
  z.object({
    name: z.string(),
    job: z.string(),
    avatar: Image(),
    bio: z.string(),
    social: z.array(
      z.object({
        name: z.string(),
        url: z.string(),
        icon: z.string(),
      })
    ),
  });

// avatar: Image().refine(
//   (img) => {
//       const isValidWidth = img.width > 100 && img.width < 2000;
//       const isValidHeight = img.height > 100 && img.height < 2000;
//       return isValidWidth && isValidHeight;
//   },
//   "Avatar image must have width and height between 100 and 2000"
// ),
