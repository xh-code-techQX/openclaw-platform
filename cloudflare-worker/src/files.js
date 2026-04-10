/**
 * File Manager
 * 
 * Features:
 * - File upload/download with R2 storage
 * - Workspace-scoped file organization
 * - File metadata management
 * - Sharing and permissions
 * - Virus scanning (placeholder)
 */

export class FileManager {
  constructor(env) {
    this.env = env;
    this.MAX_FILE_SIZE = 100 * 1024 * 1024; // 100MB
    this.ALLOWED_TYPES = [
      'text/plain',
      'text/markdown',
      'text/csv',
      'application/json',
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/gif',
      'image/webp',
      'audio/mpeg',
      'audio/wav',
      'video/mp4',
      'application/zip',
      'application/x-zip-compressed'
    ];
  }

  /**
   * List files in a workspace
   */
  async listFiles(userId, workspaceId) {
    try {
      const filesKey = `workspace:${userId}:${workspaceId}:files`;
      const filesData = await this.env.WORKSPACE_KV.get(filesKey);
      const fileIds = filesData ? JSON.parse(filesData) : [];

      const files = [];
      for (const fileId of fileIds) {
        const fileData = await this.env.WORKSPACE_KV.get(
          `file:${userId}:${workspaceId}:${fileId}`
        );
        if (fileData) {
          files.push(JSON.parse(fileData));
        }
      }

      // Sort by upload date (newest first)
      files.sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));

      return jsonResponse({ 
        files,
        total: files.length,
        totalSize: files.reduce((sum, f) => sum + (f.size || 0), 0)
      });
    } catch (error) {
      console.error('List files error:', error);
      return jsonResponse({ error: 'Failed to list files' }, 500);
    }
  }

  /**
   * Upload a file
   */
  async uploadFile(userId, workspaceId, request) {
    try {
      const contentType = request.headers.get('Content-Type') || '';
      
      // Handle multipart form data
      if (contentType.includes('multipart/form-data')) {
        return this.handleMultipartUpload(userId, workspaceId, request);
      }

      // Handle direct binary upload
      return this.handleBinaryUpload(userId, workspaceId, request);
    } catch (error) {
      console.error('Upload file error:', error);
      return jsonResponse({ error: 'Failed to upload file' }, 500);
    }
  }

  /**
   * Handle multipart form data upload
   */
  async handleMultipartUpload(userId, workspaceId, request) {
    try {
      const formData = await request.formData();
      const file = formData.get('file');
      const metadata = formData.get('metadata');

      if (!file) {
        return jsonResponse({ error: 'No file provided' }, 400);
      }

      // Validate file
      const validation = await this.validateFile(file);
      if (!validation.ok) {
        return jsonResponse({ error: validation.error }, 400);
      }

      // Parse metadata
      let meta = {};
      if (metadata) {
        try {
          meta = JSON.parse(metadata);
        } catch (e) {
          console.warn('Invalid metadata JSON');
        }
      }

      // Generate file ID
      const fileId = `file_${this.generateId()}`;
      const key = `${userId}/${workspaceId}/${fileId}`;

      // Upload to R2
      await this.env.FILE_BUCKET.put(key, file.stream(), {
        httpMetadata: {
          contentType: file.type,
          contentDisposition: `inline; filename="${file.name}"`
        },
        customMetadata: {
          userId,
          workspaceId,
          originalName: file.name,
          description: meta.description || ''
        }
      });

      // Save file metadata
      const fileRecord = {
        id: fileId,
        name: file.name,
        originalName: file.name,
        size: file.size,
        type: file.type,
        description: meta.description || '',
        uploadedAt: new Date().toISOString(),
        uploadedBy: userId,
        workspaceId,
        key,
        url: `/api/files/${fileId}/download`,
        isShared: false,
        sharedWith: [],
        tags: meta.tags || []
      };

      await this.env.WORKSPACE_KV.put(
        `file:${userId}:${workspaceId}:${fileId}`,
        JSON.stringify(fileRecord)
      );

      // Update file list
      await this.addFileToWorkspaceList(userId, workspaceId, fileId);

      return jsonResponse({ 
        success: true,
        file: fileRecord
      }, 201);
    } catch (error) {
      console.error('Multipart upload error:', error);
      return jsonResponse({ error: 'Upload failed' }, 500);
    }
  }

  /**
   * Handle binary upload
   */
  async handleBinaryUpload(userId, workspaceId, request) {
    try {
      const contentType = request.headers.get('Content-Type') || 'application/octet-stream';
      const contentLength = parseInt(request.headers.get('Content-Length') || '0');
      const fileName = request.headers.get('X-File-Name') || 'unnamed';

      // Validate
      if (contentLength > this.MAX_FILE_SIZE) {
        return jsonResponse({ 
          error: 'File too large',
          maxSize: this.MAX_FILE_SIZE 
        }, 413);
      }

      const fileId = `file_${this.generateId()}`;
      const key = `${userId}/${workspaceId}/${fileId}`;

      // Upload to R2
      await this.env.FILE_BUCKET.put(key, request.body, {
        httpMetadata: {
          contentType,
          contentDisposition: `inline; filename="${fileName}"`
        },
        customMetadata: {
          userId,
          workspaceId,
          originalName: fileName
        }
      });

      // Save metadata
      const fileRecord = {
        id: fileId,
        name: fileName,
        originalName: fileName,
        size: contentLength,
        type: contentType,
        description: '',
        uploadedAt: new Date().toISOString(),
        uploadedBy: userId,
        workspaceId,
        key,
        url: `/api/files/${fileId}/download`,
        isShared: false,
        sharedWith: [],
        tags: []
      };

      await this.env.WORKSPACE_KV.put(
        `file:${userId}:${workspaceId}:${fileId}`,
        JSON.stringify(fileRecord)
      );

      await this.addFileToWorkspaceList(userId, workspaceId, fileId);

      return jsonResponse({ 
        success: true,
        file: fileRecord
      }, 201);
    } catch (error) {
      console.error('Binary upload error:', error);
      return jsonResponse({ error: 'Upload failed' }, 500);
    }
  }

  /**
   * Validate file
   */
  async validateFile(file) {
    // Check size
    if (file.size > this.MAX_FILE_SIZE) {
      return { 
        ok: false, 
        error: `File too large. Max size: ${this.formatBytes(this.MAX_FILE_SIZE)}` 
      };
    }

    // Check type (optional - can be disabled for development)
    if (this.env.ENFORCE_FILE_TYPES === 'true') {
      if (!this.ALLOWED_TYPES.includes(file.type)) {
        return { 
          ok: false, 
          error: `File type not allowed: ${file.type}` 
        };
      }
    }

    // TODO: Virus scanning
    // if (this.env.ENABLE_VIRUS_SCAN === 'true') {
    //   const scanResult = await this.scanFile(file);
    //   if (!scanResult.clean) {
    //     return { ok: false, error: 'File failed security scan' };
    //   }
    // }

    return { ok: true };
  }

  /**
   * Get file metadata
   */
  async getFile(userId, workspaceId, fileId) {
    try {
      const fileData = await this.env.WORKSPACE_KV.get(
        `file:${userId}:${workspaceId}:${fileId}`
      );

      if (!fileData) {
        return jsonResponse({ error: 'File not found' }, 404);
      }

      const file = JSON.parse(fileData);
      return jsonResponse({ file });
    } catch (error) {
      console.error('Get file error:', error);
      return jsonResponse({ error: 'Failed to get file' }, 500);
    }
  }

  /**
   * Download file
   */
  async downloadFile(userId, workspaceId, fileId) {
    try {
      const fileData = await this.env.WORKSPACE_KV.get(
        `file:${userId}:${workspaceId}:${fileId}`
      );

      if (!fileData) {
        return jsonResponse({ error: 'File not found' }, 404);
      }

      const file = JSON.parse(fileData);
      const key = file.key;

      // Get from R2
      const object = await this.env.FILE_BUCKET.get(key);

      if (!object) {
        return jsonResponse({ error: 'File not found in storage' }, 404);
      }

      // Build response with proper headers
      const headers = new Headers();
      headers.set('Content-Type', file.type);
      headers.set('Content-Length', object.size);
      headers.set('Content-Disposition', `attachment; filename="${file.originalName}"`);
      headers.set('Cache-Control', 'private, max-age=3600');
      headers.set('Access-Control-Allow-Origin', '*');

      // Update download count
      file.downloadCount = (file.downloadCount || 0) + 1;
      file.lastDownloaded = new Date().toISOString();
      await this.env.WORKSPACE_KV.put(
        `file:${userId}:${workspaceId}:${fileId}`,
        JSON.stringify(file)
      );

      return new Response(object.body, { headers });
    } catch (error) {
      console.error('Download file error:', error);
      return jsonResponse({ error: 'Failed to download file' }, 500);
    }
  }

  /**
   * Delete file
   */
  async deleteFile(userId, workspaceId, fileId) {
    try {
      const fileData = await this.env.WORKSPACE_KV.get(
        `file:${userId}:${workspaceId}:${fileId}`
      );

      if (!fileData) {
        return jsonResponse({ error: 'File not found' }, 404);
      }

      const file = JSON.parse(fileData);

      // Delete from R2
      await this.env.FILE_BUCKET.delete(file.key);

      // Delete metadata
      await this.env.WORKSPACE_KV.delete(`file:${userId}:${workspaceId}:${fileId}`);

      // Update file list
      await this.removeFileFromWorkspaceList(userId, workspaceId, fileId);

      return jsonResponse({ 
        success: true,
        message: 'File deleted'
      });
    } catch (error) {
      console.error('Delete file error:', error);
      return jsonResponse({ error: 'Failed to delete file' }, 500);
    }
  }

  /**
   * Share file
   */
  async shareFile(userId, workspaceId, fileId, shareData) {
    try {
      const { users = [], publicAccess = false, expiresIn = null } = shareData;

      const fileData = await this.env.WORKSPACE_KV.get(
        `file:${userId}:${workspaceId}:${fileId}`
      );

      if (!fileData) {
        return jsonResponse({ error: 'File not found' }, 404);
      }

      const file = JSON.parse(fileData);

      // Generate share token
      const shareToken = publicAccess ? this.generateId(32) : null;

      file.isShared = true;
      file.sharedWith = users;
      file.publicAccess = publicAccess;
      file.shareToken = shareToken;
      file.shareExpiresAt = expiresIn 
        ? new Date(Date.now() + expiresIn).toISOString() 
        : null;
      file.sharedAt = new Date().toISOString();

      await this.env.WORKSPACE_KV.put(
        `file:${userId}:${workspaceId}:${fileId}`,
        JSON.stringify(file)
      );

      // Store share token mapping
      if (shareToken) {
        await this.env.WORKSPACE_KV.put(
          `share:${shareToken}`,
          JSON.stringify({ userId, workspaceId, fileId })
        );
      }

      return jsonResponse({
        success: true,
        shareUrl: shareToken ? `/api/files/share/${shareToken}` : null,
        file
      });
    } catch (error) {
      console.error('Share file error:', error);
      return jsonResponse({ error: 'Failed to share file' }, 500);
    }
  }

  /**
   * Access shared file
   */
  async accessSharedFile(shareToken) {
    try {
      const shareData = await this.env.WORKSPACE_KV.get(`share:${shareToken}`);
      
      if (!shareData) {
        return jsonResponse({ error: 'Invalid share link' }, 404);
      }

      const { userId, workspaceId, fileId } = JSON.parse(shareData);

      const fileData = await this.env.WORKSPACE_KV.get(
        `file:${userId}:${workspaceId}:${fileId}`
      );

      if (!fileData) {
        return jsonResponse({ error: 'File not found' }, 404);
      }

      const file = JSON.parse(fileData);

      // Check expiration
      if (file.shareExpiresAt && new Date(file.shareExpiresAt) < new Date()) {
        return jsonResponse({ error: 'Share link expired' }, 410);
      }

      // Return download URL
      return jsonResponse({
        file: {
          name: file.originalName,
          size: file.size,
          type: file.type
        },
        downloadUrl: `/api/files/${fileId}/download?token=${shareToken}`
      });
    } catch (error) {
      console.error('Access shared file error:', error);
      return jsonResponse({ error: 'Failed to access shared file' }, 500);
    }
  }

  /**
   * Add file to workspace list
   */
  async addFileToWorkspaceList(userId, workspaceId, fileId) {
    const listKey = `workspace:${userId}:${workspaceId}:files`;
    const filesData = await this.env.WORKSPACE_KV.get(listKey);
    const files = filesData ? JSON.parse(filesData) : [];
    
    if (!files.includes(fileId)) {
      files.push(fileId);
      await this.env.WORKSPACE_KV.put(listKey, JSON.stringify(files));
    }
  }

  /**
   * Remove file from workspace list
   */
  async removeFileFromWorkspaceList(userId, workspaceId, fileId) {
    const listKey = `workspace:${userId}:${workspaceId}:files`;
    const filesData = await this.env.WORKSPACE_KV.get(listKey);
    
    if (filesData) {
      const files = JSON.parse(filesData);
      const updatedFiles = files.filter(id => id !== fileId);
      await this.env.WORKSPACE_KV.put(listKey, JSON.stringify(updatedFiles));
    }
  }

  /**
   * Format bytes to human readable
   */
  formatBytes(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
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
