// Privacy-preserving D1 fixed-window rate limiter using SHA-256 hashed client keys.
// Never stores raw IP addresses.

async function hashKey(bucket, clientIp) {
  const bytes = new TextEncoder().encode(`${bucket}:${clientIp}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

export async function checkRateLimit(db, { bucket, request, limit, windowSeconds = 60, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (!db) return { allowed: true, remaining: limit };
  const clientIp =
    request.headers.get('CF-Connecting-IP')?.trim() ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown';
  const windowStart = Math.floor(nowSeconds / windowSeconds) * windowSeconds;
  const key = await hashKey(bucket, clientIp);

  try {
    const row = await db.prepare(
      `INSERT INTO rate_limits (key, window_start, count)
       VALUES (?1, ?2, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN window_start = ?2 THEN count + 1 ELSE 1 END,
         window_start = ?2
       RETURNING count`,
    ).bind(key, windowStart).first();
    const count = Number(row?.count ?? 1);
    const retryAfter = Math.max(1, windowStart + windowSeconds - nowSeconds);
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      retryAfter,
    };
  } catch {
    // Do not take down checkout if a transient rate-limit write fails; log safely for visibility.
    console.error(JSON.stringify({ event: 'rate_limit_check_failed', bucket }));
    return { allowed: true, remaining: limit };
  }
}
