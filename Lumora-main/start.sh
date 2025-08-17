#!/bin/bash

echo "🚀 Starting Distributed Lumora..."
echo "======================================"

# Check if Docker is running
if ! docker info > /dev/null 2>&1; then
    echo "❌ Docker is not running. Please start Docker first."
    exit 1
fi

# Check if Docker Compose is available
if ! command -v docker-compose &> /dev/null; then
    echo "❌ Docker Compose is not installed. Please install Docker Compose first."
    exit 1
fi

echo "✅ Docker is running"
echo "✅ Docker Compose is available"
echo ""

# Build and start the distributed system
echo "🔨 Building and starting DHT nodes..."
docker-compose up --build -d

# Wait a moment for services to start
echo "⏳ Waiting for services to start..."
sleep 5

# Check if services are running
echo ""
echo "📊 Service Status:"
echo "=================="

# Check DHT nodes
for i in {1..3}; do
    if curl -s http://localhost:300$i/health > /dev/null 2>&1; then
        echo "✅ DHT Node $i (port 300$i) - Running"
    else
        echo "❌ DHT Node $i (port 300$i) - Not responding"
    fi
done

# Check frontend
if curl -s http://localhost:8090 > /dev/null 2>&1; then
    echo "✅ Frontend (port 8090) - Running"
else
    echo "❌ Frontend (port 8090) - Not responding"
fi

# Check nginx load balancer
if curl -s http://localhost > /dev/null 2>&1; then
    echo "✅ Nginx Load Balancer (port 80) - Running"
else
    echo "❌ Nginx Load Balancer (port 80) - Not responding"
fi

echo ""
echo "🌐 Access Points:"
echo "================="
echo "Main Application: http://localhost"
echo "Frontend Direct:  http://localhost:8090"
echo "DHT Node 1:       http://localhost:3001"
echo "DHT Node 2:       http://localhost:3002"
echo "DHT Node 3:       http://localhost:3003"

echo ""
echo "🔍 Monitoring Commands:"
echo "======================"
echo "View logs:        docker-compose logs -f"
echo "Stop system:      docker-compose down"
echo "Restart system:   docker-compose restart"
echo "Check health:     curl http://localhost:3001/health"

echo ""
echo "🎉 Distributed Lumora is ready!"
echo "Open http://localhost in your browser to start streaming." 