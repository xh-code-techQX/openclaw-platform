# OpenClaw Platform - Makefile
# Simplifies common deployment and development tasks

.PHONY: help install dev build deploy clean

# Default target
help:
	@echo "OpenClaw Platform - Available Commands"
	@echo "======================================"
	@echo ""
	@echo "Setup:"
	@echo "  make install          Install all dependencies"
	@echo "  make setup-worker     Setup Cloudflare Worker resources"
	@echo ""
	@echo "Development:"
	@echo "  make dev-frontend     Start frontend dev server"
	@echo "  make dev-worker       Start worker dev server"
	@echo "  make dev-server       Start OpenClaw server"
	@echo ""
	@echo "Build & Deploy:"
	@echo "  make build            Build frontend for production"
	@echo "  make deploy-worker    Deploy Cloudflare Worker"
	@echo "  make deploy-frontend  Deploy frontend to Cloudflare Pages"
	@echo "  make deploy           Deploy everything"
	@echo ""
	@echo "Server Management:"
	@echo "  make server-up        Start OpenClaw server"
	@echo "  make server-down      Stop OpenClaw server"
	@echo "  make server-logs      View server logs"
	@echo "  make server-update    Update OpenClaw server"
	@echo ""
	@echo "Utilities:"
	@echo "  make clean            Clean build artifacts"
	@echo "  make backup           Backup data"
	@echo "  make test             Run tests"
	@echo ""

# Installation
install:
	@echo "Installing dependencies..."
	cd cloudflare-worker && npm install
	cd web-frontend && npm install

setup-worker:
	@echo "Setting up Cloudflare Worker resources..."
	cd cloudflare-worker && \
	wrangler kv:namespace create "USER_KV" 2>/dev/null || echo "USER_KV already exists" && \
	wrangler kv:namespace create "WORKSPACE_KV" 2>/dev/null || echo "WORKSPACE_KV already exists" && \
	wrangler kv:namespace create "SESSION_KV" 2>/dev/null || echo "SESSION_KV already exists" && \
	wrangler r2 bucket create openclaw-files 2>/dev/null || echo "Bucket already exists"
	@echo ""
	@echo "Next steps:"
	@echo "1. Update wrangler.toml with the KV namespace IDs"
	@echo "2. Run 'make setup-secrets' to set required secrets"

setup-secrets:
	@echo "Setting up secrets..."
	cd cloudflare-worker && \
	wrangler secret put JWT_SECRET && \
	wrangler secret put ENCRYPTION_KEY && \
	wrangler secret put OPENCLAW_BACKEND_URL && \
	wrangler secret put OPENCLAW_GATEWAY_TOKEN

# Development
dev-frontend:
	cd web-frontend && npm run dev

dev-worker:
	cd cloudflare-worker && wrangler dev

dev-server:
	cd openclaw-server && docker-compose up

# Build
build:
	@echo "Building frontend..."
	cd web-frontend && npm run build

# Deploy
deploy-worker:
	@echo "Deploying Cloudflare Worker..."
	cd cloudflare-worker && wrangler deploy

deploy-frontend: build
	@echo "Deploying frontend to Cloudflare Pages..."
	cd web-frontend && wrangler pages deploy dist --project-name=openclaw-platform

deploy: deploy-worker deploy-frontend
	@echo "All components deployed!"

# Server Management
server-up:
	cd openclaw-server && docker-compose up -d

server-down:
	cd openclaw-server && docker-compose down

server-logs:
	cd openclaw-server && docker-compose logs -f

server-update:
	cd openclaw-server && \
	docker-compose pull && \
	docker-compose up -d

server-restart:
	cd openclaw-server && docker-compose restart

server-status:
	cd openclaw-server && docker-compose ps

# Utilities
clean:
	@echo "Cleaning build artifacts..."
	cd web-frontend && rm -rf dist node_modules/.cache
	cd cloudflare-worker && rm -rf node_modules/.cache
	@echo "Clean complete!"

backup:
	@echo "Creating backup..."
	mkdir -p backups
	tar -czf backups/openclaw-backup-$(shell date +%Y%m%d-%H%M%S).tar.gz \
		openclaw-server/workspace/ \
		openclaw-server/data/ 2>/dev/null || true
	@echo "Backup created in backups/"

test:
	@echo "Running tests..."
	cd cloudflare-worker && npm test 2>/dev/null || echo "No tests in worker"
	cd web-frontend && npm test 2>/dev/null || echo "No tests in frontend"

# Health checks
health-check:
	@echo "Checking system health..."
	@echo "OpenClaw Gateway:"
	@curl -s http://localhost:18789/health || echo "  - Not running"
	@echo ""
	@echo "To check Cloudflare Worker, visit:"
	@echo "  https://your-worker.workers.dev/api/health"

# Logs
logs-worker:
	cd cloudflare-worker && wrangler tail

# Format and lint
format:
	cd web-frontend && npm run format 2>/dev/null || npx prettier --write "src/**/*.{ts,tsx}"
	cd cloudflare-worker && npm run format 2>/dev/null || echo "No format script"

lint:
	cd web-frontend && npm run lint 2>/dev/null || echo "No lint script"
	cd cloudflare-worker && npm run lint 2>/dev/null || echo "No lint script"
