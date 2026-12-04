import { bearerToken, tokenMatches } from '@/lib/server/guard'
import { expectedLatest } from '@/lib/xiyu999/freshness'

/**
 * GET /api/xiyu999-refresh —— 给 Vercel Cron 调用（见 vercel.json 的 crons）。
 *
 * /api/xiyu999 和 /api/xiyu999/now 是静态生成 + 定时重建（ISR，见 app/api/xiyu999/）：
 * 结果全球共用一份，过期后由下一次请求在后台重建。没人访问时，这里替访客去碰一下：
 * 第一次拿到旧结果、同时触发重建，隔几秒再读就是新的。本身不返回指数数据，只报告最新日期。
 *
 * GitHub Actions（.github/workflows/xiyu999-refresh.yml）也做同样的事，但它的定时经常延迟几个小时，
 * 所以两边都留着：Vercel Cron 保底（免费版每条每天一次、在指定的那个小时内触发），GitHub 补密度。
 * 配了 CRON_SECRET 时只认 Vercel Cron 带的 Bearer；没配时任何人可调，但同一实例 60 秒内只跑一次。
 */
export const config = { maxDuration: 60 }

const ORIGIN = process.env.XIYU999_PUBLIC_ORIGIN || 'https://www.xiyu.im'
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
let lastRun = 0

const ping = async path => {
  try {
    const res = await fetch(ORIGIN + path, {
      headers: { 'User-Agent': 'xiyu.im/xiyu999-refresh' },
      signal: AbortSignal.timeout(20000)
    })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

export default async function handler (req, res) {
  res.setHeader('Cache-Control', 'no-store')
  const secret = process.env.CRON_SECRET
  if (secret && !tokenMatches(bearerToken(req), secret)) {
    return res.status(401).json({ ok: false, message: 'Unauthorized' })
  }
  if (Date.now() - lastRun < 60 * 1000) {
    return res.status(429).json({ ok: false, message: 'Too soon' })
  }
  lastRun = Date.now()

  const want = expectedLatest()
  let latest = null
  for (let attempt = 0; attempt < 3; attempt++) {
    await Promise.all([ping('/api/xiyu999'), ping('/api/xiyu999/now')])
    await wait(8000)
    const now = await ping('/api/xiyu999/now')
    latest = now?.now?.date || latest
    if (latest && latest >= want) break
  }
  const ok = Boolean(latest && latest >= want)
  if (!ok) console.warn('[xiyu999-refresh] 仍是 %s，应有 %s（Coin Metrics 可能还没发布）', latest, want)
  return res.status(200).json({ ok, latest, want })
}
