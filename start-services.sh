#!/bin/bash

# Start the Python name extraction service
echo "Starting Python name extraction service..."
cd python_extractor && python app.py &
PYTHON_PID=$!

# Wait a moment for Python service to start
sleep 3

# Check if Python service is running
if curl -s http://127.0.0.1:7001/health > /dev/null; then
    echo "Python service is running on port 7001"
else
    echo "Warning: Python service may not be running properly"
fi

cd ..

# Start the Node.js application
echo "Starting Node.js application..."
npm run dev

# Clean up background processes when this script exits
trap "kill $PYTHON_PID 2>/dev/null; exit" INT TERM EXIT