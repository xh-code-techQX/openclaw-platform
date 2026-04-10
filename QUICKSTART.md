# OpenClaw Platform - Quick Start Guide

Get your OpenClaw Platform up and running in minutes!

## Prerequisites

- Node.js 20+ and npm
- Docker & Docker Compose
- Cloudflare account
- A server (VPS, cloud instance, or local machine)

## 5-Minute Quick Start

### Step 1: Start OpenClaw Server

```bash
cd openclaw-server

# Configure environment
cp .env.example .env
nano .env  # Add your API keys

# Start server
docker-compose up -d

# Verify it's running
curl http://localhost:18789/health
```

### Step 2: Deploy Cloudflare Worker

```bash
cd cloudflare-worker

# Install dependencies
npm install

# Login to Cloudflare
wrangler login

# Create resources and deploy
wrangler kv:namespace create "USER_KV"
wrangler kv:namespace create "WORKSPACE_KV"
wrangler kv:namespace create "SESSION_KV"
wrangler r2 bucket create openclaw-files

# Set secrets
wrangler secret put JWT_SECRET          # Generate: openssl rand -base64 32
wrangler secret put ENCRYPTION_KEY      # Generate: openssl rand -base64 32
wrangler secret put OPENCLAW_BACKEND_URL # Your server URL
wrangler secret put OPENCLAW_GATEWAY_TOKEN  # Same as in .env

# Deploy
wrangler deploy
```

### Step 3: Deploy Frontend

```bash
cd web-frontend

# Configure API URL
echo "VITE_API_URL=https://your-worker.workers.dev" > .env

# Install and build
npm install
npm run build

# Deploy to Cloudflare Pages
wrangler pages deploy dist --project-name=openclaw-platform
```

### Step 4: Access Your Platform

1. Open your Pages URL (shown after deployment)
2. Sign up for a new account
3. Create your first workspace
4. Start chatting!

## Using the Deployment Script

For an automated deployment:

```bash
# Make script executable
chmod +x deploy.sh

# Run deployment
./deploy.sh
```

Follow the prompts to deploy components.

## Using Make Commands

```bash
# Install all dependencies
make install

# Setup Cloudflare resources
make setup-worker

# Deploy everything
make deploy

# Or deploy individually
make deploy-worker      # Worker only
make deploy-frontend    # Frontend only
```

## Configuration

### OpenClaw Server (.env)

```env
# Required
OPENCLAW_GATEWAY_TOKEN=your-secure-token
OPENCLAW_GATEWAY_PASSWORD=your-password

# Model providers
OPENAI_API_KEY=sk-your-key
ANTHROPIC_API_KEY=sk-ant-your-key
```

### Frontend (.env)

```env
VITE_API_URL=https://your-worker.workers.dev
```

## Verification

Check your deployment:

```bash
# Test OpenClaw Gateway
curl http://your-server:18789/health

# Test Cloudflare Worker
curl https://your-worker.workers.dev/api/health

# Test frontend
open https://your-frontend.pages.dev
```

## Troubleshooting

### Worker can't connect to OpenClaw

1. Check firewall: `sudo ufw allow 18789`
2. Verify OPENCLAW_BACKEND_URL is correct
3. Check gateway is running: `docker-compose ps`

### File uploads fail

1. Verify R2 bucket exists: `wrangler r2 bucket list`
2. Check bucket permissions
3. Review worker logs: `wrangler tail`

### CORS errors

1. Update OPENCLAW_CORS_ORIGINS in server .env
2. Add your frontend domain
3. Restart: `docker-compose restart`

## Next Steps

- Read [DEPLOYMENT.md](docs/DEPLOYMENT.md) for detailed configuration
- Configure SSL certificates
- Set up monitoring and backups
- Customize workspace settings

## Support

- Documentation: https://docs.openclaw.ai
- Issues: https://github.com/openclaw/openclaw/issues
- Discord: https://discord.gg/clawd
