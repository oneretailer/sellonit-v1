import { ApiError, ENDPOINT_NOT_IMPLEMENTED_CODE, NetworkError } from '@/lib/api-client';

export type ErrorPresentation = {
  message: string;
  retryable: boolean;
  kind: 'auth' | 'access' | 'missing' | 'conflict' | 'validation' | 'network' | 'unknown';
};

export function presentError(error: unknown): ErrorPresentation {
  if (error instanceof NetworkError) {
    return {
      message: 'You appear to be offline. Check your connection and try again.',
      retryable: true,
      kind: 'network',
    };
  }
  if (!(error instanceof ApiError)) {
    return { message: 'Something went wrong. Please try again.', retryable: true, kind: 'unknown' };
  }
  switch (error.code) {
    case null:
      break;
    case 'UNAUTHORIZED':
    case 'UNAUTHENTICATED':
      return {
        message: 'Your session has expired. Log in again to continue.',
        retryable: false,
        kind: 'auth',
      };
    case 'FORBIDDEN':
      return {
        message:
          'You do not have the required business permission (product read, product write, or pricing) for this action.',
        retryable: false,
        kind: 'access',
      };
    case 'UNAUTHORIZED_BUSINESS_ACCESS':
      return {
        message: 'You do not have membership access to this business.',
        retryable: false,
        kind: 'access',
      };
    case 'ACCOUNT_UNAVAILABLE':
      return {
        message: 'This account is not active. Contact support if you think this is a mistake.',
        retryable: false,
        kind: 'access',
      };
    case 'BUSINESS_SUSPENDED':
      return {
        message: 'This business is currently suspended. Switch businesses or contact support.',
        retryable: false,
        kind: 'access',
      };
    case 'NOT_A_SUPPLIER':
      return {
        message:
          'This business is not a supplier business. Switch to a supplier business to continue.',
        retryable: false,
        kind: 'access',
      };
    case 'SUPPLIER_NOT_APPROVED':
      return {
        message: 'Your supplier account must be approved before publishing.',
        retryable: false,
        kind: 'access',
      };
    case 'DEFAULT_WAREHOUSE_REQUIRED':
    case 'WAREHOUSE_REQUIRED':
      return {
        message: error.message || 'A default warehouse is required to continue.',
        retryable: false,
        kind: 'validation',
      };
    case 'INVENTORY_SUSPENDED':
    case 'WAREHOUSE_SUSPENDED':
      return {
        message:
          error.message ||
          'Stock cannot be modified while this warehouse or supplier is suspended.',
        retryable: false,
        kind: 'access',
      };
    case 'INVENTORY_UNAVAILABLE':
      return {
        message:
          error.message ||
          'Inventory is suspended or the adjustment would reduce stock below reserved quantity.',
        retryable: false,
        kind: 'conflict',
      };
    case 'IMPORT_QUEUE_UNAVAILABLE':
      return {
        message:
          error.message || 'The import service is temporarily unavailable. Please try again.',
        retryable: true,
        kind: 'network',
      };
    case 'CSV_FILE_REQUIRED':
    case 'CSV_EMPTY':
    case 'CSV_FILE_TOO_LARGE':
    case 'CSV_INVALID_TYPE':
    case 'CSV_INVALID_ENCODING':
    case 'CSV_INVALID_FORMAT':
    case 'CSV_INVALID_HEADER':
    case 'CSV_NO_DATA':
    case 'CSV_TOO_MANY_ROWS':
    case 'CSV_MULTIPART_INVALID':
      return {
        message: error.message || 'Choose a valid UTF-8 CSV file and try again.',
        retryable: false,
        kind: 'validation',
      };
    case ENDPOINT_NOT_IMPLEMENTED_CODE:
      return {
        message: 'This feature is not available on the server yet.',
        retryable: false,
        kind: 'missing',
      };
    case 'NOT_FOUND':
      return {
        message: 'This item no longer exists or is not available to your business.',
        retryable: false,
        kind: 'missing',
      };
    case 'BUSINESS_REQUIRED':
    case 'PROFILE_REQUIRED':
    case 'PLAN_NOT_FOUND':
      return {
        message: error.message || 'Complete the required business details and try again.',
        retryable: true,
        kind: 'validation',
      };
    case 'VALIDATION_ERROR':
      return {
        message:
          error.fields && Object.keys(error.fields).length > 0
            ? 'Check the highlighted fields and try again.'
            : error.message || 'Check the highlighted fields and try again.',
        retryable: true,
        kind: 'validation',
      };
    case 'VALIDATION_FAILED':
      return {
        message: 'Check the highlighted fields and try again.',
        retryable: true,
        kind: 'validation',
      };
    case 'INVALID_STATE_TRANSITION':
      return {
        message: 'This item changed since you opened it. The latest status has been loaded.',
        retryable: false,
        kind: 'conflict',
      };
    case 'DUPLICATE_SKU':
    case 'DUPLICATE_SUPPLIER_SKU':
      return {
        message: 'This SKU already exists in your business. Use a different SKU.',
        retryable: true,
        kind: 'validation',
      };
    case 'DUPLICATE_WAREHOUSE_CODE':
      return {
        message: 'A warehouse with this code already exists in your business.',
        retryable: true,
        kind: 'validation',
      };
    case 'LIMIT_REACHED':
      return {
        message:
          'Your plan limit has been reached. Upgrade or archive an item before trying again.',
        retryable: false,
        kind: 'access',
      };
  }
  if (error.status === 401) {
    return {
      message: 'Your session has expired. Log in again to continue.',
      retryable: false,
      kind: 'auth',
    };
  }
  if (error.status === 403) {
    return {
      message: 'You do not have access to this workspace.',
      retryable: false,
      kind: 'access',
    };
  }
  if (error.status === 404) {
    return { message: 'This item could not be found.', retryable: false, kind: 'missing' };
  }
  return { message: error.message, retryable: error.status >= 500, kind: 'unknown' };
}
