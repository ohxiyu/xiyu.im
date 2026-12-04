import { buildXiyu999, isBuildPhase } from '@/lib/xiyu999/source'

/**
 * GET /api/xiyu999/now —— 只要当天读数（首页卡片、定时任务检查用），省掉 5000 多个逐日点。
 * 缓存方式同 /api/xiyu999：静态生成 + 每 15 分钟内最多后台重建一次。
 */
export const dynamic = 'force-static'
export const revalidate = 900

export async function GET () {
  try {
    const { now, builtAt, source } = await buildXiyu999()
    return Response.json({ now, builtAt, source })
  } catch (err) {
    console.error('[xiyu999/now] %s', err instanceof Error ? err.message : String(err))
    if (isBuildPhase()) return Response.json({ error: 'upstream unavailable' }, { status: 503 })
    throw err
  }
}
