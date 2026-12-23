type ProductWithRelations = {
  id: string;
  businessId: string;
  name: string;
  description: string;
  category: string;
  status: string;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  variants: Array<{ sku: string; supplierSku: string | null; basePriceKobo: bigint }>;
  pricingRule: { maxMarkupKobo: bigint | null } | null;
  images?: Array<{ id: string; url: string }>;
};

export function productResponse(product: ProductWithRelations) {
  const variant = product.variants[0];
  return {
    id: product.id,
    businessId: product.businessId,
    name: product.name,
    description: product.description,
    category: product.category,
    defaultVariant: {
      sku: variant?.sku ?? '',
      supplierSku: variant?.supplierSku ?? null,
      basePriceKobo: Number(variant?.basePriceKobo ?? 0n),
    },
    status: product.status,
    pricingRule: {
      maxMarkupKobo:
        product.pricingRule?.maxMarkupKobo === null || product.pricingRule === null
          ? null
          : Number(product.pricingRule.maxMarkupKobo),
    },
    images: product.images?.map(({ id, url }) => ({ id, url })) ?? [],
    publishedAt: product.publishedAt,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}
