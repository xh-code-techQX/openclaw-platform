/**
 * Workspace Manager
 * 
 * Features:
 * - Multi-user workspace isolation
 * - Workspace CRUD operations
 * - Workspace settings and configuration
 * - User access control within workspaces
 */

export class WorkspaceManager {
  constructor(env) {
    this.env = env;
  }

  /**
   * List all workspaces for a user
   */
  async listWorkspaces(userId) {
    try {
      const listKey = `workspace:${userId}:list`;
      const workspaceList = await this.env.WORKSPACE_KV.get(listKey);
      
      if (!workspaceList) {
        // Create default workspace if none exists
        await this.createDefaultWorkspace(userId);
        return this.listWorkspaces(userId);
      }

      const workspaceIds = JSON.parse(workspaceList);
      const workspaces = [];

      for (const wsId of workspaceIds) {
        const wsData = await this.env.WORKSPACE_KV.get(`workspace:${userId}:${wsId}`);
        if (wsData) {
          const ws = JSON.parse(wsData);
          // Add usage stats
          ws.stats = await this.getWorkspaceStats(userId, wsId);
          workspaces.push(ws);
        }
      }

      return jsonResponse({ workspaces });
    } catch (error) {
      console.error('List workspaces error:', error);
      return jsonResponse({ error: 'Failed to list workspaces' }, 500);
    }
  }

  /**
   * Get a specific workspace
   */
  async getWorkspace(userId, workspaceId) {
    try {
      const wsData = await this.env.WORKSPACE_KV.get(`workspace:${userId}:${workspaceId}`);
      
      if (!wsData) {
        return jsonResponse({ error: 'Workspace not found' }, 404);
      }

      const workspace = JSON.parse(wsData);
      workspace.stats = await this.getWorkspaceStats(userId, workspaceId);

      return jsonResponse({ workspace });
    } catch (error) {
      console.error('Get workspace error:', error);
      return jsonResponse({ error: 'Failed to get workspace' }, 500);
    }
  }

  /**
   * Create a new workspace
   */
  async createWorkspace(userId, data) {
    try {
      const { name, description, settings = {} } = data;

      if (!name) {
        return jsonResponse({ error: 'Workspace name required' }, 400);
      }

      // Check workspace limit
      const userData = await this.env.USER_KV.get(`user:${userId}`);
      const userInfo = JSON.parse(userData);
      
      const workspaceList = await this.env.WORKSPACE_KV.get(`workspace:${userId}:list`);
      const workspaces = workspaceList ? JSON.parse(workspaceList) : [];
      
      if (workspaces.length >= userInfo.quotas.maxWorkspaces) {
        return jsonResponse({ 
          error: 'Workspace limit reached',
          limit: userInfo.quotas.maxWorkspaces
        }, 403);
      }

      const workspaceId = `ws_${this.generateId()}`;
      const workspace = {
        id: workspaceId,
        name,
        description: description || '',
        ownerId: userId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        settings: {
          model: settings.model || 'openclaw/default',
          tools: settings.tools || ['browser', 'canvas', 'files'],
          contextWindow: settings.contextWindow || 128000,
          temperature: settings.temperature ?? 0.7,
          maxTokens: settings.maxTokens || 4096,
          systemPrompt: settings.systemPrompt || '',
          ...settings
        },
        metadata: {
          fileCount: 0,
          totalSize: 0,
          sessionCount: 0
        }
      };

      // Save workspace
      await this.env.WORKSPACE_KV.put(
        `workspace:${userId}:${workspaceId}`,
        JSON.stringify(workspace)
      );

      // Update workspace list
      workspaces.push(workspaceId);
      await this.env.WORKSPACE_KV.put(
        `workspace:${userId}:list`,
        JSON.stringify(workspaces)
      );

      // Initialize workspace storage
      await this.initializeWorkspaceStorage(userId, workspaceId);

      return jsonResponse({ workspace }, 201);
    } catch (error) {
      console.error('Create workspace error:', error);
      return jsonResponse({ error: 'Failed to create workspace' }, 500);
    }
  }

  /**
   * Update workspace
   */
  async updateWorkspace(userId, workspaceId, updates) {
    try {
      const wsData = await this.env.WORKSPACE_KV.get(`workspace:${userId}:${workspaceId}`);
      
      if (!wsData) {
        return jsonResponse({ error: 'Workspace not found' }, 404);
      }

      const workspace = JSON.parse(wsData);
      
      // Allowed updates
      const allowedFields = ['name', 'description', 'settings'];
      for (const field of allowedFields) {
        if (updates[field] !== undefined) {
          if (field === 'settings') {
            workspace.settings = { ...workspace.settings, ...updates[field] };
          } else {
            workspace[field] = updates[field];
          }
        }
      }

      workspace.updatedAt = new Date().toISOString();

      await this.env.WORKSPACE_KV.put(
        `workspace:${userId}:${workspaceId}`,
        JSON.stringify(workspace)
      );

      return jsonResponse({ workspace });
    } catch (error) {
      console.error('Update workspace error:', error);
      return jsonResponse({ error: 'Failed to update workspace' }, 500);
    }
  }

  /**
   * Delete workspace
   */
  async deleteWorkspace(userId, workspaceId) {
    try {
      // Prevent deleting default workspace
      if (workspaceId === 'default') {
        return jsonResponse({ 
          error: 'Cannot delete default workspace' 
        }, 400);
      }

      const wsData = await this.env.WORKSPACE_KV.get(`workspace:${userId}:${workspaceId}`);
      
      if (!wsData) {
        return jsonResponse({ error: 'Workspace not found' }, 404);
      }

      // Delete all workspace files from R2
      const filesList = await this.env.WORKSPACE_KV.get(
        `workspace:${userId}:${workspaceId}:files`
      );
      
      if (filesList) {
        const files = JSON.parse(filesList);
        for (const fileId of files) {
          await this.env.FILE_BUCKET.delete(`${userId}/${workspaceId}/${fileId}`);
        }
      }

      // Delete workspace data
      await this.env.WORKSPACE_KV.delete(`workspace:${userId}:${workspaceId}`);
      await this.env.WORKSPACE_KV.delete(`workspace:${userId}:${workspaceId}:files`);
      await this.env.WORKSPACE_KV.delete(`workspace:${userId}:${workspaceId}:sessions`);

      // Update workspace list
      const listKey = `workspace:${userId}:list`;
      const workspaceList = await this.env.WORKSPACE_KV.get(listKey);
      const workspaces = JSON.parse(workspaceList);
      const updatedWorkspaces = workspaces.filter(id => id !== workspaceId);
      await this.env.WORKSPACE_KV.put(listKey, JSON.stringify(updatedWorkspaces));

      return jsonResponse({ 
        success: true,
        message: 'Workspace deleted'
      });
    } catch (error) {
      console.error('Delete workspace error:', error);
      return jsonResponse({ error: 'Failed to delete workspace' }, 500);
    }
  }

  /**
   * Switch to a workspace (sets as active)
   */
  async switchWorkspace(userId, workspaceId) {
    try {
      const wsData = await this.env.WORKSPACE_KV.get(`workspace:${userId}:${workspaceId}`);
      
      if (!wsData) {
        return jsonResponse({ error: 'Workspace not found' }, 404);
      }

      // Update user's active workspace
      const userData = await this.env.USER_KV.get(`user:${userId}`);
      const userInfo = JSON.parse(userData);
      userInfo.settings = userInfo.settings || {};
      userInfo.settings.activeWorkspace = workspaceId;
      userInfo.settings.lastWorkspaceSwitch = new Date().toISOString();

      await this.env.USER_KV.put(`user:${userId}`, JSON.stringify(userInfo));

      return jsonResponse({ 
        success: true,
        workspace: JSON.parse(wsData)
      });
    } catch (error) {
      console.error('Switch workspace error:', error);
      return jsonResponse({ error: 'Failed to switch workspace' }, 500);
    }
  }

  /**
   * Validate user access to workspace
   */
  async validateAccess(userId, workspaceId) {
    try {
      // Check if workspace exists
      const wsData = await this.env.WORKSPACE_KV.get(`workspace:${userId}:${workspaceId}`);
      
      if (!wsData) {
        return { ok: false, error: 'Workspace not found' };
      }

      const workspace = JSON.parse(wsData);

      // Check ownership
      if (workspace.ownerId !== userId) {
        return { ok: false, error: 'Access denied' };
      }

      return { ok: true, workspace };
    } catch (error) {
      console.error('Validate access error:', error);
      return { ok: false, error: 'Validation failed' };
    }
  }

  /**
   * Get workspace statistics
   */
  async getWorkspaceStats(userId, workspaceId) {
    try {
      // Get file stats
      const filesKey = `workspace:${userId}:${workspaceId}:files`;
      const filesData = await this.env.WORKSPACE_KV.get(filesKey);
      const fileIds = filesData ? JSON.parse(filesData) : [];
      
      let totalSize = 0;
      for (const fileId of fileIds) {
        const fileData = await this.env.WORKSPACE_KV.get(
          `file:${userId}:${workspaceId}:${fileId}`
        );
        if (fileData) {
          const file = JSON.parse(fileData);
          totalSize += file.size || 0;
        }
      }

      // Get session stats
      const sessionsKey = `workspace:${userId}:${workspaceId}:sessions`;
      const sessionsData = await this.env.WORKSPACE_KV.get(sessionsKey);
      const sessionCount = sessionsData ? JSON.parse(sessionsData).length : 0;

      return {
        fileCount: fileIds.length,
        totalSize,
        sessionCount
      };
    } catch (error) {
      console.error('Get workspace stats error:', error);
      return { fileCount: 0, totalSize: 0, sessionCount: 0 };
    }
  }

  /**
   * Create default workspace for new user
   */
  async createDefaultWorkspace(userId) {
    const defaultWorkspace = {
      id: 'default',
      name: 'Default Workspace',
      description: 'Your default workspace for getting started',
      ownerId: userId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      settings: {
        model: 'openclaw/default',
        tools: ['browser', 'canvas', 'files'],
        contextWindow: 128000,
        temperature: 0.7,
        maxTokens: 4096,
        systemPrompt: ''
      },
      metadata: {
        fileCount: 0,
        totalSize: 0,
        sessionCount: 0
      }
    };

    await this.env.WORKSPACE_KV.put(
      `workspace:${userId}:default`,
      JSON.stringify(defaultWorkspace)
    );
    await this.env.WORKSPACE_KV.put(
      `workspace:${userId}:list`,
      JSON.stringify(['default'])
    );

    await this.initializeWorkspaceStorage(userId, 'default');
  }

  /**
   * Initialize workspace storage
   */
  async initializeWorkspaceStorage(userId, workspaceId) {
    // Initialize empty file list
    await this.env.WORKSPACE_KV.put(
      `workspace:${userId}:${workspaceId}:files`,
      JSON.stringify([])
    );

    // Initialize empty session list
    await this.env.WORKSPACE_KV.put(
      `workspace:${userId}:${workspaceId}:sessions`,
      JSON.stringify([])
    );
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
