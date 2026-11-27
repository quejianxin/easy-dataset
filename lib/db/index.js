import { PrismaClient } from '@prisma/client';

const createPrismaClient = () => {
  const client = new PrismaClient({
    // log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error']
    log: ['error']
  });
  // WAL 模式持久化在数据库文件中，可提升并发读写表现；失败不影响正常使用
  client.$queryRawUnsafe('PRAGMA journal_mode = WAL;').catch(() => {});
  client.$queryRawUnsafe('PRAGMA busy_timeout = 10000;').catch(() => {});
  return client;
};

const globalForPrisma = globalThis;

export const db = globalForPrisma.prisma || createPrismaClient();

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db;
