import { computeXiyu999 } from '@/lib/xiyu999/compute'

/**
 * 从 Coin Metrics 社区版免费接口取数并算出 xiyu999：
 *   btc：PriceUSD、CapMVRVCur（→ 链上平均成本）、SplyCur
 *   paxg：PriceUSD（1 PAXG ≈ 1 金衡盎司黄金，用来算比特币/黄金市值比）
 * Coin Metrics 按 UTC 日收盘出日线，前一天的数据通常在北京时间 10–12 点发布。
 */
const CM = 'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics'
const UPSTREAM_TIMEOUT_MS = 8000

async function fetchAll (params) {
  let url = `${CM}?${new URLSearchParams({ frequency: '1d', page_size: '10000', ...params }).toString()}`
  const out = []
  for (let page = 0; url && page < 5; page++) {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'xiyu.im/xiyu999' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store'
    })
    if (!res.ok) throw new Error(`coinmetrics ${res.status}`)
    const json = await res.json()
    out.push(...(json.data || []))
    url = json.next_page_url || null
  }
  return out
}

export async function buildXiyu999 () {
  const since = new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10)
  const [btc, paxg] = await Promise.all([
    fetchAll({ assets: 'btc', metrics: 'PriceUSD,CapMVRVCur,SplyCur', start_time: '2010-07-01' }),
    fetchAll({ assets: 'paxg', metrics: 'PriceUSD', start_time: since })
  ])
  const rows = btc
    .filter(r => r.PriceUSD && r.CapMVRVCur)
    .map(r => ({
      date: r.time.slice(0, 10),
      price: Number(r.PriceUSD),
      mvrv: Number(r.CapMVRVCur),
      supply: Number(r.SplyCur)
    }))
  const lastGold = paxg.filter(r => r.PriceUSD).pop()
  const gold = lastGold
    ? { date: lastGold.time.slice(0, 10), price: Number(lastGold.PriceUSD) }
    : null
  return { ...computeXiyu999(rows, gold), source: 'coinmetrics-community', builtAt: new Date().toISOString() }
}

/** 构建阶段取数失败时别让整站构建挂掉：返回 503，等下一次后台刷新补上。运行时失败则抛出，平台继续用上一份。 */
export const isBuildPhase = () => process.env.NEXT_PHASE === 'phase-production-build'
