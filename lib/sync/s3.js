/**
 * 最小 S3 客户端(SigV4 签名,兼容 S3 / MinIO / R2 等)。
 * 实现同步需要的 put / get / head / delete / list(ListObjectsV2)。
 */

import { createHash, createHmac } from 'node:crypto'

function sha256hex(data) {
  return createHash('sha256').update(data).digest('hex')
}
function hmac(key, data) {
  return createHmac('sha256', key).update(data).digest()
}
function encPath(path) {
  // 逐段 URL 编码,保留 '/'
  return path.split('/').map(function (seg) { return encodeURIComponent(seg); }).join('/')
}
function encQuery(q) {
  if (!q) return ''
  return Object.keys(q).sort().map(function (k) {
    return encodeURIComponent(k) + '=' + encodeURIComponent(String(q[k]))
  }).join('&')
}
function decodeXml(s) {
  return String(s)
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
}

export function amzDates(now) {
  const d = now ? new Date(now) : new Date()
  const iso = d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  return { amzDate: iso, dateStamp: iso.slice(0, 8) }
}

/**
 * 生成 SigV4 授权头。query 为可选的查询参数对象(用于 ListObjectsV2 分页)。
 * @returns {{authorization:string, amzDate:string, payloadHash:string, host:string, url:string}}
 */
export function signRequest(cfg, method, key, payload, now, query) {
  const endpoint = String(cfg.endpoint || '').replace(/\/+$/, '')
  const bucket = String(cfg.bucket || '')
  const pathStyle = cfg.pathStyle !== false
  const u = new URL(endpoint)
  const host = pathStyle ? u.host : (bucket + '.' + u.host)
  const keyPath = String(key || '').replace(/^\/+/, '')
  const basePath = keyPath ? (bucket + '/' + keyPath) : bucket
  const uri = pathStyle ? ('/' + encPath(basePath)) : ('/' + encPath(keyPath))
  const canonicalQuery = encQuery(query)
  const payloadHash = sha256hex(payload || Buffer.alloc(0))
  const { amzDate, dateStamp } = amzDates(now)
  const region = String(cfg.region || 'us-east-1')
  const service = 's3'

  const canonicalHeaders = 'host:' + host + '\n' + 'x-amz-content-sha256:' + payloadHash + '\n' + 'x-amz-date:' + amzDate + '\n'
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
  const canonicalRequest = [method, uri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = dateStamp + '/' + region + '/' + service + '/aws4_request'
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n')

  const kDate = hmac('AWS4' + String(cfg.secretKey || ''), dateStamp)
  const kRegion = hmac(kDate, region)
  const kService = hmac(kRegion, service)
  const kSigning = hmac(kService, 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')

  const authorization = 'AWS4-HMAC-SHA256 Credential=' + cfg.accessKey + '/' + scope + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature
  const baseUrl = pathStyle ? (endpoint + uri) : ('https://' + host + uri)
  const url = baseUrl + (canonicalQuery ? '?' + canonicalQuery : '')
  return { authorization, amzDate, payloadHash, host, url }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 发出已签名请求;对网络异常(fetch 抛错)与 5xx/429 做有限次重试。
 * 上传/下载/删除都是幂等的,重试安全,能显著降低弱网/对象存储抖动的失败率。
 */
async function s3Fetch(cfg, method, key, payload, extraHeaders, now, query) {
  let lastErr
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const signed = signRequest(cfg, method, key, payload, now, query)
      const headers = Object.assign({
        'x-amz-content-sha256': signed.payloadHash,
        'x-amz-date': signed.amzDate,
        authorization: signed.authorization,
      }, extraHeaders || {})
      const res = await fetch(signed.url, { method, headers, body: method === 'PUT' ? payload : undefined })
      if ((res.status >= 500 || res.status === 429) && attempt < 2) {
        lastErr = new Error('S3 ' + method + ' transient HTTP ' + res.status)
        await sleep(250 * (attempt + 1))
        continue
      }
      return res
    } catch (err) {
      lastErr = err
      if (attempt < 2) { await sleep(250 * (attempt + 1)); continue }
      throw err
    }
  }
  throw lastErr
}

/**
 * @param {{endpoint:string,bucket:string,region?:string,accessKey:string,secretKey:string,pathStyle?:boolean}} cfg
 */
export function createS3Store(cfg) {
  return {
    async put(key, buffer, contentType) {
      const res = await s3Fetch(cfg, 'PUT', key, buffer, { 'content-type': contentType || 'application/octet-stream' })
      if (!res.ok) throw new Error('S3 PUT ' + key + ' -> HTTP ' + res.status + ' ' + (await res.text().catch(function () { return ''; })).slice(0, 200))
      return true
    },
    async get(key) {
      const res = await s3Fetch(cfg, 'GET', key, Buffer.alloc(0))
      if (res.status === 404) return null
      if (!res.ok) throw new Error('S3 GET ' + key + ' -> HTTP ' + res.status)
      return Buffer.from(await res.arrayBuffer())
    },
    async head(key) {
      const res = await s3Fetch(cfg, 'HEAD', key, Buffer.alloc(0))
      return res.ok
    },
    async delete(key) {
      const res = await s3Fetch(cfg, 'DELETE', key, Buffer.alloc(0))
      if (res.status === 404 || res.status === 204 || res.ok) return true
      throw new Error('S3 DELETE ' + key + ' -> HTTP ' + res.status)
    },
    /** ListObjectsV2,返回 [{ key, size }] 全量(自动翻页)。prefix 为对象键前缀。 */
    async list(prefix) {
      const out = []
      let token = null
      let guard = 0
      do {
        const query = { 'list-type': '2' }
        if (prefix) query.prefix = prefix
        if (token) query['continuation-token'] = token
        const res = await s3Fetch(cfg, 'GET', '', Buffer.alloc(0), undefined, undefined, query)
        if (!res.ok) throw new Error('S3 LIST -> HTTP ' + res.status)
        const xml = await res.text()
        const re = /<Contents>([\s\S]*?)<\/Contents>/g
        let m
        while ((m = re.exec(xml)) !== null) {
          const block = m[1]
          const km = block.match(/<Key>([\s\S]*?)<\/Key>/)
          const sm = block.match(/<Size>(\d+)<\/Size>/)
          if (km) out.push({ key: decodeXml(km[1]), size: sm ? Number(sm[1]) : 0 })
        }
        const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml)
        const tm = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/)
        token = truncated && tm ? decodeXml(tm[1]) : null
        guard += 1
      } while (token && guard < 10000)
      return out
    },
  }
}
