/**
 * Product form validation — pure functions shared by the form and its tests.
 * Money/stock text is validated here and converted to kobo/integers exactly
 * once when building the payload.
 *
 * Supports capability-aware rules (`ValidateProductOptions`) so live catalogue
 * capabilities (photos required to publish, no stock field, and
 * `defaultVariant.{sku,basePriceKobo}` required even on drafts) and full mock
 * capabilities share one validator.
 */
import type { ApiError } from '@/lib/api-client';
import { nairaToKobo } from '@/lib/money';
import { MAX_PRODUCT_IMAGES } from './constants';
import type { ProductCapabilities, ProductInput } from './types';

export type ProductFormValues = {
  name: string;
  description: string;
  category: string;
  sku: string;
  /** Decimal naira text, exactly as typed (grouping tolerated). */
  wholesalePrice: string;
  /** Optional decimal naira text for maximum retail markup (`pricingRule.maxMarkupKobo`). */
  maxMarkup?: string;
  /** Integer text. */
  stockQuantity: string;
};

export type ProductFormIntent = 'draft' | 'publish';

export type ProductFieldErrors = Partial<Record<keyof ProductFormValues | 'images', string>>;

export type ValidateProductOptions = {
  requirePhotos?: boolean;
  requireStock?: boolean;
  /** True on `/supplier/products`, where `defaultVariant.basePriceKobo > 0` is required on `POST`. */
  requireVariantOnDraft?: boolean;
  /** False on live `WorkspaceProduct` where `sku` (`SLN-...`) is system-generated and `supplierSku` is optional. */
  requireSku?: boolean;
};

export function validationOptionsForCapabilities(
  capabilities: Pick<ProductCapabilities, 'images' | 'stock' | 'generatedSku'>,
): ValidateProductOptions {
  return {
    requirePhotos: capabilities.images,
    requireStock: capabilities.stock,
    requireVariantOnDraft: !capabilities.stock,
    requireSku: !capabilities.generatedSku,
  };
}

export const DEFAULT_DRAFT_PRODUCT_NAME = 'Untitled product';

export const EMPTY_PRODUCT_VALUES: ProductFormValues = {
  name: '',
  description: '',
  category: '',
  sku: '',
  wholesalePrice: '',
  maxMarkup: '',
  stockQuantity: '',
};

export const PRODUCT_ERROR_MESSAGES = {
  images: 'Add at least one photo.',
  name: 'Enter a product name.',
  category: 'Choose a category.',
  sku: 'Enter a SKU.',
  wholesalePrice: 'Enter a wholesale price.',
  wholesalePriceInvalid: 'Enter a valid price, e.g. 2500 or 2500.50.',
  maxMarkupInvalid: 'Enter a valid non-negative amount, e.g. 1500 or 0.',
  stockQuantity: 'Enter the stock quantity.',
  stockQuantityInvalid: 'Enter a whole number, e.g. 25.',
} as const;

/** Field order used for "focus the first invalid field". */
export const PRODUCT_FIELD_ORDER: (keyof ProductFormValues | 'images')[] = [
  'images',
  'name',
  'category',
  'sku',
  'wholesalePrice',
  'maxMarkup',
  'stockQuantity',
];

function hasAnyDraftInput(values: ProductFormValues, uploadedImageCount: number): boolean {
  return (
    uploadedImageCount > 0 ||
    Boolean(
      values.name.trim() ||
      values.description.trim() ||
      values.category.trim() ||
      values.sku.trim() ||
      values.wholesalePrice.trim() ||
      (values.maxMarkup?.trim() ?? '') ||
      values.stockQuantity.trim(),
    )
  );
}

export function validateProduct(
  values: ProductFormValues,
  uploadedImageCount: number,
  intent: ProductFormIntent,
  options: ValidateProductOptions = {},
): ProductFieldErrors {
  const errors: ProductFieldErrors = {};
  const publish = intent === 'publish';
  const requirePhotos = options.requirePhotos ?? true;
  const requireStock = options.requireStock ?? true;
  const requireVariant = publish || (options.requireVariantOnDraft ?? false);
  const requireSku = options.requireSku ?? requireVariant;

  if (publish && requirePhotos && uploadedImageCount === 0) {
    errors.images = PRODUCT_ERROR_MESSAGES.images;
  }
  if (uploadedImageCount > MAX_PRODUCT_IMAGES) {
    errors.images = `Use at most ${MAX_PRODUCT_IMAGES} photos.`;
  }

  if (publish && !values.name.trim()) {
    errors.name = PRODUCT_ERROR_MESSAGES.name;
  } else if (!publish && !hasAnyDraftInput(values, uploadedImageCount)) {
    errors.name = PRODUCT_ERROR_MESSAGES.name;
  } else if (values.name.trim().length > 200) {
    errors.name = 'Use at most 200 characters.';
  }

  if (values.description.trim().length > 5000) errors.description = 'Use at most 5,000 characters.';

  if (publish && !values.category.trim()) errors.category = PRODUCT_ERROR_MESSAGES.category;
  else if (values.category.trim().length > 120) {
    errors.category = 'Use at most 120 characters.';
  }

  if (requireSku && !values.sku.trim()) errors.sku = PRODUCT_ERROR_MESSAGES.sku;
  else if (values.sku.trim().length > 100) errors.sku = 'Use at most 100 characters.';

  const priceText = values.wholesalePrice.trim();
  if (requireVariant && !priceText) {
    errors.wholesalePrice = PRODUCT_ERROR_MESSAGES.wholesalePrice;
  } else if (priceText) {
    try {
      const kobo = nairaToKobo(priceText);
      if (requireVariant && kobo <= 0) {
        errors.wholesalePrice = PRODUCT_ERROR_MESSAGES.wholesalePrice;
      }
    } catch {
      errors.wholesalePrice = PRODUCT_ERROR_MESSAGES.wholesalePriceInvalid;
    }
  }

  const maxMarkupText = values.maxMarkup?.trim() ?? '';
  if (maxMarkupText) {
    try {
      const kobo = nairaToKobo(maxMarkupText);
      if (kobo < 0 || !Number.isSafeInteger(kobo)) {
        errors.maxMarkup = PRODUCT_ERROR_MESSAGES.maxMarkupInvalid;
      }
    } catch {
      errors.maxMarkup = PRODUCT_ERROR_MESSAGES.maxMarkupInvalid;
    }
  }

  const stockText = values.stockQuantity.trim();
  if (publish && requireStock && !stockText) {
    errors.stockQuantity = PRODUCT_ERROR_MESSAGES.stockQuantity;
  } else if (stockText) {
    const quantity = Number(stockText);
    if (!/^\d+$/.test(stockText) || !Number.isSafeInteger(quantity) || quantity < 0) {
      errors.stockQuantity = PRODUCT_ERROR_MESSAGES.stockQuantityInvalid;
    }
  }

  return errors;
}

/**
 * Build the API payload. Draft blanks become empty strings / 0 (and blank name
 * defaults to `DEFAULT_DRAFT_PRODUCT_NAME`) so any partial draft round-trips;
 * publish values are already validated.
 */
export function productInputFromValues(
  values: ProductFormValues,
  imageIds: string[],
): ProductInput {
  let wholesalePrice = 0;
  const priceText = values.wholesalePrice.trim();
  if (priceText) {
    try {
      wholesalePrice = nairaToKobo(priceText);
    } catch {
      wholesalePrice = 0;
    }
  }
  let maxMarkupKobo: number | null = null;
  const maxMarkupText = values.maxMarkup?.trim() ?? '';
  if (maxMarkupText) {
    try {
      const parsed = nairaToKobo(maxMarkupText);
      maxMarkupKobo = parsed >= 0 && Number.isSafeInteger(parsed) ? parsed : null;
    } catch {
      maxMarkupKobo = null;
    }
  }
  const stockText = values.stockQuantity.trim();
  const stockQuantity = /^\d+$/.test(stockText) ? Number.parseInt(stockText, 10) : 0;
  return {
    name: values.name.trim() || DEFAULT_DRAFT_PRODUCT_NAME,
    description: values.description.trim(),
    category: values.category.trim(),
    sku: values.sku.trim(),
    wholesalePrice,
    maxMarkupKobo,
    stockQuantity: Number.isSafeInteger(stockQuantity) ? stockQuantity : 0,
    imageIds,
  };
}

/** Map a 422/409 ApiError.fields body onto form fields (including `defaultVariant.*` paths). */
export function serverFieldErrors(fields: Record<string, string> | null): ProductFieldErrors {
  if (!fields) return {};
  const errors: ProductFieldErrors = {};
  const map: Record<string, keyof ProductFormValues | 'images'> = {
    name: 'name',
    description: 'description',
    category: 'category',
    sku: 'sku',
    supplierSku: 'sku',
    'defaultVariant.sku': 'sku',
    'defaultVariant.supplierSku': 'sku',
    wholesalePrice: 'wholesalePrice',
    basePriceKobo: 'wholesalePrice',
    'defaultVariant.basePriceKobo': 'wholesalePrice',
    maxMarkup: 'maxMarkup',
    maxMarkupKobo: 'maxMarkup',
    'pricingRule.maxMarkupKobo': 'maxMarkup',
    stockQuantity: 'stockQuantity',
    imageIds: 'images',
    images: 'images',
  };
  for (const [key, message] of Object.entries(fields)) {
    const target = map[key];
    if (target) errors[target] = message;
  }
  return errors;
}

/** Map an `ApiError` from `/supplier/products` (`DUPLICATE_SUPPLIER_SKU`, `VALIDATION_ERROR`, or `fields`) onto form fields. */
export function serverErrorToFieldErrors(error: ApiError): ProductFieldErrors {
  const fields = serverFieldErrors(error.fields);
  if (Object.keys(fields).length > 0) return fields;

  if (error.code && /SKU/i.test(error.code)) {
    return { sku: 'A product with this SKU already exists. Use a unique SKU.' };
  }
  if (error.code === 'VALIDATION_ERROR') {
    if (/defaultVariant\.sku is required/i.test(error.message)) {
      return { sku: PRODUCT_ERROR_MESSAGES.sku };
    }
    if (/defaultVariant\.(sku|supplierSku)/i.test(error.message)) {
      return { sku: error.message };
    }
    if (/basePriceKobo/i.test(error.message)) {
      return { wholesalePrice: PRODUCT_ERROR_MESSAGES.wholesalePrice };
    }
    if (/maxMarkupKobo/i.test(error.message)) {
      return { maxMarkup: PRODUCT_ERROR_MESSAGES.maxMarkupInvalid };
    }
    if (/\bname is required\b/i.test(error.message)) {
      return { name: PRODUCT_ERROR_MESSAGES.name };
    }
  }
  return {};
}
