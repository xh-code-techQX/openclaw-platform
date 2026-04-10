#!/bin/bash
# OpenClaw Platform - Deployment Script
# This script automates the deployment of the complete OpenClaw Platform

set -e

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Configuration
WORKER_NAME="openclaw-platform"
PAGES_PROJECT="openclaw-platform"

# Helper functions
print_header() {
    echo -e "${BLUE}================================${NC}"
    echo -e "${BLUE}$1${NC}"
    echo -e "${BLUE}================================${NC}"
}

print_success() {
    echo -e "${GREEN}✓ $1${NC}"
}

print_error() {
    echo -e "${RED}✗ $1${NC}"
}

print_warning() {
    echo -e "${YELLOW}⚠ $1${NC}"
}

print_info() {
    echo -e "${BLUE}ℹ $1${NC}"
}

# Check prerequisites
check_prerequisites() {
    print_header "Checking Prerequisites"
    
    # Check Node.js
    if ! command -v node &> /dev/null; then
        print_error "Node.js is not installed"
        exit 1
    fi
    print_success "Node.js: $(node --version)"
    
    # Check npm
    if ! command -v npm &> /dev/null; then
        print_error "npm is not installed"
        exit 1
    fi
    print_success "npm: $(npm --version)"
    
    # Check Docker
    if ! command -v docker &> /dev/null; then
        print_warning "Docker is not installed (optional for local development)"
    else
        print_success "Docker: $(docker --version)"
    fi
    
    # Check Wrangler
    if ! command -v wrangler &> /dev/null; then
        print_error "Wrangler is not installed. Run: npm install -g wrangler"
        exit 1
    fi
    print_success "Wrangler: $(wrangler --version)"
    
    # Check if logged in to Cloudflare
    if ! wrangler whoami &> /dev/null; then
        print_error "Not logged in to Cloudflare. Run: wrangler login"
        exit 1
    fi
    print_success "Logged in to Cloudflare"
}

# Setup Cloudflare resources
setup_cloudflare_resources() {
    print_header "Setting Up Cloudflare Resources"
    
    cd cloudflare-worker
    
    # Create KV namespaces
    print_info "Creating KV namespaces..."
    
    USER_KV_ID=$(wrangler kv:namespace list 2>/dev/null | grep -o '"id":"[^"]*"' | grep -o '[^"]*' | tail -1 || echo "")
    
    if [ -z "$USER_KV_ID" ]; then
        print_info "Creating USER_KV namespace..."
        wrangler kv:namespace create "USER_KV" || print_warning "USER_KV may already exist"
    fi
    
    if ! wrangler kv:namespace list 2>/dev/null | grep -q "WORKSPACE_KV"; then
        print_info "Creating WORKSPACE_KV namespace..."
        wrangler kv:namespace create "WORKSPACE_KV" || print_warning "WORKSPACE_KV may already exist"
    fi
    
    if ! wrangler kv:namespace list 2>/dev/null | grep -q "SESSION_KV"; then
        print_info "Creating SESSION_KV namespace..."
        wrangler kv:namespace create "SESSION_KV" || print_warning "SESSION_KV may already exist"
    fi
    
    # Create R2 bucket
    print_info "Creating R2 bucket..."
    if ! wrangler r2 bucket list 2>/dev/null | grep -q "openclaw-files"; then
        wrangler r2 bucket create "openclaw-files" || print_warning "Bucket may already exist"
    fi
    
    cd ..
    print_success "Cloudflare resources setup complete"
}

# Setup secrets
setup_secrets() {
    print_header "Setting Up Secrets"
    
    cd cloudflare-worker
    
    # Generate JWT secret if not set
    if ! wrangler secret list 2>/dev/null | grep -q "JWT_SECRET"; then
        print_info "Setting JWT_SECRET..."
        JWT_SECRET=$(openssl rand -base64 32)
        echo "$JWT_SECRET" | wrangler secret put JWT_SECRET
    else
        print_success "JWT_SECRET already set"
    fi
    
    # Generate encryption key if not set
    if ! wrangler secret list 2>/dev/null | grep -q "ENCRYPTION_KEY"; then
        print_info "Setting ENCRYPTION_KEY..."
        ENCRYPTION_KEY=$(openssl rand -base64 32)
        echo "$ENCRYPTION_KEY" | wrangler secret put ENCRYPTION_KEY
    else
        print_success "ENCRYPTION_KEY already set"
    fi
    
    # Set OpenClaw backend URL
    if ! wrangler secret list 2>/dev/null | grep -q "OPENCLAW_BACKEND_URL"; then
        print_info "Please enter your OpenClaw backend URL"
        print_info "Example: http://your-server-ip:18789"
        wrangler secret put OPENCLAW_BACKEND_URL
    else
        print_success "OPENCLAW_BACKEND_URL already set"
    fi
    
    # Set OpenClaw gateway token
    if ! wrangler secret list 2>/dev/null | grep -q "OPENCLAW_GATEWAY_TOKEN"; then
        print_info "Please enter your OpenClaw gateway token"
        wrangler secret put OPENCLAW_GATEWAY_TOKEN
    else
        print_success "OPENCLAW_GATEWAY_TOKEN already set"
    fi
    
    cd ..
}

# Install dependencies
install_dependencies() {
    print_header "Installing Dependencies"
    
    # Install worker dependencies
    print_info "Installing worker dependencies..."
    cd cloudflare-worker
    npm install
    cd ..
    
    # Install frontend dependencies
    print_info "Installing frontend dependencies..."
    cd web-frontend
    npm install
    cd ..
    
    print_success "Dependencies installed"
}

# Deploy Cloudflare Worker
deploy_worker() {
    print_header "Deploying Cloudflare Worker"
    
    cd cloudflare-worker
    
    print_info "Deploying worker..."
    wrangler deploy
    
    cd ..
    print_success "Worker deployed"
}

# Build and deploy frontend
deploy_frontend() {
    print_header "Building and Deploying Frontend"
    
    cd web-frontend
    
    # Check if .env exists
    if [ ! -f .env ]; then
        print_warning ".env file not found. Creating from example..."
        if [ -f .env.example ]; then
            cp .env.example .env
        else
            echo "VITE_API_URL=https://your-worker.workers.dev" > .env
        fi
        print_info "Please update .env with your worker URL"
    fi
    
    # Build
    print_info "Building frontend..."
    npm run build
    
    # Deploy to Cloudflare Pages
    print_info "Deploying to Cloudflare Pages..."
    wrangler pages deploy dist --project-name="$PAGES_PROJECT" || {
        print_warning "Pages deployment failed. You may need to create the project first."
        print_info "Run: wrangler pages project create $PAGES_PROJECT"
    }
    
    cd ..
    print_success "Frontend deployed"
}

# Print deployment summary
print_summary() {
    print_header "Deployment Summary"
    
    echo ""
    echo -e "${GREEN}OpenClaw Platform has been deployed!${NC}"
    echo ""
    echo -e "${BLUE}Next Steps:${NC}"
    echo "1. Configure your OpenClaw server (see openclaw-server/README.md)"
    echo "2. Update VITE_API_URL in web-frontend/.env with your worker URL"
    echo "3. Rebuild and redeploy the frontend"
    echo "4. Visit your deployed frontend URL"
    echo ""
    echo -e "${BLUE}Useful Commands:${NC}"
    echo "  make dev-frontend    - Start frontend dev server"
    echo "  make dev-worker      - Start worker dev server"
    echo "  make server-up       - Start OpenClaw server"
    echo "  make deploy          - Deploy all components"
    echo ""
}

# Main deployment flow
main() {
    print_header "OpenClaw Platform Deployment"
    
    check_prerequisites
    
    # Ask user what to deploy
    echo ""
    echo "What would you like to deploy?"
    echo "1) Everything (Worker + Frontend)"
    echo "2) Cloudflare Worker only"
    echo "3) Frontend only"
    echo "4) Setup Cloudflare resources only"
    read -p "Enter choice (1-4): " choice
    
    case $choice in
        1)
            setup_cloudflare_resources
            setup_secrets
            install_dependencies
            deploy_worker
            deploy_frontend
            print_summary
            ;;
        2)
            install_dependencies
            deploy_worker
            print_success "Worker deployed!"
            ;;
        3)
            install_dependencies
            deploy_frontend
            print_success "Frontend deployed!"
            ;;
        4)
            setup_cloudflare_resources
            setup_secrets
            print_success "Cloudflare resources setup complete!"
            ;;
        *)
            print_error "Invalid choice"
            exit 1
            ;;
    esac
}

# Run main function
main "$@"
