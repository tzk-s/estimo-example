import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// 本体と同じ設定（Next.js の推奨）。excerpts/ は読むための抜粋なので対象外。
const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores(["generated/**", "excerpts/**"]),
  // pages/ を使わない（App Router の本体から一部だけを写した）ので、pages/ を前提にした規則を外す。
  { rules: { "@next/next/no-html-link-for-pages": "off" } },
]);

export default eslintConfig;
