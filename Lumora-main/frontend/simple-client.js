// Simple Distributed Streaming Client
// Last Updated: 2025-01-XX - COMPLETE WEBRTC REWRITE
// Version: 3.0.0 - Simplified WebRTC Implementation

class SimpleStreamingClient {
    constructor() {
        this.socket = null;
        this.localStream = null;
        this.remoteStream = null;
        this.peerConnection = null; // Single connection for simplicity
        this.currentRoom = null;
        this.peerId = null;
        this.remotePeerId = null;
        this.isSource = false;
        this.isStreaming = false;
        this.debugMode = false;
        this.pendingIceCandidates = []; // Buffer for ICE candidates received before remote description
        this.seenChatMessages = null;
        this.chatChannel = null; // WebRTC data channel for chat
        
        // Simplified WebRTC configuration
        this.rtcConfig = {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                { urls: 'stun:stun2.l.google.com:19302' },
                { urls: 'stun:stun3.l.google.com:19302' },
                { urls: 'stun:stun4.l.google.com:19302' }
            ],
            iceCandidatePoolSize: 10,
            bundlePolicy: 'max-bundle',
            rtcpMuxPolicy: 'require'
        };

        this.init();
    }

    // Initialize the client
    async init() {
        this.log('🚀 Initializing Lumora client...');
        await this.connectToDHT();
        this.setupEventListeners();
    }

    // Connect to DHT network through nginx load balancer
    async connectToDHT() {
        try {
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            let wsUrl;
            
            // Include room parameter if available for better load balancing
            const roomParam = this.currentRoom ? `?room=${encodeURIComponent(this.currentRoom)}` : '';
            
            if (window.location.port === '8090') {
                wsUrl = `${protocol}//localhost/ws${roomParam}`;
            } else {
                wsUrl = `${protocol}//${window.location.host}/ws${roomParam}`;
            }
            
            this.log(`🔗 Connecting to DHT network: ${wsUrl}`);
            this.updateStatus('Connecting to DHT network...', 'connecting');
            this.socket = new WebSocket(wsUrl);
            
            this.socket.onopen = () => {
                this.log('✅ Connected to DHT network');
                this.updateStatus('Connected to DHT network', 'connected');
                this.updateNetworkInfo('connectedNode', 'DHT Load Balancer');
                
                // Request node information for debugging
                this.requestNodeInfo();
            };

            this.socket.onmessage = (event) => {
                const message = JSON.parse(event.data);
                this.handleSignalingMessage(message);
            };

            this.socket.onclose = () => {
                this.log('❌ Disconnected from DHT network');
                this.updateStatus('Disconnected from DHT network', 'error');
                this.updateNetworkInfo('connectedNode', '-');
                this.updateNetworkInfo('actualDHTNode', '-');
                
                setTimeout(() => this.connectToDHT(), 3000);
            };

            this.socket.onerror = (error) => {
                this.log('💥 WebSocket error:', error);
                this.updateStatus('Connection error', 'error');
            };

        } catch (error) {
            this.log('💥 Failed to connect to DHT:', error);
            this.updateStatus('Failed to connect to DHT network', 'error');
        }
    }

    // Request node information for debugging
    requestNodeInfo() {
        this.sendMessage({
            type: 'get_node_info',
            data: {
                timestamp: Date.now()
            }
        });
    }

    // Setup event listeners for UI elements
    setupEventListeners() {
        const roomInput = document.getElementById('roomId');
        roomInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                this.joinRoom();
            }
        });
        
        const chatInput = document.getElementById('chatInput');
        chatInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                this.sendChatMessage();
            }
        });
    }

    // Handle incoming signaling messages
    handleSignalingMessage(message) {
        this.log('📨 Received message:', message);

        switch (message.type) {
            case 'room_joined':
                this.handleRoomJoined(message.data);
                break;
            case 'source_assigned':
                this.handleSourceAssigned(message.data);
                break;
            case 'webrtc_signal':
            case 'webrtc_offer':
            case 'webrtc_answer':
            case 'webrtc_ice':
            case 'webrtc_renegotiation':
            case 'webrtc_renegotiation_answer':
                this.handleWebRTCSignal(message.data);
                break;
            case 'room_broadcast':
                this.handleRoomBroadcast(message.data);
                break;
            case 'create_offer':
                this.createOffer(message.data.targetPeer);
                break;
            case 'chat_message':
                this.handleChatMessage(message.data);
                break;
            case 'chat_ack':
                this.handleChatAck(message.data);
                break;
            case 'node_info':
                this.handleNodeInfo(message.data);
                break;
            case 'error':
                this.log('💥 Server error:', message.message);
                this.updateStatus(`Error: ${message.message}`, 'error');
                break;
            default:
                this.log('❓ Unknown message type:', message.type);
        }
    }

    // Handle successful room join
    handleRoomJoined(data) {
        this.currentRoom = data.roomId;
        this.peerId = data.peerId;
        this.isSource = data.isSource;
        
        this.updateStatus(`✅ Joined room: ${data.roomId}`, 'connected');
        this.updateNetworkInfo('roomAssignment', data.roomId);
        this.updateNetworkInfo('peerId', data.peerId);
        this.updateNetworkInfo('peerCount', data.roomSize || 1);
        this.updateNetworkInfo('connectionType', data.isSource ? 'Source Node' : 'Peer Node');
        this.updateNetworkInfo('responsibleNode', data.responsibleNode || 'Coordinator');

        this.log(`🎯 Successfully joined room ${data.roomId} as ${data.peerId}`);
        this.log(`👑 Role: ${data.isSource ? 'SOURCE' : 'PEER'}`);
        this.log(`👥 Room size: ${data.roomSize || 1} peers`);
        
        if (data.isSource) {
            this.log('🎬 You are the source - auto-starting stream');
            if (!this.isStreaming) {
                this.startStream();
            }
        }
    }

    // Handle source node assignment
    handleSourceAssigned(data) {
        if (data.peerId === this.peerId) {
            this.log('👑 Assigned as source node');
            this.isSource = true;
            this.updateNetworkInfo('connectionType', 'Source Node');
            
            if (!this.isStreaming) {
                this.startStream();
            }
        }
    }

    // Handle WebRTC signaling - COMPLETELY REWRITTEN
    async handleWebRTCSignal(data) {
        const { fromPeer, offer, answer, candidate, renegotiation } = data;
        
        this.log(`🔄 WebRTC signal from ${fromPeer}: ${offer ? 'OFFER' : answer ? 'ANSWER' : 'ICE'}${renegotiation ? ' (RENEGOTIATION)' : ''}`);
        
        // Store remote peer ID
        this.remotePeerId = fromPeer;
        
        // Create peer connection if we don't have one
        if (!this.peerConnection) {
            this.createPeerConnection();
        }
        
        try {
            if (offer) {
                this.log('📥 Processing OFFER');
                await this.handleOffer(offer, renegotiation);
            } else if (answer) {
                this.log('📥 Processing ANSWER');
                await this.handleAnswer(answer);
            } else if (candidate) {
                this.log('📥 Processing ICE candidate');
                await this.handleIceCandidate(candidate);
            }
        } catch (error) {
            this.log('💥 WebRTC signaling error:', error);
        }
    }

    // Handle room broadcasts (peer joined/left)
    handleRoomBroadcast(data) {
        this.log('📢 Room broadcast:', data);
        
        if (data.type === 'peer_joined') {
            this.log(`👋 Peer ${data.peerId} joined the room`);
            const currentCount = parseInt(document.getElementById('peerCount').textContent) || 1;
            this.updateNetworkInfo('peerCount', currentCount + 1);
            this.addPeerToList(data.peerId, data.peerInfo);
            
            // If we are the source, initiate connection
            if (this.isSource && data.peerId !== this.peerId) {
                this.log('🎬 As source, initiating connection to new peer');
                setTimeout(() => this.initiateConnection(data.peerId), 1000);
            }
            
        } else if (data.type === 'peer_left') {
            this.log(`👋 Peer ${data.peerId} left the room`);
            const currentCount = parseInt(document.getElementById('peerCount').textContent) || 1;
            this.updateNetworkInfo('peerCount', Math.max(1, currentCount - 1));
            this.removePeerFromList(data.peerId);
            
            // Close connection if it was with this peer
            if (data.peerId === this.remotePeerId) {
                this.closePeerConnection();
            }
            
        } else if (data.type === 'chat_message') {
            this.log(`💬 Chat message from ${data.fromPeer}: ${data.message}`);
            this.handleChatMessage(data);
        }
    }

    // Create a single peer connection - SIMPLIFIED
    createPeerConnection() {
        this.log('🔗 Creating peer connection');
        
        this.peerConnection = new RTCPeerConnection(this.rtcConfig);
        
        // Handle ICE candidates
        this.peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                this.log('🧊 Sending ICE candidate');
                this.sendSignal({
                    candidate: event.candidate
                });
            }
        };

        // Handle remote stream
        this.peerConnection.ontrack = (event) => {
            this.log('🎥 Received remote stream!');
            this.remoteStream = event.streams[0];
            const remoteVideo = document.getElementById('remoteVideo');
            remoteVideo.srcObject = this.remoteStream;
            
            // Log track details
            const tracks = event.streams[0].getTracks();
            this.log(`📊 Received remote tracks: ${tracks.length}`);
            tracks.forEach(track => {
                this.log(`🎬 Remote track: ${track.kind}, enabled: ${track.enabled}, muted: ${track.muted}, id: ${track.id}`);
            });
            
            this.updateStatus('🎥 Video connected!', 'connected');
        };

        // Handle connection state changes
        this.peerConnection.onconnectionstatechange = () => {
            const state = this.peerConnection.connectionState;
            this.log(`🔄 Connection state: ${state}`);
            
            if (state === 'connected') {
                this.updateStatus('🎥 Peer connected!', 'connected');
                this.log('🎉 WebRTC connection established successfully!');
                
                // Clear connection timeout
                if (this.connectionTimeout) {
                    clearTimeout(this.connectionTimeout);
                    this.connectionTimeout = null;
                }
                
                // Start keep-alive pings
                this.startKeepAlivePings();
                
                // Setup chat channel if we're the source
                if (this.isSource && !this.chatChannel) {
                    this.setupChatDataChannel();
                }
            } else if (state === 'connecting') {
                this.updateStatus('🔄 Connecting to peer...', 'connecting');
            } else if (state === 'failed') {
                this.updateStatus('❌ Connection failed - retrying...', 'error');
                this.log('💥 WebRTC connection failed, attempting restart...');
                
                // Clear connection timeout
                if (this.connectionTimeout) {
                    clearTimeout(this.connectionTimeout);
                    this.connectionTimeout = null;
                }
                
                this.handleConnectionFailure();
            } else if (state === 'disconnected') {
                this.updateStatus('⚠️ Peer disconnected', 'error');
            } else if (state === 'closed') {
                this.updateStatus('🔌 Connection closed', 'error');
                
                // Clear connection timeout
                if (this.connectionTimeout) {
                    clearTimeout(this.connectionTimeout);
                    this.connectionTimeout = null;
                }
                
                // Stop keep-alive pings
                this.stopKeepAlivePings();
            }
        };
        
        // Handle ICE connection state changes
        this.peerConnection.oniceconnectionstatechange = () => {
            const iceState = this.peerConnection.iceConnectionState;
            this.log(`🧊 ICE connection state: ${iceState}`);
            
            if (iceState === 'failed') {
                this.log('🧊 ICE connection failed - this might be a NAT/firewall issue');
                this.handleConnectionFailure();
            } else if (iceState === 'connected' || iceState === 'completed') {
                this.log('🧊 ICE connection successful!');
            }
        };
        
        // Handle ICE gathering state
        this.peerConnection.onicegatheringstatechange = () => {
            const gatheringState = this.peerConnection.iceGatheringState;
            this.log(`🧊 ICE gathering state: ${gatheringState}`);
        };
        
        // Handle incoming data channels
        this.peerConnection.ondatachannel = (event) => {
            this.log('📡 Received data channel:', event.channel.label);
            
            if (event.channel.label === 'chat') {
                this.setupChatDataChannelHandlers(event.channel);
            }
        };
        
        // Add local stream if available
        if (this.localStream) {
            this.log('📤 Adding local stream to peer connection');
            this.localStream.getTracks().forEach(track => {
                this.peerConnection.addTrack(track, this.localStream);
            });
        }
        
        // If we're the source, create the chat data channel
        if (this.isSource) {
            this.setupChatDataChannel();
        }
    }

    // Start keep-alive pings to prevent connection timeout
    startKeepAlivePings() {
        this.log('🏓 Starting WebRTC keep-alive pings');
        
        // Clear any existing ping interval
        this.stopKeepAlivePings();
        
        // Create a data channel for keep-alive pings
        try {
            this.keepAliveChannel = this.peerConnection.createDataChannel('keepalive');
            this.keepAliveChannel.onclose = () => this.log('🏓 Keep-alive channel closed');
            this.keepAliveChannel.onerror = (err) => this.log('🏓 Keep-alive channel error:', err);
            
            // Send a ping every 30 seconds
            this.keepAliveInterval = setInterval(() => {
                if (this.keepAliveChannel && this.keepAliveChannel.readyState === 'open') {
                    try {
                        this.keepAliveChannel.send('ping');
                        this.log('🏓 Sent keep-alive ping');
                    } catch (error) {
                        this.log('🏓 Error sending keep-alive ping:', error);
                    }
                }
            }, 30000);
        } catch (error) {
            this.log('🏓 Error creating keep-alive channel:', error);
        }
    }
    
    // Stop keep-alive pings
    stopKeepAlivePings() {
        if (this.keepAliveInterval) {
            clearInterval(this.keepAliveInterval);
            this.keepAliveInterval = null;
        }
        
        if (this.keepAliveChannel) {
            try {
                this.keepAliveChannel.close();
            } catch (error) {
                // Ignore errors on close
            }
            this.keepAliveChannel = null;
        }
    }

    // Initiate connection (called by source)
    async initiateConnection(targetPeer) {
        this.log(`🎯 Initiating connection to ${targetPeer}`);
        this.remotePeerId = targetPeer;
        
        // Add connection timeout to avoid indefinite waiting
        const connectionTimeout = setTimeout(() => {
            this.log('⏰ Connection timeout - retrying...');
            this.handleConnectionFailure();
        }, 15000); // 15 second timeout
        
        // Close any existing connection first
        if (this.peerConnection) {
            this.log('🔌 Closing existing connection before creating new one');
            this.peerConnection.close();
            this.peerConnection = null;
        }
        
        // Create new peer connection
        this.createPeerConnection();
        
        // Store timeout reference to clear it later
        this.connectionTimeout = connectionTimeout;
        
        // Wait a short time to ensure connection is ready
        await new Promise(resolve => setTimeout(resolve, 500));
        
        try {
            this.log('📤 Creating offer');
            const offer = await this.peerConnection.createOffer({
                offerToReceiveVideo: true,
                offerToReceiveAudio: true,
                iceRestart: true // Force ICE restart for better connectivity
            });
            
            this.log('📤 Setting local description');
            await this.peerConnection.setLocalDescription(offer);
            
            // Send offer immediately without waiting for ICE gathering
            this.log('📤 Sending offer to peer (trickle ICE)');
            this.sendSignal({
                offer: this.peerConnection.localDescription
            });
            
        } catch (error) {
            this.log('💥 Error creating offer:', error);
            clearTimeout(this.connectionTimeout);
            this.handleConnectionFailure();
        }
    }

    // Handle incoming offer
    async handleOffer(offer, isRenegotiation) {
        this.log(`📥 Handling offer${isRenegotiation ? ' (renegotiation)' : ''}`);
        
        if (!this.peerConnection) {
            this.createPeerConnection();
        }
        
        try {
            await this.peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
            this.log('✅ Remote description set from offer');
            
            // Apply any buffered ICE candidates
            await this.applyPendingIceCandidates();
            
            const answer = await this.peerConnection.createAnswer();
            await this.peerConnection.setLocalDescription(answer);
            this.log('✅ Local description set with answer');
            
            this.sendSignal({
                answer: this.peerConnection.localDescription,
                renegotiation: isRenegotiation
            });
            
            this.log('📤 Sent answer');

            // If we're not the source, create the chat data channel as well
            if (!this.isSource) {
                this.setupChatDataChannel();
            }
        } catch (error) {
            this.log('💥 Error handling offer:', error);
        }
    }

    // Handle incoming answer
    async handleAnswer(answer) {
        this.log('📥 Handling answer');
        
        if (!this.peerConnection) {
            this.log('❌ No peer connection available for answer');
            return;
        }
        
        try {
            await this.peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
            this.log('✅ Answer processed successfully');
            
            // Apply any buffered ICE candidates
            await this.applyPendingIceCandidates();
        } catch (error) {
            this.log('💥 Error handling answer:', error);
        }
    }

    // Handle ICE candidate
    async handleIceCandidate(candidate) {
        this.log('🧊 Adding ICE candidate');
        
        if (!this.peerConnection) {
            this.log('❌ No peer connection available for ICE candidate');
            return;
        }
        
        // If remote description is not set yet, buffer the candidate
        if (!this.peerConnection.remoteDescription || !this.peerConnection.currentRemoteDescription) {
            this.log('⏳ Remote description not set yet, buffering ICE candidate');
            this.pendingIceCandidates.push(candidate);
            return;
        }
        
        try {
            await this.peerConnection.addIceCandidate(candidate);
            this.log('✅ ICE candidate added successfully');
        } catch (error) {
            this.log('💥 Error adding ICE candidate:', error);
        }
    }

    // Apply any buffered ICE candidates
    async applyPendingIceCandidates() {
        if (this.pendingIceCandidates.length > 0) {
            this.log(`🧊 Applying ${this.pendingIceCandidates.length} buffered ICE candidates`);
            
            for (const candidate of this.pendingIceCandidates) {
                try {
                    await this.peerConnection.addIceCandidate(candidate);
                    this.log('✅ Buffered ICE candidate added successfully');
                } catch (error) {
                    this.log('💥 Error adding buffered ICE candidate:', error);
                }
            }
            
            this.pendingIceCandidates = [];
        }
    }

    // Send WebRTC signal
    sendSignal(signalData) {
        let messageType = 'webrtc_offer'; // Default type
        
        // Determine correct message type based on signal data
        if (signalData.offer) {
            messageType = signalData.renegotiation ? 'webrtc_renegotiation' : 'webrtc_offer';
        } else if (signalData.answer) {
            messageType = signalData.renegotiation ? 'webrtc_renegotiation_answer' : 'webrtc_answer';
        } else if (signalData.candidate) {
            messageType = 'webrtc_ice';
        }
        
        this.sendMessage({
            type: messageType,
            data: {
                roomId: this.currentRoom,
                fromPeer: this.peerId,
                toPeer: this.remotePeerId,
                ...signalData
            }
        });
    }

    // Handle connection failure
    handleConnectionFailure() {
        this.log('🔧 Handling connection failure...');
        
        // Close existing connection
        if (this.peerConnection) {
            this.peerConnection.close();
            this.peerConnection = null;
        }
        
        // Check network connectivity
        this.checkNetworkConnectivity();
        
        // Retry connection if we're the source
        if (this.isSource && this.remotePeerId) {
            this.log('🔄 Retrying connection as source...');
            
            // Retry sooner (1 second instead of 2)
            setTimeout(() => {
                this.initiateConnection(this.remotePeerId);
            }, 1000);
        }
    }
    
    // Check network connectivity
    checkNetworkConnectivity() {
        // Check if we're online
        if (!navigator.onLine) {
            this.log('🌐 Network appears to be offline');
            this.updateStatus('❌ Network offline - check your connection', 'error');
            return;
        }
        
        // Check WebSocket connection
        if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
            this.log('🌐 WebSocket connection is not open');
            this.updateStatus('❌ Server connection lost - reconnecting...', 'error');
            this.connectToDHT();
            return;
        }
        
        // Send a ping to the server
        this.sendMessage({
            type: 'ping',
            data: { timestamp: Date.now() }
        });
        
        this.log('🌐 Network check: online, WebSocket connected');
    }

    // Close peer connection
    closePeerConnection() {
        if (this.peerConnection) {
            this.log('🔌 Closing peer connection');
            this.peerConnection.close();
            this.peerConnection = null;
            this.remotePeerId = null;
            
            const remoteVideo = document.getElementById('remoteVideo');
            remoteVideo.srcObject = null;
        }
    }

    // Add peer to the peer list display
    addPeerToList(peerId, peerInfo) {
        const peersList = document.getElementById('peersList');
        const noPeersMessage = peersList.querySelector('.no-peers');
        
        if (noPeersMessage) {
            noPeersMessage.remove();
        }
        
        const peerElement = document.createElement('div');
        peerElement.className = 'peer-item';
        peerElement.id = `peer-${peerId}`;
        peerElement.innerHTML = `
            <div class="peer-info">
                <div class="peer-id">${peerId.substring(0, 8)}</div>
                <div class="peer-details">Score: ${peerInfo?.score || 'N/A'} | Limit: ${peerInfo?.limit || 'N/A'}</div>
            </div>
        `;
        
        peersList.appendChild(peerElement);
        this.log(`👥 Added peer ${peerId} to UI list`);
    }

    // Remove peer from the peer list display
    removePeerFromList(peerId) {
        const peerElement = document.getElementById(`peer-${peerId}`);
        if (peerElement) {
            peerElement.remove();
            this.log(`👥 Removed peer ${peerId} from UI list`);
        }
        
        const peersList = document.getElementById('peersList');
        if (peersList.children.length === 0) {
            peersList.innerHTML = '<p class="no-peers">No peers connected</p>';
        }
    }

    // Create room
    async createRoom() {
        const roomId = document.getElementById('roomId').value.trim();
        if (!roomId) {
            alert('Please enter a room ID');
            return;
        }

        this.log(`🏠 Creating room: ${roomId}`);
        this.updateStatus(`Creating room: ${roomId}...`, 'connecting');
        
        this.clearAllPeerConnections();
        
        // Store room for reconnection with room-based routing
        this.currentRoom = roomId;
        
        if (!this.clientId) {
            this.clientId = this.generateClientId();
        }
        
        // Reconnect to DHT with room parameter for better load balancing
        if (this.socket) {
            this.socket.close();
        }
        
        // Wait a moment for the connection to close
        await new Promise(resolve => setTimeout(resolve, 500));
        
        // Reconnect with room parameter
        await this.connectToDHT();
        
        // Wait for connection to establish
        await new Promise(resolve => {
            const checkConnection = () => {
                if (this.socket && this.socket.readyState === WebSocket.OPEN) {
                    resolve();
                } else {
                    setTimeout(checkConnection, 100);
                }
            };
            checkConnection();
        });
        
        this.sendMessage({
            type: 'join_room',
            data: {
                roomId: roomId,
                peerInfo: {
                    id: this.clientId,
                    score: Math.floor(Math.random() * 100),
                    limit: 3,
                    userAgent: navigator.userAgent,
                    createRoom: true
                }
            }
        });
    }

    // Join room
    async joinRoom() {
        const roomId = document.getElementById('roomId').value.trim();
        if (!roomId) {
            alert('Please enter a room ID');
            return;
        }

        this.log(`🚪 Joining room: ${roomId}`);
        this.updateStatus(`Joining room: ${roomId}...`, 'connecting');
        
        this.clearAllPeerConnections();
        
        // Store room for reconnection with room-based routing
        this.currentRoom = roomId;
        
        if (!this.clientId) {
            this.clientId = this.generateClientId();
        }
        
        // Reconnect to DHT with room parameter for better load balancing
        if (this.socket) {
            this.socket.close();
        }
        
        // Wait a moment for the connection to close
        await new Promise(resolve => setTimeout(resolve, 500));
        
        // Reconnect with room parameter
        await this.connectToDHT();
        
        // Wait for connection to establish
        await new Promise(resolve => {
            const checkConnection = () => {
                if (this.socket && this.socket.readyState === WebSocket.OPEN) {
                    resolve();
                } else {
                    setTimeout(checkConnection, 100);
                }
            };
            checkConnection();
        });
        
        this.sendMessage({
            type: 'join_room',
            data: {
                roomId: roomId,
                peerInfo: {
                    id: this.clientId,
                    score: Math.floor(Math.random() * 100),
                    limit: 3,
                    userAgent: navigator.userAgent
                }
            }
        });
    }

    // Generate a unique client ID
    generateClientId() {
        return 'client-' + Math.random().toString(36).substr(2, 9);
    }

    // Clear all peer connections
    clearAllPeerConnections() {
        // Close all existing peer connections
        if (this.peerConnection) {
            this.log('🔌 Closing peer connection');
            this.peerConnection.close();
            this.peerConnection = null;
            this.remotePeerId = null;
            
            const remoteVideo = document.getElementById('remoteVideo');
            remoteVideo.srcObject = null;
        }
        
        // Clear the peer list UI
        const peersList = document.getElementById('peersList');
        peersList.innerHTML = '<p class="no-peers">No peers connected</p>';
    }

    // Start streaming - SIMPLIFIED
    async startStream() {
        try {
            this.log('🎬 Starting local stream...');
            this.updateStatus('🎬 Starting camera...', 'connecting');
            
            const constraints = {
                video: { 
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    frameRate: { ideal: 30 }
                },
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true
                }
            };
            
            this.log('📹 Requesting media with constraints:', constraints);
            const stream = await navigator.mediaDevices.getUserMedia(constraints);

            // Stop any existing stream
            if (this.localStream) {
                this.localStream.getTracks().forEach(track => track.stop());
            }

            this.localStream = stream;
            document.getElementById('localVideo').srcObject = stream;
            this.isStreaming = true;
            
            // Log track details
            const tracks = stream.getTracks();
            this.log('✅ Local stream started successfully');
            this.log(`📊 Stream tracks: ${tracks.length} (${stream.getVideoTracks().length} video, ${stream.getAudioTracks().length} audio)`);
            tracks.forEach(track => {
                this.log(`🎬 Local track: ${track.kind}, enabled: ${track.enabled}, muted: ${track.muted}, id: ${track.id}`);
            });
            
            this.updateStatus('✅ Streaming started', 'connected');

            // Add stream to existing peer connection if available
            if (this.peerConnection) {
                this.addTracksToConnection();
            }

        } catch (error) {
            this.log('💥 Error starting stream:', error);
            this.updateStatus('❌ Failed to start stream', 'error');
            alert('Failed to access camera/microphone. Please check permissions.');
        }
    }

    // Stop streaming
    stopStream() {
        if (this.localStream) {
            this.localStream.getTracks().forEach(track => {
                track.stop();
                this.log(`🛑 Stopped ${track.kind} track`);
            });
            this.localStream = null;
            document.getElementById('localVideo').srcObject = null;
            this.isStreaming = false;
            
            this.log('🛑 Local stream stopped');
            this.updateStatus('🛑 Streaming stopped', 'connected');
        }
    }

    // Create WebRTC offer
    async createOffer(targetPeer) {
        try {
            this.log(`Creating offer for peer ${targetPeer}`);
            
            // Check if we already have a connection with this peer
            if (this.peerConnection && this.remotePeerId === targetPeer) {
                this.log(`Already connected to peer ${targetPeer}, skipping offer`);
                return;
            }
            
            // Create peer connection if we don't have one
            if (!this.peerConnection) {
                this.createPeerConnection();
            }

            this.log('Creating offer...');
            const offer = await this.peerConnection.createOffer();
            
            this.log('Setting local description...');
            await this.peerConnection.setLocalDescription(offer);

            this.log(`Sending offer to peer ${targetPeer}`);
            this.sendSignal({
                offer: offer
            });

        } catch (error) {
            this.log('Error creating offer:', error);
        }
    }

    // Send message to DHT network
    sendMessage(message) {
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify(message));
        } else {
            this.log('💥 Cannot send message: not connected to DHT');
        }
    }

    // Update status display
    updateStatus(message, type = '') {
        const statusElement = document.getElementById('status');
        statusElement.textContent = `Status: ${message}`;
        statusElement.className = `status ${type}`;
    }

    // Update network information
    updateNetworkInfo(field, value) {
        const element = document.getElementById(field);
        if (element) {
            element.textContent = value;
        }
    }

    // Handle chat message
    handleChatMessage(data) {
        this.log(`💬 Received chat message from ${data.fromPeer}: ${data.message}`);
        
        // Check if this is a message we've already seen
        const messageId = data.messageId || `legacy-${data.fromPeer}-${data.timestamp}`;
        if (this.seenChatMessages && this.seenChatMessages.has(messageId)) {
            this.log(`💬 Ignoring duplicate message: ${messageId}`);
            
            // Send acknowledgment anyway
            if (data.fromPeer !== this.peerId) {
                this.sendMessage({
                    type: 'chat_ack',
                    data: {
                        roomId: this.currentRoom,
                        fromPeer: this.peerId,
                        toPeer: data.fromPeer,
                        messageId: messageId
                    }
                });
            }
            return;
        }
        
        // Add to seen messages
        if (!this.seenChatMessages) {
            this.seenChatMessages = new Set();
        }
        this.seenChatMessages.add(messageId);
        
        // Display the message
        this.displayChatMessage({
            fromPeer: data.fromPeer,
            message: data.message,
            timestamp: data.timestamp,
            isOwn: false,
            messageId: messageId
        });
        
        // Send acknowledgment (unless it's our own message)
        if (data.fromPeer !== this.peerId) {
            this.sendMessage({
                type: 'chat_ack',
                data: {
                    roomId: this.currentRoom,
                    fromPeer: this.peerId,
                    toPeer: data.fromPeer,
                    messageId: messageId
                }
            });
        }
    }
    
    // Send chat message
    sendChatMessage() {
        const chatInput = document.getElementById('chatInput');
        const message = chatInput.value.trim();
        
        if (!message || !this.currentRoom) {
            return;
        }
        
        if (message.length > 200) {
            alert('Message too long (max 200 characters)');
            return;
        }
        
        const messageId = `msg-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
        const timestamp = Date.now();
        
        // Create message data object
        const messageData = {
            message: message,
            timestamp: timestamp,
            messageId: messageId
        };
        
        // Try to send via WebRTC data channel first
        let sentViaDataChannel = false;
        if (this.chatChannel && this.chatChannel.readyState === 'open') {
            this.log('💬 Sending chat message via data channel');
            sentViaDataChannel = this.sendChatMessageViaDataChannel(messageData);
        }
        
        // If not sent via data channel, send via WebSocket
        if (!sentViaDataChannel) {
            this.log('💬 Sending chat message via WebSocket (fallback)');
            this.sendMessage({
                type: 'chat_message',
                data: {
                    roomId: this.currentRoom,
                    fromPeer: this.peerId,
                    message: message,
                    timestamp: timestamp,
                    messageId: messageId
                }
            });
            
            // Broadcast to all peers in the room
            this.sendMessage({
                type: 'room_broadcast',
                data: {
                    roomId: this.currentRoom,
                    fromPeer: this.peerId,
                    type: 'chat_message',
                    message: message,
                    timestamp: timestamp,
                    messageId: messageId
                }
            });
        }
        
        // Display message locally immediately
        this.displayChatMessage({
            fromPeer: this.peerId,
            message: message,
            timestamp: timestamp,
            isOwn: true,
            messageId: messageId
        });
        
        // Store message for retry if needed
        this.lastChatMessage = {
            message: message,
            timestamp: timestamp,
            messageId: messageId,
            attempts: 1
        };
        
        // Set retry timer
        this.clearChatRetryTimer();
        this.chatRetryTimer = setTimeout(() => {
            this.retryChatMessage();
        }, 3000);
        
        chatInput.value = '';
        this.log(`💬 Sent chat message: ${message} (ID: ${messageId})`);
    }
    
    // Clear chat retry timer
    clearChatRetryTimer() {
        if (this.chatRetryTimer) {
            clearTimeout(this.chatRetryTimer);
            this.chatRetryTimer = null;
        }
    }
    
    // Retry sending the last chat message
    retryChatMessage() {
        if (!this.lastChatMessage || this.lastChatMessage.attempts >= 3) {
            // Give up after 3 attempts
            this.log(`💬 Gave up retrying message after ${this.lastChatMessage?.attempts || 0} attempts`);
            this.lastChatMessage = null;
            return;
        }
        
        this.log(`💬 Retrying chat message (attempt ${this.lastChatMessage.attempts + 1}): ${this.lastChatMessage.message}`);
        
        this.lastChatMessage.attempts++;
        
        // Try to send via WebRTC data channel first
        let sentViaDataChannel = false;
        if (this.chatChannel && this.chatChannel.readyState === 'open') {
            sentViaDataChannel = this.sendChatMessageViaDataChannel({
                message: this.lastChatMessage.message,
                timestamp: this.lastChatMessage.timestamp,
                messageId: this.lastChatMessage.messageId
            });
        }
        
        // If not sent via data channel, send via WebSocket
        if (!sentViaDataChannel) {
            this.sendMessage({
                type: 'chat_message',
                data: {
                    roomId: this.currentRoom,
                    fromPeer: this.peerId,
                    message: this.lastChatMessage.message,
                    timestamp: this.lastChatMessage.timestamp,
                    messageId: this.lastChatMessage.messageId,
                    isRetry: true
                }
            });
            
            // Broadcast to all peers in the room
            this.sendMessage({
                type: 'room_broadcast',
                data: {
                    roomId: this.currentRoom,
                    fromPeer: this.peerId,
                    type: 'chat_message',
                    message: this.lastChatMessage.message,
                    timestamp: this.lastChatMessage.timestamp,
                    messageId: this.lastChatMessage.messageId,
                    isRetry: true
                }
            });
        }
        
        // Set another retry timer
        this.chatRetryTimer = setTimeout(() => {
            this.retryChatMessage();
        }, 3000);
    }
    
    // Handle chat message acknowledgment
    handleChatAck(data) {
        if (data.messageId && this.lastChatMessage && data.messageId === this.lastChatMessage.messageId) {
            this.log(`💬 Received acknowledgment for message: ${data.messageId}`);
            this.clearChatRetryTimer();
            this.lastChatMessage = null;
        }
    }

    // Display chat message in UI
    displayChatMessage(data) {
        const chatMessages = document.getElementById('chatMessages');
        const messageElement = document.createElement('div');
        messageElement.className = 'chat-message';
        
        const timestamp = new Date(data.timestamp).toLocaleTimeString();
        const senderName = data.isOwn ? 'You' : data.fromPeer.substring(0, 8);
        
        messageElement.innerHTML = `
            <span class="timestamp">${timestamp}</span>
            <span class="sender">${senderName}:</span>
            <span class="text">${this.escapeHtml(data.message)}</span>
        `;
        
        chatMessages.appendChild(messageElement);
        chatMessages.scrollTop = chatMessages.scrollHeight;
    }
    
    // Escape HTML to prevent XSS
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // Logging function
    log(...args) {
        const timestamp = new Date().toLocaleTimeString();
        const message = `[${timestamp}] ${args.join(' ')}`;
        console.log(message);
        
        if (this.debugMode) {
            const debugLog = document.getElementById('debugLog');
            if (debugLog) {
                debugLog.textContent += message + '\n';
                debugLog.scrollTop = debugLog.scrollHeight;
            }
        }
    }

    // Setup chat data channel (for both source and peer)
    setupChatDataChannel() {
        try {
            this.log('📡 Creating chat data channel');
            
            // Use consistent channel configuration for both peers
            const channelOptions = {
                ordered: true,
                negotiated: true,  // Pre-negotiated channel ID
                id: 0              // Use channel ID 0 for chat
            };
            
            // Create the channel if it doesn't exist
            if (!this.chatChannel) {
                this.chatChannel = this.peerConnection.createDataChannel('chat', channelOptions);
                this.log('📡 Chat data channel created with ID: ' + this.chatChannel.id);
                this.setupChatDataChannelHandlers(this.chatChannel);
            }
        } catch (error) {
            this.log('💥 Error creating chat data channel:', error);
        }
    }
    
    // Setup handlers for chat data channel
    setupChatDataChannelHandlers(channel) {
        this.chatChannel = channel;
        
        this.chatChannel.onopen = () => {
            this.log('📡 Chat data channel is open');
            this.updateStatus('💬 Chat connected!', 'connected');
            
            // Send any pending messages
            if (this.pendingChatMessages && this.pendingChatMessages.length > 0) {
                this.log(`📡 Sending ${this.pendingChatMessages.length} pending chat messages`);
                
                for (const message of this.pendingChatMessages) {
                    this.sendChatMessageViaDataChannel(message);
                }
                
                this.pendingChatMessages = [];
            }
        };
        
        this.chatChannel.onclose = () => {
            this.log('📡 Chat data channel closed');
            this.chatChannel = null;
        };
        
        this.chatChannel.onerror = (error) => {
            this.log('💥 Chat data channel error:', error);
        };
        
        this.chatChannel.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                this.log('📡 Received message on chat data channel:', data);
                
                if (data.type === 'chat') {
                    // Display the chat message
                    this.displayChatMessage({
                        fromPeer: data.fromPeer,
                        message: data.message,
                        timestamp: data.timestamp,
                        isOwn: false,
                        messageId: data.messageId
                    });
                    
                    // Send acknowledgment
                    this.sendChatAckViaDataChannel(data.messageId);
                } else if (data.type === 'ack') {
                    // Handle acknowledgment
                    if (data.messageId && this.lastChatMessage && data.messageId === this.lastChatMessage.messageId) {
                        this.log(`💬 Received acknowledgment for message: ${data.messageId}`);
                        this.clearChatRetryTimer();
                        this.lastChatMessage = null;
                    }
                }
            } catch (error) {
                this.log('💥 Error processing chat message:', error);
            }
        };
    }
    
    // Send chat message via data channel
    sendChatMessageViaDataChannel(messageData) {
        if (!this.chatChannel || this.chatChannel.readyState !== 'open') {
            this.log('📡 Chat channel not available, queueing message');
            
            // Queue message if channel isn't open
            if (!this.pendingChatMessages) {
                this.pendingChatMessages = [];
            }
            this.pendingChatMessages.push(messageData);
            return false;
        }
        
        try {
            const message = JSON.stringify({
                type: 'chat',
                fromPeer: this.peerId,
                message: messageData.message,
                timestamp: messageData.timestamp,
                messageId: messageData.messageId
            });
            
            this.chatChannel.send(message);
            this.log('📡 Sent chat message via data channel:', messageData.message);
            return true;
        } catch (error) {
            this.log('💥 Error sending chat message via data channel:', error);
            return false;
        }
    }
    
    // Send chat acknowledgment via data channel
    sendChatAckViaDataChannel(messageId) {
        if (!this.chatChannel || this.chatChannel.readyState !== 'open') {
            this.log('📡 Chat channel not available for acknowledgment');
            return false;
        }
        
        try {
            const ack = JSON.stringify({
                type: 'ack',
                fromPeer: this.peerId,
                messageId: messageId,
                timestamp: Date.now()
            });
            
            this.chatChannel.send(ack);
            this.log('📡 Sent chat acknowledgment via data channel:', messageId);
            return true;
        } catch (error) {
            this.log('💥 Error sending chat acknowledgment via data channel:', error);
            return false;
        }
    }

    // Add tracks to peer connection and renegotiate if needed
    addTracksToConnection() {
        if (!this.peerConnection || !this.localStream) {
            return;
        }
        
        this.log('📤 Adding stream to existing peer connection');
        
        // Remove any existing senders to avoid duplicates
        const senders = this.peerConnection.getSenders();
        if (senders.length > 0) {
            this.log(`📤 Removing ${senders.length} existing track senders`);
            senders.forEach(sender => {
                this.peerConnection.removeTrack(sender);
            });
        }
        
        // Add the tracks
        const addedTracks = [];
        this.localStream.getTracks().forEach(track => {
            const sender = this.peerConnection.addTrack(track, this.localStream);
            this.log(`📤 Added local ${track.kind} track to peer connection`);
            addedTracks.push(track.kind);
        });
        
        // If we're not the source and we added tracks, initiate renegotiation
        if (!this.isSource && addedTracks.length > 0) {
            this.log('📤 Peer added tracks - initiating renegotiation');
            this.initiateRenegotiation();
        }
    }
    
    // Initiate renegotiation after adding tracks (for peer)
    async initiateRenegotiation() {
        if (!this.peerConnection) {
            return;
        }
        
        try {
            this.log('📤 Creating offer for renegotiation');
            const offer = await this.peerConnection.createOffer({
                offerToReceiveVideo: true,
                offerToReceiveAudio: true,
                iceRestart: true
            });
            
            this.log('📤 Setting local description for renegotiation');
            await this.peerConnection.setLocalDescription(offer);
            
            // Send the renegotiation offer to the source - use standard webrtc_offer type
            this.sendMessage({
                type: 'webrtc_offer',
                data: {
                    roomId: this.currentRoom,
                    fromPeer: this.peerId,
                    toPeer: this.remotePeerId,
                    offer: this.peerConnection.localDescription,
                    renegotiation: true
                }
            });
            
            this.log('📤 Sent renegotiation offer');
        } catch (error) {
            this.log('💥 Error during renegotiation:', error);
        }
    }

    // Handle node information for debugging
    handleNodeInfo(data) {
        this.log(`🏠 Connected to DHT Node: ${data.nodeId} (Coordinator: ${data.isCoordinator})`);
        this.updateNetworkInfo('actualDHTNode', `${data.nodeId}${data.isCoordinator ? ' (Coordinator)' : ''}`);
        
        // Update network information display with color coding
        const nodeElement = document.getElementById('actualDHTNode');
        if (nodeElement) {
            nodeElement.style.color = data.isCoordinator ? '#28a745' : '#17a2b8';
            nodeElement.style.fontWeight = 'bold';
        }
    }
}

// Global functions for HTML onclick handlers
let client;

function createRoom() {
    client.createRoom();
}

function joinRoom() {
    client.joinRoom();
}

function startStream() {
    client.startStream();
}

function stopStream() {
    client.stopStream();
}

function sendChatMessage() {
    client.sendChatMessage();
}

function toggleDebug() {
    client.debugMode = !client.debugMode;
    const debugInfo = document.getElementById('debugInfo');
    debugInfo.classList.toggle('hidden');
    
    if (client.debugMode) {
        document.getElementById('debugLog').textContent = 'Debug mode enabled\n';
    }
}

// Initialize client when page loads
document.addEventListener('DOMContentLoaded', () => {
    client = new SimpleStreamingClient();
}); 