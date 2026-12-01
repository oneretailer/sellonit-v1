import { describe, expect, it } from 'vitest';
import { generateProductVariantSku } from './sku.js';

describe('generateProductVariantSku', () => {
  it('generates a Sellonit SKU without relying on client input', () => {
    expect(generateProductVariantSku()).toMatch(
      /^SLN-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/,
    );
  });

  it('generates distinct SKUs for separate variants', () => {
    expect(generateProductVariantSku()).not.toBe(generateProductVariantSku());
  });
});
