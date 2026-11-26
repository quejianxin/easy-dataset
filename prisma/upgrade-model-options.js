const { PrismaClient } = require('@prisma/client');

async function upgradeModelOptions() {
  const db = new PrismaClient();
  try {
    await db.$transaction(async tx => {
      const columns = await tx.$queryRaw`PRAGMA table_info("ModelConfig")`;
      if (!columns.length) throw new Error('ModelConfig 表不存在');
      const existing = new Set(columns.map(column => column.name));
      if (!existing.has('customHeaders')) {
        await tx.$executeRaw`ALTER TABLE ModelConfig ADD COLUMN customHeaders TEXT NOT NULL DEFAULT '{}'`;
      }
      if (!existing.has('extraBody')) {
        await tx.$executeRaw`ALTER TABLE ModelConfig ADD COLUMN extraBody TEXT NOT NULL DEFAULT '{}'`;
      }
    });
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  upgradeModelOptions().catch(error => {
    console.error('更新模型请求配置字段失败:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { upgradeModelOptions };
