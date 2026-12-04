import { buildXiyu999, isBuildPhase } from '@/lib/xiyu999/source'

/**
 * GET /api/xiyu999 —— public/xiyu999.html 用的完整数据（逐日序列 + 当天读数）。
 *
 * 静态生成 + 定时重建（ISR）：构建时算一份，之后每 15 分钟内最多重建一次。
 * 结果存在 Vercel 的 ISR 存储里，全球共用、跨部署实例持久，访问者永远直接拿到现成结果，
 * 过期后由下一次请求（访客或定时任务）在后台重建，重建失败就继续用上一份。
 * 定时任务见 pages/api/xiyu999-refresh.js（Vercel Cron）和 .github/workflows/xiyu999-refresh.yml。
 */
export const dynamic = 'force-static'
export const revalidate = 900

export async function GET () {
  try {
    return Response.json(await buildXiyu999())
  } catch (err) {
    console.error('[xiyu999] %s', err instanceof Error ? err.message : String(err))
    if (isBuildPhase()) return Response.json({ error: 'upstream unavailable' }, { status: 503 })
    throw err
  }
}
