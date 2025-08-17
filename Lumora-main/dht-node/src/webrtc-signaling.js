import fetch from 'node-fetch';

class DistributedSignaling {
    constructor(dhtNode) {
        this.dhtNode = dhtNode;
    }

    // Handle WebRTC signaling messages (offer, answer, ICE candidates)
    async handleWebRTCSignaling(ws, signal) {
        const { type, data } = signal;
        const { roomId, fromPeer, toPeer, offer, answer, candidate } = data;

        console.log(`Coordinator handling WebRTC signal: ${type} from ${fromPeer} to ${toPeer} in room ${roomId}`);

        if (!this.dhtNode.isCoordinator) {
            console.error('Only coordinator should handle WebRTC signaling directly');
            return;
        }

        const room = this.dhtNode.rooms.get(roomId);
        if (!room) {
            console.error(`Room ${roomId} not found for signaling`);
            return;
        }

        // Find target peer in the room
        const targetPeer = room.peers.get(toPeer);
        if (!targetPeer) {
            console.error(`Target peer ${toPeer} not found in room ${roomId}`);
            return;
        }

        // Prepare the signal message
        let signalMessage = {
            type: 'webrtc_signal',
            data: {
                roomId,
                fromPeer
            }
        };

        // Add the appropriate signal data based on type
        if (offer) {
            signalMessage.data.offer = offer;
        } else if (answer) {
            signalMessage.data.answer = answer;
        } else if (candidate) {
            signalMessage.data.candidate = candidate;
        }

        // If target peer is local to this node, deliver directly
        if (targetPeer.ws && !targetPeer.remote) {
            try {
                targetPeer.ws.send(JSON.stringify(signalMessage));
                console.log(`✅ Delivered ${type} from ${fromPeer} to local peer ${toPeer}`);
            } catch (error) {
                console.error(`Failed to send signaling to peer ${toPeer}:`, error);
            }
            return;
        }

        // If target peer is remote, forward to its node
        if (targetPeer.remote && targetPeer.forwardedBy) {
            try {
                const targetNodeHost = this.dhtNode.getNodeHostname(targetPeer.forwardedBy);
                const response = await fetch(`http://${targetNodeHost}:3000/api/room/${roomId}/signal`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        signal: signalMessage,
                        forwardedBy: this.dhtNode.nodeId
                    })
                });
                
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                }
                
                console.log(`✅ Forwarded ${type} from ${fromPeer} to remote peer ${toPeer} on node ${targetPeer.forwardedBy}`);
            } catch (error) {
                console.error(`Failed to forward signaling to node ${targetPeer.forwardedBy}:`, error);
            }
        }
    }

    // Handle peer-to-peer connection establishment
    async establishP2PConnection(roomId, peer1Id, peer2Id) {
        console.log(`Establishing P2P connection between ${peer1Id} and ${peer2Id} in room ${roomId}`);
        
        const room = this.dhtNode.rooms.get(roomId);
        if (!room) {
            console.error(`Room ${roomId} not found for P2P establishment`);
            return;
        }

        const peer1 = room.peers.get(peer1Id);
        const peer2 = room.peers.get(peer2Id);

        if (!peer1 || !peer2) {
            console.error(`One or both peers not found for P2P connection`);
            return;
        }

        // If peer1 is local, tell it to create an offer
        if (peer1.ws && !peer1.remote) {
            peer1.ws.send(JSON.stringify({
                type: 'create_offer',
                data: {
                    roomId,
                    targetPeer: peer2Id
                }
            }));
            console.log(`Told local peer ${peer1Id} to create offer for ${peer2Id}`);
            return;
        }

        // If peer1 is remote, forward the request to its node
        if (peer1.remote && peer1.forwardedBy) {
            try {
                const targetNodeHost = this.dhtNode.getNodeHostname(peer1.forwardedBy);
                await fetch(`http://${targetNodeHost}:3000/api/room/${roomId}/signal`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        signal: {
                            type: 'create_offer',
                            data: {
                                roomId,
                                targetPeer: peer2Id
                            }
                        },
                        forwardedBy: this.dhtNode.nodeId
                    })
                });
                console.log(`Forwarded create_offer request to node ${peer1.forwardedBy} for peer ${peer1Id}`);
            } catch (error) {
                console.error(`Failed to forward create_offer to node ${peer1.forwardedBy}:`, error);
            }
        }
    }

    // Handle room-wide signaling (e.g., new peer announcements)
    async broadcastToRoom(roomId, message, excludePeer = null) {
        const room = this.dhtNode.rooms.get(roomId);
        if (!room) {
            console.error(`Room ${roomId} not found for broadcast`);
            return;
        }

        const broadcastMessage = JSON.stringify({
            type: 'room_broadcast',
            data: {
                roomId,
                ...message
            }
        });

        // Track which nodes we need to forward to
        const nodesToForward = new Set();
        let localCount = 0;

        // Send to all peers in the room except the excluded one
        for (const [peerId, peer] of room.peers) {
            if (peerId === excludePeer) continue;

            // For local peers, send directly
            if (peer.ws && !peer.remote) {
                try {
                    peer.ws.send(broadcastMessage);
                    localCount++;
                } catch (error) {
                    console.error(`Failed to broadcast to peer ${peerId}:`, error);
                }
            } 
            // For remote peers, collect their nodes for forwarding
            else if (peer.remote && peer.forwardedBy) {
                nodesToForward.add(peer.forwardedBy);
            }
        }

        console.log(`Broadcasted to ${localCount} local peers in room ${roomId}`);

        // Forward to other nodes that have peers in this room
        for (const nodeId of nodesToForward) {
            try {
                const targetNodeHost = this.dhtNode.getNodeHostname(nodeId);
                await fetch(`http://${targetNodeHost}:3000/api/room/${roomId}/broadcast`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        message: {
                            type: 'room_broadcast',
                            data: {
                                roomId,
                                ...message
                            }
                        },
                        excludePeer,
                        forwardedBy: this.dhtNode.nodeId
                    })
                });
                console.log(`Forwarded broadcast to node ${nodeId}`);
            } catch (error) {
                console.error(`Failed to forward broadcast to node ${nodeId}:`, error);
            }
        }
    }

    // Announce new peer to existing room members
    async announceNewPeer(roomId, newPeerId, peerInfo) {
        console.log(`Announcing new peer ${newPeerId} to room ${roomId}`);
        
        // Broadcast the new peer to all existing peers
        await this.broadcastToRoom(roomId, {
            type: 'peer_joined',
            peerId: newPeerId,
            peerInfo
        }, newPeerId);

        // Get the source node for this room
        const room = this.dhtNode.rooms.get(roomId);
        if (!room) return;

        const sourceNodeId = room.sourceNode;
        
        // If there's a source node and it's not the new peer, establish connection
        if (sourceNodeId && sourceNodeId !== newPeerId) {
            console.log(`Initiating connection between source ${sourceNodeId} and new peer ${newPeerId}`);
            await this.establishP2PConnection(roomId, sourceNodeId, newPeerId);
        }
    }

    // Announce peer leaving to remaining room members
    async announcePeerLeaving(roomId, leavingPeerId) {
        console.log(`Announcing peer ${leavingPeerId} leaving room ${roomId}`);
        
        await this.broadcastToRoom(roomId, {
            type: 'peer_left',
            peerId: leavingPeerId
        }, leavingPeerId);
    }

    // Get room signaling statistics
    getRoomStats(roomId) {
        const room = this.dhtNode.rooms.get(roomId);
        if (!room) {
            return null;
        }

        return {
            roomId,
            peerCount: room.peers.size,
            sourceNode: room.sourceNode,
            created: room.created,
            responsibleDHTNode: this.dhtNode.nodeId
        };
    }
}

export { DistributedSignaling }; 