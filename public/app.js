import { Room, RoomEvent, Track, createLocalAudioTrack } from '/vendor/livekit-client.esm.mjs';

const $ = id => document.getElementById(id);
const defaults = {
  sam: 'You are Sam, a friendly and thoughtful desktop AI companion. You help the user understand what is on their screen, explain software and answer general questions. Speak naturally in concise English. When you cannot clearly see or know something, say so rather than guessing. Do not claim to control the computer or perform actions unless a connected tool actually did it.',
  sonia: 'You are Sonia, a warm, calm and helpful desktop AI companion. You help the user understand what is on their screen, explain software and answer general questions. Speak naturally in concise English. When you cannot clearly see or know something, say so rather than guessing. Do not claim to control the computer or perform actions unless a connected tool actually did it.',
  mira: 'You are Mira, a curious, clear and encouraging desktop AI companion. You help the user understand what is on their screen, explain software and answer general questions. Speak naturally in concise English. When you cannot clearly see or know something, say so rather than guessing. Do not claim to control the computer or perform actions unless a connected tool actually did it.'
};
let prompts = {...defaults}, currentPersona='mira', room=null, sessionToken=null, conversationId=null, pollAbort=null, polling=false, micTrack=null, screenTrack=null, localScreenStream=null, micEnabled=true;

function showPage(name){ document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id===`page-${name}`)); document.querySelectorAll('.nav').forEach(n=>n.classList.toggle('active',n.dataset.page===name)); const titles={studio:'Live Studio',personas:'Personas & Prompts',settings:'Settings',docs:'Developer Docs'}; $('pageTitle').textContent=titles[name]||'Live Studio'; }
document.querySelectorAll('.nav').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.page)));
document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.go)));
$('openSettings').onclick=()=>showPage('settings');
function syncPersona(id){ currentPersona=id; $('personaSelect').value=id; $('personaEdit').value=id; $('promptPreview').value=prompts[id]; $('systemPrompt').value=prompts[id]; document.querySelectorAll('.persona-card').forEach(c=>c.classList.toggle('selected',c.dataset.persona===id)); }
$('personaSelect').onchange=e=>syncPersona(e.target.value); $('personaEdit').onchange=e=>syncPersona(e.target.value);
document.querySelectorAll('.persona-card').forEach(c=>c.onclick=()=>syncPersona(c.dataset.persona));
$('expressiveness').oninput=e=>{$('expressVal').textContent=Number(e.target.value).toFixed(1);$('expressiveness2').value=e.target.value;$('expressVal2').textContent=Number(e.target.value).toFixed(1)};
$('expressiveness2').oninput=e=>{$('expressVal2').textContent=Number(e.target.value).toFixed(1);$('expressiveness').value=e.target.value;$('expressVal').textContent=Number(e.target.value).toFixed(1)};
$('savePersona').onclick=()=>{prompts[currentPersona]=$('systemPrompt').value.trim();$('promptPreview').value=prompts[currentPersona];toast('Persona prompt saved for the next session.');};
$('promptPreview').oninput=e=>{$('systemPrompt').value=e.target.value;};
function toast(message,error=false){$('eventLine').textContent=message;$('eventLine').classList.toggle('error',error)}
function setState(text,connected=false){$('callState').textContent=text.toUpperCase();$('liveDot').classList.toggle('on',connected);$('networkPill').textContent=connected?'CONNECTED':'NOT CONNECTED';$('startBtn').classList.toggle('hidden',connected);$('endBtn').classList.toggle('hidden',!connected);$('micBtn').disabled=!connected;$('screenBtn').disabled=!connected;$('avatarPlaceholder').classList.toggle('hidden',connected);}
async function api(path,options={}){const r=await fetch(path,{...options,headers:{'Content-Type':'application/json',...(options.headers||{})}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||`Request failed (${r.status})${d.code?` · ${d.code}`:''}`);return d;}
async function start(){
  $('startBtn').disabled=true;setState('Preparing session');toast('Minting a secure session token…');
  try{
    const minted=await api('/api/token',{method:'POST',body:JSON.stringify({personaId:currentPersona,systemPrompt:$('promptPreview').value.trim()||prompts[currentPersona],expressiveness:Number($('expressiveness').value)})});sessionToken=minted.token;
    if(minted.warnings?.length)toast(`Nuance warnings: ${minted.warnings.join('; ')}`);
    const created=await api('/api/conversation',{method:'POST',body:JSON.stringify({token:sessionToken})});conversationId=created.id;
    room=new Room({adaptiveStream:true,dynacast:true});
    room.on(RoomEvent.TrackSubscribed,(track)=>{if(track.kind===Track.Kind.Video){const el=track.attach();el.id='remote-avatar-video';el.autoplay=true;el.playsInline=true;el.className='remote-track';$('avatarVideo').replaceWith(el);el.id='avatarVideo';} if(track.kind===Track.Kind.Audio){track.attach($('avatarAudio'));}});
    room.on(RoomEvent.TrackUnsubscribed,(track)=>track.detach());
    room.on(RoomEvent.DataReceived,(payload,participant,kind,topic)=>{if(topic!=='nuance_live')return;try{handleLiveEvent(JSON.parse(new TextDecoder().decode(payload)));}catch(e){console.warn('Bad Nuance event',e)}});
    room.on(RoomEvent.Disconnected,()=>{if(polling)finish('Connection ended');});
    startPolling();
    toast('Waiting for Nuance to admit the session…');
  }catch(e){setState('Unable to start');toast(e.message,true);$('startBtn').disabled=false;sessionToken=null;}
}
async function startPolling(){polling=true;let after=0,failures=0,admitted=false;pollAbort=new AbortController();
  while(polling){try{const d=await api(`/api/events/${encodeURIComponent(conversationId)}?after=${after}`,{headers:{Authorization:`Bearer ${sessionToken}`}});failures=0;for(const ev of d.events||[]){after=ev.id;if(ev.type==='preparing'){setState('AI is getting ready');toast('Nuance is preparing the AI persona…');}else if(ev.type==='admitted'){admitted=true;await joinRoom(ev.livekit_url,ev.token);}else if(ev.type==='started'){setState('Live conversation',true);toast('Session started. Speak or share your screen.');}else if(ev.type==='ended'){finish(`Session ended · ${ev.reason||'completed'}`);return;}}}catch(e){failures++;console.warn(e);if(failures>=6&&!admitted){finish('Could not follow session events');toast(e.message,true);return;}await new Promise(r=>setTimeout(r,1200));}}
}
async function joinRoom(url,token){try{await room.connect(url,token);micTrack=await createLocalAudioTrack({echoCancellation:true,noiseSuppression:true,autoGainControl:true});await room.localParticipant.publishTrack(micTrack,{source:Track.Source.Microphone});setState('Connected · waiting for AI',true);toast('Connected to the live room. Waiting for the persona…');}catch(e){toast(`LiveKit connection failed: ${e.message}`,true);await endSession();}}
function handleLiveEvent(ev){if(ev.type==='session.output_transcript.delta'){appendTranscript('AI',String(ev.delta||''),true);}else if(ev.type==='session.input_transcript.delta'){appendTranscript('YOU',String(ev.delta||''),false);}else if(ev.type==='session.output_audio.done'){appendTranscript('','',false,true);}else if(ev.type==='session.started'){setState('Live conversation',true);}else if(ev.type==='session.closed'){finish(`Session closed · ${ev.reason||'ended'}`);}else if(ev.type==='error'){toast(`Nuance event error: ${ev.error?.message||ev.error?.code||'Unknown error'}`,true);} }
function appendTranscript(who,text,append=true,separator=false){const box=$('transcript');const empty=box.querySelector('.empty-transcript');if(empty)empty.remove();if(separator){return;}let last=box.lastElementChild;if(append&&last&&last.dataset.who===who){last.querySelector('.body').textContent+=text;}else{const line=document.createElement('div');line.className='line';line.dataset.who=who;const label=document.createElement('span');label.className='who';label.textContent=who;const body=document.createElement('span');body.className='body';body.textContent=text;line.append(label,body);box.append(line);}box.scrollTop=box.scrollHeight;}
async function sendEvent(ev){if(!room?.localParticipant)throw new Error('Not connected to the live room.');await room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify(ev)),{reliable:true,topic:'nuance_live'});}
async function endSession(){try{polling=false;pollAbort?.abort();if(room){try{await sendEvent({type:'session.close'});}catch{}await room.disconnect();}if(micTrack){micTrack.stop();micTrack=null;}stopScreen();}finally{room=null;setState('Ready to connect');$('startBtn').disabled=false;sessionToken=null;conversationId=null;toast('Session ended.');}}
function finish(message){polling=false;if(room)room.disconnect();room=null;if(micTrack){micTrack.stop();micTrack=null;}stopScreen();setState('Ready to connect');$('startBtn').disabled=false;sessionToken=null;conversationId=null;toast(message);}
$('startBtn').onclick=start;$('endBtn').onclick=endSession;
$('micBtn').onclick=async()=>{if(!micTrack)return;micEnabled=!micEnabled;micTrack.mute ? (micEnabled?await micTrack.unmute():await micTrack.mute()) : micTrack.mediaStreamTrack.enabled=micEnabled;$('micBtn').textContent=micEnabled?'🎙 Mic on':'🔇 Mic off';};
async function shareScreen(){try{const stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:10},audio:false});localScreenStream=stream;screenTrack=stream.getVideoTracks()[0];screenTrack.onended=stopScreen; // Nuance documents a Camera video input rather than a separate screen-share source; publish the selected display under Camera source.
  await room.localParticipant.publishTrack(screenTrack,{source:Track.Source.Camera,name:'desktop-screen'});$('screenPreview').srcObject=stream;$('screenPreviewWrap').classList.remove('hidden');$('screenBtn').textContent='▣ Screen shared';toast('Screen track published. Ask the AI to describe the shared screen.');
 }catch(e){toast(`Screen sharing was not started: ${e.message}`,true);}}
function stopScreen(){if(screenTrack){try{room?.localParticipant?.unpublishTrack(screenTrack);}catch{}screenTrack.stop();screenTrack=null;}if(localScreenStream){localScreenStream.getTracks().forEach(t=>t.stop());localScreenStream=null;}$('screenPreview').srcObject=null;$('screenPreviewWrap').classList.add('hidden');$('screenBtn').textContent='▣ Share screen';}
$('screenBtn').onclick=shareScreen;$('stopScreen').onclick=stopScreen;
$('clearTranscript').onclick=()=>{$('transcript').innerHTML='<div class="empty-transcript">Conversation transcript will appear here.</div>';};
$('toggleKey').onclick=()=>{const i=$('apiKey');i.type=i.type==='password'?'text':'password';$('toggleKey').textContent=i.type==='password'?'Show':'Hide';};
async function refreshKeyStatus(){const s=await window.desktop.settingsStatus();$('keyStatus').innerHTML=`<i></i><span>${s.keyHint}</span>`;}
$('saveKey').onclick=async()=>{try{await window.desktop.saveKey($('apiKey').value);$('apiKey').value='';await refreshKeyStatus();toast('API key encrypted and saved on this PC.');}catch(e){toast(e.message,true);}};
$('clearKey').onclick=async()=>{if(!confirm('Remove the saved Nuance API key from this PC?'))return;await window.desktop.clearKey();await refreshKeyStatus();toast('Saved API key removed.');};
window.addEventListener('beforeunload',()=>{polling=false;try{room?.disconnect();}catch{}});
(async()=>{syncPersona('mira');try{await refreshKeyStatus();const s=await api('/api/status');if(!s.configured)toast('Add your Nuance API key in Settings to get started.');}catch(e){toast(e.message,true);}})();
