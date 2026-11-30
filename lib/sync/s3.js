/**
 * 最小 S3 客户端(SigV4 签名,兼容 S3 / MinIO / R2 等)。
 * 只实现同步需要的 put / get / head。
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

export function amzDates(now) {
  const d = now ? new Date(now) : new Date()
  const iso = d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  return { amzDate: iso, dateStamp: iso.slice(0, 8) }
}

/**
 * 生成 SigV4 授权头。
 * @returns {{authorization:string, amzDate:string, payloadHash:string, host:string, url:string}}
 */
export function signRequest(cfg, method, key, payload, now) {
  const endpoint = String(cfg.endpoint || '').replace(/\/+$/, '')
  const bucket = String(cfg.bucket || '')
  const pathStyle = cfg.pathStyle !== false
  const u = new URL(endpoint)
  const host = pathStyle ? u.host : (bucket + '.' + u.host)
  const keyPath = key.replace(/^\/+/, '')
  const uri = pathStyle ? ('/' + encPath(bucket + '/' + keyPath)) : ('/' + encPath(keyPath))
  const payloadHash = sha256hex(payload || Buffer.alloc(0))
  const { amzDate, dateStamp } = amzDates(now)
  const region = String(cfg.region || 'us-east-1')
  const service = 's3'

  const canonicalHeaders = 'host:' + host + '\n' + 'x-amz-content-sha256:' + payloadHash + '\n' + 'x-amz-date:' + amzDate + '\n'
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
  const canonicalRequest = [method, uri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = dateStamp + '/' + region + '/' + service + '/aws4_request'
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonicalRequest)].join('\n')

  const kDate = hmac('AWS4' + String(cfg.secretKey || ''), dateStamp)
  const kRegion = hmac(kDate, region)
  const kService = hmac(kRegion, service)
  const kSigning = hmac(kService, 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')

  const authorization = 'AWS4-HMAC-SHA256 Credential=' + cfg.accessKey + '/' + scope + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature
  const url = pathStyle ? (endpoint + uri) : ('https://' + host + uri)
  return { authorization, amzDate, payloadHash, host, url }
}

async function s3Fetch(cfg, method, key, payload, extraHeaders, now) {
  const signed = signRequest(cfg, method, key, payload, now)
  const headers = Object.assign({
    'x-amz-content-sha256': signed.payloadHash,
    'x-amz-date': signed.amzDate,
    authorization: signed.authorization,
  }, extraHeaders || {})
  const res = await fetch(signed.url, { method, headers, body: method === 'PUT' ? payload : undefined })
  return res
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
  }
}
