#!/usr/bin/env node

const puppeteer = require('puppeteer');

async function testRoomDistribution() {
    console.log('🎯 Testing Room Distribution Across DHT Nodes');
    console.log('==============================================\n');

    const browsers = [];
    const pages = [];
    const roomResults = [];

    try {
        // Test different room names to see distribution
        const testRooms = [
            'test-alpha',
            'test-beta', 
            'test-gamma',
            'test-delta',
            'test-epsilon'
        ];

        console.log('📱 Launching browser instances for each room...');
        
        // Launch browsers for each room
        for (let i = 0; i < testRooms.length; i++) {
            const browser = await puppeteer.launch({ 
                headless: false,
                args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
                defaultViewport: { width: 800, height: 600 }
            });
            
            const page = await browser.newPage();
            browsers.push(browser);
            pages.push(page);
            
            // Navigate to application
            await page.goto('http://localhost');
            
            // Wait for connection
            await page.waitForFunction(() => window.client && window.client.socket && window.client.socket.readyState === 1, { timeout: 10000 });
        }

        console.log('🏠 Creating rooms and checking node assignments...\n');

        // Create each room and check node assignment
        for (let i = 0; i < testRooms.length; i++) {
            const roomName = testRooms[i];
            const page = pages[i];
            
            console.log(`Creating room: ${roomName}`);
            
            // Create the room
            await page.type('#roomId', roomName);
            await page.click('button[onclick="createRoom()"]');
            
            // Wait for room creation
            await page.waitForFunction(() => {
                return document.querySelector('#status').textContent.includes('Joined room');
            }, { timeout: 15000 });

            // Get node assignment
            const assignedNode = await page.evaluate(() => {
                return document.getElementById('actualDHTNode').textContent;
            });

            roomResults.push({
                room: roomName,
                node: assignedNode
            });

            console.log(`  ✅ Room "${roomName}" -> DHT Node: ${assignedNode}`);
        }

        // Analyze distribution
        console.log('\n📊 Distribution Analysis:');
        console.log('========================');
        
        const nodeCount = {};
        roomResults.forEach(result => {
            const node = result.node.replace(/\s*\(.*\)/, ''); // Remove coordinator suffix
            nodeCount[node] = (nodeCount[node] || 0) + 1;
        });

        Object.entries(nodeCount).forEach(([node, count]) => {
            console.log(`${node}: ${count} room(s)`);
        });

        // Check if all rooms went to same node
        const uniqueNodes = Object.keys(nodeCount).length;
        console.log(`\nUnique nodes used: ${uniqueNodes}`);
        
        if (uniqueNodes === 1) {
            console.log('\n💡 Why all rooms use the same node:');
            console.log('==================================');
            console.log('1. 🏠 IP Hash: All tabs from same machine (same IP) route to same node');
            console.log('2. 🎯 Room Hash: Short room names might hash to same node by chance');
            console.log('3. ✅ This is actually EFFICIENT for local testing!');
            console.log('\n🔧 To see distribution:');
            console.log('- Use very different room names (longer, more varied)');
            console.log('- Test from different machines/IP addresses');
            console.log('- Use Docker containers with different networks');
        } else {
            console.log('\n✅ Great! Rooms are distributed across multiple nodes.');
            console.log('This shows the load balancing is working correctly.');
        }

        console.log('\n📋 Detailed Results:');
        console.log('===================');
        roomResults.forEach(result => {
            console.log(`📍 ${result.room.padEnd(15)} -> ${result.node}`);
        });

        console.log('\n👀 Browsers will remain open for inspection...');
        console.log('Press Ctrl+C to close when done.');
        
        // Keep alive
        await new Promise(() => {});

    } catch (error) {
        console.error('💥 Test failed:', error);
    } finally {
        // Cleanup handled by Ctrl+C
    }
}

// Handle graceful shutdown
process.on('SIGINT', async () => {
    console.log('\n🛑 Shutting down test...');
    process.exit(0);
});

// Run the test
testRoomDistribution().catch(console.error); 