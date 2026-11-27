/**
 * 低优先级后台任务队列
 * 用于思维链优化等"不阻塞主流程"的补充任务：限制并发与排队长度，
 * 避免后台调用抢占主任务的上游配额，也避免无限积压导致内存增长。
 */

/**
 * 创建后台任务队列
 * @param {Object} options 配置
 * @param {Number} options.concurrency 同时执行的后台任务数
 * @param {Number} options.maxPending 最大排队数量，超出后丢弃新任务
 * @param {String} options.name 队列名称，仅用于日志
 * @returns {Object} 队列对象
 */
export function createBackgroundQueue({ concurrency = 2, maxPending = 500, name = 'background' } = {}) {
  const safeConcurrency = Math.max(1, Math.floor(Number(concurrency)) || 1);
  const safeMaxPending = Math.max(0, Math.floor(Number(maxPending)) || 0);
  const queue = [];
  let activeCount = 0;
  let droppedCount = 0;

  const runNext = () => {
    while (activeCount < safeConcurrency && queue.length > 0) {
      const job = queue.shift();
      activeCount++;
      Promise.resolve()
        .then(job)
        .catch(error => {
          console.warn(`[${name}] 后台任务失败: ${error?.message || error}`);
        })
        .finally(() => {
          activeCount--;
          runNext();
        });
    }
  };

  return {
    /**
     * 提交后台任务
     * @param {Function} job 返回 Promise 的任务函数
     * @returns {Boolean} 是否成功入队
     */
    push(job) {
      if (queue.length + activeCount >= safeMaxPending) {
        droppedCount++;
        if (droppedCount % 100 === 1) {
          console.warn(`[${name}] 后台队列已满，累计丢弃 ${droppedCount} 个任务`);
        }
        return false;
      }
      queue.push(job);
      runNext();
      return true;
    },
    /**
     * 当前队列状态
     * @returns {Object} 运行中、排队中与丢弃数量
     */
    getStatus() {
      return { active: activeCount, pending: queue.length, dropped: droppedCount };
    }
  };
}

export default { createBackgroundQueue };
