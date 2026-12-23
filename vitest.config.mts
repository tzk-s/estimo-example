import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
      // server-only は、Next.js の外（テスト）で読み込むと例外を投げるので、空のモジュールに置き換える。
      "server-only": fileURLToPath(new URL("./tests/support/empty-module.ts", import.meta.url)),
    },
  },
  test: {
    // 公開しているのは DB を使わない単体テストだけ（DB と E2E のテストは excerpts/ にある抜粋）。
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
  },
});
