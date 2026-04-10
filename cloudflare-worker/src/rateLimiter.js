/**
 * Rate Limiter
 * 
 * Features:
 * - Per-user rate limiting
 * - Per-endpoint rate limits
 * - Configurable limits based on user tier
 */

export class RateLimiter {
  constructor(env) {
    this.env = env;
    this.defaultLimits = {
      requests: 100,      // requests per minute
      uploads: 10,        // uploads per minute
      wsConnections: 5,   // concurrent WebSocket connections
      tokens: 100000      // tokens per minute
    };
  }

  /**
   * Check rate limit for request
   */
  async check(request) {
    try {
      const clientIP = request.headers.get('CF-Connecting-IP') || 'unknown';
      const url = new URL(request.url);
      const path = url.pathname;

      // Get user tier limits (would be fetched from user data)
      const limits = this.defaultLimits;

      // Check different rate limits based on endpoint
      if (path.includes('/files/upload')) {
        return this.checkUploadLimit(clientIP, limits);
      }

      if (path.includes('/ws')) {
        return this.checkWsLimit(clientIP, limits);
      }

      // Default request limit
      return this.checkRequestLimit(clientIP, limits);
    } catch (error) {
      console.error('Rate limit check error:', error);
      // Allow request on error
      return { ok: true };
    }
  }

  /**
   * Check general request rate limit
   */
  async checkRequestLimit(clientIP, limits) {
    const key = `ratelimit:requests:${clientIP}`;
    const windowSeconds = 60;
    
    const now = Math.floor(Date.now() / 1000);
    const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
    const windowKey = `${key}:${windowStart}`;

    const current = await this.env.SESSION_KV.get(windowKey);
    const count = current ? parseInt(current) : 0;

    if (count >= limits.requests) {
      const retryAfter = windowStart + windowSeconds - now;
      return {
        ok: false,
        error: 'Rate limit exceeded',
        retryAfter
      };
    }

    // Increment counter
    await this.env.SESSION_KV.put(windowKey, (count + 1).toString(), {
      expirationTtl: windowSeconds * 2
    });

    return { ok: true };
  }

  /**
   * Check upload rate limit
   */
  async checkUploadLimit(clientIP, limits) {
    const key = `ratelimit:uploads:${clientIP}`;
    const windowSeconds = 60;
    
    const now = Math.floor(Date.now() / 1000);
    const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
    const windowKey = `${key}:${windowStart}`;

    const current = await this.env.SESSION_KV.get(windowKey);
    const count = current ? parseInt(current) : 0;

    if (count >= limits.uploads) {
      const retryAfter = windowStart + windowSeconds - now;
      return {
        ok: false,
        error: 'Upload rate limit exceeded',
        retryAfter
      };
    }

    await this.env.SESSION_KV.put(windowKey, (count + 1).toString(), {
      expirationTtl: windowSeconds * 2
    });

    return { ok: true };
  }

  /**
   * Check WebSocket connection limit
   */
  async checkWsLimit(clientIP, limits) {
    const key = `ratelimit:ws:${clientIP}`;
    
    const current = await this.env.SESSION_KV.get(key);
    const count = current ? parseInt(current) : 0;

    if (count >= limits.wsConnections) {
      return {
        ok: false,
        error: 'Too many concurrent WebSocket connections'
      };
    }

    await this.env.SESSION_KV.put(key, (count + 1).toString(), {
      expirationTtl: 3600 // 1 hour
    });

    return { ok: true };
  }

  /**
   * Decrement WebSocket connection count
   */
  async releaseWsConnection(clientIP) {
    const key = `ratelimit:ws:${clientIP}`;
    const current = await this.env.SESSION_KV.get(key);
    
    if (current) {
      const count = Math.max(0, parseInt(current) - 1);
      await this.env.SESSION_KV.put(key, count.toString(), {
        expirationTtl: 3600
      });
    }
  }

  /**
   * Check token usage limit
   */
  async checkTokenLimit(userId, tokensUsed) {
    const key = `ratelimit:tokens:${userId}`;
    const windowSeconds = 60;
    
    const now = Math.floor(Date.now() / 1000);
    const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
    const windowKey = `${key}:${windowStart}`;

    const current = await this.env.SESSION_KV.get(windowKey);
    const used = current ? parseInt(current) : 0;

    const limits = this.defaultLimits;

    if (used + tokensUsed > limits.tokens) {
      return {
        ok: false,
        error: 'Token rate limit exceeded'
      };
    }

    await this.env.SESSION_KV.put(windowKey, (used + tokensUsed).toString(), {
      expirationTtl: windowSeconds * 2
    });

    return { ok: true };
  }
}
