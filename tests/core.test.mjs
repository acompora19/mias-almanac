// node tests/core.test.mjs
import assert from "node:assert/strict";
import { splitPlace } from "../almanac-core.js";

const cases = [
  ["Byron Georgia", { town: "Byron", state: "Georgia" }],
  ["Byron, GA", { town: "Byron", state: "Georgia" }],
  ["byron ga", { town: "byron", state: "Georgia" }],
  ["Byron, Ga.", { town: "Byron", state: "Georgia" }],
  ["Byron Georgia USA", { town: "Byron", state: "Georgia" }],
  ["Fort Jennings Ohio", { town: "Fort Jennings", state: "Ohio" }],
  ["Fort Jennings, OH", { town: "Fort Jennings", state: "Ohio" }],
  ["St. Marys, Ohio", { town: "St. Marys", state: "Ohio" }],
  ["Charleston West Virginia", { town: "Charleston", state: "West Virginia" }],
  ["New York New York", { town: "New York", state: "New York" }],
  ["Monroe MI", { town: "Monroe", state: "Michigan" }],
  // nothing to split: a town alone, a state alone, a lake, a ZIP, another country
  ["Byron", null], ["West Virginia", null], ["New York", null], ["Washington", null],
  ["Buckeye Lake", null], ["43110", null], ["Paris France", null], ["", null],
];
let n = 0;
for (const [q, want] of cases) { assert.deepEqual(splitPlace(q), want, q); n++; }
console.log(`splitPlace: ${n} checks passed`);
