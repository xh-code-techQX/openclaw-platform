/**
 * OpenClaw Platform - Cloudflare Worker
 * 
 * Features:
 * - Multi-user authentication (JWT-based)
 * - Workspace isolation per user
 * - WebSocket proxy to OpenClaw Gateway
 * - File upload/download with R2 storage
 * - OpenAI-compatible API endpoints
 * - Rate limiting and security
 */

import jwt from '@tsndr/cloudflare-worker-jwt';
import { AuthHandler } from './auth.js';
import { WorkspaceManager } from './workspace.js';
import { FileManager } from './files.js';
import { OpenClawProxy } from './proxy.js';
import { RateLimiter } from './rateLimiter.js';
import { SecurityMiddleware } from './security.js';

// CORS headers
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS, PATCH',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-User-ID, X-Workspace-ID, X-API-Key',
  'Access-Control-Max-Age': '86400',
};

export default {
  async fetch(request, env, ctx) {
    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // Initialize handlers
      const authHandler = new AuthHandler(env);
      const workspaceManager = new WorkspaceManager(env);
      const fileManager = new FileManager(env);
      const proxy = new OpenClawProxy(env);
      const rateLimiter = new RateLimiter(env);
      const security = new SecurityMiddleware(env);

      // Security checks
      const securityCheck = await security.checkRequest(request);
      if (!securityCheck.ok) {
        return jsonResponse({ error: securityCheck.error }, 403);
      }

      // Rate limiting
      const rateLimitCheck = await rateLimiter.check(request);
      if (!rateLimitCheck.ok) {
        return jsonResponse({ 
          error: 'Rate limit exceeded',
          retryAfter: rateLimitCheck.retryAfter 
        }, 429);
      }

      // Route handling
      const route = matchRoute(path, request.method);
      
      if (!route) {
        return jsonResponse({ error: 'Not found' }, 404);
      }

      // Public routes (no auth required)
      if (route.public) {
        return await handlePublicRoute(route, request, env);
      }

      // Authentication
      const authResult = await authHandler.authenticate(request);
      if (!authResult.ok) {
        return jsonResponse({ error: authResult.error }, 401);
      }

      const userId = authResult.userId;
      const userInfo = authResult.userInfo;

      // Attach user context to request
      request.userId = userId;
      request.userInfo = userInfo;

      // Workspace validation (for workspace-scoped routes)
      if (route.requiresWorkspace) {
        const workspaceId = request.headers.get('X-Workspace-ID') || 'default';
        const workspaceCheck = await workspaceManager.validateAccess(userId, workspaceId);
        if (!workspaceCheck.ok) {
          return jsonResponse({ error: workspaceCheck.error }, 403);
        }
        request.workspaceId = workspaceId;
      }

      // Handle authenticated routes
      return await handleAuthenticatedRoute(route, request, env, {
        authHandler,
        workspaceManager,
        fileManager,
        proxy
      });

    } catch (error) {
      console.error('Worker error:', error);
      return jsonResponse({ 
        error: 'Internal server error',
        message: env.DEBUG ? error.message : undefined
      }, 500);
    }
  }
};

// Route definitions
const routes = [
  // Public routes
  { method: 'POST', path: '/api/auth/login', public: true, handler: 'login' },
  { method: 'POST', path: '/api/auth/register', public: true, handler: 'register' },
  { method: 'POST', path: '/api/auth/refresh', public: true, handler: 'refreshToken' },
  { method: 'GET', path: '/api/health', public: true, handler: 'health' },
  
  // Authenticated routes - User management
  { method: 'GET', path: '/api/user/profile', handler: 'getProfile' },
  { method: 'PUT', path: '/api/user/profile', handler: 'updateProfile' },
  { method: 'DELETE', path: '/api/user/account', handler: 'deleteAccount' },
  
  // Workspace routes
  { method: 'GET', path: '/api/workspaces', handler: 'listWorkspaces' },
  { method: 'POST', path: '/api/workspaces', handler: 'createWorkspace' },
  { method: 'GET', path: '/api/workspaces/:id', handler: 'getWorkspace', requiresWorkspace: true },
  { method: 'PUT', path: '/api/workspaces/:id', handler: 'updateWorkspace', requiresWorkspace: true },
  { method: 'DELETE', path: '/api/workspaces/:id', handler: 'deleteWorkspace', requiresWorkspace: true },
  { method: 'POST', path: '/api/workspaces/:id/switch', handler: 'switchWorkspace', requiresWorkspace: true },
  
  // File routes
  { method: 'GET', path: '/api/files', handler: 'listFiles', requiresWorkspace: true },
  { method: 'POST', path: '/api/files/upload', handler: 'uploadFile', requiresWorkspace: true },
  { method: 'GET', path: '/api/files/:id', handler: 'getFile', requiresWorkspace: true },
  { method: 'GET', path: '/api/files/:id/download', handler: 'downloadFile', requiresWorkspace: true },
  { method: 'DELETE', path: '/api/files/:id', handler: 'deleteFile', requiresWorkspace: true },
  { method: 'POST', path: '/api/files/:id/share', handler: 'shareFile', requiresWorkspace: true },
  
  // OpenClaw API proxy routes
  { method: 'GET', path: '/v1/models', handler: 'proxyOpenClaw', requiresWorkspace: true },
  { method: 'POST', path: '/v1/chat/completions', handler: 'proxyOpenClaw', requiresWorkspace: true },
  { method: 'POST', path: '/v1/embeddings', handler: 'proxyOpenClaw', requiresWorkspace: true },
  { method: 'POST', path: '/v1/responses', handler: 'proxyOpenClaw', requiresWorkspace: true },
  { method: 'POST', path: '/tools/invoke', handler: 'proxyOpenClaw', requiresWorkspace: true },
  
  // WebSocket upgrade
  { method: 'GET', path: '/ws', handler: 'handleWebSocket', requiresWorkspace: true },
  
  // Agent session routes
  { method: 'GET', path: '/api/sessions', handler: 'listSessions', requiresWorkspace: true },
  { method: 'POST', path: '/api/sessions', handler: 'createSession', requiresWorkspace: true },
  { method: 'GET', path: '/api/sessions/:id', handler: 'getSession', requiresWorkspace: true },
  { method: 'DELETE', path: '/api/sessions/:id', handler: 'deleteSession', requiresWorkspace: true },
  { method: 'POST', path: '/api/sessions/:id/message', handler: 'sendMessage', requiresWorkspace: true },
  
  // Admin routes
  { method: 'GET', path: '/api/admin/users', handler: 'adminListUsers', admin: true },
  { method: 'GET', path: '/api/admin/stats', handler: 'adminStats', admin: true },
];

function matchRoute(path, method) {
  for (const route of routes) {
    if (route.method !== method) continue;
    
    // Exact match
    if (route.path === path) {
      return route;
    }
    
    // Pattern match for :id parameters
    const routeParts = route.path.split('/');
    const pathParts = path.split('/');
    
    if (routeParts.length === pathParts.length) {
      let match = true;
      const params = {};
      
      for (let i = 0; i < routeParts.length; i++) {
        if (routeParts[i].startsWith(':')) {
          params[routeParts[i].slice(1)] = pathParts[i];
        } else if (routeParts[i] !== pathParts[i]) {
          match = false;
          break;
        }
      }
      
      if (match) {
        return { ...route, params };
      }
    }
  }
  return null;
}

async function handlePublicRoute(route, request, env) {
  const authHandler = new AuthHandler(env);
  
  switch (route.handler) {
    case 'login':
      return authHandler.login(await request.json());
    case 'register':
      return authHandler.register(await request.json());
    case 'refreshToken':
      return authHandler.refreshToken(await request.json());
    case 'health':
      return jsonResponse({ 
        status: 'healthy',
        timestamp: new Date().toISOString(),
        version: '1.0.0'
      });
    default:
      return jsonResponse({ error: 'Unknown route' }, 404);
  }
}

async function handleAuthenticatedRoute(route, request, env, handlers) {
  const { authHandler, workspaceManager, fileManager, proxy } = handlers;
  
  switch (route.handler) {
    // User profile
    case 'getProfile':
      return authHandler.getProfile(request.userId);
    case 'updateProfile':
      return authHandler.updateProfile(request.userId, await request.json());
    case 'deleteAccount':
      return authHandler.deleteAccount(request.userId);
    
    // Workspaces
    case 'listWorkspaces':
      return workspaceManager.listWorkspaces(request.userId);
    case 'createWorkspace':
      return workspaceManager.createWorkspace(request.userId, await request.json());
    case 'getWorkspace':
      return workspaceManager.getWorkspace(request.userId, route.params.id);
    case 'updateWorkspace':
      return workspaceManager.updateWorkspace(request.userId, route.params.id, await request.json());
    case 'deleteWorkspace':
      return workspaceManager.deleteWorkspace(request.userId, route.params.id);
    case 'switchWorkspace':
      return workspaceManager.switchWorkspace(request.userId, route.params.id);
    
    // Files
    case 'listFiles':
      return fileManager.listFiles(request.userId, request.workspaceId);
    case 'uploadFile':
      return fileManager.uploadFile(request.userId, request.workspaceId, request);
    case 'getFile':
      return fileManager.getFile(request.userId, request.workspaceId, route.params.id);
    case 'downloadFile':
      return fileManager.downloadFile(request.userId, request.workspaceId, route.params.id);
    case 'deleteFile':
      return fileManager.deleteFile(request.userId, request.workspaceId, route.params.id);
    case 'shareFile':
      return fileManager.shareFile(request.userId, request.workspaceId, route.params.id, await request.json());
    
    // OpenClaw proxy
    case 'proxyOpenClaw':
      return proxy.handleRequest(request, request.userId, request.workspaceId);
    
    // WebSocket
    case 'handleWebSocket':
      return proxy.handleWebSocket(request, request.userId, request.workspaceId);
    
    // Sessions
    case 'listSessions':
      return proxy.listSessions(request.userId, request.workspaceId);
    case 'createSession':
      return proxy.createSession(request.userId, request.workspaceId, await request.json());
    case 'getSession':
      return proxy.getSession(request.userId, request.workspaceId, route.params.id);
    case 'deleteSession':
      return proxy.deleteSession(request.userId, request.workspaceId, route.params.id);
    case 'sendMessage':
      return proxy.sendMessage(request.userId, request.workspaceId, route.params.id, await request.json());
    
    // Admin
    case 'adminListUsers':
      return authHandler.adminListUsers(request.userInfo);
    case 'adminStats':
      return authHandler.adminStats(request.userInfo);
    
    default:
      return jsonResponse({ error: 'Unknown handler' }, 404);
  }
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders
    }
  });
}
