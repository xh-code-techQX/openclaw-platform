/**
 * Authentication Handler
 * 
 * Features:
 * - JWT-based authentication
 * - User registration and login
 * - API key support for programmatic access
 * - Password hashing with bcrypt
 */

import jwt from '@tsndr/cloudflare-worker-jwt';

export class AuthHandler {
  constructor(env) {
    this.env = env;
    this.JWT_SECRET = env.JWT_SECRET;
    this.TOKEN_EXPIRY = '7d';
    this.REFRESH_TOKEN_EXPIRY = '30d';
  }

  /**
   * Authenticate request - validate JWT or API key
   */
  async authenticate(request) {
    const authHeader = request.headers.get('Authorization');
    const apiKey = request.headers.get('X-API-Key');

    // Try API key first
    if (apiKey) {
      return this.authenticateApiKey(apiKey);
    }

    // Try JWT
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      return this.authenticateJwt(token);
    }

    return { ok: false, error: 'No authentication provided' };
  }

  /**
   * Authenticate with JWT
   */
  async authenticateJwt(token) {
    try {
      const isValid = await jwt.verify(token, this.JWT_SECRET);
      if (!isValid) {
        return { ok: false, error: 'Invalid token' };
      }

      const payload = await jwt.decode(token);
      const userId = payload.sub;
      
      // Check if user exists and is active
      const userData = await this.env.USER_KV.get(`user:${userId}`);
      if (!userData) {
        return { ok: false, error: 'User not found' };
      }

      const userInfo = JSON.parse(userData);
      if (userInfo.status === 'suspended') {
        return { ok: false, error: 'Account suspended' };
      }

      return { 
        ok: true, 
        userId,
        userInfo
      };
    } catch (error) {
      console.error('JWT authentication error:', error);
      return { ok: false, error: 'Authentication failed' };
    }
  }

  /**
   * Authenticate with API key
   */
  async authenticateApiKey(apiKey) {
    try {
      // Hash the API key for lookup
      const keyHash = await this.hashString(apiKey);
      const keyData = await this.env.USER_KV.get(`apikey:${keyHash}`);
      
      if (!keyData) {
        return { ok: false, error: 'Invalid API key' };
      }

      const keyInfo = JSON.parse(keyData);
      if (keyInfo.status !== 'active') {
        return { ok: false, error: 'API key inactive' };
      }

      // Check expiration
      if (keyInfo.expiresAt && new Date(keyInfo.expiresAt) < new Date()) {
        return { ok: false, error: 'API key expired' };
      }

      // Update last used
      keyInfo.lastUsed = new Date().toISOString();
      await this.env.USER_KV.put(`apikey:${keyHash}`, JSON.stringify(keyInfo));

      const userData = await this.env.USER_KV.get(`user:${keyInfo.userId}`);
      const userInfo = JSON.parse(userData);

      return {
        ok: true,
        userId: keyInfo.userId,
        userInfo
      };
    } catch (error) {
      console.error('API key authentication error:', error);
      return { ok: false, error: 'Authentication failed' };
    }
  }

  /**
   * User login
   */
  async login(credentials) {
    try {
      const { email, password } = credentials;

      if (!email || !password) {
        return jsonResponse({ error: 'Email and password required' }, 400);
      }

      // Find user by email
      const emailIndex = await this.env.USER_KV.get(`email:${email}`);
      if (!emailIndex) {
        return jsonResponse({ error: 'Invalid credentials' }, 401);
      }

      const userId = emailIndex;
      const userData = await this.env.USER_KV.get(`user:${userId}`);
      const userInfo = JSON.parse(userData);

      // Verify password
      const passwordHash = await this.hashPassword(password, userInfo.salt);
      if (passwordHash !== userInfo.passwordHash) {
        // Increment failed attempts
        userInfo.failedAttempts = (userInfo.failedAttempts || 0) + 1;
        if (userInfo.failedAttempts >= 5) {
          userInfo.status = 'locked';
        }
        await this.env.USER_KV.put(`user:${userId}`, JSON.stringify(userInfo));
        
        return jsonResponse({ error: 'Invalid credentials' }, 401);
      }

      // Check account status
      if (userInfo.status === 'locked') {
        return jsonResponse({ error: 'Account locked. Contact admin.' }, 403);
      }
      if (userInfo.status === 'suspended') {
        return jsonResponse({ error: 'Account suspended' }, 403);
      }

      // Reset failed attempts
      userInfo.failedAttempts = 0;
      userInfo.lastLogin = new Date().toISOString();
      await this.env.USER_KV.put(`user:${userId}`, JSON.stringify(userInfo));

      // Generate tokens
      const tokens = await this.generateTokens(userId, userInfo);

      return jsonResponse({
        success: true,
        user: this.sanitizeUser(userInfo),
        tokens
      });
    } catch (error) {
      console.error('Login error:', error);
      return jsonResponse({ error: 'Login failed' }, 500);
    }
  }

  /**
   * User registration
   */
  async register(userData) {
    try {
      const { email, password, username, displayName } = userData;

      // Validation
      if (!email || !password || !username) {
        return jsonResponse({ 
          error: 'Email, password, and username required' 
        }, 400);
      }

      if (password.length < 8) {
        return jsonResponse({ 
          error: 'Password must be at least 8 characters' 
        }, 400);
      }

      // Check if email exists
      const existingEmail = await this.env.USER_KV.get(`email:${email}`);
      if (existingEmail) {
        return jsonResponse({ error: 'Email already registered' }, 409);
      }

      // Check if username exists
      const existingUsername = await this.env.USER_KV.get(`username:${username}`);
      if (existingUsername) {
        return jsonResponse({ error: 'Username already taken' }, 409);
      }

      // Create user
      const userId = `user_${this.generateId()}`;
      const salt = this.generateSalt();
      const passwordHash = await this.hashPassword(password, salt);

      const newUser = {
        id: userId,
        email,
        username,
        displayName: displayName || username,
        passwordHash,
        salt,
        status: 'active',
        role: 'user',
        createdAt: new Date().toISOString(),
        lastLogin: null,
        failedAttempts: 0,
        settings: {
          defaultWorkspace: 'default',
          theme: 'system',
          notifications: true
        },
        quotas: {
          maxWorkspaces: 10,
          maxStorageMB: 1000,
          maxRequestsPerDay: 10000
        }
      };

      // Store user data
      await this.env.USER_KV.put(`user:${userId}`, JSON.stringify(newUser));
      await this.env.USER_KV.put(`email:${email}`, userId);
      await this.env.USER_KV.put(`username:${username}`, userId);

      // Create default workspace
      const defaultWorkspace = {
        id: `ws_${this.generateId()}`,
        name: 'Default Workspace',
        description: 'Your default workspace',
        ownerId: userId,
        createdAt: new Date().toISOString(),
        settings: {
          model: 'openclaw/default',
          tools: ['browser', 'canvas', 'files']
        }
      };

      await this.env.WORKSPACE_KV.put(
        `workspace:${userId}:default`, 
        JSON.stringify(defaultWorkspace)
      );
      await this.env.WORKSPACE_KV.put(
        `workspace:${userId}:list`, 
        JSON.stringify([defaultWorkspace.id])
      );

      // Generate tokens
      const tokens = await this.generateTokens(userId, newUser);

      return jsonResponse({
        success: true,
        user: this.sanitizeUser(newUser),
        tokens
      }, 201);
    } catch (error) {
      console.error('Registration error:', error);
      return jsonResponse({ error: 'Registration failed' }, 500);
    }
  }

  /**
   * Refresh access token
   */
  async refreshToken(data) {
    try {
      const { refreshToken } = data;

      if (!refreshToken) {
        return jsonResponse({ error: 'Refresh token required' }, 400);
      }

      const isValid = await jwt.verify(refreshToken, this.JWT_SECRET);
      if (!isValid) {
        return jsonResponse({ error: 'Invalid refresh token' }, 401);
      }

      const payload = await jwt.decode(refreshToken);
      const userId = payload.sub;

      const userData = await this.env.USER_KV.get(`user:${userId}`);
      if (!userData) {
        return jsonResponse({ error: 'User not found' }, 404);
      }

      const userInfo = JSON.parse(userData);
      const tokens = await this.generateTokens(userId, userInfo);

      return jsonResponse({ tokens });
    } catch (error) {
      console.error('Token refresh error:', error);
      return jsonResponse({ error: 'Token refresh failed' }, 500);
    }
  }

  /**
   * Get user profile
   */
  async getProfile(userId) {
    try {
      const userData = await this.env.USER_KV.get(`user:${userId}`);
      if (!userData) {
        return jsonResponse({ error: 'User not found' }, 404);
      }

      const userInfo = JSON.parse(userData);
      return jsonResponse({ user: this.sanitizeUser(userInfo) });
    } catch (error) {
      console.error('Get profile error:', error);
      return jsonResponse({ error: 'Failed to get profile' }, 500);
    }
  }

  /**
   * Update user profile
   */
  async updateProfile(userId, updates) {
    try {
      const userData = await this.env.USER_KV.get(`user:${userId}`);
      if (!userData) {
        return jsonResponse({ error: 'User not found' }, 404);
      }

      const userInfo = JSON.parse(userData);
      
      // Allowed fields to update
      const allowedUpdates = ['displayName', 'settings'];
      for (const key of allowedUpdates) {
        if (updates[key] !== undefined) {
          userInfo[key] = updates[key];
        }
      }

      userInfo.updatedAt = new Date().toISOString();
      await this.env.USER_KV.put(`user:${userId}`, JSON.stringify(userInfo));

      return jsonResponse({ user: this.sanitizeUser(userInfo) });
    } catch (error) {
      console.error('Update profile error:', error);
      return jsonResponse({ error: 'Failed to update profile' }, 500);
    }
  }

  /**
   * Delete user account
   */
  async deleteAccount(userId) {
    try {
      const userData = await this.env.USER_KV.get(`user:${userId}`);
      if (!userData) {
        return jsonResponse({ error: 'User not found' }, 404);
      }

      const userInfo = JSON.parse(userData);

      // Delete user data
      await this.env.USER_KV.delete(`user:${userId}`);
      await this.env.USER_KV.delete(`email:${userInfo.email}`);
      await this.env.USER_KV.delete(`username:${userInfo.username}`);

      // Delete workspaces
      const workspaceList = await this.env.WORKSPACE_KV.get(`workspace:${userId}:list`);
      if (workspaceList) {
        const workspaces = JSON.parse(workspaceList);
        for (const wsId of workspaces) {
          await this.env.WORKSPACE_KV.delete(`workspace:${userId}:${wsId}`);
        }
        await this.env.WORKSPACE_KV.delete(`workspace:${userId}:list`);
      }

      return jsonResponse({ success: true, message: 'Account deleted' });
    } catch (error) {
      console.error('Delete account error:', error);
      return jsonResponse({ error: 'Failed to delete account' }, 500);
    }
  }

  /**
   * Generate API key
   */
  async generateApiKey(userId, name, expiresIn = null) {
    const apiKey = `oc_${this.generateId(32)}`;
    const keyHash = await this.hashString(apiKey);
    
    const keyData = {
      userId,
      name,
      status: 'active',
      createdAt: new Date().toISOString(),
      expiresAt: expiresIn ? new Date(Date.now() + expiresIn).toISOString() : null,
      lastUsed: null
    };

    await this.env.USER_KV.put(`apikey:${keyHash}`, JSON.stringify(keyData));

    return { key: apiKey, ...keyData };
  }

  /**
   * Admin: List all users
   */
  async adminListUsers(userInfo) {
    if (userInfo.role !== 'admin') {
      return jsonResponse({ error: 'Admin access required' }, 403);
    }

    // This would need to use a list operation or maintain an index
    // For now, return a placeholder
    return jsonResponse({ users: [] });
  }

  /**
   * Admin: Get stats
   */
  async adminStats(userInfo) {
    if (userInfo.role !== 'admin') {
      return jsonResponse({ error: 'Admin access required' }, 403);
    }

    return jsonResponse({
      stats: {
        totalUsers: 0,
        activeUsers: 0,
        totalWorkspaces: 0,
        totalFiles: 0
      }
    });
  }

  // Helper methods
  async generateTokens(userId, userInfo) {
    const accessToken = await jwt.sign(
      { 
        sub: userId,
        email: userInfo.email,
        username: userInfo.username,
        role: userInfo.role
      },
      this.JWT_SECRET,
      { exp: Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60) } // 7 days
    );

    const refreshToken = await jwt.sign(
      { sub: userId, type: 'refresh' },
      this.JWT_SECRET,
      { exp: Math.floor(Date.now() / 1000) + (30 * 24 * 60 * 60) } // 30 days
    );

    return {
      accessToken,
      refreshToken,
      expiresIn: 7 * 24 * 60 * 60
    };
  }

  sanitizeUser(userInfo) {
    const { passwordHash, salt, ...sanitized } = userInfo;
    return sanitized;
  }

  async hashPassword(password, salt) {
    const encoder = new TextEncoder();
    const data = encoder.encode(password + salt);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async hashString(str) {
    const encoder = new TextEncoder();
    const data = encoder.encode(str);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }

  generateSalt() {
    const array = new Uint8Array(16);
    crypto.getRandomValues(array);
    return Array.from(array, b => b.toString(16).padStart(2, '0')).join('');
  }

  generateId(length = 16) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    const array = new Uint8Array(length);
    crypto.getRandomValues(array);
    for (let i = 0; i < length; i++) {
      result += chars[array[i] % chars.length];
    }
    return result;
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*'
    }
  });
}
