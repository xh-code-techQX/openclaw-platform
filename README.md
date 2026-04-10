# OpenClaw Platform

A complete multi-user platform for OpenClaw with Cloudflare Worker proxy, workspace isolation, file management, and a modern web interface.

## Features

- **Multi-User Support**: JWT-based authentication with user registration and login
- **Workspace Isolation**: Each user has isolated workspaces with separate files, sessions, and settings
- **File Management**: Upload, download, and share files with R2 storage
- **Real-time Chat**: WebSocket-based chat interface with streaming responses
- **OpenAI-Compatible API**: Full compatibility with OpenAI API endpoints
- **Security**: Rate limiting, CORS protection, input validation
- **Modern UI**: React + TypeScript + Tailwind CSS + shadcn/ui

## Quick Start

### Prerequisites

- Node.js 20+
- Docker & Docker Compose
- Cloudflare account

### 1. Deploy OpenClaw Server

```bash
cd openclaw-server
cp .env.example .env
# Edit .env with your API keys
docker-compose up -d
```

### 2. Deploy Cloudflare Worker

```bash
cd cloudflare-worker
npm install

# Set up KV namespaces and R2 bucket
wrangler kv:namespace create "USER_KV"
wrangler kv:namespace create "WORKSPACE_KV"
wrangler kv:namespace create "SESSION_KV"
wrangler r2 bucket create openclaw-files

# Set secrets
wrangler secret put JWT_SECRET
wrangler secret put ENCRYPTION_KEY
wrangler secret put OPENCLAW_BACKEND_URL
wrangler secret put OPENCLAW_GATEWAY_TOKEN

# Deploy
wrangler deploy
```

### 3. Build and Deploy Frontend

```bash
cd web-frontend
npm install

# Configure API URL
echo "VITE_API_URL=https://your-worker.workers.dev" > .env

# Build
npm run build

# Deploy to Cloudflare Pages
wrangler pages deploy dist
```

## Project Structure

```
openclaw-platform/
├── cloudflare-worker/     # Cloudflare Worker proxy
│   ├── src/
│   │   ├── index.js       # Main entry point
│   │   ├── auth.js        # Authentication handler
│   │   ├── workspace.js   # Workspace management
│   │   ├── files.js       # File upload/download
│   │   ├── proxy.js       # OpenClaw proxy
│   │   ├── rateLimiter.js # Rate limiting
│   │   └── security.js    # Security middleware
│   ├── wrangler.toml      # Worker configuration
│   └── package.json
│
├── openclaw-server/       # OpenClaw server deployment
│   ├── docker-compose.yml # Docker Compose config
│   ├── .env.example       # Environment template
│   └── nginx/             # Nginx configuration
│
├── web-frontend/          # React web application
│   ├── src/
│   │   ├── pages/         # Page components
│   │   ├── components/    # UI components
│   │   ├── contexts/      # React contexts
│   │   ├── lib/           # Utilities
│   │   └── types/         # TypeScript types
│   └── package.json
│
└── docs/                  # Documentation
    └── DEPLOYMENT.md      # Detailed deployment guide
```

## API Endpoints

### Authentication
- `POST /api/auth/login` - User login
- `POST /api/auth/register` - User registration
- `POST /api/auth/refresh` - Refresh token

### Workspaces
- `GET /api/workspaces` - List workspaces
- `POST /api/workspaces` - Create workspace
- `GET /api/workspaces/:id` - Get workspace
- `PUT /api/workspaces/:id` - Update workspace
- `DELETE /api/workspaces/:id` - Delete workspace

### Files
- `GET /api/files` - List files
- `POST /api/files/upload` - Upload file
- `GET /api/files/:id/download` - Download file
- `DELETE /api/files/:id` - Delete file

### OpenAI-Compatible
- `GET /v1/models` - List models
- `POST /v1/chat/completions` - Chat completions
- `POST /v1/embeddings` - Create embeddings

### WebSocket
- `GET /ws` - WebSocket connection

## Environment Variables

### Cloudflare Worker
```env
JWT_SECRET=your-jwt-secret
ENCRYPTION_KEY=your-encryption-key
OPENCLAW_BACKEND_URL=http://your-server:18789
OPENCLAW_GATEWAY_TOKEN=your-gateway-token
```

### OpenClaw Server
```env
OPENCLAW_GATEWAY_TOKEN=your-gateway-token
OPENCLAW_GATEWAY_PASSWORD=your-password
OPENAI_API_KEY=sk-your-key
ANTHROPIC_API_KEY=sk-ant-your-key
```

### Frontend
```env
VITE_API_URL=https://your-worker.workers.dev
```

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        USER BROWSER                          │
└─────────────────────────────┬───────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                     CLOUDFLARE WORKER                        │
│  ┌─────────┐  ┌──────────┐  ┌────────┐  ┌────────────────┐ │
│  │  Auth   │  │ Workspace│  │ Files  │  │ OpenClaw Proxy │ │
│  └─────────┘  └──────────┘  └────────┘  └────────────────┘ │
└─────────────────────────────┬───────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                     OPENCLAW SERVER                          │
│              Gateway (WebSocket + HTTP API)                  │
└─────────────────────────────────────────────────────────────┘
```

## Security Features

- **JWT Authentication**: Secure token-based auth
- **Workspace Isolation**: Complete data separation between users
- **Rate Limiting**: Per-user and per-endpoint limits
- **File Validation**: Type and size checking
- **CORS Protection**: Configurable allowed origins
- **Input Sanitization**: XSS prevention

## Development

### Start Frontend Dev Server
```bash
cd web-frontend
npm run dev
```

### Start Worker Locally
```bash
cd cloudflare-worker
wrangler dev
```

### Start OpenClaw Server
```bash
cd openclaw-server
docker-compose up
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Submit a pull request

## License

MIT License - See LICENSE file for details

## Support

- Documentation: https://docs.openclaw.ai
- Issues: https://github.com/openclaw/openclaw/issues
- Discord: https://discord.gg/clawd

## Acknowledgments

- [OpenClaw](https://github.com/openclaw/openclaw) - The core AI assistant platform
- [Cloudflare Workers](https://workers.cloudflare.com) - Edge computing platform
- [shadcn/ui](https://ui.shadcn.com) - UI component library
