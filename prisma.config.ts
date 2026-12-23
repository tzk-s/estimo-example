// Prisma CLI の設定。このリポジトリでは `prisma generate`（型の生成）だけを使い、DB には接続しない。
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: "",
  },
});
