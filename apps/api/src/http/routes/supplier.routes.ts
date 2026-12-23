import { Router } from 'express';
import { requireAuth, requirePermission } from '../middleware/auth.middleware.js';
import {
  getSupplierProfileHandler,
  submitSupplierProfileHandler,
  upsertSupplierProfileHandler,
} from '../../modules/suppliers/supplier.handlers.js';
import { publishProductHandler } from '../../modules/supplier-products/publish.handlers.js';
import {
  archiveProductHandler,
  createProductHandler,
  getProductHandler,
  listProductsHandler,
  restoreProductHandler,
  updatePricingRuleHandler,
  updateProductHandler,
} from '../../modules/supplier-products/product.handlers.js';
import {
  activateWarehouseHandler,
  createWarehouseHandler,
  listWarehousesHandler,
  suspendWarehouseHandler,
  updateWarehouseHandler,
} from '../../modules/supplier-warehouses/warehouses.handlers.js';
import {
  deleteProductImageHandler,
  receiveProductImage,
  uploadProductImageHandler,
} from '../../modules/supplier-products/product-images.handlers.js';
import {
  adjustInventoryHandler,
  getInventoryLedgerHandler,
  listInventoryHandler,
} from '../../modules/inventory/inventory.handlers.js';
import {
  getInventoryImportStatusHandler,
  receiveInventoryCsv,
  uploadInventoryCsvHandler,
} from '../../modules/inventory/csv-import.handlers.js';
import { getSupplierAnalyticsHandler } from '../../modules/supplier-analytics/supplier-analytics.handlers.js';

const router = Router();
router.use(requireAuth);
router.get('/products', requirePermission('product:read'), listProductsHandler);
router.post('/products', requirePermission('product:write'), createProductHandler);
router.get('/products/:id', requirePermission('product:read'), getProductHandler);
router.patch('/products/:id', requirePermission('product:write'), updateProductHandler);
router.post('/products/:id/archive', requirePermission('product:write'), archiveProductHandler);
router.post('/products/:id/restore', requirePermission('product:write'), restoreProductHandler);
router.post(
  '/uploads/product-images',
  requirePermission('product:write'),
  receiveProductImage,
  uploadProductImageHandler,
);
router.delete(
  '/uploads/product-images/:imageId',
  requirePermission('product:write'),
  deleteProductImageHandler,
);
router.put(
  '/products/:id/pricing-rule',
  requirePermission('pricing:set'),
  updatePricingRuleHandler,
);
router.post(
  '/products/:productId/publish',
  requirePermission('product:write'),
  publishProductHandler,
);
router.get('/warehouses', requirePermission('product:read'), listWarehousesHandler);
router.post('/warehouses', requirePermission('product:write'), createWarehouseHandler);
router.patch(
  '/warehouses/:warehouseId',
  requirePermission('product:write'),
  updateWarehouseHandler,
);
router.post(
  '/warehouses/:warehouseId/suspend',
  requirePermission('product:write'),
  suspendWarehouseHandler,
);
router.post(
  '/warehouses/:warehouseId/activate',
  requirePermission('product:write'),
  activateWarehouseHandler,
);
router.get('/inventory', requirePermission('product:read'), listInventoryHandler);
router.post('/inventory/adjustments', requirePermission('product:write'), adjustInventoryHandler);
router.post(
  '/inventory/import',
  requirePermission('product:write'),
  receiveInventoryCsv,
  uploadInventoryCsvHandler,
);
router.get(
  '/inventory/imports/:jobId',
  requirePermission('product:write'),
  getInventoryImportStatusHandler,
);
router.get(
  '/inventory/:variantId/ledger',
  requirePermission('product:read'),
  getInventoryLedgerHandler,
);
router.get('/analytics', getSupplierAnalyticsHandler);
router.get('/profile', getSupplierProfileHandler);
router.put('/profile', upsertSupplierProfileHandler);
router.post('/profile/submit', submitSupplierProfileHandler);
router.get('/:businessId/analytics', getSupplierAnalyticsHandler);
router.get('/:businessId/profile', getSupplierProfileHandler);
router.put('/:businessId/profile', upsertSupplierProfileHandler);
router.post('/:businessId/profile/submit', submitSupplierProfileHandler);
export default router;
