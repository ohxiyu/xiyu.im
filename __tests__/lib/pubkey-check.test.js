/**
 * @jest-environment node
 */
const P = require('../../public/js/pubkey-check.js')

// 私钥 = 1 的压缩公钥（生成元 G）。三种单签地址来自同一个 hash160。
const G = '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const A = {
  p2pkh: '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH',
  p2wpkh: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
  wrapped: '3JvL6Ymt8MVWiCNHC7oWU6nLeHNJKLZGLN',
  // BIP86 测试向量的第一个接收地址
  p2tr: 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'
}

describe('哈希', () => {
  it('sha256 / ripemd160 对得上标准向量', () => {
    expect(P.hexOf(P.sha256(Buffer.from('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(P.hexOf(P.sha256(Buffer.alloc(0)))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(P.hexOf(P.ripemd160(Buffer.from('abc')))).toBe('8eb208f7e05d987a9b044a8e98c6b087f15a0bfc')
    // 跨 64 字节分块边界
    expect(P.hexOf(P.sha256(Buffer.from('a'.repeat(100))))).toBe('2816597888e4a0d3a36b82b83316ab32680eb8f00f8cd3b904d681246d285a0e')
  })

  it('hash160(G)', () => {
    expect(P.hexOf(P.hash160(P.bytesOf(G)))).toBe('751e76e8199196d454941c45d1b3a323f1433bd6')
  })
})

describe('地址解析', () => {
  it('认出五种主网地址', () => {
    expect(P.decodeAddress(A.p2pkh).type).toBe('p2pkh')
    expect(P.decodeAddress(A.p2wpkh).type).toBe('p2wpkh')
    expect(P.decodeAddress(A.wrapped).type).toBe('p2sh')
    expect(P.decodeAddress(A.p2tr).type).toBe('p2tr')
    expect(P.decodeAddress('bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3').type).toBe('p2wsh')
  })

  it('bech32 大写也认，统一转小写', () => {
    expect(P.decodeAddress(A.p2wpkh.toUpperCase()).address).toBe(A.p2wpkh)
  })

  it('抄错、测试网、乱码、空串都报错', () => {
    expect(P.decodeAddress(A.p2pkh.slice(0, -1) + 'x').error).toMatch(/校验和/)
    expect(P.decodeAddress('tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx').error).toMatch(/测试网/)
    expect(P.decodeAddress('hello').error).toBeTruthy()
    expect(P.decodeAddress('').error).toBeTruthy()
  })

  it('同一 hash160 反推三种格式', () => {
    const h = P.decodeAddress(A.p2wpkh).hash
    expect(P.addressesFromHash160(h)).toEqual({
      p2pkh: A.p2pkh,
      p2wpkh: A.p2wpkh,
      'p2sh-p2wpkh': A.wrapped
    })
  })
})

describe('从输入里取公钥', () => {
  it('P2WPKH 的 witness', () => {
    const k = P.keysFromVin({ witness: ['3044' + '00'.repeat(70), G] })
    expect(k.pubkeys).toEqual([G])
  })

  it('P2PKH 的 scriptSig', () => {
    const k = P.keysFromVin({ scriptsig_asm: 'OP_PUSHBYTES_71 3044' + '00'.repeat(69) + ' OP_PUSHBYTES_33 ' + G })
    expect(k.pubkeys).toEqual([G])
  })

  it('P2SH-P2WPKH 能拿到包装的 hash160', () => {
    const k = P.keysFromVin({
      witness: ['30' + '00'.repeat(70), G],
      inner_redeemscript_asm: 'OP_0 OP_PUSHBYTES_20 751e76e8199196d454941c45d1b3a323f1433bd6'
    })
    expect(k.wrappedH160).toBe('751e76e8199196d454941c45d1b3a323f1433bd6')
  })

  it('P2WSH 多签列出全部公钥，签名不算', () => {
    const k2 = '03' + '11'.repeat(32)
    const k3 = '02' + '22'.repeat(32)
    const k = P.keysFromVin({
      witness: ['', '3044' + '00'.repeat(70), '52' + '00'.repeat(10)],
      inner_witnessscript_asm: `OP_PUSHNUM_2 OP_PUSHBYTES_33 ${G} OP_PUSHBYTES_33 ${k2} OP_PUSHBYTES_33 ${k3} OP_PUSHNUM_3 OP_CHECKMULTISIG`
    })
    expect(k.pubkeys).toEqual([G, k2, k3])
  })
})

describe('一把私钥的全部形式', () => {
  it('私钥 = 1：压缩 / 未压缩两种 P2PKH', () => {
    const k = P.keySet(G)
    const by = Object.fromEntries(k.items.map(i => [i.kind, i.address || i.scripthash]))
    expect(by.p2pkh).toBe(A.p2pkh)
    expect(by.p2wpkh).toBe(A.p2wpkh)
    expect(by['p2sh-p2wpkh']).toBe(A.wrapped)
    expect(by['p2pkh-u']).toBe('1EHNa6Q4Jz2uvNExL497mE43ikXhwF6kZm')
    // P2PK 的 scripthash 就是 sha256(21 <G> ac)，和 BIP173 的 P2WSH 示例同一个哈希
    expect(by.p2pk).toBe(P.hexOf(P.decodeAddress('bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3').hash))
  })

  it('BIP86 测试向量', () => {
    const k = P.keySet('02cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115')
    expect(k.items.find(i => i.kind === 'p2tr').address).toBe(A.p2tr)
  })

  it('未压缩和压缩互转，创世公钥的压缩形式对得上', () => {
    const g = P.KNOWN_P2PK['62e907b15cbf27d5425399ebf6f0fb50ebb88f18'].pubkey
    const k = P.keySet(g)
    expect(k.uncompressed).toBe(g)
    expect(P.keySet(k.compressed).uncompressed).toBe(g)
  })

  it('不在曲线上的公钥报错', () => {
    expect(P.parseItem('02' + '00'.repeat(32)).error).toMatch(/曲线/)
  })
})

describe('静默支付地址', () => {
  it('解出扫描公钥和花费公钥（BIP352 示例）', () => {
    const r = P.parseItem('sp1qqgste7k9hx0qftg6qmwlkqtwuy6cycyavzmzj85c6qdfhjdpdjtdgqjuexzk6murw56suy3e0rd2cgqvycxttddwsvgxe2usfpxumr70xc9pkqwv')
    expect(r.kind).toBe('sp')
    expect(r.scan).toMatch(/^0[23][0-9a-f]{64}$/)
    expect(r.spend).toMatch(/^0[23][0-9a-f]{64}$/)
  })
})

describe('parseInput / formatBTC', () => {
  it('按空白和逗号拆、去重', () => {
    expect(P.parseInput(`${A.p2pkh}\n${A.p2wpkh}, ${A.p2pkh}；x`)).toEqual([A.p2pkh, A.p2wpkh, 'x'])
  })
  it('聪转 BTC', () => {
    expect(P.formatBTC(150000000)).toBe('1.5')
    expect(P.formatBTC(1)).toBe('0.00000001')
    expect(P.formatBTC(0)).toBe('0')
  })
})

/* ---------- 带假数据源的完整检查 ---------- */
const stats = ({ funded = 0, fundedSum = 0, spent = 0, spentSum = 0, mpSpent = 0 } = {}) => ({
  chain_stats: { tx_count: funded + spent, funded_txo_count: funded, funded_txo_sum: fundedSum, spent_txo_count: spent, spent_txo_sum: spentSum },
  mempool_stats: { tx_count: mpSpent, funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: mpSpent, spent_txo_sum: 0 }
})
const spendTx = (addr, witness) => ({
  txid: 'ab'.repeat(32),
  status: { confirmed: true, block_time: 1700000000 },
  vin: [{ prevout: { scriptpubkey_address: addr }, witness }]
})

// 按主机名比对，别用 startsWith（CodeQL 会当成不完整的 URL 校验）
const hostOf = url => new URL(url).host

const fakeFetch = routes => {
  const calls = []
  const fn = async url => {
    calls.push(url)
    const path = url.replace(/^https:\/\/[^/]+\/api/, '')
    if (!(path in routes)) return { ok: true, status: 200, json: async () => stats() }
    const v = routes[path]
    if (typeof v === 'number') return { ok: false, status: v, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => v }
  }
  fn.calls = calls
  return fn
}

describe('checkAddress', () => {
  it('从没用过', async () => {
    const f = fakeFetch({})
    const r = await P.checkAddress(A.p2wpkh, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.status).toBe('unused')
    expect(r.related.map(s => s.address).sort()).toEqual([A.p2pkh, A.wrapped].sort())
    expect(f.calls.every(u => hostOf(u) === 'mempool.space')).toBe(true)
  })

  it('只收过币、没花过：安全', async () => {
    const f = fakeFetch({ [`/address/${A.p2wpkh}`]: stats({ funded: 2, fundedSum: 5e7 }) })
    const r = await P.checkAddress(A.p2wpkh, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.status).toBe('safe')
    expect(r.atRisk).toBe(0)
  })

  it('花过还有余额：暴露，取出公钥，风险余额 = 剩余', async () => {
    const f = fakeFetch({
      [`/address/${A.p2wpkh}`]: stats({ funded: 3, fundedSum: 3e8, spent: 1, spentSum: 1e8 }),
      [`/address/${A.p2wpkh}/txs`]: [spendTx(A.p2wpkh, ['30' + '00'.repeat(70), G])]
    })
    const r = await P.checkAddress(A.p2wpkh, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.status).toBe('exposed')
    expect(r.exposure.pubkeys).toEqual([G])
    expect(r.atRisk).toBe(2e8)
  })

  it('自己没花过，但同一把密钥的 1 开头地址花过：间接暴露', async () => {
    const f = fakeFetch({
      [`/address/${A.p2wpkh}`]: stats({ funded: 1, fundedSum: 1e8 }),
      [`/address/${A.p2pkh}`]: stats({ funded: 1, fundedSum: 1e6, spent: 1, spentSum: 1e6 }),
      [`/address/${A.p2pkh}/txs`]: [{
        txid: 'cd'.repeat(32),
        status: { confirmed: true },
        vin: [{ prevout: { scriptpubkey_address: A.p2pkh }, scriptsig_asm: 'OP_PUSHBYTES_71 30' + '00'.repeat(70) + ' OP_PUSHBYTES_33 ' + G }]
      }]
    })
    const r = await P.checkAddress(A.p2wpkh, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.status).toBe('sibling')
    expect(r.exposedVia.address).toBe(A.p2pkh)
    expect(r.exposure.pubkeys).toEqual([G])
    expect(r.atRisk).toBe(1e8)
  })

  it('Taproot：地址里就是公钥', async () => {
    const f = fakeFetch({ [`/address/${A.p2tr}`]: stats({ funded: 1, fundedSum: 1e5 }) })
    const r = await P.checkAddress(A.p2tr, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.status).toBe('taproot')
    expect(r.pubkeys[0]).toHaveLength(64)
    expect(r.atRisk).toBe(1e5)
  })

  it('auto 模式下一家 429 就换另一家', async () => {
    const calls = []
    const f = async url => {
      calls.push(url)
      if (hostOf(url) === 'mempool.space') return { ok: false, status: 429, json: async () => ({}) }
      return { ok: true, status: 200, json: async () => stats() }
    }
    const r = await P.checkAddress(A.p2wpkh, P.createClient({ fetch: f, mode: 'auto', random: () => 0 }))
    expect(r.status).toBe('unused')
    expect(r.provider.id).toBe('blockstream')
  })

  it('指定数据源时失败就报错，不偷偷换别家', async () => {
    const calls = []
    const f = async url => {
      calls.push(url)
      return { ok: false, status: 429, json: async () => ({}) }
    }
    const r = await P.checkAddress(A.p2wpkh, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.error).toMatch(/429/)
    expect(calls.every(u => hostOf(u) === 'mempool.space')).toBe(true)
  })

  it('创世地址：自己没花过，但公钥在创世区块的 P2PK 输出里早已公开', async () => {
    const genesis = '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'
    const f = fakeFetch({ [`/address/${genesis}`]: stats({ funded: 80000, fundedSum: 5.7e9 }) })
    const r = await P.checkAddress(genesis, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.status).toBe('exposed')
    expect(r.exposure.p2pk).toBe(true)
    expect(r.exposure.txid).toBe('4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b')
    expect(r.atRisk).toBe(5.7e9)
    // 同一把私钥的压缩形式也一起查：1FYPDC…、bc1q…、3…，加上 Taproot 和两种 P2PK
    const kinds = r.related.map(x => x.kind).sort()
    expect(kinds).toEqual(['p2pk', 'p2pk-u', 'p2pkh', 'p2sh-p2wpkh', 'p2tr', 'p2wpkh'])
    expect(r.related.find(x => x.kind === 'p2pkh').address).toBe('1FYPDCP1uVnPgEE3gaDMbAApdv9XYX7Si5')
  })

  it('已知 P2PK 表里的公钥和 hash160 对得上', () => {
    for (const [h, k] of Object.entries(P.KNOWN_P2PK)) {
      expect(P.hexOf(P.hash160(P.bytesOf(k.pubkey)))).toBe(h)
    }
  })

  it('1 开头地址判为安全时提醒 P2PK 盲区', async () => {
    const f = fakeFetch({ [`/address/${A.p2pkh}`]: stats({ funded: 1, fundedSum: 1e8 }) })
    const r = await P.checkAddress(A.p2pkh, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.status).toBe('safe')
    expect(r.notes.join('')).toMatch(/P2PK/)
  })

  it('输入公钥：查全部形式，P2PK 输出存在即公开，请求里不出现公钥本身', async () => {
    const k = P.keySet(G)
    const sh = k.items.find(i => i.kind === 'p2pk').scripthash
    const f = fakeFetch({
      [`/scripthash/${sh}`]: stats({ funded: 1, fundedSum: 50e8 }),
      [`/scripthash/${sh}/txs`]: [{ txid: 'ee'.repeat(32), status: { confirmed: true, block_time: 1231469665 } }]
    })
    const r = await P.checkAddress(G, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.status).toBe('exposed')
    expect(r.exposure.p2pk).toBe(true)
    expect(r.atRisk).toBe(50e8)
    expect(f.calls.some(u => u.includes(G.slice(2)))).toBe(false)
  })

  it('输入公钥：全没用过', async () => {
    const f = fakeFetch({})
    const r = await P.checkAddress(G, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.status).toBe('unused')
    expect(r.related).toHaveLength(7)
  })

  it('静默支付地址不发请求，直接判为公开', async () => {
    const f = fakeFetch({})
    const r = await P.checkAddress('sp1qqgste7k9hx0qftg6qmwlkqtwuy6cycyavzmzj85c6qdfhjdpdjtdgqjuexzk6murw56suy3e0rd2cgqvycxttddwsvgxe2usfpxumr70xc9pkqwv', P.createClient({ fetch: f }))
    expect(r.status).toBe('sp')
    expect(r.pubkeys).toHaveLength(2)
    expect(f.calls).toHaveLength(0)
  })

  it('BTC 上没花过，BCH 上花过：分叉链暴露', async () => {
    const f = async url => {
      const host = hostOf(url)
      if (host === 'api.haskoin.com') {
        return { ok: true, status: 200, json: async () => [{ confirmed: 0, unconfirmed: 0, received: 5e8, txs: 2 }, { confirmed: 0, unconfirmed: 0, received: 0, txs: 0 }] }
      }
      if (host === 'api.whatsonchain.com') return { ok: true, status: 200, json: async () => ({ result: [] }) }
      if (url.endsWith(`/address/${A.p2pkh}`)) return { ok: true, status: 200, json: async () => stats({ funded: 1, fundedSum: 5e8 }) }
      return { ok: true, status: 200, json: async () => stats() }
    }
    const r = await P.checkAddress(A.p2pkh, P.createClient({ fetch: f, mode: 'mempool', wait: async () => {} }), { forks: true })
    expect(r.status).toBe('fork')
    expect(r.forkHit[0].chain).toBe('bch')
    expect(r.atRisk).toBe(5e8)
  })

  it('不勾分叉链时，1 开头地址提示没查', async () => {
    const f = fakeFetch({ [`/address/${A.p2pkh}`]: stats({ funded: 1, fundedSum: 1e8 }) })
    const r = await P.checkAddress(A.p2pkh, P.createClient({ fetch: f, mode: 'mempool' }))
    expect(r.notes.join('')).toMatch(/分叉链/)
    expect(f.calls.some(u => ['api.haskoin.com', 'api.whatsonchain.com'].includes(hostOf(u)))).toBe(false)
  })

  it('BSV：历史里有不在 UTXO 里的交易就算花过；UTXO 翻不完就判断不了', async () => {
    const mk = (hist, un, unNext) => async url => {
      if (url.endsWith('/confirmed/history')) return { ok: true, status: 200, json: async () => ({ result: hist.map(h => ({ tx_hash: h })) }) }
      if (url.endsWith('/confirmed/unspent')) return { ok: true, status: 200, json: async () => ({ result: un.map(h => ({ tx_hash: h, value: 1 })), nextPageToken: unNext }) }
      return { ok: true, status: 200, json: async () => [{ confirmed: 0, received: 0 }] }
    }
    const one = async (fn) => (await P.checkForks(P.createClient({ fetch: fn, wait: async () => {} }), [A.p2pkh])).find(x => x.chain === 'bsv')
    expect((await one(mk(['a', 'b'], ['a']))).spent).toBe(true)
    expect((await one(mk(['a'], ['a']))).spent).toBe(false)
    expect((await one(mk(['a', 'b'], ['a'], 'next'))).spent).toBe(null)
    // 404：这条链上没见过这个地址
    const nf = async () => ({ ok: false, status: 404, json: async () => ({}) })
    expect(await one(nf)).toMatchObject({ spent: false, txs: 0 })
  })

  it('无效地址不发请求', async () => {
    const f = fakeFetch({})
    const r = await P.checkAddress('not-an-address', P.createClient({ fetch: f }))
    expect(r.error).toBeTruthy()
    expect(f.calls).toHaveLength(0)
  })
})
