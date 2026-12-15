const language={en:'en-US',ar:'ar-AE',hi:'hi-IN'};

export function device(app) {
  let watch,recognition,context,source,playing;
  function stopLocation() {
    if(watch!=null) navigator.geolocation.clearWatch(watch);
    watch=null;
  }
  function cancelVoiceInput() {
    const old=recognition;
    recognition=null;
    old?.abort();
  }
  function stopAudio() {
    playing=null;
    source?.stop();
    source=null;
    window.speechSynthesis?.cancel();
  }
  window.addEventListener('pagehide',()=>{stopLocation();cancelVoiceInput();stopAudio();});
  return {
    stopLocation,
    requestLocation(){
      stopLocation();
      const error=()=>{stopLocation();window.onNativeLocationError();};
      if(!navigator.geolocation) return error();
      watch=navigator.geolocation.watchPosition(({coords})=>window.onNativeLocation(JSON.stringify({
        lat:coords.latitude,lon:coords.longitude,accuracy:coords.accuracy
      })),error,{enableHighAccuracy:true,timeout:15000,maximumAge:5000});
    },
    cancelVoiceInput,
    startVoiceInput(lang,id){
      cancelVoiceInput();
      try {
        const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
        const session=recognition=new Speech();
        session.lang=language[lang];
        session.onstart=()=>window.onNativeVoiceState('listening',id);
        session.onspeechend=()=>window.onNativeVoiceState('processing',id);
        session.onresult=e=>window.onNativeVoiceResult(e.results[0][0].transcript,id);
        session.onerror=e=>window.onNativeVoiceError(e.error==='not-allowed'?'permission':'unavailable',id);
        session.onend=()=>{if(session===recognition) window.onNativeVoiceError('empty',id);};
        session.start();
      } catch {window.onNativeVoiceError('unavailable',id);}
    },
    getGeminiKeyStatus:()=>JSON.stringify({configured:!!app}),
    async askGemini(requestId,payload){
      let text='';
      try {text=await (await import('./ai.js')).reply(app,JSON.parse(payload));}
      catch { }
      window.onNativeGeminiText(JSON.stringify({requestId,ok:!!text,text}));
    },
    stopAudio,
    async speakText(requestId,text,lang) {
      stopAudio();
      playing=requestId;
      const emit=state=>{
        if(playing===requestId) window.onNativeAudioState(JSON.stringify({requestId,state}));
      };
      try {
        if(!app) throw Error();
        context??=new AudioContext();
        await context.resume();
        const buffer=await (await import('./ai.js')).speak(app,text,context);
        if(playing!==requestId) return;
        source=context.createBufferSource();
        source.buffer=buffer;
        source.connect(context.destination);
        source.onended=()=>emit('ended');
        source.start();
        emit('playing');
      } catch {
        if(playing!==requestId) return;
        if(!window.speechSynthesis) return emit('error');
        const speech=new SpeechSynthesisUtterance(text);
        speech.lang=language[lang];
        speech.onstart=()=>emit('playing');
        speech.onend=()=>emit('ended');
        speech.onerror=()=>emit('error');
        speechSynthesis.speak(speech);
      }
    }
  };
}
