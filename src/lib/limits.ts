export const LIMITS = {
  maxFileBytes: 10 * 1024 * 1024,
  maxThumbBytes: 512 * 1024,
  maxImages: 2000,
  maxTotalBytes: 1024 * 1024 * 1024,
  maxSetups: 50,
  pageSize: 48,
  maxPageSize: 100,
  trashDays: 30,
  // The Free plan allows 50 subrequests per invocation: an export part needs one R2 read per chart plus a few queries
  exportPartSize: 40,
  hashBackfillBatch: 20,
  maxHashChecks: 90, // D1 allows 100 bound parameters per query
};
