/**
 * Coin Metrics 按 UTC 日收盘出日线：D 日的数值要到 D+1 日 UTC 0 点之后（北京时间 8 点后）
 * 才会陆续发布，具体几点不固定。定时任务用这里判断"该有的最新一天"拿到没有。
 */
const DAY_MS = 86400000

/** 现在这个时刻，理应已经有的最新一天（UTC 昨天），YYYY-MM-DD */
export const expectedLatest = (nowMs = Date.now()) =>
  new Date(Math.floor(nowMs / DAY_MS) * DAY_MS - DAY_MS).toISOString().slice(0, 10)
