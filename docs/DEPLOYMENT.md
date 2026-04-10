# OpenClaw Platform - Deployment Guide

This guide will walk you through deploying the complete OpenClaw Platform with multi-user workspace isolation.

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              USER BROWSER                                    │
└─────────────────────────────────┬───────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                         CLOUDFLARE WORKER                                    │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐    │
│  │   Auth       │  │  Workspace   │  │    File      │  │   OpenClaw   │    │
│  │   Handler    │  │   Manager    │  │   Manager    │  │    Proxy     │    │
│  └──────────────┘  └──────────────┘  └──────────────┘  └──────────────┘    │
│                                                                              │
│  KV Stores: USER_KV, WORKSPACE_KV, SESSION_KV                               │
│  R2 Bucket: FILE_BUCKET                                                      │
└─────────────────────────────────┬───────────────────────────────────────────┘
                                  │
                                  ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                         OPENCLAW SERVER                                      │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │                    OpenClaw Gateway (Port 18789)                     │    │
│  │  - WebSocket Control Plane                                          │    │
│  │  - OpenAI-compatible API                                            │    │
│  │  - Agent Runtime                                                    │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                                                                              │
│  Optional: Redis, Nginx, File Processor                                      │
└─────────────────────────────────────────────────────────────────────────────┘
```

## Prerequisites

- Node.js 20+ (for frontend build)
- Docker & Docker Compose (for OpenClaw server)
- Cloudflare account (for Worker, KV, R2)
- Domain name (optional, for custom domain)

## Step 1: Deploy OpenClaw Server

### 1.1 Clone and Configure

```bash
# On your server
cd /opt
mkdir -p openclaw-platform
cd openclaw-platform

# Copy docker-compose.yml and configuration
cp /path/to/docker-compose.yml .
cp /path/to/.env.example .env

# Edit .env with your settings
nano .env
```

### 1.2 Configure Environment Variables

Edit `.env`:

```env
# Required
OPENCLAW_GATEWAY_TOKEN=your-secure-random-token-$(openssl rand -base64 32)
OPENCLAW_GATEWAY_PASSWORD=your-secure-password

# Model Providers (add your API keys)
OPENAI_API_KEY=sk-your-openai-key
ANTHROPIC_API_KEY=sk-ant-your-anthropic-key

# Domain Configuration
OPENCLAW_CORS_ORIGINS=https://your-domain.com,https://your-worker.workers.dev
```

### 1.3 Start the Server

```bash
# Create required directories
mkdir -p workspace data config skills logs nginx/ssl

# Start services
docker-compose up -d

# Check logs
docker-compose logs -f openclaw-gateway
```

### 1.4 Configure SSL (Recommended)

Option A: Using Let's Encrypt with Nginx

```bash
# Install certbot
certbot certonly --standalone -d your-domain.com

# Copy certificates
cp /etc/letsencrypt/live/your-domain.com/fullchain.pem nginx/ssl/cert.pem
cp /etc/letsencrypt/live/your-domain.com/privkey.pem nginx/ssl/key.pem

# Restart nginx
docker-compose restart nginx
```

Option B: Using Cloudflare Origin Certificates

1. Go to Cloudflare Dashboard → SSL/TLS → Origin Server
2. Create Certificate
3. Download and place in `nginx/ssl/`

## Step 2: Set Up Cloudflare Resources

### 2.1 Create KV Namespaces

```bash
# Using wrangler
wrangler kv:namespace create "USER_KV"
wrangler kv:namespace create "WORKSPACE_KV"
wrangler kv:namespace create "SESSION_KV"

# Note the IDs returned and update wrangler.toml
```

### 2.2 Create R2 Bucket

```bash
wrangler r2 bucket create openclaw-files
```

### 2.3 Set Secrets

```bash
cd cloudflare-worker

# Set JWT secret (generate a strong random string)
wrangler secret put JWT_SECRET
# Enter: your-jwt-secret-$(openssl rand -base64 32)

# Set encryption key
wrangler secret put ENCRYPTION_KEY
# Enter: your-encryption-key-$(openssl rand -base64 32)

# Set OpenClaw backend URL
wrangler secret put OPENCLAW_BACKEND_URL
# Enter: http://your-server-ip:18789

# Set OpenClaw gateway token (same as in .env)
wrangler secret put OPENCLAW_GATEWAY_TOKEN
```

## Step 3: Deploy Cloudflare Worker

### 3.1 Install Dependencies

```bash
cd cloudflare-worker
npm install
```

### 3.2 Update wrangler.toml

```toml
name = "openclaw-platform"
main = "src/index.js"
compatibility_date = "2024-04-05"

[[kv_namespaces]]
binding = "USER_KV"
id = "your-user-kv-id"

[[kv_namespaces]]
binding = "WORKSPACE_KV"
id = "your-workspace-kv-id"

[[kv_namespaces]]
binding = "SESSION_KV"
id = "your-session-kv-id"

[[r2_buckets]]
binding = "FILE_BUCKET"
bucket_name = "openclaw-files"
```

### 3.3 Deploy

```bash
# Deploy to Cloudflare
wrangler deploy

# Note the worker URL: https://openclaw-platform.your-subdomain.workers.dev
```

## Step 4: Build and Deploy Frontend

### 4.1 Configure Environment

```bash
cd web-frontend
cp .env.example .env

# Edit .env
VITE_API_URL=https://your-worker.your-subdomain.workers.dev
```

### 4.2 Build

```bash
npm install
npm run build
```

### 4.3 Deploy Options

Option A: Cloudflare Pages (Recommended)

```bash
# Install Wrangler Pages
npm install -g wrangler

# Deploy
wrangler pages deploy dist --project-name=openclaw-platform
```

Option B: Nginx (Self-hosted)

```bash
# Copy build files to nginx www directory
cp -r dist/* /var/www/openclaw/

# Configure nginx server block
nano /etc/nginx/sites-available/openclaw
```

Nginx config:

```nginx
server {
    listen 80;
    server_name your-domain.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name your-domain.com;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    root /var/www/openclaw;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /assets {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }
}
```

## Step 5: Configure Custom Domain (Optional)

### 5.1 Cloudflare Worker Custom Domain

1. Go to Cloudflare Dashboard → Workers & Pages
2. Select your worker
3. Go to Settings → Triggers → Custom Domains
4. Add your domain: `api.your-domain.com`

### 5.2 Update DNS

Add CNAME record:
- Name: `api`
- Target: `openclaw-platform.your-subdomain.workers.dev`

## Step 6: Verify Deployment

### 6.1 Health Checks

```bash
# Test OpenClaw Gateway
curl http://your-server:18789/health

# Test Cloudflare Worker
curl https://your-worker.workers.dev/api/health

# Test Frontend
open https://your-domain.com
```

### 6.2 Create First User

1. Open the frontend URL
2. Click "Sign Up"
3. Create your admin account
4. Login and create your first workspace

## Step 7: Security Hardening

### 7.1 Firewall Rules

```bash
# UFW (Ubuntu)
ufw default deny incoming
ufw allow 22/tcp    # SSH
ufw allow 80/tcp    # HTTP
ufw allow 443/tcp   # HTTPS
ufw enable

# Cloudflare IP allowlist for OpenClaw Gateway
# Only allow connections from Cloudflare IPs
```

### 7.2 Rate Limiting

The Cloudflare Worker includes built-in rate limiting. To customize:

```javascript
// In src/rateLimiter.js
const defaultLimits = {
  requests: 100,      // per minute
  uploads: 10,        // per minute
  wsConnections: 5,   // concurrent
  tokens: 100000      // per minute
};
```

### 7.3 Enable Cloudflare Security Features

1. Go to Cloudflare Dashboard → Security
2. Enable:
   - Bot Fight Mode
   - DDoS Protection
   - Security Level: High

## Troubleshooting

### Issue: Worker can't connect to OpenClaw Gateway

**Solution:**
1. Check firewall rules on server
2. Verify OPENCLAW_BACKEND_URL is correct
3. Test connectivity: `curl http://your-server:18789/health`

### Issue: File uploads fail

**Solution:**
1. Check R2 bucket permissions
2. Verify FILE_BUCKET binding in wrangler.toml
3. Check file size limits (default: 100MB)

### Issue: WebSocket connections fail

**Solution:**
1. Verify WebSocket endpoint in worker
2. Check Nginx WebSocket configuration
3. Test with: `wscat -c wss://your-worker.workers.dev/ws`

### Issue: CORS errors

**Solution:**
1. Update OPENCLAW_CORS_ORIGINS in server .env
2. Add your frontend domain to allowed origins
3. Restart OpenClaw Gateway

## Monitoring

### Server Monitoring

```bash
# View logs
docker-compose logs -f

# Monitor resources
docker stats

# Check gateway health
curl http://localhost:18789/health
```

### Cloudflare Analytics

1. Go to Cloudflare Dashboard → Analytics
2. View:
   - Request volume
   - Error rates
   - Performance metrics

## Updates

### Update OpenClaw

```bash
cd /opt/openclaw-platform

# Pull latest image
docker-compose pull openclaw-gateway

# Restart
docker-compose up -d

# Verify
docker-compose logs -f openclaw-gateway
```

### Update Cloudflare Worker

```bash
cd cloudflare-worker

# Pull latest code
git pull

# Deploy
wrangler deploy
```

### Update Frontend

```bash
cd web-frontend

# Pull latest code
git pull

# Rebuild
npm run build

# Redeploy
wrangler pages deploy dist
```

## Backup

### Backup OpenClaw Data

```bash
# Backup workspace and data directories
tar -czf openclaw-backup-$(date +%Y%m%d).tar.gz workspace/ data/

# Backup KV data
wrangler kv:namespace list
# Export each namespace manually or via API
```

### Automated Backups

Create `/opt/openclaw-platform/backup.sh`:

```bash
#!/bin/bash
BACKUP_DIR="/backups/openclaw"
DATE=$(date +%Y%m%d)

mkdir -p $BACKUP_DIR

# Backup data
tar -czf $BACKUP_DIR/data-$DATE.tar.gz workspace/ data/

# Keep only last 7 days
find $BACKUP_DIR -name "*.tar.gz" -mtime +7 -delete
```

Add to crontab:
```bash
0 2 * * * /opt/openclaw-platform/backup.sh
```

## Support

- OpenClaw Documentation: https://docs.openclaw.ai
- Cloudflare Workers Docs: https://developers.cloudflare.com/workers
- GitHub Issues: https://github.com/openclaw/openclaw/issues
