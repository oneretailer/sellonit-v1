import { Router } from 'express';
import { requireAuth, requirePermission } from '../middleware/auth.middleware.js';
import {
  getSupplierProfileHandler,
  submitSupplierProfileHandler,
  upsertSupplierProfileHandler,
} from '../../modules/suppliers/supplier.handlers.js';
import { publishProductHandler } from '../../modules/supplier-products/publish.handlers.js';
import {
  createProductHandler,
  getProductHandler,
  listProductsHandler,
  updatePricingRuleHandler,
  updateProductHandler,
} from '../../modules/supplier-products/product.handlers.js';
import {
  createWarehouseHandler,
  listWarehousesHandler,
  updateWarehouseHandler,
} from '../../modules/supplier-warehouses/warehouses.handlers.js';
import {
  adjustInventoryHandler,
  getInventoryLedgerHandler,
  listInventoryHandler,
} from '../../modules/inventory/inventory.handlers.js';

const router = Router();
router.use(requireAuth);
router.get('/products', requirePermission('product:read'), listProductsHandler);
router.post('/products', requirePermission('product:write'), createProductHandler);
router.get('/products/:id', requirePermission('product:read'), getProductHandler);
router.patch('/products/:id', requirePermission('product:write'), updateProductHandler);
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
router.get('/inventory', requirePermission('product:read'), listInventoryHandler);
router.post('/inventory/adjustments', requirePermission('product:write'), adjustInventoryHandler);
router.get(
  '/inventory/:variantId/ledger',
  requirePermission('product:read'),
  getInventoryLedgerHandler,
);
router.get('/profile', getSupplierProfileHandler);
router.put('/profile', upsertSupplierProfileHandler);
router.post('/profile/submit', submitSupplierProfileHandler);
router.get('/:businessId/profile', getSupplierProfileHandler);
router.put('/:businessId/profile', upsertSupplierProfileHandler);
router.post('/:businessId/profile/submit', submitSupplierProfileHandler);
export default router;
