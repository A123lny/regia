// M02 — Marchi e identità. Interfaccia pubblica (RS-1).
// Tutto ciò che non è esportato qui è privato: non importarlo da fuori.

export type {
  BrandKit,
  BrandPillar,
  BrandForbiddenWord,
  BrandSensitiveTopic,
  BrandKitWithLists,
  SensitiveTopicKind,
  ToneExample,
} from "./internal/brand-kit-types";

export {
  MAX_TONE_EXAMPLES,
  TONE_EXAMPLE_TEXT_MAX,
  TONE_EXAMPLE_NOTE_MAX,
  IMAGE_STYLE_MAX,
  FORBIDDEN_SUBJECTS_MAX,
  FORBIDDEN_SUBJECT_MAX_LEN,
  isValidToneExamples,
} from "./internal/brand-kit-types";

// Query (server components)
export { getBrandKitWithLists, formatBrandContextForAI } from "./internal/brand-kit-repo";
export {
  listBrands,
  getBrandBySlug,
  getBrandById,
  BRAND_FONTS_ALLOWED,
} from "./internal/brand-crud-repo";
export type { Brand, BrandListFilter, BrandFontFamily } from "./internal/brand-crud-repo";

// RN-76 Orari apertura centralizzati per brand (single source of truth)
export {
  WEEKDAYS,
  WEEKDAY_LABELS,
  isValidOpeningHours,
  emptyOpeningHours,
  isBrandOpenAt,
  formatOpeningHoursSummary,
} from "./internal/opening-hours";
export type { OpeningHours, OpeningSlot, Weekday } from "./internal/opening-hours";

// Server actions (form submit)
export {
  updateBrandKitTone,
  updateBrandKitToneExamples,
  updateBrandKitContext,
  updateBrandKitImageSettings,
  addBrandPillar,
  removeBrandPillar,
  moveBrandPillar,
  addBrandForbiddenWord,
  removeBrandForbiddenWord,
  addBrandSensitiveTopic,
  removeBrandSensitiveTopic,
} from "./internal/brand-kit-actions";
export {
  createBrand,
  createBrandSafe,
  updateBrand,
  archiveBrand,
  restoreBrand,
  uploadBrandLogo,
  removeBrandLogo,
} from "./internal/brand-crud-actions";

// Social account CRUD (predisposizione M14 auto-publishing)
export { listBrandSocialAccounts } from "./internal/brand-social-repo";
export {
  saveBrandSocialAccount,
  disconnectBrandSocialAccount,
} from "./internal/brand-social-actions";

// Blocco AM: modalità test pubblicazione (repo + types). Le server actions
// vivono in app/(protected)/contenuti/[slug]/[draftId]/test-publish-actions
// per evitare dipendenze circolari m02→m03→m02.
export type { MetaTestPost } from "./internal/meta-test-posts-repo";
export {
  insertMetaTestPost,
  getMetaTestPostById,
  listMetaTestPostsForBrand,
  listMetaTestPostsForDraft,
  markMetaTestPostDeleted,
} from "./internal/meta-test-posts-repo";
export {
  SOCIAL_PLATFORMS,
  getSchema as getSocialPlatformSchema,
} from "./internal/brand-social-types";
export type {
  SocialPlatform,
  SocialPlatformSchema,
  SocialFieldSchema,
  BrandSocialAccount,
} from "./internal/brand-social-types";
