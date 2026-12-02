import { randomUUID } from 'node:crypto';

export function generateProductVariantSku(): string {
  return `SLN-${randomUUID().toUpperCase()}`;
}
