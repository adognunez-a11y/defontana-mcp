import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Nunca tocar la config real del usuario desde los tests.
    env: { DEFONTANA_MCP_EN_TEST: "1" },
  },
});
