/** 小型 JSON 响应工具(宿主 route 使用)。 */
export function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export async function readJsonBody(request) {
  try {
    return await request.json()
  } catch {
    return null
  }
}
