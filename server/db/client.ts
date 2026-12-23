// アプリの実行時に使う Prisma のクライアント。app_runtime ロール（DATABASE_URL）で接続する。
// 開発中のホットリロードで接続が増えないように、1 つのクライアントを使い回す。
import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const createPrismaClient = (): PrismaClient => {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL が設定されていません（.env.example を参照）。");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
};

export const getPrisma = (): PrismaClient => {
  globalForPrisma.prisma ??= createPrismaClient();
  return globalForPrisma.prisma;
};
