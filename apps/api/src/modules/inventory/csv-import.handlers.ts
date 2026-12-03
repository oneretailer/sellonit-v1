import { randomUUID } from 'node:crypto';
import multer from 'multer';
import type { NextFunction, Request, Response } from 'express';
import {
  createImportFileStorage,
  createInventoryImportQueue,
  INVENTORY_IMPORT_JOB,
} from '@sellonit/queue';
import { prisma } from '../../infrastructure/db.js';
import { AuthError } from '../auth/auth.js';
import { requireOwnedBusiness } from '../tenancy/tenant.repository.js';
import { validateInventoryImportFile } from './csv-import.validation.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 1, parts: 2 },
});

let inventoryImportQueue: ReturnType<typeof createInventoryImportQueue> | undefined;

function getInventoryImportQueue(): ReturnType<typeof createInventoryImportQueue> {
  inventoryImportQueue ??= createInventoryImportQueue();
  return inventoryImportQueue;
}

function bodyOf(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
}

async function supplierBusinessId(req: Request, requireActive: boolean): Promise<string> {
  if (!req.userId) throw new AuthError('UNAUTHORIZED', 'Authentication required', 401);
  const candidate = req.header('x-business-id') ?? bodyOf(req).businessId ?? req.query.businessId;
  if (typeof candidate !== 'string' || candidate.trim().length === 0) {
    throw new AuthError('BUSINESS_REQUIRED', 'A supplier business is required', 400);
  }
  const businessId = candidate.trim();
  const membership = await requireOwnedBusiness(req.userId, businessId);
  if (membership.business.type !== 'SUPPLIER') {
    throw new AuthError('NOT_A_SUPPLIER', 'This business is not a supplier business', 403);
  }
  if (requireActive && membership.business.status !== 'ACTIVE') {
    throw new AuthError('BUSINESS_SUSPENDED', 'A suspended supplier cannot import inventory', 409);
  }
  return businessId;
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof AuthError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
    return;
  }
  console.error('[supplier-inventory-import]', error);
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } });
}

export function receiveInventoryCsv(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (error) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({
        error: {
          code: tooLarge ? 'CSV_FILE_TOO_LARGE' : 'CSV_MULTIPART_INVALID',
          message: tooLarge
            ? 'CSV files must be 5 MB or smaller'
            : 'Upload exactly one CSV file and no more than one optional field',
        },
      });
      return;
    }
    next(error);
  });
}

export async function uploadInventoryCsvHandler(req: Request, res: Response): Promise<void> {
  let storageKey: string | undefined;
  try {
    const businessId = await supplierBusinessId(req, true);
    if (!req.file) {
      throw new AuthError('CSV_FILE_REQUIRED', 'Choose a CSV file to upload', 400);
    }
    const totalRows = validateInventoryImportFile(req.file);
    const jobId = randomUUID();
    storageKey = `inventory-imports/${businessId}/${jobId}.csv`;
    const storage = createImportFileStorage();
    await storage.save(storageKey, req.file.buffer);

    try {
      await prisma.inventoryImportJob.create({
        data: {
          id: jobId,
          businessId,
          createdByUserId: req.userId!,
          originalName: req.file.originalname.slice(0, 255),
          storageKey,
          totalRows,
        },
      });
    } catch (error) {
      try {
        await storage.delete(storageKey);
      } catch (cleanupError) {
        console.error(
          '[supplier-inventory-import] Could not clean up an unqueued upload',
          cleanupError,
        );
      }
      throw error;
    }

    try {
      await getInventoryImportQueue().add(
        INVENTORY_IMPORT_JOB,
        { importJobId: jobId, businessId, storageKey },
        { jobId },
      );
    } catch (error) {
      await prisma.inventoryImportJob.update({
        where: { id: jobId },
        data: {
          status: 'FAILED',
          failureMessage: 'The import could not be queued. Please upload the file again.',
          completedAt: new Date(),
        },
      });
      try {
        await storage.delete(storageKey);
      } catch (cleanupError) {
        console.error(
          '[supplier-inventory-import] Could not clean up an unqueued upload',
          cleanupError,
        );
      }
      console.error('[supplier-inventory-import] Queue unavailable', error);
      res.status(503).json({
        error: {
          code: 'IMPORT_QUEUE_UNAVAILABLE',
          message: 'The import service is temporarily unavailable. Please try again.',
        },
      });
      return;
    }

    res.status(202).json({
      data: {
        jobId,
        status: 'QUEUED',
        totalRows,
        processedRows: 0,
        successfulRows: 0,
        errorRows: 0,
      },
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getInventoryImportStatusHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await supplierBusinessId(req, false);
    const jobId = req.params.jobId;
    if (typeof jobId !== 'string' || !jobId) {
      throw new AuthError('NOT_FOUND', 'Import job was not found', 404);
    }
    const job = await prisma.inventoryImportJob.findFirst({
      where: { id: jobId, businessId },
      include: {
        rowErrors: { orderBy: { rowNumber: 'asc' } },
      },
    });
    if (!job) throw new AuthError('NOT_FOUND', 'Import job was not found', 404);
    const isFinished = ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED'].includes(job.status);
    res.status(200).json({
      data: {
        jobId: job.id,
        status: job.status,
        fileName: job.originalName,
        totalRows: job.totalRows,
        processedRows: job.processedRows,
        successfulRows: job.successfulRows,
        errorRows: job.errorRows,
        failureMessage: job.failureMessage,
        errors: isFinished ? job.rowErrors : [],
      },
    });
  } catch (error) {
    sendError(res, error);
  }
}
