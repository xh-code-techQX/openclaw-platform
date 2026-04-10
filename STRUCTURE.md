# OpenClaw Platform - Project Structure

```
openclaw-platform/
│
├── README.md                 # Main project documentation
├── QUICKSTART.md            # Quick start guide
├── FEATURES.md              # Feature list
├── STRUCTURE.md             # This file
├── Makefile                 # Build automation
├── deploy.sh                # Deployment script
├── .gitignore               # Git ignore rules
│
├── cloudflare-worker/       # Cloudflare Worker (Edge Proxy)
│   ├── package.json         # Node dependencies
│   ├── wrangler.toml        # Worker configuration
│   └── src/
│       ├── index.js         # Main entry point & routing
│       ├── auth.js          # Authentication handler
│       ├── workspace.js     # Workspace management
│       ├── files.js         # File upload/download
│       ├── proxy.js         # OpenClaw proxy & WebSocket
│       ├── rateLimiter.js   # Rate limiting
│       └── security.js      # Security middleware
│
├── openclaw-server/         # OpenClaw Server Deployment
│   ├── docker-compose.yml   # Docker Compose configuration
│   ├── .env.example         # Environment template
│   └── nginx/
│       └── nginx.conf       # Nginx reverse proxy config
│
├── web-frontend/            # React Web Application
│   ├── package.json         # Node dependencies
│   ├── vite.config.ts       # Vite configuration
│   ├── tailwind.config.js   # Tailwind CSS config
│   ├── tsconfig.json        # TypeScript config
│   ├── index.html           # HTML entry point
│   ├── .env.example         # Environment template
│   └── src/
│       ├── main.tsx         # React entry point
│       ├── App.tsx          # Root component
│       ├── index.css        # Global styles
│       │
│       ├── types/
│       │   └── index.ts     # TypeScript type definitions
│       │
│       ├── lib/
│       │   ├── api.ts       # API client
│       │   └── utils.ts     # Utility functions
│       │
│       ├── contexts/
│       │   ├── AuthContext.tsx      # Authentication state
│       │   └── WorkspaceContext.tsx # Workspace state
│       │
│       ├── components/
│       │   ├── Layout.tsx   # Main layout component
│       │   └── ui/          # shadcn/ui components (40+)
│       │       ├── button.tsx
│       │       ├── card.tsx
│       │       ├── dialog.tsx
│       │       └── ...
│       │
│       ├── pages/
│       │   ├── Login.tsx    # Login page
│       │   ├── Register.tsx # Registration page
│       │   ├── Dashboard.tsx # Dashboard page
│       │   ├── Chat.tsx     # Chat interface
│       │   ├── Files.tsx    # File manager
│       │   ├── Workspaces.tsx # Workspace management
│       │   └── Settings.tsx # User settings
│       │
│       └── hooks/
│           └── use-mobile.ts # Mobile detection hook
│
└── docs/
    └── DEPLOYMENT.md        # Detailed deployment guide
```

## Component Relationships

```
User Browser
    │
    ├───► Cloudflare Worker (Edge)
    │       ├── Auth Handler (JWT/API Key)
    │       ├── Workspace Manager (Isolation)
    │       ├── File Manager (R2 Storage)
    │       └── OpenClaw Proxy (WebSocket/HTTP)
    │               │
    │               └──► OpenClaw Gateway (Server)
    │                       └── AI Models (OpenAI, Anthropic, etc.)
    │
    └───► React Frontend (Cloudflare Pages)
            ├── Auth Context
            ├── Workspace Context
            └── UI Components
```

## Data Flow

### Authentication Flow
```
1. User submits credentials
2. Worker validates & generates JWT
3. Token stored in localStorage
4. Subsequent requests include Bearer token
5. Worker verifies JWT on each request
```

### Chat Flow
```
1. User sends message
2. Frontend calls Worker API
3. Worker proxies to OpenClaw Gateway
4. Gateway processes with AI model
5. Streaming response back to user
```

### File Upload Flow
```
1. User selects file
2. Frontend uploads to Worker
3. Worker validates file
4. Worker stores in R2 bucket
5. Metadata saved to KV
```

## Key Files Reference

| File | Purpose |
|------|---------|
| `cloudflare-worker/src/index.js` | Main worker entry, routing |
| `cloudflare-worker/src/auth.js` | Authentication logic |
| `cloudflare-worker/src/proxy.js` | OpenClaw proxy, WebSocket |
| `web-frontend/src/App.tsx` | React app root |
| `web-frontend/src/lib/api.ts` | API client |
| `web-frontend/src/contexts/AuthContext.tsx` | Auth state management |
| `openclaw-server/docker-compose.yml` | Server deployment |

## Configuration Files

| File | Description |
|------|-------------|
| `wrangler.toml` | Worker config (KV, R2 bindings) |
| `.env` | Environment variables (secrets) |
| `vite.config.ts` | Frontend build config |
| `tailwind.config.js` | CSS theme config |
| `docker-compose.yml` | Server orchestration |
| `nginx.conf` | Reverse proxy config |
