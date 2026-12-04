/*
 * 公钥暴露检查的核心逻辑：/pubkey.html 用，jest 也直接 require 这个文件测。
 * 只在浏览器里跑：地址解析、哈希、同一密钥的其他地址格式都在本地算，
 * 链上数据从浏览器直接请求公共 Esplora 接口（mempool.space / blockstream.info），
 * 不经过 xiyu.im 的服务器。
 *
 * 判断规则：
 *   1. bc1p（Taproot）的地址里就是公钥，收到币那一刻起公开。
 *   2. 其余格式的地址只放哈希；地址作为输入花过一次，公钥就写进了链上。
 *   3. 1 / bc1q / 3（P2SH-P2WPKH）三种格式可以出自同一个 hash160，
 *      其中任意一个花过，另外两个的公钥也已公开。
 */
;(function (root) {
  'use strict'

  /* ---------- 字节工具 ---------- */
  var hexOf = function (b) {
    var s = ''
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16)
    return s
  }
  var bytesOf = function (h) {
    var out = new Uint8Array(h.length / 2)
    for (var i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16)
    return out
  }
  var concat = function () {
    var n = 0
    for (var i = 0; i < arguments.length; i++) n += arguments[i].length
    var out = new Uint8Array(n)
    var o = 0
    for (var j = 0; j < arguments.length; j++) {
      out.set(arguments[j], o)
      o += arguments[j].length
    }
    return out
  }
  var equal = function (a, b) {
    if (a.length !== b.length) return false
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }

  /* ---------- SHA-256（同步实现，省掉 crypto.subtle 的 async） ---------- */
  var K256 = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ])
  function sha256 (msg) {
    var l = msg.length
    var padLen = ((l + 9 + 63) >> 6) << 6
    var m = new Uint8Array(padLen)
    m.set(msg)
    m[l] = 0x80
    var bits = l * 8
    m[padLen - 4] = (bits >>> 24) & 255
    m[padLen - 3] = (bits >>> 16) & 255
    m[padLen - 2] = (bits >>> 8) & 255
    m[padLen - 1] = bits & 255
    m[padLen - 5] = Math.floor(bits / 4294967296) & 255
    var h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
    var w = new Uint32Array(64)
    var rotr = function (x, n) { return (x >>> n) | (x << (32 - n)) }
    for (var off = 0; off < padLen; off += 64) {
      for (var i = 0; i < 16; i++) {
        var j = off + i * 4
        w[i] = (m[j] << 24) | (m[j + 1] << 16) | (m[j + 2] << 8) | m[j + 3]
      }
      for (i = 16; i < 64; i++) {
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
      }
      var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7]
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
        var ch = (e & f) ^ (~e & g)
        var t1 = (hh + S1 + ch + K256[i] + w[i]) | 0
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
        var maj = (a & b) ^ (a & c) ^ (b & c)
        var t2 = (S0 + maj) | 0
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
      }
      h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh
    }
    var out = new Uint8Array(32)
    for (i = 0; i < 8; i++) {
      out[i * 4] = h[i] >>> 24
      out[i * 4 + 1] = (h[i] >>> 16) & 255
      out[i * 4 + 2] = (h[i] >>> 8) & 255
      out[i * 4 + 3] = h[i] & 255
    }
    return out
  }

  /* ---------- RIPEMD-160 ---------- */
  var RL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8, 3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12, 1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2, 4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13]
  var RR = [5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12, 6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2, 15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13, 8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14, 12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11]
  var SL = [11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8, 7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12, 11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5, 11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12, 9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6]
  var SR = [8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6, 9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11, 9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5, 15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8, 8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11]
  var KL = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e]
  var KR = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0x00000000]
  function ripemd160 (msg) {
    var l = msg.length
    var padLen = ((l + 9 + 63) >> 6) << 6
    var m = new Uint8Array(padLen)
    m.set(msg)
    m[l] = 0x80
    var bits = l * 8
    m[padLen - 8] = bits & 255
    m[padLen - 7] = (bits >>> 8) & 255
    m[padLen - 6] = (bits >>> 16) & 255
    m[padLen - 5] = (bits >>> 24) & 255
    m[padLen - 4] = Math.floor(bits / 4294967296) & 255
    var h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0
    var rotl = function (x, n) { return (x << n) | (x >>> (32 - n)) }
    var f = function (j, x, y, z) {
      if (j < 16) return x ^ y ^ z
      if (j < 32) return (x & y) | (~x & z)
      if (j < 48) return (x | ~y) ^ z
      if (j < 64) return (x & z) | (y & ~z)
      return x ^ (y | ~z)
    }
    var X = new Int32Array(16)
    for (var off = 0; off < padLen; off += 64) {
      for (var i = 0; i < 16; i++) {
        var k = off + i * 4
        X[i] = m[k] | (m[k + 1] << 8) | (m[k + 2] << 16) | (m[k + 3] << 24)
      }
      var al = h0, bl = h1, cl = h2, dl = h3, el = h4
      var ar = h0, br = h1, cr = h2, dr = h3, er = h4
      for (var j = 0; j < 80; j++) {
        var r = j >> 4
        var t = (rotl((al + f(j, bl, cl, dl) + X[RL[j]] + KL[r]) | 0, SL[j]) + el) | 0
        al = el; el = dl; dl = rotl(cl, 10); cl = bl; bl = t
        t = (rotl((ar + f(79 - j, br, cr, dr) + X[RR[j]] + KR[r]) | 0, SR[j]) + er) | 0
        ar = er; er = dr; dr = rotl(cr, 10); cr = br; br = t
      }
      t = (h1 + cl + dr) | 0
      h1 = (h2 + dl + er) | 0
      h2 = (h3 + el + ar) | 0
      h3 = (h4 + al + br) | 0
      h4 = (h0 + bl + cr) | 0
      h0 = t
    }
    var out = new Uint8Array(20)
    var hs = [h0, h1, h2, h3, h4]
    for (i = 0; i < 5; i++) {
      out[i * 4] = hs[i] & 255
      out[i * 4 + 1] = (hs[i] >>> 8) & 255
      out[i * 4 + 2] = (hs[i] >>> 16) & 255
      out[i * 4 + 3] = (hs[i] >>> 24) & 255
    }
    return out
  }

  var hash160 = function (b) { return ripemd160(sha256(b)) }
  var sha256d = function (b) { return sha256(sha256(b)) }

  /* ---------- Base58Check ---------- */
  var B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  function base58Decode (s) {
    var bytes = [0]
    for (var i = 0; i < s.length; i++) {
      var v = B58.indexOf(s[i])
      if (v < 0) return null
      var carry = v
      for (var j = 0; j < bytes.length; j++) {
        carry += bytes[j] * 58
        bytes[j] = carry & 255
        carry >>= 8
      }
      while (carry) {
        bytes.push(carry & 255)
        carry >>= 8
      }
    }
    for (i = 0; i < s.length && s[i] === '1'; i++) bytes.push(0)
    return new Uint8Array(bytes.reverse())
  }
  function base58Encode (b) {
    var digits = [0]
    for (var i = 0; i < b.length; i++) {
      var carry = b[i]
      for (var j = 0; j < digits.length; j++) {
        carry += digits[j] << 8
        digits[j] = carry % 58
        carry = (carry / 58) | 0
      }
      while (carry) {
        digits.push(carry % 58)
        carry = (carry / 58) | 0
      }
    }
    var s = ''
    for (i = 0; i < b.length && b[i] === 0; i++) s += '1'
    for (i = digits.length - 1; i >= 0; i--) s += B58[digits[i]]
    // 去掉全零输入时多出来的那个前导 0 位
    return b.length && digits.length === 1 && digits[0] === 0 ? s.slice(0, -1) : s
  }
  function base58check (version, payload) {
    var body = concat(new Uint8Array([version]), payload)
    return base58Encode(concat(body, sha256d(body).subarray(0, 4)))
  }

  /* ---------- Bech32 / Bech32m（BIP173 / BIP350） ---------- */
  var CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
  var BECH32 = 1
  var BECH32M = 0x2bc830a3
  function polymod (values) {
    var GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
    var chk = 1
    for (var i = 0; i < values.length; i++) {
      var top = chk >>> 25
      chk = ((chk & 0x1ffffff) << 5) ^ values[i]
      for (var j = 0; j < 5; j++) if ((top >>> j) & 1) chk ^= GEN[j]
    }
    return chk >>> 0
  }
  function hrpExpand (hrp) {
    var out = []
    for (var i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >> 5)
    out.push(0)
    for (i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31)
    return out
  }
  function convertBits (data, from, to, pad) {
    var acc = 0, bits = 0, out = [], maxv = (1 << to) - 1
    for (var i = 0; i < data.length; i++) {
      acc = (acc << from) | data[i]
      bits += from
      while (bits >= to) {
        bits -= to
        out.push((acc >> bits) & maxv)
      }
    }
    if (pad) {
      if (bits) out.push((acc << (to - bits)) & maxv)
    } else if (bits >= from || ((acc << (to - bits)) & maxv)) {
      return null
    }
    return out
  }
  function bech32Decode (str, limit) {
    if (str !== str.toLowerCase() && str !== str.toUpperCase()) return null
    str = str.toLowerCase()
    var pos = str.lastIndexOf('1')
    if (pos < 1 || pos + 7 > str.length || str.length > (limit || 90)) return null
    var hrp = str.slice(0, pos)
    var data = []
    for (var i = pos + 1; i < str.length; i++) {
      var d = CHARSET.indexOf(str[i])
      if (d < 0) return null
      data.push(d)
    }
    var c = polymod(hrpExpand(hrp).concat(data))
    var enc = c === BECH32 ? 'bech32' : c === BECH32M ? 'bech32m' : null
    if (!enc) return null
    return { hrp: hrp, data: data.slice(0, -6), enc: enc }
  }
  function segwitEncode (hrp, version, program) {
    var data = [version].concat(convertBits(program, 8, 5, true))
    var c = polymod(hrpExpand(hrp).concat(data).concat([0, 0, 0, 0, 0, 0])) ^ (version === 0 ? BECH32 : BECH32M)
    var s = hrp + '1'
    for (var i = 0; i < data.length; i++) s += CHARSET[data[i]]
    for (i = 0; i < 6; i++) s += CHARSET[(c >>> (5 * (5 - i))) & 31]
    return s
  }

  /* ---------- 地址解析 ---------- */
  var TYPE_LABEL = {
    p2pkh: 'P2PKH · 1 开头',
    p2sh: 'P2SH · 3 开头',
    p2wpkh: 'P2WPKH · bc1q',
    p2wsh: 'P2WSH · bc1q（脚本）',
    p2tr: 'Taproot · bc1p',
    pubkey: '公钥',
    sp: '静默支付 · sp1'
  }

  /** 解析主网地址。返回 { address, type, hash(Uint8Array) } 或 { error }。 */
  function decodeAddress (input) {
    var a = String(input || '').trim()
    if (!a) return { error: '空地址' }
    var low = a.toLowerCase()
    if (/^(tb|bcrt)1/.test(low)) return { address: a, error: '这是测试网地址，只支持主网' }
    if (low.indexOf('bc1') === 0) {
      var d = bech32Decode(a)
      if (!d || d.hrp !== 'bc' || !d.data.length) return { address: a, error: '校验和不对，可能抄错了' }
      var ver = d.data[0]
      var prog = convertBits(d.data.slice(1), 5, 8, false)
      if (!prog || prog.length < 2 || prog.length > 40 || ver > 16) return { address: a, error: '不是有效的隔离见证地址' }
      if ((ver === 0 && d.enc !== 'bech32') || (ver > 0 && d.enc !== 'bech32m')) return { address: a, error: '编码版本不匹配（bech32 / bech32m）' }
      prog = new Uint8Array(prog)
      var addr = low
      if (ver === 0 && prog.length === 20) return { address: addr, type: 'p2wpkh', hash: prog }
      if (ver === 0 && prog.length === 32) return { address: addr, type: 'p2wsh', hash: prog }
      if (ver === 1 && prog.length === 32) return { address: addr, type: 'p2tr', hash: prog }
      return { address: addr, error: '暂不支持的见证版本 v' + ver }
    }
    var raw = base58Decode(a)
    if (!raw || raw.length !== 25) return { address: a, error: '不是有效的比特币地址' }
    var body = raw.subarray(0, 21)
    if (!equal(sha256d(body).subarray(0, 4), raw.subarray(21))) return { address: a, error: '校验和不对，可能抄错了' }
    var v = raw[0]
    var hash = new Uint8Array(raw.subarray(1, 21))
    if (v === 0x00) return { address: a, type: 'p2pkh', hash: hash }
    if (v === 0x05) return { address: a, type: 'p2sh', hash: hash }
    if (v === 0x6f || v === 0xc4) return { address: a, error: '这是测试网地址，只支持主网' }
    return { address: a, error: '不认识的地址版本' }
  }

  /** 同一个 hash160 能派生的三种单签地址：1 / bc1q / 3（P2SH-P2WPKH） */
  function addressesFromHash160 (h160) {
    return {
      p2pkh: base58check(0x00, h160),
      p2wpkh: segwitEncode('bc', 0, h160),
      'p2sh-p2wpkh': base58check(0x05, hash160(concat(new Uint8Array([0x00, 0x14]), h160)))
    }
  }

  /* ---------- 从一笔交易的输入里提取公钥 ---------- */
  var PUBKEY_RE = /^(0[23][0-9a-f]{64}|04[0-9a-f]{128})$/i
  var tokensOf = function (asm) { return asm ? String(asm).split(/\s+/) : [] }

  /** vin 是 Esplora 的输入对象。返回 { pubkeys: [hex], wrappedH160: hex|null } */
  function keysFromVin (vin) {
    var found = []
    var push = function (x) {
      if (x && PUBKEY_RE.test(x) && found.indexOf(x.toLowerCase()) < 0) found.push(x.toLowerCase())
    }
    ;(vin.witness || []).forEach(push)
    tokensOf(vin.scriptsig_asm).forEach(push)
    tokensOf(vin.inner_redeemscript_asm).forEach(push)
    tokensOf(vin.inner_witnessscript_asm).forEach(push)
    var m = /^OP_0 OP_PUSHBYTES_20 ([0-9a-f]{40})$/i.exec(String(vin.inner_redeemscript_asm || '').trim())
    return { pubkeys: found, wrappedH160: m ? m[1].toLowerCase() : null }
  }

  /** 在交易列表里找第一笔花了 address 的交易 */
  function findSpend (txs, address) {
    for (var i = 0; i < txs.length; i++) {
      var vins = txs[i].vin || []
      for (var j = 0; j < vins.length; j++) {
        var p = vins[j].prevout
        if (p && p.scriptpubkey_address === address) {
          return { tx: txs[i], vin: vins[j] }
        }
      }
    }
    return null
  }

  /* ---------- 按地址查不到、但公钥早已公开的情况 ---------- */
  /*
   * P2PK 输出（<公钥> OP_CHECKSIG）直接付给公钥，没有地址，Esplora 也不按地址索引它们。
   * 2009–2011 年的挖矿收入大多是这种形式。拿不到公钥就没法从 1 开头地址反查，
   * 所以这里只收录公钥广为人知的个例，以 hash160 为键。
   */
  var KNOWN_P2PK = {
    // 创世区块：50 BTC 付给这个公钥。这笔输出按协议永远花不掉，也不在 UTXO 集里，
    // 但公钥从 2009-01-03 起就公开在区块头之后的 coinbase 交易里。
    '62e907b15cbf27d5425399ebf6f0fb50ebb88f18': {
      pubkey: '04678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5f',
      txid: '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b',
      time: 1231006505,
      why: '创世区块的 50 BTC 奖励直接付给了这个公钥（P2PK），公钥从 2009 年 1 月 3 日起就公开在链上。'
    }
  }

  /* ---------- secp256k1：只用到解压、点加和标量乘（BigInt，不涉及任何私钥） ---------- */
  var B = function (x) { return BigInt(x) }
  var ZERO = B(0), ONE = B(1), TWO = B(2), THREE = B(3), FOUR = B(4), SEVEN = B(7)
  var EC_P = B('0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f')
  var EC_N = B('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141')
  var EC_G = [B('0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'), B('0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8')]
  var mod = function (a, m) { var r = a % m; return r < ZERO ? r + m : r }
  function modPow (b, e, m) {
    var r = ONE
    b = mod(b, m)
    while (e > ZERO) {
      if (e & ONE) r = (r * b) % m
      b = (b * b) % m
      e >>= ONE
    }
    return r
  }
  function modInv (a, m) {
    var lm = ONE, hm = ZERO, low = mod(a, m), high = m
    while (low > ONE) {
      var q = high / low
      var nm = hm - lm * q
      var nw = high - low * q
      hm = lm; high = low; lm = nm; low = nw
    }
    return mod(lm, m)
  }
  function pAdd (a, b) {
    if (!a) return b
    if (!b) return a
    var l
    if (a[0] === b[0]) {
      if (mod(a[1] + b[1], EC_P) === ZERO) return null
      l = mod(THREE * a[0] * a[0] * modInv(TWO * a[1], EC_P), EC_P)
    } else {
      l = mod((b[1] - a[1]) * modInv(b[0] - a[0], EC_P), EC_P)
    }
    var x = mod(l * l - a[0] - b[0], EC_P)
    return [x, mod(l * (a[0] - x) - a[1], EC_P)]
  }
  function pMul (k, pt) {
    var r = null
    var a = pt
    while (k > ZERO) {
      if (k & ONE) r = pAdd(r, a)
      a = pAdd(a, a)
      k >>= ONE
    }
    return r
  }
  var bigOf = function (b) { return B('0x' + (hexOf(b) || '0')) }
  var hex32 = function (n) { return n.toString(16).padStart(64, '0') }
  /** x 坐标 → 偶数 y 的点 */
  function liftX (x) {
    if (x >= EC_P) return null
    var c = mod(x * x * x + SEVEN, EC_P)
    var y = modPow(c, (EC_P + ONE) / FOUR, EC_P)
    if ((y * y) % EC_P !== c) return null
    return [x, (y & ONE) ? EC_P - y : y]
  }
  /** 压缩（02/03）或未压缩（04）公钥 → 曲线上的点；不在曲线上返回 null */
  function parsePoint (hex) {
    if (!/^(0[23][0-9a-f]{64}|04[0-9a-f]{128})$/i.test(hex)) return null
    var b = bytesOf(hex.toLowerCase())
    if (b.length === 33) {
      var p = liftX(bigOf(b.subarray(1)))
      if (!p) return null
      return b[0] === 3 ? [p[0], EC_P - p[1]] : p
    }
    var x = bigOf(b.subarray(1, 33))
    var y = bigOf(b.subarray(33))
    if (mod(y * y - x * x * x - SEVEN, EC_P) !== ZERO) return null
    return [x, y]
  }
  var compressedHex = function (pt) { return ((pt[1] & ONE) ? '03' : '02') + hex32(pt[0]) }
  var uncompressedHex = function (pt) { return '04' + hex32(pt[0]) + hex32(pt[1]) }
  var utf8 = function (str) {
    var out = new Uint8Array(str.length)
    for (var i = 0; i < str.length; i++) out[i] = str.charCodeAt(i)
    return out
  }
  function taggedHash (tag, msg) {
    var th = sha256(utf8(tag))
    return sha256(concat(th, th, msg))
  }
  /** BIP86：把这把公钥当 Taproot 内部公钥、只走密钥路径时的地址 */
  function p2trAddress (pt) {
    var P = liftX(pt[0])
    var t = bigOf(taggedHash('TapTweak', bytesOf(hex32(pt[0]))))
    if (t >= EC_N) return null
    var Q = pAdd(P, pMul(t, EC_G))
    return segwitEncode('bc', 1, bytesOf(hex32(Q[0])))
  }
  /** P2PK 输出（<公钥> OP_CHECKSIG）的 Esplora scripthash：查询时只发哈希，不发公钥本身 */
  function p2pkScripthash (pub) {
    return hexOf(sha256(concat(new Uint8Array([pub.length]), pub, new Uint8Array([0xac]))))
  }

  /**
   * 同一把私钥能对应的全部输出形式。
   * 一把私钥有压缩、未压缩两种公钥，各自又能做成不同的地址；任何一种公开了，其余的都等于公开。
   */
  function keySet (pubHex) {
    var pt = parsePoint(pubHex)
    if (!pt) return null
    var c = bytesOf(compressedHex(pt))
    var u = bytesOf(uncompressedHex(pt))
    var a = addressesFromHash160(hash160(c))
    return {
      compressed: hexOf(c),
      uncompressed: hexOf(u),
      items: [
        { kind: 'p2pkh', address: a.p2pkh },
        { kind: 'p2wpkh', address: a.p2wpkh },
        { kind: 'p2sh-p2wpkh', address: a['p2sh-p2wpkh'] },
        { kind: 'p2pkh-u', address: base58check(0x00, hash160(u)) },
        { kind: 'p2tr', address: p2trAddress(pt) },
        { kind: 'p2pk', scripthash: p2pkScripthash(c) },
        { kind: 'p2pk-u', scripthash: p2pkScripthash(u) }
      ]
    }
  }

  /* ---------- 静默支付地址（BIP352）：地址里直接放着扫描公钥和花费公钥 ---------- */
  function decodeSilent (input) {
    var a = String(input || '').trim()
    var d = bech32Decode(a, 1023)
    if (!d || d.hrp !== 'sp' || d.enc !== 'bech32m' || !d.data.length) return { address: a, error: '不是有效的静默支付地址' }
    if (d.data[0] !== 0) return { address: a, error: '暂不支持的静默支付版本' }
    var payload = convertBits(d.data.slice(1), 5, 8, false)
    if (!payload || payload.length !== 66) return { address: a, error: '静默支付地址长度不对' }
    var scan = hexOf(new Uint8Array(payload.slice(0, 33)))
    var spend = hexOf(new Uint8Array(payload.slice(33)))
    if (!parsePoint(scan) || !parsePoint(spend)) return { address: a, error: '静默支付地址里的公钥无效' }
    return { kind: 'sp', address: a.toLowerCase(), scan: scan, spend: spend }
  }

  /** 输入框里的一项：地址、公钥（hex）或静默支付地址 */
  function parseItem (input) {
    var s = String(input || '').trim()
    if (/^(0[23][0-9a-f]{64}|04[0-9a-f]{128})$/i.test(s)) {
      var ks = keySet(s.toLowerCase())
      if (!ks) return { address: s, error: '不是 secp256k1 曲线上的有效公钥' }
      return { kind: 'pubkey', address: s.toLowerCase(), keys: ks }
    }
    if (/^tsp1/i.test(s)) return { address: s, error: '这是测试网地址，只支持主网' }
    if (/^sp1/i.test(s)) return decodeSilent(s)
    var d = decodeAddress(s)
    if (!d.error) d.kind = 'address'
    return d
  }

  /* ---------- 数据源 ---------- */
  var PROVIDERS = {
    mempool: { id: 'mempool', name: 'mempool.space', api: 'https://mempool.space/api', web: 'https://mempool.space' },
    blockstream: { id: 'blockstream', name: 'blockstream.info', api: 'https://blockstream.info/api', web: 'https://blockstream.info' }
  }

  /**
   * opts.mode: 'auto' | 'mempool' | 'blockstream' | 'custom'
   * auto：每个地址随机挑一家，出错或 429 时换另一家；指定了哪家就只用哪家，绝不偷偷发给别人。
   */
  function createClient (opts) {
    opts = opts || {}
    var fetchImpl = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null)
    var mode = opts.mode || 'auto'
    var timeout = opts.timeout || 15000
    var list
    if (mode === 'custom') {
      var base = String(opts.customUrl || '').trim().replace(/\/+$/, '')
      list = [{ id: 'custom', name: base.replace(/^https?:\/\//, ''), api: base, web: null }]
    } else if (PROVIDERS[mode]) {
      list = [PROVIDERS[mode]]
    } else {
      list = [PROVIDERS.mempool, PROVIDERS.blockstream]
    }
    var random = opts.random || Math.random

    var getJSON = function (name, url, allow404) {
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null
      var timer = ctl ? setTimeout(function () { ctl.abort() }, timeout) : null
      return fetchImpl(url, { signal: ctl ? ctl.signal : undefined, credentials: 'omit', referrerPolicy: 'no-referrer' })
        .then(function (r) {
          if (allow404 && r.status === 404) return null
          if (r.status === 429) throw new Error(name + ' 限流了（429）')
          if (!r.ok) throw new Error(name + ' 返回 ' + r.status)
          return r.json()
        })
        .finally(function () { if (timer) clearTimeout(timer) })
    }

    return {
      providers: list,
      /** 不走 Esplora 的固定接口（分叉链查询用），不做换源 */
      raw: function (url, allow404) { return getJSON(url.replace(/^https?:\/\/([^/]+).*$/, '$1'), url, allow404) },
      wait: opts.wait || function (ms) { return new Promise(function (r) { setTimeout(r, ms) }) },
      /** 一个会话固定用一家，失败才换：同一个地址的几次请求不拆给两家 */
      session: function () {
        var order = list.slice()
        if (order.length > 1 && random() < 0.5) order.reverse()
        var idx = 0
        var get = function (path) {
          return getJSON(order[idx].name, order[idx].api + path).catch(function (e) {
            if (idx + 1 < order.length) {
              idx++
              return get(path)
            }
            throw e
          })
        }
        return { get: get, provider: function () { return order[idx] } }
      }
    }
  }

  /* ---------- 分叉链：BCH（api.haskoin.com）、BSV（api.whatsonchain.com） ---------- */
  var FORKS = {
    bch: { name: 'BCH', host: 'api.haskoin.com', web: 'https://blockchair.com/bitcoin-cash/address/' },
    bsv: { name: 'BSV', host: 'api.whatsonchain.com', web: 'https://whatsonchain.com/address/' }
  }
  var errText = function (e) { return e && e.message ? e.message : String(e) }

  /**
   * 只查 1 / 3 开头的地址：分叉时隔离见证还没在 BTC 上激活，bc1q / bc1p 在 BCH、BSV 上无从谈起。
   * 每项：{ chain, address, spent: true|false|null（判断不了）, txs, error }
   */
  function checkForks (client, addrs) {
    var out = []
    if (!addrs.length) return Promise.resolve(out)
    var bch = client.raw('https://api.haskoin.com/bch/address/balances?addresses=' + addrs.map(encodeURIComponent).join(','))
      .then(function (arr) {
        addrs.forEach(function (a, i) {
          var b = (arr && arr[i]) || {}
          var bal = (b.confirmed || 0) + (b.unconfirmed || 0)
          out.push({ chain: 'bch', address: a, spent: (b.received || 0) > bal, txs: b.txs || 0 })
        })
      })
      .catch(function (e) {
        addrs.forEach(function (a) { out.push({ chain: 'bch', address: a, spent: null, error: errText(e) }) })
      })
    // WhatsOnChain 免费额度约每秒 3 次，超了回 429 且不带跨域头：逐个请求、中间停一下，失败再试一次
    var woc = function (url) {
      return client.wait(400)
        .then(function () { return client.raw(url, true) })
        .catch(function () { return client.wait(1500).then(function () { return client.raw(url, true) }) })
    }
    return bch.then(function () {
      return addrs.reduce(function (p, a) {
        return p.then(function () {
          var base = 'https://api.whatsonchain.com/v1/bsv/main/address/' + encodeURIComponent(a)
          var hist
          return woc(base + '/confirmed/history')
            .then(function (h) {
              hist = h
              // 404 = 这条链上从没见过这个地址
              return h ? woc(base + '/confirmed/unspent') : null
            })
            .then(function (un) { return [hist, un] })
            .then(function (r) {
              if (!r[0]) {
                out.push({ chain: 'bsv', address: a, spent: false, txs: 0 })
                return
              }
              var hist = (r[0] && r[0].result) || []
              var un = (r[1] && r[1].result) || []
              var unSet = {}
              un.forEach(function (u) { unSet[u.tx_hash] = true })
              // 每个收款输出要么还在 UTXO 里、要么被花掉了：历史里出现了不在 UTXO 里的交易，就一定花过
              var missing = hist.some(function (h) { return !unSet[h.tx_hash] })
              var unComplete = !(r[1] && r[1].nextPageToken)
              var histComplete = !(r[0] && r[0].nextPageToken)
              var spent = unComplete ? (missing ? true : (histComplete ? false : null)) : null
              out.push({ chain: 'bsv', address: a, spent: spent, txs: hist.length + (histComplete ? 0 : 1) })
            })
            .catch(function (e) { out.push({ chain: 'bsv', address: a, spent: null, error: errText(e) }) })
        })
      }, Promise.resolve())
    }).then(function () { return out })
  }

  /* ---------- 检查一项 ---------- */
  var statsOf = function (j) {
    var c = j.chain_stats || {}
    var mp = j.mempool_stats || {}
    return {
      txCount: (c.tx_count || 0) + (mp.tx_count || 0),
      funded: (c.funded_txo_count || 0) + (mp.funded_txo_count || 0),
      spentChain: c.spent_txo_count || 0,
      spentMempool: mp.spent_txo_count || 0,
      balance: (c.funded_txo_sum || 0) - (c.spent_txo_sum || 0) + (mp.funded_txo_sum || 0) - (mp.spent_txo_sum || 0)
    }
  }
  var spentOf = function (st) { return st.spentChain + st.spentMempool > 0 }

  var MAX_PAGES = 5

  /** 翻交易记录找一笔支出：先看第一页（含未确认），再往前翻最多 MAX_PAGES 页 */
  function locateSpend (s, address) {
    var enc = encodeURIComponent(address)
    return s.get('/address/' + enc + '/txs').then(function (txs) {
      var hit = findSpend(txs, address)
      if (hit) return hit
      var confirmed = txs.filter(function (t) { return t.status && t.status.confirmed })
      var page = function (n, last) {
        if (n >= MAX_PAGES || !last || confirmed.length < 25) return null
        return s.get('/address/' + enc + '/txs/chain/' + last).then(function (more) {
          var h = findSpend(more, address)
          if (h) return h
          if (more.length < 25) return null
          return page(n + 1, more[more.length - 1].txid)
        })
      }
      return page(0, confirmed.length ? confirmed[confirmed.length - 1].txid : null)
    })
  }

  var exposureOf = function (hit) {
    if (!hit) return null
    var k = keysFromVin(hit.vin)
    return {
      txid: hit.tx.txid,
      confirmed: !!(hit.tx.status && hit.tx.status.confirmed),
      time: hit.tx.status && hit.tx.status.block_time ? hit.tx.status.block_time : null,
      pubkeys: k.pubkeys,
      wrappedH160: k.wrappedH160
    }
  }

  /** 关联形式里，哪一项让公钥公开了：花过（Taproot 除外），或者 P2PK 输出存在 */
  var relExposed = function (r) {
    if (r.kind === 'p2tr') return false
    if (r.kind === 'p2pk' || r.kind === 'p2pk-u') return r.stats.funded > 0
    return spentOf(r.stats)
  }

  /** 找到暴露那一项的证据交易 */
  function evidenceOf (s, rel) {
    if (rel.scripthash) {
      return s.get('/scripthash/' + rel.scripthash + '/txs').then(function (txs) {
        var t = txs[txs.length - 1] || txs[0]
        return t ? { txid: t.txid, confirmed: !!(t.status && t.status.confirmed), time: t.status && t.status.block_time, pubkeys: [], p2pk: true } : null
      })
    }
    return locateSpend(s, rel.address).then(exposureOf)
  }

  /**
   * 检查一项输入（地址 / 公钥 / 静默支付地址）。
   * opts.forks：同时查 BCH、BSV 上的花费。
   * 返回 { address, type, status, stats, exposure, related[], forks[], atRisk, notes[], provider }
   * status：
   *   unused   链上没有任何记录
   *   safe     哈希地址、没花过，同一把私钥的其他形式也没公开
   *   exposed  这个地址自己花过（含未确认），或公钥本来就已知（创世区块等）
   *   sibling  自己没花过，但同一把私钥的另一种形式公开了
   *   fork     BTC 上都没公开，但在 BCH / BSV 上花过
   *   taproot  bc1p，公钥本来就在地址里
   *   sp       静默支付地址，公钥本来就在地址里
   */
  function checkAddress (input, client, opts) {
    opts = opts || {}
    var it = parseItem(input)
    if (it.error) return Promise.resolve({ address: it.address || String(input).trim(), error: it.error })
    if (it.kind === 'sp') {
      return Promise.resolve({
        address: it.address, type: 'sp', typeLabel: TYPE_LABEL.sp, status: 'sp',
        pubkeys: [it.scan, it.spend], related: [], forks: [], notes: [], atRisk: 0, stats: null
      })
    }
    var s = client.session()
    var isKey = it.kind === 'pubkey'
    var type = isKey ? 'pubkey' : it.type
    var res = { address: it.address, type: type, typeLabel: TYPE_LABEL[type], related: [], forks: [], notes: [], exposure: null, stats: null }
    var seen = {}
    if (!isKey) seen[it.address] = true

    var addRelated = function (items) {
      return items.reduce(function (p, item) {
        var key = item.address || item.scripthash
        if (!key || seen[key]) return p
        seen[key] = true
        return p.then(function () {
          var path = item.address ? '/address/' + encodeURIComponent(item.address) : '/scripthash/' + item.scripthash
          return s.get(path).then(function (j) {
            res.related.push({ kind: item.kind, address: item.address || null, scripthash: item.scripthash || null, stats: statsOf(j) })
          })
        })
      }, Promise.resolve())
    }
    // 拿到一把单独的公钥，就把同一把私钥的全部形式都查一遍
    var expandKey = function (pub) {
      var ks = keySet(pub)
      if (!ks) return null
      res.keyForms = { compressed: ks.compressed, uncompressed: ks.uncompressed }
      return addRelated(ks.items)
    }

    var chain = Promise.resolve()

    if (isKey) {
      res.pubkeys = [it.address]
      chain = chain.then(function () { return expandKey(it.address) })
    } else {
      chain = chain
        .then(function () { return s.get('/address/' + encodeURIComponent(it.address)) })
        .then(function (j) {
          res.stats = statsOf(j)
          return spentOf(res.stats) ? locateSpend(s, it.address).then(exposureOf) : null
        })
        .then(function (exp) {
          var known = it.type === 'p2pkh' ? KNOWN_P2PK[hexOf(it.hash)] : null
          if (known && !exp) {
            exp = { txid: known.txid, confirmed: true, time: known.time, pubkeys: [known.pubkey], wrappedH160: null, p2pk: true }
            res.knownWhy = known.why
          }
          res.exposure = exp
          if (it.type === 'p2tr') {
            res.pubkeys = [hexOf(it.hash)]
            return null
          }
          if (exp && exp.pubkeys.length === 1 && it.type !== 'p2wsh') return expandKey(exp.pubkeys[0])
          if (exp && exp.pubkeys.length > 1) return null
          if (it.type === 'p2pkh' || it.type === 'p2wpkh') return addRelated(objItems(addressesFromHash160(it.hash)))
          if (it.type === 'p2sh' && exp && exp.wrappedH160) return addRelated(objItems(addressesFromHash160(bytesOf(exp.wrappedH160))))
          if (it.type === 'p2sh' && !exp) {
            res.notes.push('3 开头的地址只存脚本哈希，反推不出同一把密钥的 1 / bc1q 地址。如果这是隔离见证兼容地址（P2SH-P2WPKH），那两种格式要单独查。')
          }
          return null
        })
        .then(function () {
          // 自己没花过、但兄弟地址花过：从兄弟地址拿到公钥，再把整把私钥的形式补全
          if (res.exposure || it.type === 'p2tr') return null
          var via = res.related.filter(relExposed)[0]
          if (!via) return null
          return evidenceOf(s, via).then(function (ev) {
            res.exposure = ev
            if (ev && ev.pubkeys.length === 1) return expandKey(ev.pubkeys[0])
            return null
          })
        })
    }

    return chain
      .then(function () {
        if (isKey) {
          var via = res.related.filter(relExposed)[0]
          if (!via) return null
          return evidenceOf(s, via).then(function (ev) { res.exposure = ev })
        }
        return null
      })
      .then(function () {
        // 分叉链：只查 1 / 3 开头的形式
        if (!opts.forks || it.type === 'p2tr') return null
        var legacy = []
        if (!isKey && (it.type === 'p2pkh' || it.type === 'p2sh')) legacy.push(it.address)
        res.related.forEach(function (r) {
          if (r.address && /^p2pkh|^p2sh/.test(r.kind) && legacy.indexOf(r.address) < 0) legacy.push(r.address)
        })
        res.forksChecked = true
        return checkForks(client, legacy.slice(0, 4)).then(function (f) { res.forks = f })
      })
      .then(function () {
        var st = res.stats
        var selfSpent = st ? spentOf(st) : false
        var relHit = res.related.filter(relExposed)
        var forkHit = res.forks.filter(function (f) { return f.spent === true })
        var anyTx = (st && st.txCount > 0) ||
          res.related.some(function (r) { return r.stats.txCount > 0 }) ||
          res.forks.some(function (f) { return f.txs > 0 })

        if (type === 'p2tr') res.status = 'taproot'
        else if (selfSpent || res.knownWhy) res.status = 'exposed'
        else if (relHit.length) res.status = isKey ? 'exposed' : 'sibling'
        else if (forkHit.length) res.status = 'fork'
        else if (isKey && res.related.some(function (r) { return r.kind === 'p2tr' && r.stats.txCount > 0 })) res.status = 'taproot'
        else if (!anyTx) res.status = 'unused'
        else res.status = 'safe'

        if (relHit.length && !isKey) res.exposedVia = relHit[0]
        if (relHit.length && isKey) res.exposedVia = relHit[0]
        if (forkHit.length) res.forkHit = forkHit
        res.pending = !!(st && st.spentMempool > 0 && st.spentChain === 0)

        var bal = function (x) { return Math.max(0, x.stats.balance) }
        var all = (st ? Math.max(0, st.balance) : 0) + res.related.reduce(function (n, r) { return n + bal(r) }, 0)
        if (res.status === 'exposed' || res.status === 'sibling' || res.status === 'fork') res.atRisk = all
        else if (res.status === 'taproot') {
          res.atRisk = (st ? Math.max(0, st.balance) : 0) +
            res.related.filter(function (r) { return r.kind === 'p2tr' }).reduce(function (n, r) { return n + bal(r) }, 0)
        } else res.atRisk = 0

        var legacyType = type === 'p2pkh' || type === 'p2sh' || type === 'pubkey' ||
          res.related.some(function (r) { return /^p2pkh|^p2sh/.test(r.kind) })
        var calm = res.status === 'safe' || res.status === 'unused'
        if (calm && (type === 'p2pkh' || type === 'pubkey')) {
          if (type === 'p2pkh') res.notes.push('如果这把钥匙在 2009–2011 年挖过矿，可能还有直接付给公钥的 P2PK 输出。那种输出没有地址，按地址查不到，这部分请当作已公开。')
        }
        if (calm && legacyType && !res.forksChecked) {
          res.notes.push('没查分叉链。如果你用这把私钥领过 BCH / BSV，公钥可能已经在那些链上公开了：勾选「同时查分叉链」再查一次。')
        }
        if (res.forks.some(function (f) { return f.spent === null })) {
          res.notes.push('分叉链有一部分没能判断（查询失败或记录太多），结果不完整。')
        }
        if (res.status === 'fork' && forkHit.some(function (f) { return f.address[0] === '3' })) {
          res.notes.push('3 开头的地址在 BCH 上被花过，有可能是 2019 年矿工回收误发到隔离见证地址的币，那种花费不会公开公钥。')
        }
        if (res.status === 'exposed' && res.exposure && !res.exposure.pubkeys.length && !res.exposure.p2pk && type !== 'p2tr') {
          res.notes.push('找到了支出交易，但没能从输入里解析出公钥（可能是非常规脚本）。')
        }
        if (res.status === 'exposed' && !res.exposure && !isKey) {
          res.notes.push('这个地址花过币，但支出记录比较早，前 ' + (MAX_PAGES + 1) * 25 + ' 笔交易里没翻到。结论不变：公钥已经上链。')
        }
        res.provider = s.provider()
        return res
      })
      .catch(function (e) {
        return { address: it.address, type: type, typeLabel: TYPE_LABEL[type], error: '查询失败：' + errText(e) }
      })
  }

  var objItems = function (o) {
    return Object.keys(o).map(function (k) { return { kind: k, address: o[k] } })
  }

  /** 从输入框文本里拆出地址：按空白、逗号、分号分隔，去重 */
  function parseInput (text) {
    var seen = {}
    return String(text || '')
      .split(/[\s,;，；]+/)
      .map(function (x) { return x.trim() })
      .filter(function (x) {
        if (!x || seen[x.toLowerCase()]) return false
        seen[x.toLowerCase()] = true
        return true
      })
  }

  /** 聪 → BTC 字符串，去掉末尾多余的 0 */
  function formatBTC (sat) {
    var neg = sat < 0
    var v = Math.abs(sat)
    var s = Math.floor(v / 1e8) + '.' + String(v % 1e8).padStart(8, '0')
    s = s.replace(/0+$/, '').replace(/\.$/, '')
    return (neg ? '-' : '') + s
  }

  var api = {
    sha256: sha256,
    ripemd160: ripemd160,
    hash160: hash160,
    hexOf: hexOf,
    bytesOf: bytesOf,
    decodeAddress: decodeAddress,
    parseItem: parseItem,
    addressesFromHash160: addressesFromHash160,
    keySet: keySet,
    parsePoint: parsePoint,
    p2pkScripthash: p2pkScripthash,
    keysFromVin: keysFromVin,
    findSpend: findSpend,
    createClient: createClient,
    checkForks: checkForks,
    checkAddress: checkAddress,
    parseInput: parseInput,
    formatBTC: formatBTC,
    PROVIDERS: PROVIDERS,
    FORKS: FORKS,
    KNOWN_P2PK: KNOWN_P2PK,
    TYPE_LABEL: TYPE_LABEL
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  else root.PubkeyCheck = api
})(typeof window !== 'undefined' ? window : globalThis)
