import crypto from 'crypto';
import express from 'express';
import { WebSocketServer } from 'ws';
import http from 'http';
import fetch from 'node-fetch';
import { DistributedSignaling } from './webrtc-signaling.js';
import { PeerManager } from './peer-manager.js';

class DHTNode {
    constructor(nodeId, port) {
        this.nodeId = nodeId;
        this.port = port;
        this.rooms = new Map(); // Rooms this node manages
        this.peers = new Map(); // Connected peers
        
        // Determine if this is the coordinator node (node1)
        this.isCoordinator = (nodeId === 'node1');
        
        // Initialize components
        this.signaling = new DistributedSignaling(this);
        this.peerManager = new PeerManager();
        
        // Setup HTTP server and WebSocket
        this.app = express();
        this.server = http.createServer(this.app);
        this.wss = new WebSocketServer({ server: this.server });
        
        this.setupRoutes();
        this.setupWebSocket();
        
        console.log(`DHT Node ${nodeId} initialized`);
        console.log(`Is coordinator: ${this.isCoordinator}`);
    }

    // Setup HTTP API routes
    setupRoutes() {
        this.app.use(express.json());
        
        // Health check
        this.app.get('/health', (req, res) => {
            res.json({ 
                status: 'healthy', 
                nodeId: this.nodeId,
                isCoordinator: this.isCoordinator,
                rooms: this.rooms.size,
                peers: this.peers.size
            });
        });

        // Get node info
        this.app.get('/api/node-info', (req, res) => {
            res.json({
                nodeId: this.nodeId,
                isCoordinator: this.isCoordinator,
                rooms: Array.from(this.rooms.keys()),
                peerCount: this.peers.size
            });
        });

        // Get room info
        this.app.get('/api/room/:roomId', (req, res) => {
            const roomId = req.params.roomId;
            const room = this.rooms.get(roomId);
            
            if (room) {
                res.json({
                    exists: true,
                    roomId: roomId,
                    peerCount: room.peers.size,
                    sourceNode: room.sourceNode,
                    created: room.created
                });
            } else {
                res.json({
                    exists: false,
                    roomId: roomId
                });
            }
        });

        // API endpoint for forwarded join requests
        this.app.post('/api/room/:roomId/join', async (req, res) => {
            if (!this.isCoordinator) {
                return res.status(400).json({
                    success: false,
                    error: 'Only coordinator can handle room joins'
                });
            }
            
            const roomId = req.params.roomId;
            const { peerInfo, forwardedBy } = req.body;
            
            try {
                console.log(`Coordinator received forwarded join for room ${roomId} from ${forwardedBy}`);
                const result = await this.handleCoordinatorJoin(roomId, peerInfo, forwardedBy);
                res.json({
                    success: true,
                    ...result
                });
            } catch (error) {
                console.error('Error handling forwarded join:', error);
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // API endpoint for forwarded WebRTC signaling
        this.app.post('/api/room/:roomId/signal', async (req, res) => {
            const roomId = req.params.roomId;
            const { signal, forwardedBy } = req.body;
            
            if (this.isCoordinator) {
                // Coordinator handles the signaling logic
                try {
                    console.log(`Coordinator received forwarded signal for room ${roomId}`);
                    await this.handleCoordinatorSignal(roomId, signal, forwardedBy);
                    res.json({ success: true });
                } catch (error) {
                    console.error('Error handling forwarded signal:', error);
                    res.status(500).json({
                        success: false,
                        error: error.message
                    });
                }
            } else {
                // Non-coordinator: deliver signal to local peer
                try {
                    console.log(`Node ${this.nodeId} received signal for room ${roomId} from ${forwardedBy}`);
                    await this.handleForwardedSignal(roomId, signal);
                    res.json({ success: true });
                } catch (error) {
                    console.error('Error handling forwarded signal:', error);
                    res.status(500).json({
                        success: false,
                        error: error.message
                    });
                }
            }
        });
        
        // API endpoint for handling broadcasts
        this.app.post('/api/room/:roomId/broadcast', async (req, res) => {
            const roomId = req.params.roomId;
            const { message, excludePeer, forwardedBy } = req.body;
            
            try {
                console.log(`Received broadcast for room ${roomId} from node ${forwardedBy}`);
                await this.handleForwardedBroadcast(roomId, message, excludePeer);
                res.json({ success: true });
            } catch (error) {
                console.error('Error handling broadcast:', error);
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
        
        // API endpoint for peer leaving
        this.app.delete('/api/room/:roomId/peer/:peerId', async (req, res) => {
            if (!this.isCoordinator) {
                return res.status(400).json({
                    success: false,
                    error: 'Only coordinator can handle peer leaving'
                });
            }
            
            const { roomId, peerId } = req.params;
            const { forwardedBy } = req.body;
            
            try {
                console.log(`Coordinator received peer leave for ${peerId} in room ${roomId} from ${forwardedBy}`);
                await this.handleCoordinatorPeerLeave(roomId, peerId, forwardedBy);
                res.json({
                    success: true,
                    roomId,
                    peerId
                });
            } catch (error) {
                console.error('Error handling peer leave:', error);
                res.status(500).json({
                    success: false,
                    error: error.message
                });
            }
        });
    }

    // Setup WebSocket server for peer connections
    setupWebSocket() {
        this.wss.on('connection', (ws, req) => {
            console.log('New WebSocket connection');
            
            ws.isAlive = true;
            ws.on('pong', () => { ws.isAlive = true; });

            ws.on('message', async (message) => {
                try {
                    const data = JSON.parse(message);
                    await this.handleMessage(ws, data);
                } catch (error) {
                    console.error('Error handling message:', error);
                    ws.send(JSON.stringify({
                        type: 'error',
                        message: 'Invalid message format'
                    }));
                }
            });

            ws.on('close', () => {
                this.handlePeerDisconnect(ws);
            });
        });

        // Heartbeat to keep connections alive
        setInterval(() => {
            this.wss.clients.forEach((ws) => {
                if (!ws.isAlive) {
                    ws.terminate();
                    return;
                }
                ws.isAlive = false;
                ws.ping();
            });
        }, 30000);
    }

    // Handle incoming WebSocket messages
    async handleMessage(ws, message) {
        const { type, data } = message;

        switch (type) {
            case 'join_room':
                await this.handleJoinRoom(ws, data);
                break;
            case 'leave_room':
                await this.handleLeaveRoom(ws, data);
                break;
            case 'webrtc_offer':
            case 'webrtc_answer':
            case 'webrtc_ice':
                await this.handleWebRTCSignal(ws, message);
                break;
            case 'chat_message':
                await this.handleChatMessage(ws, data);
                break;
            case 'get_node_info':
                this.handleGetNodeInfo(ws, data);
                break;
            default:
                console.log('Unknown message type:', type);
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'Unknown message type'
                }));
        }
    }

    // Handle room join requests - simple coordinator approach
    async handleJoinRoom(ws, data) {
        const { roomId, peerInfo } = data;
        
        console.log(`🏠 Node ${this.nodeId} handling join for room ${roomId} from peer ${peerInfo.id || 'new'}`);
        
        if (this.isCoordinator) {
            // This is the coordinator node, handle the room directly
            console.log(`✅ Coordinator handling room ${roomId} directly`);
            const result = await this.handleCoordinatorJoin(roomId, peerInfo, null, ws);
            
            ws.send(JSON.stringify({
                type: 'room_joined',
                data: { 
                    roomId, 
                    ...result
                }
            }));
        } else {
            // This is not the coordinator, forward to coordinator
            console.log(`🔄 Forwarding join request to coordinator for room ${roomId}`);
            
            try {
                // Generate a temporary peer ID
                const tempPeerId = this.generatePeerId();
                
                // Store the WebSocket connection for this peer
                this.peers.set(tempPeerId, {
                    id: tempPeerId,
                    ws: ws,
                    roomId: roomId,
                    info: peerInfo,
                    connected: Date.now(),
                    forwarded: true
                });
                
                console.log(`📝 Node ${this.nodeId} tracking peer ${tempPeerId} locally for room ${roomId}`);
                
                // Forward the join request to the coordinator
                const response = await fetch(`http://dht-node-1:3000/api/room/${roomId}/join`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        peerInfo: {
                            ...peerInfo,
                            id: tempPeerId
                        },
                        forwardedBy: this.nodeId
                    })
                });
                
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                }
                
                const result = await response.json();
                
                console.log(`✅ Coordinator accepted peer ${tempPeerId} for room ${roomId}, isSource: ${result.isSource}`);
                
                // Send the response back to the client
                ws.send(JSON.stringify({
                    type: 'room_joined',
                    data: {
                        roomId,
                        peerId: tempPeerId,
                        isSource: result.isSource,
                        roomSize: result.roomSize,
                        forwardedToCoordinator: true
                    }
                }));
                
                // If this peer is the source, notify them
                if (result.isSource) {
                    ws.send(JSON.stringify({
                        type: 'source_assigned',
                        data: { roomId, peerId: tempPeerId }
                    }));
                }
                
            } catch (error) {
                console.error(`💥 Error forwarding to coordinator:`, error);
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'Failed to join room: ' + error.message
                }));
            }
        }
    }
    
    // Handle WebRTC signaling - forward to coordinator if needed
    async handleWebRTCSignal(ws, message) {
        const { type, data } = message;
        const { roomId, fromPeer, toPeer } = data;
        
        console.log(`🔄 Node ${this.nodeId} handling WebRTC signal: ${type} from ${fromPeer} to ${toPeer} in room ${roomId}`);
        
        if (this.isCoordinator) {
            // This is the coordinator, handle the signal directly
            console.log(`✅ Coordinator handling signal directly`);
            await this.signaling.handleWebRTCSignaling(ws, message);
        } else {
            // This is not the coordinator, forward to coordinator
            console.log(`🔄 Forwarding signal to coordinator`);
            try {
                await fetch(`http://dht-node-1:3000/api/room/${roomId}/signal`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        signal: message,
                        forwardedBy: this.nodeId
                    })
                });
                console.log(`✅ Signal forwarded to coordinator successfully`);
            } catch (error) {
                console.error(`💥 Error forwarding signal to coordinator:`, error);
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'Failed to forward signal: ' + error.message
                }));
            }
        }
    }
    
    // Handle chat messages
    async handleChatMessage(ws, data) {
        const { roomId, fromPeer, message, timestamp } = data;
        
        console.log(`Chat message from ${fromPeer} in room ${roomId}: ${message}`);
        
        if (this.isCoordinator) {
            // This is the coordinator, broadcast to all peers in the room
            await this.signaling.broadcastToRoom(roomId, {
                type: 'chat_message',
                fromPeer,
                message,
                timestamp
            }, fromPeer);
        } else {
            // This is not the coordinator, forward to coordinator
            try {
                await fetch(`http://dht-node-1:3000/api/room/${roomId}/broadcast`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        message: {
                            type: 'chat_message',
                            data: {
                                roomId,
                                fromPeer,
                                message,
                                timestamp
                            }
                        },
                        excludePeer: fromPeer,
                        forwardedBy: this.nodeId
                    })
                });
            } catch (error) {
                console.error(`Error forwarding chat message to coordinator:`, error);
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'Failed to send chat message: ' + error.message
                }));
            }
        }
    }

    // Handle get node info request
    handleGetNodeInfo(ws, data) {
        console.log(`Node ${this.nodeId}: Providing node information`);
        
        ws.send(JSON.stringify({
            type: 'node_info',
            data: {
                nodeId: this.nodeId,
                isCoordinator: this.isCoordinator,
                roomCount: this.rooms.size,
                peerCount: this.peers.size,
                timestamp: Date.now()
            }
        }));
    }
    
    // Handle coordinator join (called directly or via API)
    async handleCoordinatorJoin(roomId, peerInfo, forwardedBy, ws = null) {
        console.log(`Coordinator handling join for room ${roomId}, peer ${peerInfo.id || 'new'}`);
        
        // Check if room exists
        let room;
        let isSource = false;
        
        if (!this.rooms.has(roomId)) {
            // Create a new room
            room = {
                id: roomId,
                peers: new Map(),
                sourceNode: null,
                created: Date.now()
            };
            this.rooms.set(roomId, room);
            console.log(`Coordinator created new room: ${roomId}`);
        } else {
            room = this.rooms.get(roomId);
            console.log(`Room ${roomId} exists with ${room.peers.size} peers`);
        }
        
        // Generate or use provided peer ID
        const peerId = peerInfo.id || this.generatePeerId();
        
        // Add peer to room
        room.peers.set(peerId, {
            id: peerId,
            ws: ws, // Will be null for forwarded peers
            score: peerInfo.score || 0,
            limit: peerInfo.limit || 3,
            forwardedBy: forwardedBy,
            remote: forwardedBy !== null,
            joined: Date.now()
        });
        
        // If this is the first peer, make them the source
        if (!room.sourceNode) {
            room.sourceNode = peerId;
            isSource = true;
            console.log(`Setting peer ${peerId} as source for room ${roomId}`);
        } else {
            // Announce new peer to existing peers
            await this.signaling.announceNewPeer(roomId, peerId, peerInfo);
        }
        
        console.log(`Peer ${peerId} joined room ${roomId}, isSource: ${isSource}, total peers: ${room.peers.size}`);
        
        return {
            peerId,
            isSource,
            roomSize: room.peers.size
        };
    }
    
    // Handle coordinator signal (forwarded from other nodes)
    async handleCoordinatorSignal(roomId, signal, forwardedBy) {
        console.log(`Coordinator handling forwarded signal for room ${roomId}`);
        
        const room = this.rooms.get(roomId);
        if (!room) {
            throw new Error(`Room ${roomId} not found`);
        }
        
        const { type, data } = signal;
        const { fromPeer, toPeer } = data;
        
        // Find the target peer
        const targetPeer = room.peers.get(toPeer);
        if (!targetPeer) {
            throw new Error(`Target peer ${toPeer} not found in room ${roomId}`);
        }
        
        // If target peer is on this node, deliver directly
        if (!targetPeer.remote) {
            targetPeer.ws.send(JSON.stringify({
                type: 'webrtc_signal',
                data: {
                    roomId,
                    fromPeer,
                    ...data
                }
            }));
            console.log(`Delivered signal from ${fromPeer} to local peer ${toPeer}`);
            return;
        }
        
        // If target peer is on another node, forward to that node
        if (targetPeer.forwardedBy) {
            try {
                // Fix: Use correct Docker service names
                const targetNodeHost = this.getNodeHostname(targetPeer.forwardedBy);
                await fetch(`http://${targetNodeHost}:3000/api/room/${roomId}/signal`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        signal: {
                            type: 'webrtc_signal',
                            data: {
                                roomId,
                                fromPeer,
                                ...data
                            }
                        },
                        forwardedBy: this.nodeId
                    })
                });
                console.log(`Forwarded signal from ${fromPeer} to peer ${toPeer} on node ${targetPeer.forwardedBy}`);
            } catch (error) {
                console.error(`Error forwarding signal to node ${targetPeer.forwardedBy}:`, error);
                throw new Error(`Failed to forward signal: ${error.message}`);
            }
        }
    }

    // Get correct hostname for Docker service
    getNodeHostname(nodeId) {
        // Map node IDs to correct Docker service names
        const nodeHostMap = {
            'node1': 'dht-node-1',
            'node2': 'dht-node-2', 
            'node3': 'dht-node-3'
        };
        return nodeHostMap[nodeId] || nodeId;
    }

    // Handle room leave requests
    async handleLeaveRoom(ws, data) {
        const { roomId } = data;
        
        // Find the peer that's leaving
        let leavingPeerId = null;
        for (const [peerId, peer] of this.peers) {
            if (peer.ws === ws && peer.roomId === roomId) {
                leavingPeerId = peerId;
                break;
            }
        }

        if (!leavingPeerId) {
            console.log('Peer not found for leave request');
            return;
        }

        console.log(`Handling leave room for peer ${leavingPeerId} in room ${roomId}`);
        
        if (this.isCoordinator) {
            // This is the coordinator, handle directly
            await this.handleLocalPeerLeave(roomId, leavingPeerId);
            
            ws.send(JSON.stringify({
                type: 'room_left',
                data: { roomId, peerId: leavingPeerId }
            }));
        } else {
            // This is not the coordinator, forward to coordinator
            try {
                await fetch(`http://dht-node-1:3000/api/room/${roomId}/peer/${leavingPeerId}`, {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        forwardedBy: this.nodeId
                    })
                });
                
                // Remove peer from local tracking
                this.peers.delete(leavingPeerId);
                
                ws.send(JSON.stringify({
                    type: 'room_left',
                    data: { roomId, peerId: leavingPeerId }
                }));
                
            } catch (error) {
                console.error(`Error forwarding leave to coordinator:`, error);
                ws.send(JSON.stringify({
                    type: 'error',
                    message: 'Failed to leave room: ' + error.message
                }));
            }
        }
    }

    // Handle local peer leaving
    async handleLocalPeerLeave(roomId, leavingPeerId) {
        const room = this.rooms.get(roomId);
        if (!room) {
            console.log(`Room ${roomId} not found for peer leave`);
            return;
        }

        // Remove peer from room
        room.peers.delete(leavingPeerId);
        this.peers.delete(leavingPeerId);
        
        // If this was the source node, assign a new source
        if (room.sourceNode === leavingPeerId && room.peers.size > 0) {
            // Pick the first peer as the new source
            const newSourceId = Array.from(room.peers.keys())[0];
            room.sourceNode = newSourceId;
            
            const newSourcePeer = room.peers.get(newSourceId);
            console.log(`Assigning new source ${newSourceId} for room ${roomId}`);
            
            // Notify the new source if it's a local peer
            if (newSourcePeer.ws && !newSourcePeer.remote) {
                newSourcePeer.ws.send(JSON.stringify({
                    type: 'source_assigned',
                    data: { roomId, peerId: newSourceId }
                }));
            }
        }
        
        // Notify other peers about the leaving peer
        await this.signaling.announcePeerLeaving(roomId, leavingPeerId);
        
        // If room is empty, remove it
        if (room.peers.size === 0) {
            this.rooms.delete(roomId);
            console.log(`Removed empty room: ${roomId}`);
        }
        
        console.log(`Peer ${leavingPeerId} left room ${roomId}, remaining peers: ${room.peers.size}`);
    }

    // Handle peer disconnection
    handlePeerDisconnect(ws) {
        // Find and remove the peer
        for (const [peerId, peer] of this.peers) {
            if (peer.ws === ws) {
                const roomId = peer.roomId;
                
                console.log(`Peer ${peerId} disconnected from room ${roomId}`);
                
                // Handle leave room logic
                this.handleLeaveRoom(ws, { roomId });
                break;
            }
        }
    }

    // Generate unique peer ID
    generatePeerId() {
        return crypto.randomBytes(8).toString('hex');
    }

    // Handle forwarded broadcast
    async handleForwardedBroadcast(roomId, message, excludePeer) {
        console.log(`Handling forwarded broadcast for room ${roomId}`);
        
        // Find all local peers in this room
        const localPeers = [];
        for (const [peerId, peer] of this.peers.entries()) {
            if (peer.roomId === roomId && peerId !== excludePeer && peer.ws) {
                localPeers.push(peer);
            }
        }
        
        if (localPeers.length === 0) {
            console.log('No local peers to broadcast to');
            return;
        }
        
        // Send the message to all local peers
        const broadcastMessage = JSON.stringify(message);
        
        for (const peer of localPeers) {
            try {
                peer.ws.send(broadcastMessage);
                console.log(`Delivered broadcast to local peer ${peer.id}`);
                
                // Special handling for WebRTC signals
                if (message.type === 'webrtc_signal') {
                    console.log(`Delivered WebRTC signal of type ${message.data.type || 'unknown'} to peer ${peer.id}`);
                }
            } catch (error) {
                console.error(`Failed to deliver broadcast to peer ${peer.id}:`, error);
            }
        }
        
        console.log(`Broadcast delivered to ${localPeers.length} local peers`);
    }
    
    // Handle coordinator peer leave
    async handleCoordinatorPeerLeave(roomId, peerId, forwardedBy) {
        console.log(`Coordinator handling peer leave for ${peerId} in room ${roomId}`);
        
        const room = this.rooms.get(roomId);
        if (!room) {
            console.log(`Room ${roomId} not found for peer leave`);
            return;
        }
        
        // Remove the peer from the room
        room.peers.delete(peerId);
        
        // If this was the source node, assign a new source
        if (room.sourceNode === peerId && room.peers.size > 0) {
            // Pick the first peer as the new source
            const newSourceId = Array.from(room.peers.keys())[0];
            room.sourceNode = newSourceId;
            
            const newSourcePeer = room.peers.get(newSourceId);
            console.log(`Assigning new source ${newSourceId} for room ${roomId}`);
            
            // Notify the new source if it's a local peer
            if (newSourcePeer.ws && !newSourcePeer.remote) {
                newSourcePeer.ws.send(JSON.stringify({
                    type: 'source_assigned',
                    data: { roomId, peerId: newSourceId }
                }));
            } else if (newSourcePeer.forwardedBy) {
                // Forward source assignment to the node that has this peer
                try {
                    const targetNodeHost = this.getNodeHostname(newSourcePeer.forwardedBy);
                    await fetch(`http://${targetNodeHost}:3000/api/room/${roomId}/signal`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            signal: {
                                type: 'source_assigned',
                                data: { roomId, peerId: newSourceId }
                            },
                            forwardedBy: this.nodeId
                        })
                    });
                    console.log(`Forwarded source assignment to node ${newSourcePeer.forwardedBy}`);
                } catch (error) {
                    console.error(`Failed to forward source assignment:`, error);
                }
            }
        }
        
        // Notify other peers about the leaving peer
        await this.signaling.announcePeerLeaving(roomId, peerId);
        
        // If room is empty, remove it
        if (room.peers.size === 0) {
            this.rooms.delete(roomId);
            console.log(`Removed empty room: ${roomId}`);
        }
        
        console.log(`Peer ${peerId} removed from room ${roomId}, remaining peers: ${room.peers.size}`);
    }

    // Handle forwarded signal (for non-coordinator nodes)
    async handleForwardedSignal(roomId, signal) {
        console.log(`Handling forwarded signal for room ${roomId}`);
        
        // Find the target peer in our local peer list
        const { data } = signal;
        const { toPeer } = data;
        
        // Find the local peer
        const targetPeer = Array.from(this.peers.values()).find(peer => 
            peer.id === toPeer && peer.roomId === roomId
        );
        
        if (!targetPeer) {
            throw new Error(`Target peer ${toPeer} not found locally in room ${roomId}`);
        }
        
        if (!targetPeer.ws) {
            throw new Error(`Target peer ${toPeer} has no WebSocket connection`);
        }
        
        // Deliver the signal to the local peer
        try {
            targetPeer.ws.send(JSON.stringify(signal));
            console.log(`✅ Delivered signal to local peer ${toPeer}`);
        } catch (error) {
            console.error(`Failed to deliver signal to peer ${toPeer}:`, error);
            throw error;
        }
    }

    // Start the DHT node
    async start() {
        this.server.listen(this.port, () => {
            console.log(`DHT Node listening on port ${this.port}`);
            console.log(`Node ID: ${this.nodeId}`);
            console.log(`Managing ${this.rooms.size} rooms`);
        });
    }
}

// Initialize and start the DHT node
const nodeId = process.env.NODE_ID || 'default-node';
const port = process.env.NODE_PORT || 3000;

const dhtNode = new DHTNode(nodeId, port);
dhtNode.start().catch(console.error);

export { DHTNode }; 