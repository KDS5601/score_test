'use strict';

// One authorized viewer and one station per call. Keep the local camera running on hangup.
function videoLink(socket, config, onStream, onClose, onFrame) {
  let peer, call, timeout, interval, capture;
  const sender = !!RH.station;
  function close(inform = true, error = '') {
    if (!call) return;
    clearTimeout(timeout);
    clearInterval(interval);
    if (capture) capture.srcObject = null;
    capture = null;
    peer?.close();
    peer = null;
    call = null;
    if (inform && socket.connected) socket.emit('video:end');
    onClose(error);
  }
  function begin(id, relay) {
    close(false);
    call = id;
    timeout = setTimeout(
      () =>
        close(
          true,
          config().relay === false
            ? '이 네트워크에서 과녁 카메라에 직접 연결할 수 없습니다.'
            : '영상 연결이 지연됩니다. 저속 중계를 사용해 보세요.'
        ),
      15000
    );
    if (relay) return;
    const pc = (peer = new RTCPeerConnection({ iceServers: config().iceServers }));
    pc.onicecandidate = (e) => {
      if (pc === peer && e.candidate) socket.emit('video:signal', id, { candidate: e.candidate.toJSON() });
    };
    pc.ontrack = (e) => {
      if (!sender && pc === peer) onStream(e.streams[0]);
    };
    pc.onconnectionstatechange = () => {
      if (pc !== peer) return;
      if (pc.connectionState === 'connected') clearTimeout(timeout);
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState))
        close(true, '카메라 연결이 끊겼습니다.');
    };
    return pc;
  }
  async function describe(pc) {
    await pc.setLocalDescription();
    if (pc === peer) socket.emit('video:signal', call, { description: pc.localDescription.toJSON() });
  }
  // Opt-in fallback for networks that cannot negotiate WebRTC. Never capture audio.
  async function relayFrames(stream, id) {
    const video = (capture = document.createElement('video'));
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    if (call !== id || capture !== video) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    clearTimeout(timeout);
    interval = setInterval(() => {
      if (!stream.active || !socket.connected) return close();
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        async (blob) => {
          if (!blob || blob.size > 120000) return;
          const bytes = await blob.arrayBuffer();
          if (call === id && capture === video) socket.volatile.emit('video:frame', id, bytes);
        },
        'image/jpeg',
        0.58
      );
    }, 1000);
  }
  if (sender)
    socket.on('video:start', async (id, relay) => {
      try {
        const stream = document.querySelector('#video').srcObject;
        if (!stream?.active || !config().settings.camera) return socket.emit('video:end');
        const pc = begin(id, relay);
        onStream(stream, relay);
        if (relay) return await relayFrames(stream, id);
        pc.addTrack(stream.getVideoTracks()[0], stream);
        await describe(pc);
      } catch {
        if (call === id) close();
      }
    });
  else
    socket.on('video:frame', (id, bytes) => {
      if (id !== call || peer) return;
      clearTimeout(timeout);
      timeout = setTimeout(() => close(true, '중계가 중단되었습니다.'), 10000);
      onFrame(bytes);
    });
  socket.on('video:signal', async (id, signal) => {
    const pc = peer;
    if (!pc || id !== call) return;
    try {
      if (signal.candidate) await pc.addIceCandidate(signal.candidate);
      else if (signal.description?.type === (sender ? 'answer' : 'offer')) {
        await pc.setRemoteDescription(signal.description);
        if (!sender && pc === peer) await describe(pc);
      }
    } catch {
      if (pc === peer) close(true, '영상 연결에 실패했습니다.');
    }
  });
  socket.on('video:end', () => close(false, '카메라 공유가 종료되었습니다.'));
  socket.on('disconnect', () => close(false));
  window.addEventListener('pagehide', () => close());
  if (!sender)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) close();
    });
  return {
    close,
    async start(number, relay = false) {
      if (sender || !socket.connected || (!relay && !window.RTCPeerConnection))
        throw new Error('카메라 연결을 사용할 수 없습니다.');
      try {
        begin(socket.id, relay);
        const answer = await socket.timeout(5000).emitWithAck('video:start', number, relay);
        if (answer.error) throw new Error(answer.error);
      } catch (error) {
        close();
        throw error;
      }
    },
  };
}
