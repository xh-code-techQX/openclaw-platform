/**
 * OpenClaw Proxy
 * 
 * Features:
 * - Proxy HTTP requests to OpenClaw Gateway
 * - WebSocket proxy for real-time communication
 * - Session management
 * - Request/response transformation
 */

export class OpenClawProxy {
  constructor(env) {
    this.env = env;
    this.backendUrl = env.OPENCLAW_BACKEND_URL || 'http://localhost:18789';
    this.gatewayToken = env.OPENCLAW_GATEWAY_TOKEN;
  }

  /**
   * Handle HTTP request proxy to OpenClaw
   */
  async handleRequest(request, userId, workspaceId) {
    try {
      const url = new URL(request.url);
      const targetPath = url.pathname;
      const targetUrl = `${this.backendUrl}${targetPath}${url.search}`;

      // Clone headers and add workspace context
      const headers = new Headers(request.headers);
      headers.set('X-User-ID', userId);
      headers.set('X-Workspace-ID', workspaceId);
      headers.set('X-Forwarded-For', request.headers.get('CF-Connecting-IP') || '');

      // Add OpenClaw gateway auth if configured
      if (this.gatewayToken) {
        headers.set('Authorization', `Bearer ${this.gatewayToken}`);
      }

      // Get workspace settings for context
      const workspaceData = await this.env.WORKSPACE_KV.get(`workspace:${userId}:${workspaceId}`);
      const workspace = workspaceData ? JSON.parse(workspaceData) : null;

      // Transform request body for certain endpoints
      let body = request.body;
      if (request.method === 'POST' && workspace) {
        body = await this.transformRequestBody(request, workspace);
      }

      // Make request to OpenClaw backend
      const response = await fetch(targetUrl, {
        method: request.method,
        headers,
        body
      });

      // Clone and modify response
      const responseHeaders = new Headers(response.headers);
      responseHeaders.set('Access-Control-Allow-Origin', '*');

      // Log request for analytics
      await this.logRequest(userId, workspaceId, targetPath, response.status);

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders
      });
    } catch (error) {
      console.error('Proxy request error:', error);
      return jsonResponse({ 
        error: 'Failed to proxy request',
        message: this.env.DEBUG ? error.message : undefined
      }, 502);
    }
  }

  /**
   * Transform request body with workspace settings
   */
  async transformRequestBody(request, workspace) {
    try {
      const contentType = request.headers.get('Content-Type') || '';
      
      if (!contentType.includes('application/json')) {
        return request.body;
      }

      const bodyText = await request.text();
      const body = JSON.parse(bodyText);

      // Apply workspace settings
      if (workspace.settings) {
        // Override model if specified in workspace
        if (workspace.settings.model && !body.model) {
          body.model = workspace.settings.model;
        }

        // Apply temperature
        if (workspace.settings.temperature !== undefined && body.temperature === undefined) {
          body.temperature = workspace.settings.temperature;
        }

        // Apply max tokens
        if (workspace.settings.maxTokens && body.max_tokens === undefined) {
          body.max_tokens = workspace.settings.maxTokens;
        }

        // Add system prompt if configured
        if (workspace.settings.systemPrompt) {
          const messages = body.messages || [];
          const hasSystemMessage = messages.some(m => m.role === 'system');
          
          if (!hasSystemMessage) {
            body.messages = [
              { role: 'system', content: workspace.settings.systemPrompt },
              ...messages
            ];
          }
        }
      }

      return JSON.stringify(body);
    } catch (error) {
      console.error('Transform request body error:', error);
      return request.body;
    }
  }

  /**
   * Handle WebSocket upgrade
   */
  async handleWebSocket(request, userId, workspaceId) {
    try {
      // Get workspace info
      const workspaceData = await this.env.WORKSPACE_KV.get(`workspace:${userId}:${workspaceId}`);
      const workspace = workspaceData ? JSON.parse(workspaceData) : null;

      // Create WebSocket pair
      const [client, server] = Object.values(new WebSocketPair());

      // Connect to OpenClaw Gateway WebSocket
      const wsUrl = this.backendUrl.replace('http', 'ws') + '/ws';
      
      const backendWs = await this.connectToBackend(wsUrl, userId, workspaceId, workspace);

      if (!backendWs) {
        return jsonResponse({ error: 'Failed to connect to OpenClaw Gateway' }, 502);
      }

      // Store connection info
      const connectionId = this.generateId();
      await this.env.SESSION_KV.put(
        `ws:${connectionId}`,
        JSON.stringify({
          userId,
          workspaceId,
          connectedAt: new Date().toISOString()
        }),
        { expirationTtl: 86400 }
      );

      // Handle client messages
      server.accept();
      
      server.addEventListener('message', async (event) => {
        try {
          const data = JSON.parse(event.data);
          
          // Add user/workspace context
          data.userId = userId;
          data.workspaceId = workspaceId;
          data.connectionId = connectionId;

          // Forward to backend
          backendWs.send(JSON.stringify(data));

          // Log message
          await this.logWebSocketMessage(userId, workspaceId, 'client', data.type);
        } catch (error) {
          console.error('WebSocket message error:', error);
          server.send(JSON.stringify({ 
            type: 'error', 
            message: 'Invalid message format' 
          }));
        }
      });

      // Handle backend messages
      backendWs.addEventListener('message', (event) => {
        try {
          const data = JSON.parse(event.data);
          server.send(JSON.stringify(data));
        } catch (error) {
          // Forward raw if not JSON
          server.send(event.data);
        }
      });

      // Handle close
      server.addEventListener('close', async () => {
        backendWs.close();
        await this.env.SESSION_KV.delete(`ws:${connectionId}`);
      });

      backendWs.addEventListener('close', () => {
        server.close();
      });

      return new Response(null, {
        status: 101,
        webSocket: client
      });
    } catch (error) {
      console.error('WebSocket handler error:', error);
      return jsonResponse({ error: 'WebSocket upgrade failed' }, 500);
    }
  }

  /**
   * Connect to OpenClaw backend WebSocket
   */
  async connectToBackend(wsUrl, userId, workspaceId, workspace) {
    try {
      const headers = {
        'X-User-ID': userId,
        'X-Workspace-ID': workspaceId
      };

      if (this.gatewayToken) {
        headers['Authorization'] = `Bearer ${this.gatewayToken}`;
      }

      // Add workspace settings as headers
      if (workspace && workspace.settings) {
        headers['X-Workspace-Model'] = workspace.settings.model || 'openclaw/default';
        headers['X-Workspace-Tools'] = JSON.stringify(workspace.settings.tools || []);
      }

      const ws = new WebSocket(wsUrl, [], { headers });

      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('WebSocket connection timeout'));
        }, 10000);

        ws.addEventListener('open', () => {
          clearTimeout(timeout);
          resolve(ws);
        });

        ws.addEventListener('error', (error) => {
          clearTimeout(timeout);
          reject(error);
        });
      });
    } catch (error) {
      console.error('Connect to backend error:', error);
      return null;
    }
  }

  /**
   * List active sessions for workspace
   */
  async listSessions(userId, workspaceId) {
    try {
      const sessionsKey = `workspace:${userId}:${workspaceId}:sessions`;
      const sessionsData = await this.env.WORKSPACE_KV.get(sessionsKey);
      const sessionIds = sessionsData ? JSON.parse(sessionsData) : [];

      const sessions = [];
      for (const sessionId of sessionIds) {
        const sessionData = await this.env.SESSION_KV.get(`session:${sessionId}`);
        if (sessionData) {
          sessions.push(JSON.parse(sessionData));
        }
      }

      return jsonResponse({ sessions });
    } catch (error) {
      console.error('List sessions error:', error);
      return jsonResponse({ error: 'Failed to list sessions' }, 500);
    }
  }

  /**
   * Create new session
   */
  async createSession(userId, workspaceId, data) {
    try {
      const sessionId = `session_${this.generateId()}`;
      const session = {
        id: sessionId,
        userId,
        workspaceId,
        name: data.name || `Session ${new Date().toLocaleString()}`,
        model: data.model || 'openclaw/default',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        messageCount: 0,
        status: 'active',
        context: data.context || []
      };

      // Store session
      await this.env.SESSION_KV.put(
        `session:${sessionId}`,
        JSON.stringify(session),
        { expirationTtl: 7 * 24 * 60 * 60 } // 7 days
      );

      // Add to workspace sessions
      const sessionsKey = `workspace:${userId}:${workspaceId}:sessions`;
      const sessionsData = await this.env.WORKSPACE_KV.get(sessionsKey);
      const sessions = sessionsData ? JSON.parse(sessionsData) : [];
      sessions.push(sessionId);
      await this.env.WORKSPACE_KV.put(sessionsKey, JSON.stringify(sessions));

      return jsonResponse({ session }, 201);
    } catch (error) {
      console.error('Create session error:', error);
      return jsonResponse({ error: 'Failed to create session' }, 500);
    }
  }

  /**
   * Get session details
   */
  async getSession(userId, workspaceId, sessionId) {
    try {
      const sessionData = await this.env.SESSION_KV.get(`session:${sessionId}`);
      
      if (!sessionData) {
        return jsonResponse({ error: 'Session not found' }, 404);
      }

      const session = JSON.parse(sessionData);
      
      // Verify ownership
      if (session.userId !== userId || session.workspaceId !== workspaceId) {
        return jsonResponse({ error: 'Access denied' }, 403);
      }

      return jsonResponse({ session });
    } catch (error) {
      console.error('Get session error:', error);
      return jsonResponse({ error: 'Failed to get session' }, 500);
    }
  }

  /**
   * Delete session
   */
  async deleteSession(userId, workspaceId, sessionId) {
    try {
      const sessionData = await this.env.SESSION_KV.get(`session:${sessionId}`);
      
      if (!sessionData) {
        return jsonResponse({ error: 'Session not found' }, 404);
      }

      const session = JSON.parse(sessionData);
      
      // Verify ownership
      if (session.userId !== userId || session.workspaceId !== workspaceId) {
        return jsonResponse({ error: 'Access denied' }, 403);
      }

      // Delete session
      await this.env.SESSION_KV.delete(`session:${sessionId}`);

      // Remove from workspace sessions
      const sessionsKey = `workspace:${userId}:${workspaceId}:sessions`;
      const sessionsData = await this.env.WORKSPACE_KV.get(sessionsKey);
      if (sessionsData) {
        const sessions = JSON.parse(sessionsData);
        const updatedSessions = sessions.filter(id => id !== sessionId);
        await this.env.WORKSPACE_KV.put(sessionsKey, JSON.stringify(updatedSessions));
      }

      return jsonResponse({ success: true, message: 'Session deleted' });
    } catch (error) {
      console.error('Delete session error:', error);
      return jsonResponse({ error: 'Failed to delete session' }, 500);
    }
  }

  /**
   * Send message to session
   */
  async sendMessage(userId, workspaceId, sessionId, data) {
    try {
      const sessionData = await this.env.SESSION_KV.get(`session:${sessionId}`);
      
      if (!sessionData) {
        return jsonResponse({ error: 'Session not found' }, 404);
      }

      const session = JSON.parse(sessionData);
      
      // Verify ownership
      if (session.userId !== userId || session.workspaceId !== workspaceId) {
        return jsonResponse({ error: 'Access denied' }, 403);
      }

      // Forward to OpenClaw backend
      const targetUrl = `${this.backendUrl}/v1/chat/completions`;
      
      const requestBody = {
        model: session.model || 'openclaw/default',
        messages: [
          ...session.context,
          { role: 'user', content: data.message }
        ],
        stream: data.stream || false
      };

      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': this.gatewayToken ? `Bearer ${this.gatewayToken}` : ''
        },
        body: JSON.stringify(requestBody)
      });

      // Update session
      session.messageCount++;
      session.context.push(
        { role: 'user', content: data.message }
      );
      session.updatedAt = new Date().toISOString();
      
      await this.env.SESSION_KV.put(`session:${sessionId}`, JSON.stringify(session));

      // Return response
      const responseData = await response.json();
      
      // Store assistant response in context
      if (responseData.choices && responseData.choices[0]) {
        session.context.push(responseData.choices[0].message);
        await this.env.SESSION_KV.put(`session:${sessionId}`, JSON.stringify(session));
      }

      return jsonResponse(responseData);
    } catch (error) {
      console.error('Send message error:', error);
      return jsonResponse({ error: 'Failed to send message' }, 500);
    }
  }

  /**
   * Log request for analytics
   */
  async logRequest(userId, workspaceId, endpoint, status) {
    try {
      const logEntry = {
        userId,
        workspaceId,
        endpoint,
        status,
        timestamp: new Date().toISOString()
      };

      // Store in daily log
      const today = new Date().toISOString().split('T')[0];
      const logKey = `log:requests:${today}`;
      
      const existing = await this.env.SESSION_KV.get(logKey);
      const logs = existing ? JSON.parse(existing) : [];
      logs.push(logEntry);
      
      // Keep only last 1000 entries
      if (logs.length > 1000) {
        logs.shift();
      }

      await this.env.SESSION_KV.put(logKey, JSON.stringify(logs), { expirationTtl: 86400 * 7 });
    } catch (error) {
      console.error('Log request error:', error);
    }
  }

  /**
   * Log WebSocket message
   */
  async logWebSocketMessage(userId, workspaceId, direction, type) {
    try {
      const logEntry = {
        userId,
        workspaceId,
        direction,
        type,
        timestamp: new Date().toISOString()
      };

      const today = new Date().toISOString().split('T')[0];
      const logKey = `log:ws:${today}`;
      
      const existing = await this.env.SESSION_KV.get(logKey);
      const logs = existing ? JSON.parse(existing) : [];
      logs.push(logEntry);
      
      if (logs.length > 1000) {
        logs.shift();
      }

      await this.env.SESSION_KV.put(logKey, JSON.stringify(logs), { expirationTtl: 86400 * 7 });
    } catch (error) {
      console.error('Log WebSocket message error:', error);
    }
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
