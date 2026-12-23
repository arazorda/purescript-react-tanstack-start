import { describe, it } from "vitest";
import path from "node:path";

// Only the public test entry point crosses the backend boundary. Each compiler
// supplies its own dictionaries, constructors, effects and promise bridge.
const output = process.env.PURS_BACKEND_ES === "1" ? "output-es" : "output";
const { tests } = await import(path.resolve(import.meta.dirname, "../../..", output, "Test.Main/index.js"));
describe('PureScript behavior (' + output + ')', () => {
  for (const { name, run } of tests) it(name, run);
});
