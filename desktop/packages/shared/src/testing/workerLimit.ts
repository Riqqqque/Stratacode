import * as NodeOS from "node:os";

// Leave smaller machines at their usual concurrency. On many-core hosts use
// eight workers unless Vitest receives an explicit --maxWorkers or VITEST_MAX_WORKERS.
export const testWorkerLimit = (cores = NodeOS.availableParallelism()) =>
  cores >= 16 ? { maxWorkers: 8 } : {};
