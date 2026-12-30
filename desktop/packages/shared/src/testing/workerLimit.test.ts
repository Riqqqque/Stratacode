import { expect, it } from "vite-plus/test";
import { testWorkerLimit } from "./workerLimit.ts";

it("leaves existing defaults alone below sixteen available cores", () => {
  expect(testWorkerLimit(1)).toEqual({});
  expect(testWorkerLimit(15)).toEqual({});
});

it("caps the default at eight workers on many-core machines", () => {
  expect(testWorkerLimit(16)).toEqual({ maxWorkers: 8 });
  expect(testWorkerLimit(64)).toEqual({ maxWorkers: 8 });
});
