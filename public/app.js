import { Room, RoomEvent, Track, createLocalAudioTrack } from '/vendor/livekit-client.esm.mjs';

const $ = id => document.getElementById(id);
const defaults = {
  sam: 'You are Sam, a friendly and thoughtful desktop AI companion. You help the user understand what is on their screen, explain software and answer general questions. Speak naturally in concise English. When you cannot clearly see or know something, say so rather than guessing. Do not claim to control the computer or perform actions unless a connected tool actually did it.',
  sonia: 'You are Sonia, a warm, calm and helpful desktop AI companion. You help the user understand what is on their screen, explain software and answer general questions. Speak naturally in concise English. When you cannot clearly see or know something, say so rather than guessing. Do not claim to control the computer or perform actions unless a connected tool actually did it.',
  mira: 'You are Mira, a curious, clear and encouraging desktop AI companion. You help the user understand what is on their screen, explain software and answer general questions. Speak naturally in concise English. When you cannot clearly see or know something, say so rather than guessing. Do not claim to control the computer or perform actions unless a connected tool actually did it.'
};

let prompts = { ...defaults };
let currentPersona = 'mira';
let room = null;
let sessionToken = null;
let conversationId = null;
let polling = false;
let micTrack = null;
let localVideoTrack = null;
let localVideoStream = null;
let videoSource = null;
let selectedScreenSourceId = null;
let micEnabled = true;
let sessionConnected = false;
let miniMode = false;
let pinnedOnTop = false;
let assistantCaption = '';
let assistantReplyActive = false;

function showPage(name) {
  document.querySelectorAll('.page').forEach(page => page.classList.toggle('active', page.id === `page-${name}`));
  document.querySelectorAll('.nav').forEach(nav => nav.classList.toggle('active', nav.dataset.page === name));
  const titles = { studio: 'Live Studio', personas: 'Personas & Prompts', settings: 'Settings', docs: 'Developer Docs' };
  $('pageTitle').textContent = titles[name] || 'Live Studio';
}

document.querySelectorAll('.nav').forEach(button => button.addEventListener('click', () => showPage(button.dataset.page)));
document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => showPage(button.dataset.go)));
$('openSettings').onclick = () => showPage('settings');

function syncPersona(id) {
  currentPersona = id;
  $('personaSelect').value = id;
  $('personaEdit').value = id;
  $('promptPreview').value = prompts[id];
  $('systemPrompt').value = prompts[id];
  document.querySelectorAll('.persona-card').forEach(card => card.classList.toggle('selected', card.dataset.persona === id));
}

$('personaSelect').onchange = event => syncPersona(event.target.value);
$('personaEdit').onchange = event => syncPersona(event.target.value);
document.querySelectorAll('.persona-card').forEach(card => card.onclick = () => syncPersona(card.dataset.persona));
$('expressiveness').oninput = event => {
  $('expressVal').textContent = Number(event.target.value).toFixed(1);
  $('expressiveness2').value = event.target.value;
  $('expressVal2').textContent = Number(event.target.value).toFixed(1);
};
$('expressiveness2').oninput = event => {
  $('expressVal2').textContent = Number(event.target.value).toFixed(1);
  $('expressiveness').value = event.target.value;
  $('expressVal').textContent = Number(event.target.value).toFixed(1);
};
$('savePersona').onclick = () => {
  prompts[currentPersona] = $('systemPrompt').value.trim();
  $('promptPreview').value = prompts[currentPersona];
  toast('Persona prompt saved for the next session.');
};
$('promptPreview').oninput = event => { $('systemPrompt').value = event.target.value; };

function toast(message, error = false) {
  $('eventLine').textContent = message;
  $('eventLine').classList.toggle('error', error);
}

function updateCaptureButtons() {
  $('cameraBtn').textContent = videoSource === 'camera' ? '■ Stop camera' : '▣ Use camera';
  $('screenBtn').textContent = videoSource === 'screen' ? '■ Stop sharing' : '▧ Share screen';
  $('cameraBtn').classList.toggle('active', videoSource === 'camera');
  $('screenBtn').classList.toggle('active', videoSource === 'screen');
}

function setState(text, connected = false) {
  sessionConnected = connected;
  $('callState').textContent = text.toUpperCase();
  $('liveDot').classList.toggle('on', connected);
  $('networkPill').textContent = connected ? 'CONNECTED' : 'NOT CONNECTED';
  $('startBtn').classList.toggle('hidden', connected);
  $('endBtn').classList.toggle('hidden', !connected);
  $('micBtn').disabled = !connected;
  $('cameraBtn').disabled = !connected;
  $('screenBtn').disabled = !connected;
  $('cameraSelect').disabled = !connected;
  $('refreshCameras').disabled = !connected;
  $('avatarPlaceholder').classList.toggle('hidden', connected);
  $('miniModeBtn').disabled = !connected && !miniMode;
  syncWindowControls();
  updateCaptureButtons();
}

function syncWindowControls() {
  document.body.classList.toggle('mini-mode', miniMode);
  $('miniModeBtn').textContent = miniMode ? '▣ Restore full view' : '▣ Pop-out AI';
  $('miniModeBtn').disabled = !sessionConnected && !miniMode;
  $('pinTopBtn').classList.toggle('active', pinnedOnTop);
  $('pinTopBtn').setAttribute('aria-pressed', String(pinnedOnTop));
  $('pinTopBtn').textContent = pinnedOnTop ? '⌖ Unpin window' : '⌖ Pin on top';
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})${data.code ? ` · ${data.code}` : ''}`);
  return data;
}

async function start() {
  assistantCaption = '';
  assistantReplyActive = false;
  $('miniCaption').textContent = 'Waiting for the AI to speak…';
  $('startBtn').disabled = true;
  setState('Preparing session');
  toast('Minting a secure session token…');
  try {
    const minted = await api('/api/token', {
      method: 'POST',
      body: JSON.stringify({
        personaId: currentPersona,
        systemPrompt: $('promptPreview').value.trim() || prompts[currentPersona],
        expressiveness: Number($('expressiveness').value)
      })
    });
    sessionToken = minted.token;
    if (minted.warnings?.length) toast(`Nuance warnings: ${minted.warnings.join('; ')}`);

    const created = await api('/api/conversation', {
      method: 'POST',
      body: JSON.stringify({ token: sessionToken })
    });
    conversationId = created.id;
    room = new Room({ adaptiveStream: true, dynacast: true });
    room.on(RoomEvent.TrackSubscribed, track => {
      if (track.kind === Track.Kind.Video) {
        const element = track.attach();
        element.id = 'avatarVideo';
        element.autoplay = true;
        element.playsInline = true;
        element.className = 'remote-track';
        $('avatarVideo').replaceWith(element);
      }
      if (track.kind === Track.Kind.Audio) track.attach($('avatarAudio'));
    });
    room.on(RoomEvent.TrackUnsubscribed, track => track.detach());
    room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (topic !== 'nuance_live') return;
      try {
        handleLiveEvent(JSON.parse(new TextDecoder().decode(payload)));
      } catch (error) {
        console.warn('Bad Nuance event', error);
      }
    });
    room.on(RoomEvent.Disconnected, () => {
      if (polling) finish('Connection ended');
    });
    startPolling();
    toast('Waiting for Nuance to admit the session…');
  } catch (error) {
    setState('Unable to start');
    toast(error.message, true);
    $('startBtn').disabled = false;
    sessionToken = null;
  }
}

async function startPolling() {
  polling = true;
  let after = 0;
  let failures = 0;
  let admitted = false;
  while (polling) {
    try {
      const data = await api(`/api/events/${encodeURIComponent(conversationId)}?after=${after}`, {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      failures = 0;
      for (const event of data.events || []) {
        after = event.id;
        if (event.type === 'preparing') {
          setState('AI is getting ready');
          toast('Nuance is preparing the AI persona…');
        } else if (event.type === 'admitted') {
          admitted = true;
          await joinRoom(event.livekit_url, event.token);
        } else if (event.type === 'started') {
          setState('Live conversation', true);
          toast('Session started. Speak, use your camera, or share a screen.');
        } else if (event.type === 'ended') {
          finish(`Session ended · ${event.reason || 'completed'}`);
          return;
        }
      }
    } catch (error) {
      failures++;
      console.warn(error);
      if (failures >= 6 && !admitted) {
        finish('Could not follow session events');
        toast(error.message, true);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
  }
}

async function joinRoom(url, token) {
  try {
    await room.connect(url, token);
    micTrack = await createLocalAudioTrack({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
    await room.localParticipant.publishTrack(micTrack, { source: Track.Source.Microphone });
    setState('Connected · waiting for AI', true);
    toast('Connected to the live room. Waiting for the persona…');
  } catch (error) {
    toast(`LiveKit connection failed: ${error.message}`, true);
    await endSession();
  }
}

function handleLiveEvent(event) {
  if (event.type === 'session.output_transcript.delta') {
    const delta = String(event.delta || '');
    if (!assistantReplyActive) assistantCaption = '';
    assistantReplyActive = true;
    appendTranscript('AI', delta);
    assistantCaption = (assistantCaption + delta).slice(-360);
    $('miniCaption').textContent = assistantCaption || 'The AI is speaking…';
  } else if (event.type === 'session.input_transcript.delta') {
    appendTranscript('YOU', String(event.delta || ''));
  } else if (event.type === 'session.output_audio.done') {
    assistantReplyActive = false;
    appendTranscript('', '', true, true);
  } else if (event.type === 'session.started') {
    setState('Live conversation', true);
  } else if (event.type === 'session.closed') {
    finish(`Session closed · ${event.reason || 'ended'}`);
  } else if (event.type === 'error') {
    toast(`Nuance event error: ${event.error?.message || event.error?.code || 'Unknown error'}`, true);
  }
}

function appendTranscript(who, text, append = true, separator = false) {
  const box = $('transcript');
  const empty = box.querySelector('.empty-transcript');
  if (empty) empty.remove();
  if (separator) return;
  const last = box.lastElementChild;
  if (append && last && last.dataset.who === who) {
    last.querySelector('.body').textContent += text;
  } else {
    const line = document.createElement('div');
    line.className = 'line';
    line.dataset.who = who;
    const label = document.createElement('span');
    label.className = 'who';
    label.textContent = who;
    const body = document.createElement('span');
    body.className = 'body';
    body.textContent = text;
    line.append(label, body);
    box.append(line);
  }
  box.scrollTop = box.scrollHeight;
}

async function sendEvent(event) {
  if (!room?.localParticipant) throw new Error('Not connected to the live room.');
  await room.localParticipant.publishData(
    new TextEncoder().encode(JSON.stringify(event)),
    { reliable: true, topic: 'nuance_live' }
  );
}

async function stopVideoInput() {
  const track = localVideoTrack;
  const stream = localVideoStream;
  localVideoTrack = null;
  localVideoStream = null;
  videoSource = null;
  if (track) track.onended = null;

  let unpublishError;
  try {
    if (track && room?.localParticipant) await room.localParticipant.unpublishTrack(track);
  } catch (error) {
    unpublishError = error;
  } finally {
    stream?.getTracks().forEach(mediaTrack => {
      mediaTrack.onended = null;
      mediaTrack.stop();
    });
    if (track && track.readyState !== 'ended') track.stop();
    $('capturePreview').srcObject = null;
    $('capturePreviewWrap').classList.add('hidden');
    updateCaptureButtons();
  }
  if (unpublishError) throw unpublishError;
}

async function publishVideoInput(stream, source, name) {
  const track = stream.getVideoTracks()[0];
  if (!track) {
    stream.getTracks().forEach(mediaTrack => mediaTrack.stop());
    throw new Error('No video track was returned by the selected source.');
  }
  await stopVideoInput();
  localVideoTrack = track;
  localVideoStream = stream;
  videoSource = source;
  track.onended = () => {
    void stopVideoInput().then(() => toast(source === 'screen' ? 'Screen sharing stopped.' : 'Camera stopped.'))
      .catch(error => toast(`Could not stop the video input: ${error.message}`, true));
  };
  try {
    await room.localParticipant.publishTrack(track, { source: Track.Source.Camera, name });
  } catch (error) {
    await stopVideoInput();
    throw error;
  }
  $('capturePreview').srcObject = stream;
  $('capturePreviewWrap').classList.remove('hidden');
  $('captureTitle').textContent = source === 'screen' ? 'SCREEN / WINDOW PREVIEW' : 'CAMERA PREVIEW';
  updateCaptureButtons();
}

async function refreshCameras() {
  const select = $('cameraSelect');
  const previous = select.value;
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'videoinput');
  select.replaceChildren(new Option('Default camera', ''));
  devices.forEach((device, index) => {
    select.add(new Option(device.label || `Camera ${index + 1}`, device.deviceId));
  });
  if (devices.some(device => device.deviceId === previous)) select.value = previous;
  $('cameraHelp').textContent = devices.length
    ? 'Camera and screen sharing are mutually exclusive. Camera permission is requested only when you start it.'
    : 'No camera detected yet. Connect a camera or refresh after granting camera permission.';
}

async function startCamera() {
  if (!room?.localParticipant) return;
  if (videoSource === 'camera') {
    try {
      await stopVideoInput();
      toast('Camera stopped.');
    } catch (error) {
      toast(`Could not stop the camera: ${error.message}`, true);
    }
    return;
  }

  if (videoSource === 'screen') {
    try {
      await stopVideoInput();
    } catch (error) {
      toast(`Could not stop screen sharing: ${error.message}`, true);
      return;
    }
  }

  let stream;
  try {
    const deviceId = $('cameraSelect').value;
    const video = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
      : { width: { ideal: 1280 }, height: { ideal: 720 } };
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    await publishVideoInput(stream, 'camera', 'webcam-camera');
    await refreshCameras().catch(error => console.warn('Could not refresh the camera list.', error));
    toast('Camera is live. Its video is being sent to the session.');
  } catch (error) {
    if (stream && stream !== localVideoStream) stream.getTracks().forEach(track => track.stop());
    toast(`Camera could not be started: ${error.message}`, true);
  }
}

function cancelScreenPicker() {
  selectedScreenSourceId = null;
  $('screenPicker').close();
  window.desktop.clearScreenSelection().catch(error => toast(`Could not clear the selected screen: ${error.message}`, true));
}

async function openScreenPicker() {
  if (!room?.localParticipant) return;
  if (videoSource === 'screen') {
    try {
      await stopVideoInput();
      toast('Screen sharing stopped.');
    } catch (error) {
      toast(`Could not stop screen sharing: ${error.message}`, true);
    }
    return;
  }
  if (videoSource === 'camera') {
    try {
      await stopVideoInput();
    } catch (error) {
      toast(`Could not stop the camera: ${error.message}`, true);
      return;
    }
  }

  const grid = $('screenSources');
  const shareButton = $('shareSelectedScreen');
  grid.replaceChildren();
  shareButton.disabled = true;
  selectedScreenSourceId = null;
  try {
    const sources = await window.desktop.listScreens();
    if (!sources.length) {
      grid.textContent = 'No screens or windows are available. Close this dialog and try again.';
    }
    sources.forEach(source => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'capture-source';
      button.setAttribute('aria-pressed', 'false');
      const image = document.createElement('img');
      image.src = source.thumbnail;
      image.alt = '';
      const name = document.createElement('span');
      name.textContent = source.name;
      button.append(image, name);
      button.addEventListener('click', async () => {
        try {
          await window.desktop.selectScreen(source.id);
          selectedScreenSourceId = source.id;
          grid.querySelectorAll('.capture-source').forEach(item => {
            const selected = item === button;
            item.classList.toggle('selected', selected);
            item.setAttribute('aria-pressed', String(selected));
          });
          shareButton.disabled = false;
        } catch (error) {
          toast(error.message, true);
        }
      });
      grid.append(button);
    });
    $('screenPicker').showModal();
  } catch (error) {
    toast(`Could not list screens and windows: ${error.message}`, true);
  }
}

async function shareSelectedScreen() {
  if (!selectedScreenSourceId) return;
  let capture;
  try {
    capture = navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 10, max: 15 } },
      audio: false
    });
  } catch (error) {
    cancelScreenPicker();
    toast(`Screen sharing could not start: ${error.message}`, true);
    return;
  }

  selectedScreenSourceId = null;
  $('screenPicker').close();
  $('shareSelectedScreen').disabled = true;
  try {
    const stream = await capture;
    await publishVideoInput(stream, 'screen', 'desktop-screen');
    toast('Screen or window is shared. Ask the AI about the visible content.');
  } catch (error) {
    await window.desktop.clearScreenSelection().catch(cleanupError => {
      console.error('Could not clear the selected display source.', cleanupError);
    });
    toast(`Screen sharing was not started: ${error.message}`, true);
  }
}

async function endSession() {
  const activeRoom = room;
  let cleanupError;
  try {
    polling = false;
    cancelScreenPicker();
    if (activeRoom) {
      try {
        await sendEvent({ type: 'session.close' });
      } catch (error) {
        console.warn('Could not send session.close.', error);
      }
    }
    await stopVideoInput();
  } catch (error) {
    cleanupError = error;
  }
  try {
    if (micTrack) {
      const track = micTrack;
      micTrack = null;
      try {
        if (activeRoom) await activeRoom.localParticipant.unpublishTrack(track);
      } catch (error) {
        cleanupError = cleanupError || error;
      } finally {
        track.stop();
      }
    }
    if (activeRoom) await activeRoom.disconnect();
  } catch (error) {
    cleanupError = cleanupError || error;
  } finally {
    room = null;
    if (micTrack) {
      micTrack.stop();
      micTrack = null;
    }
    await stopVideoInput().catch(error => console.error('Video cleanup failed.', error));
    setState('Ready to connect');
    $('startBtn').disabled = false;
    sessionToken = null;
    conversationId = null;
    toast(cleanupError ? `Session ended with a cleanup warning: ${cleanupError.message}` : 'Session ended.', Boolean(cleanupError));
  }
}

function finish(message) {
  polling = false;
  cancelScreenPicker();
  const activeRoom = room;
  room = null;
  if (activeRoom) activeRoom.disconnect();
  if (micTrack) {
    micTrack.stop();
    micTrack = null;
  }
  void stopVideoInput().catch(error => console.error('Video cleanup failed.', error));
  setState('Ready to connect');
  $('startBtn').disabled = false;
  sessionToken = null;
  conversationId = null;
  toast(message);
}

$('startBtn').onclick = start;
$('endBtn').onclick = endSession;
$('miniModeBtn').onclick = async () => {
  try {
    const state = await window.desktop.setMiniMode(!miniMode);
    miniMode = state.miniMode;
    pinnedOnTop = state.pinned;
    syncWindowControls();
  } catch (error) {
    toast(`Could not change window size: ${error.message}`, true);
  }
};
$('pinTopBtn').onclick = async () => {
  try {
    const state = await window.desktop.setAlwaysOnTop(!pinnedOnTop);
    pinnedOnTop = state.pinned;
    syncWindowControls();
  } catch (error) {
    toast(`Could not change always-on-top setting: ${error.message}`, true);
  }
};
$('micBtn').onclick = async () => {
  if (!micTrack) return;
  micEnabled = !micEnabled;
  if (micEnabled) await micTrack.unmute();
  else await micTrack.mute();
  $('micBtn').textContent = micEnabled ? '🎙 Mic on' : '🔇 Mic off';
};
$('cameraBtn').onclick = startCamera;
$('refreshCameras').onclick = () => refreshCameras().catch(error => toast(`Could not list cameras: ${error.message}`, true));
$('cameraSelect').onchange = () => {
  if (videoSource === 'camera') toast('Camera choice updated. Stop and restart the camera to use it.');
};
$('screenBtn').onclick = openScreenPicker;
$('cancelScreenPicker').onclick = cancelScreenPicker;
$('cancelScreenPickerBottom').onclick = cancelScreenPicker;
$('shareSelectedScreen').onclick = shareSelectedScreen;
$('stopCapture').onclick = async () => {
  try {
    await stopVideoInput();
    toast('Video input stopped.');
  } catch (error) {
    toast(`Could not stop the video input: ${error.message}`, true);
  }
};
$('screenPicker').addEventListener('cancel', event => {
  event.preventDefault();
  cancelScreenPicker();
});
$('clearTranscript').onclick = () => {
  $('transcript').innerHTML = '<div class="empty-transcript">Conversation transcript will appear here.</div>';
};
$('toggleKey').onclick = () => {
  const input = $('apiKey');
  input.type = input.type === 'password' ? 'text' : 'password';
  $('toggleKey').textContent = input.type === 'password' ? 'Show' : 'Hide';
};

async function refreshKeyStatus() {
  const status = await window.desktop.settingsStatus();
  $('keyStatus').innerHTML = `<i></i><span>${status.keyHint}</span>`;
}

async function refreshPrivateContext() {
  const context = await window.desktop.privateContext();
  $('privateContext').value = context;
  $('privateContextStatus').textContent = context
    ? 'Private context is saved encrypted on this PC.'
    : 'No private context saved.';
}

$('savePrivateContext').onclick = async () => {
  try {
    const result = await window.desktop.savePrivateContext($('privateContext').value);
    $('privateContextStatus').textContent = result.configured
      ? 'Private context is saved encrypted on this PC.'
      : 'No private context saved.';
    toast('Private assistant context saved for future sessions.');
  } catch (error) {
    toast(error.message, true);
  }
};
$('clearPrivateContext').onclick = async () => {
  $('privateContext').value = '';
  $('savePrivateContext').click();
};

$('saveKey').onclick = async () => {
  try {
    await window.desktop.saveKey($('apiKey').value);
    $('apiKey').value = '';
    await refreshKeyStatus();
    toast('API key encrypted and saved on this PC.');
  } catch (error) {
    toast(error.message, true);
  }
};
$('clearKey').onclick = async () => {
  if (!confirm('Remove the saved Nuance API key from this PC?')) return;
  try {
    await window.desktop.clearKey();
    await refreshKeyStatus();
    toast('Saved API key removed.');
  } catch (error) {
    toast(error.message, true);
  }
};

window.addEventListener('beforeunload', () => {
  polling = false;
  room?.disconnect();
  localVideoStream?.getTracks().forEach(track => track.stop());
});

(async () => {
  syncPersona('mira');
  try {
    await refreshCameras().catch(error => console.warn('Could not list cameras.', error));
    await refreshKeyStatus();
    await refreshPrivateContext();
    syncWindowControls();
    const status = await api('/api/status');
    if (!status.configured) toast('Add your Nuance API key in Settings to get started.');
  } catch (error) {
    toast(error.message, true);
  }
})();
