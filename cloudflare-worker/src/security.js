/**
 * Security Middleware
 * 
 * Features:
 * - IP blocking/allowlisting
 * - Request validation
 * - CORS handling
 * - Security headers
 * - Bot detection
 */

export class SecurityMiddleware {
  constructor(env) {
    this.env = env;
    this.blockedIPs = new Set();
    this.allowedOrigins = this.parseAllowedOrigins(env.ALLOWED_ORIGINS);
  }

  /**
   * Check request security
   */
  async checkRequest(request) {
    const clientIP = request.headers.get('CF-Connecting-IP') || 'unknown';
    const userAgent = request.headers.get('User-Agent') || '';
    const origin = request.headers.get('Origin') || '';

    // Check blocked IPs
    if (this.isBlocked(clientIP)) {
      return { ok: false, error: 'Access denied' };
    }

    // Check origin for CORS
    if (origin && !this.isAllowedOrigin(origin)) {
      return { ok: false, error: 'Origin not allowed' };
    }

    // Bot detection (basic)
    if (this.isSuspiciousBot(userAgent, request)) {
      return { ok: false, error: 'Request blocked' };
    }

    // Request size check
    const contentLength = parseInt(request.headers.get('Content-Length') || '0');
    if (contentLength > 100 * 1024 * 1024) { // 100MB
      return { ok: false, error: 'Request too large' };
    }

    return { ok: true };
  }

  /**
   * Check if IP is blocked
   */
  isBlocked(ip) {
    // Check KV for blocked IPs
    // This would be async in production
    return this.blockedIPs.has(ip);
  }

  /**
   * Check if origin is allowed
   */
  isAllowedOrigin(origin) {
    if (!this.allowedOrigins || this.allowedOrigins.length === 0) {
      return true; // Allow all if not configured
    }

    return this.allowedOrigins.some(allowed => {
      if (allowed.includes('*')) {
        const pattern = allowed.replace(/\*/g, '.*');
        return new RegExp(pattern).test(origin);
      }
      return allowed === origin;
    });
  }

  /**
   * Parse allowed origins from env
   */
  parseAllowedOrigins(originsString) {
    if (!originsString) return null;
    return originsString.split(',').map(o => o.trim());
  }

  /**
   * Basic bot detection
   */
  isSuspiciousBot(userAgent, request) {
    const suspiciousPatterns = [
      /sqlmap/i,
      /nikto/i,
      /nmap/i,
      /masscan/i,
      /zgrab/i,
      /gobuster/i,
      /dirbuster/i
    ];

    return suspiciousPatterns.some(pattern => pattern.test(userAgent));
  }

  /**
   * Get security headers
   */
  getSecurityHeaders() {
    return {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'X-XSS-Protection': '1; mode=block',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
    };
  }

  /**
   * Sanitize input
   */
  sanitizeInput(input) {
    if (typeof input !== 'string') return input;
    
    // Basic XSS prevention
    return input
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;');
  }

  /**
   * Validate API key format
   */
  isValidApiKeyFormat(apiKey) {
    return /^oc_[a-zA-Z0-9]{32,}$/.test(apiKey);
  }

  /**
   * Block IP
   */
  async blockIP(ip, reason = '', duration = 86400) {
    this.blockedIPs.add(ip);
    
    // Store in KV for persistence
    await this.env.SESSION_KV.put(
      `blocked:${ip}`,
      JSON.stringify({ reason, blockedAt: new Date().toISOString() }),
      { expirationTtl: duration }
    );
  }

  /**
   * Unblock IP
   */
  async unblockIP(ip) {
    this.blockedIPs.delete(ip);
    await this.env.SESSION_KV.delete(`blocked:${ip}`);
  }
}
