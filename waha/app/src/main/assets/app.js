(function () {
  const root = document.getElementById('screen');
  const langs = ['en', 'ar', 'hi'];

  const state = {
    lang: localStorage.getItem('waha_lang') || 'en',
    page: 'splash',
    farms: [],
    farmId: localStorage.getItem('waha_farm_id') || 'liwa_oasis',
    customFarmName: localStorage.getItem('waha_farm_name') || '',
    crop: localStorage.getItem('waha_crop') || 'date_palm',
    irrigation: localStorage.getItem('waha_irrigation') || 'drip',
    plotIdx: 0,
    auth: { signedIn: false, isAnonymous: false, firebaseReady: false, email: '', phone: '', uid: '' },
    authLoading: false,
    authError: '',
    authInfo: '',
    pendingPhone: '',
    verificationId: '',
    emailSignUp: false,
    turns: [],
    chatLoading: false,
    voiceState: 'idle',
    audioState: 'idle',
    activeAudioId: '',
    aiBriefCache: {},
    aiBriefLoading: false,
    aiBriefFailed: {},
    gps: null,
    arrived: false,
    scanResult: null,
    showKeyModal: false,
    geminiStatus: { configured: false, masked: '' }
  };

  let pendingGemini = {};
  let reqCounter = 1;

  function L() {
    return window.WAHA_I18N[state.lang] || window.WAHA_I18N.en;
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function activeFarm() {
    if (!state.farms.length) state.farms = window.WahaModel.getFarms();
    return state.farms.find(f => f.id === state.farmId) || state.farms[0];
  }

  function activePlot() {
    const farm = activeFarm();
    if (!farm || !farm.plots.length) return null;
    if (state.plotIdx >= farm.plots.length) state.plotIdx = 0;
    return farm.plots[state.plotIdx];
  }

  function farmDisplayName(farm) {
    if (state.customFarmName && state.farmId === (localStorage.getItem('waha_farm_id') || 'liwa_oasis')) {
      return state.customFarmName;
    }
    return (farm.name && farm.name[state.lang]) || (farm.name && farm.name.en) || 'Al Dhafra Farm';
  }

  function plotDisplayName(plot) {
    return (plot.name && plot.name[state.lang]) || (plot.name && plot.name.en) || 'Plot';
  }

  function refreshNativeStatus() {
    if (window.WahaNative) {
      try {
        const a = JSON.parse(window.WahaNative.getAuthState());
        state.auth = { ...state.auth, ...a };
      } catch (_) {}
      try {
        state.geminiStatus = JSON.parse(window.WahaNative.getGeminiKeyStatus());
      } catch (_) {}
    }
    if (!state.auth.signedIn && localStorage.getItem('waha_guest') === '1') {
      state.auth.signedIn = true;
      state.auth.isAnonymous = true;
      state.auth.uid = 'guest_local';
    }
  }

  // Fallback local agronomic advice tailored to salinity tier + irrigation + crop
  function localActionableAdvice(plot) {
    const pred = plot.prediction;
    const tier = pred.tierKey;
    const irr = state.irrigation;
    const lang = state.lang;

    if (lang === 'ar') {
      if (tier === 'high') {
        if (irr === 'drip') return 'قم بغسل التربة بريّة أطول قليلاً هذا المساء وافحص النقاطات لتنظيف أي ترسبات ملحية.';
        if (irr === 'flood') return 'أضف غسلة مائية عميقة لتصريف الأملاح بعيداً عن منطقة الجذور وتأكد من فتح المصارف.';
        return 'تجنب الرش وقت الظهيرة الحارة، واروِ في المساء مع زيادة الكمية قليلاً لغسل الأملاح.';
      }
      if (tier === 'moderate') {
        return irr === 'drip'
          ? 'راقب تدفق النقاطات ووزّع الري على فترات أقصر متقاربة لمنع تراكم الملح حول الجذور.'
          : 'أضف كمية غسيل خفيفة مع الري القادم وراقب أطراف الأوراق لأي اصفرار.';
      }
      return 'حافظ على جدول الري المعتاد؛ مستوى الملوحة في هذا الحقل منخفض وآمن.';
    }

    if (lang === 'hi') {
      if (tier === 'high') {
        if (irr === 'drip') return 'आज शाम थोड़ी देर अतिरिक्त ड्रिप चलाकर नमक बहाएँ और ड्रिपर में सफ़ेद परत साफ़ करें।';
        if (irr === 'flood') return 'जड़ों के नीचे से नमक निकालने के लिए गहरी सिंचाई (लीचिंग) करें और निकासी जाँचें।';
        return 'तेज़ धूप में स्प्रिंकलर न चलाएँ; शाम को हल्की अतिरिक्त सिंचाई से नमक कम करें।';
      }
      if (tier === 'moderate') {
        return irr === 'drip'
          ? 'ड्रिपर का बहाव जाँचें और जड़ों के पास नमक न जमे इसके लिए थोड़ा-थोड़ा नियमित पानी दें।'
          : 'अगली सिंचाई में थोड़ा अतिरिक्त पानी दें और पत्तियों के किनारों पर पीलापन देखें।';
      }
      return 'नियमित सिंचाई जारी रखें; इस हिस्से में नमक का स्तर सुरक्षित है।';
    }

    if (tier === 'high') {
      if (irr === 'drip') return 'Run a longer leaching cycle tonight and inspect drip emitters for white salt crust or uneven flow.';
      if (irr === 'flood') return 'Apply a deeper leaching flood to push salts below the root zone and verify drainage.';
      return 'Avoid midday spraying; irrigate at night with a slight leaching extra to wash surface salts down.';
    }
    if (tier === 'moderate') {
      return irr === 'drip'
        ? 'Check emitter flow and switch to shorter, more frequent watering pulses to keep salt away from roots.'
        : 'Add a light leaching fraction on your next watering and watch leaf tips for salt burn.';
    }
    return 'Keep your normal watering schedule—salinity in this plot is within a healthy range.';
  }

  function buildGeminiPromptPayload(plot, userQuestion) {
    const farm = activeFarm();
    const pred = plot.prediction;
    const t = L();
    const langName = state.lang === 'ar' ? 'Arabic' : (state.lang === 'hi' ? 'Hindi' : 'English');
    const cropName = t.crops[state.crop] || state.crop;
    const irrName = t.irrigations[state.irrigation] || state.irrigation;
    const driverText = pred.drivers.map(k => t.drivers[k]).join(' ');

    const system = [
      'You are Waha, a friendly agricultural helper for farmers in Al Dhafra, UAE.',
      `Reply strictly in ${langName} using very simple, warm, everyday farming words.`,
      'Never use technical terms, numbers, or units like dS/m, ECe, confidence percentages, coordinates, satellite bands, or model names.',
      'Keep replies short (2 to 4 clear sentences or steps) tailored to their crop and watering method.'
    ].join(' ');

    const context = [
      `Farm: ${farmDisplayName(farm)} (${farm.area.en})`,
      `Plot: ${plotDisplayName(plot)}`,
      `Crop: ${cropName}, Watering method: ${irrName}`,
      `Soil condition: ${t.tiers[pred.tierKey]}`,
      `Field observations: ${driverText}`,
      `Farmer question: ${userQuestion}`
    ].join('\n');

    return JSON.stringify({ system, prompt: context });
  }

  function fetchPlotAiBrief(plot) {
    if (!state.geminiStatus.configured || !window.WahaNative) return;
    const cacheKey = `${plot.id}_${state.crop}_${state.irrigation}_${state.lang}`;
    if (state.aiBriefCache[cacheKey] || state.aiBriefFailed[cacheKey] || state.aiBriefLoading) return;

    state.aiBriefLoading = true;
    const reqId = 'brief_' + (reqCounter++);
    pendingGemini[reqId] = res => {
      state.aiBriefLoading = false;
      if (res.ok && res.text) {
        state.aiBriefCache[cacheKey] = { text: res.text, model: res.model || 'gemini-4-hydrogen' };
      } else {
        state.aiBriefFailed[cacheKey] = true;
      }
      render();
    };
    const q = state.lang === 'ar'
      ? 'اشرح حالة هذا الحقل بإيجاز شديد وأعطِ خطوة عملية واحدة الآن.'
      : (state.lang === 'hi'
        ? 'इस हिस्से की स्थिति संक्षेप में समझाएँ और अभी करने के लिए 1-2 ठोस कदम बताएँ।'
        : 'Briefly explain why this plot has this salinity reading and give 1-2 concrete steps for right now.');
    window.WahaNative.askGemini(reqId, buildGeminiPromptPayload(plot, q));
  }

  // Native callbacks
  window.onNativeAuth = function (raw) {
    try {
      const res = JSON.parse(raw);
      state.authLoading = false;
      state.auth = { ...state.auth, ...res };
      if (res.ok) {
        state.authError = '';
        state.authInfo = '';
        if (res.isAnonymous) localStorage.setItem('waha_guest', '1');
        else localStorage.removeItem('waha_guest');
        if (res.provider === 'signout') {
          localStorage.removeItem('waha_guest');
          state.page = 'login';
        } else if (state.page === 'login' || state.page === 'email' || state.page === 'phone_otp') {
          state.page = localStorage.getItem('waha_setup_done') === '1' ? 'map' : 'setup';
        }
      } else {
        state.authError = res.error || 'Authentication failed';
      }
      render();
    } catch (_) {}
  };

  window.onNativeOtpSent = function (verificationId) {
    state.authLoading = false;
    state.verificationId = verificationId;
    state.authError = '';
    state.page = 'phone_otp';
    render();
  };

  window.onNativeGeminiText = function (raw) {
    try {
      const res = JSON.parse(raw);
      const cb = pendingGemini[res.requestId];
      if (cb) {
        delete pendingGemini[res.requestId];
        cb(res);
      }
    } catch (_) {}
  };

  window.onNativeAudioState = function (raw) {
    try {
      const res = JSON.parse(raw);
      if (res.state === 'ended' || res.state === 'error') {
        if (state.activeAudioId === res.requestId) {
          state.audioState = 'idle';
          state.activeAudioId = '';
        }
      } else {
        state.audioState = res.state;
        state.activeAudioId = res.requestId;
      }
      render();
    } catch (_) {}
  };

  window.onNativeLocation = function (raw) {
    try {
      state.gps = JSON.parse(raw);
      if (state.page === 'guide' || state.page === 'scan') render();
    } catch (_) {}
  };

  window.onNativeVoiceState = function (st) {
    state.voiceState = st;
    render();
  };

  window.onNativeVoiceResult = function (text) {
    state.voiceState = 'idle';
    if (text && text.trim()) {
      sendChatMessage(text.trim());
    } else {
      render();
    }
  };

  window.onNativeVoiceError = function () {
    state.voiceState = 'idle';
    render();
  };

  // Actions exposed to DOM
  window.setLang = function (code) {
    state.lang = code;
    localStorage.setItem('waha_lang', code);
    state.turns = [];
    render();
  };

  window.go = function (page) {
    if (state.page === 'guide' && page !== 'guide' && window.WahaNative) {
      window.WahaNative.stopLocation();
    }
    state.page = page;
    state.authError = '';
    state.authInfo = '';
    if (page === 'guide' && window.WahaNative) {
      window.WahaNative.requestLocation();
    }
    render();
    window.scrollTo(0, 0);
  };

  window.back = function () {
    const prev = {
      welcome: 'languages',
      guidance: 'welcome',
      login: 'guidance',
      email: 'login',
      phone_otp: 'login',
      setup: 'login',
      guide: 'map',
      scan: 'map',
      chat: 'map',
      profile: 'map'
    };
    if (!prev[state.page]) return false;
    window.go(prev[state.page]);
    return true;
  };

  window.pickPlot = function (idx) {
    state.plotIdx = idx;
    state.arrived = false;
    render();
    const plot = activePlot();
    if (plot) fetchPlotAiBrief(plot);
  };

  window.selectFarmHub = function (farmId) {
    state.farmId = farmId;
    const farm = activeFarm();
    state.plotIdx = 0;
    state.customFarmName = '';
    state.crop = farm.defaultCrop || 'date_palm';
    state.irrigation = farm.defaultIrrigation || 'drip';
    localStorage.setItem('waha_farm_id', farmId);
    localStorage.setItem('waha_farm_name', '');
    localStorage.setItem('waha_crop', state.crop);
    localStorage.setItem('waha_irrigation', state.irrigation);
    state.turns = [];
    window.go('map');
  };

  window.runGpsScan = function () {
    if (window.WahaNative) window.WahaNative.requestLocation();
    const farm = activeFarm();
    const lat = state.gps ? state.gps.lat : farm.center[1];
    const lon = state.gps ? state.gps.lon : farm.center[0];
    state.scanResult = window.WahaModel.scanCoordinate(lat, lon);
    render();
  };

  window.submitPhoneAuth = function (e) {
    e.preventDefault();
    const phone = document.getElementById('phoneInput').value.trim();
    if (!phone) return;
    state.pendingPhone = phone;
    state.authLoading = true;
    state.authError = '';
    render();
    if (window.WahaNative) window.WahaNative.sendPhoneOtp(phone);
  };

  window.submitOtpCode = function (e) {
    e.preventDefault();
    const code = document.getElementById('otpInput').value.trim();
    if (!code) return;
    state.authLoading = true;
    state.authError = '';
    render();
    if (window.WahaNative) window.WahaNative.verifyPhoneOtp(state.verificationId, code);
  };

  window.submitEmailAuth = function (e) {
    e.preventDefault();
    const email = document.getElementById('emailInput').value.trim();
    const pass = document.getElementById('passInput').value;
    state.authLoading = true;
    state.authError = '';
    render();
    if (window.WahaNative) window.WahaNative.signInWithEmail(email, pass, state.emailSignUp);
  };

  window.toggleEmailMode = function () {
    state.emailSignUp = !state.emailSignUp;
    state.authError = '';
    render();
  };

  window.loginGoogle = function () {
    state.authLoading = true;
    state.authError = '';
    render();
    if (window.WahaNative) window.WahaNative.signInWithGoogle();
  };

  window.loginGuest = function () {
    state.authLoading = true;
    state.authError = '';
    render();
    if (window.WahaNative) {
      window.WahaNative.signInAsGuest();
    } else {
      localStorage.setItem('waha_guest', '1');
      state.authLoading = false;
      state.auth.signedIn = true;
      state.auth.isAnonymous = true;
      window.go(localStorage.getItem('waha_setup_done') === '1' ? 'map' : 'setup');
    }
  };

  window.signOutUser = function () {
    if (window.WahaNative) window.WahaNative.signOut();
    else {
      localStorage.removeItem('waha_guest');
      state.auth.signedIn = false;
      window.go('login');
    }
  };

  window.setSetupField = function (key, val) {
    const nameEl = document.getElementById('farmNameInput');
    if (nameEl) state.customFarmName = nameEl.value;
    state[key] = val;
    localStorage.setItem('waha_' + key, val);
    render();
  };

  window.saveSetup = function (e) {
    e.preventDefault();
    const nameEl = document.getElementById('farmNameInput');
    const areaEl = document.getElementById('farmAreaSelect');
    if (areaEl && areaEl.value !== state.farmId) {
      state.farmId = areaEl.value;
      state.plotIdx = 0;
    }
    state.customFarmName = nameEl ? nameEl.value.trim() : '';
    localStorage.setItem('waha_farm_id', state.farmId);
    localStorage.setItem('waha_farm_name', state.customFarmName);
    localStorage.setItem('waha_crop', state.crop);
    localStorage.setItem('waha_irrigation', state.irrigation);
    localStorage.setItem('waha_setup_done', '1');
    window.go('map');
  };

  window.toggleAudio = function (audioId, text) {
    if (!window.WahaNative) return;
    if (state.activeAudioId === audioId && (state.audioState === 'playing' || state.audioState === 'loading')) {
      window.WahaNative.stopAudio();
      state.audioState = 'idle';
      state.activeAudioId = '';
      render();
      return;
    }
    window.WahaNative.speakText(audioId, text, state.lang);
  };

  function sendChatMessage(question) {
    const plot = activePlot();
    if (!plot || !question) return;
    state.turns.push({ role: 'user', text: question });
    state.chatLoading = true;
    render();

    if (!state.geminiStatus.configured || !window.WahaNative) {
      setTimeout(() => {
        state.chatLoading = false;
        const t = L();
        const pred = plot.prediction;
        const driverTxt = pred.drivers.map(k => t.drivers[k]).join(' ');
        state.turns.push({
          role: 'ai',
          model: t.brand,
          text: `${plotDisplayName(plot)}: ${driverTxt} ${localActionableAdvice(plot)}`
        });
        render();
      }, 220);
      return;
    }

    const reqId = 'chat_' + (reqCounter++);
    pendingGemini[reqId] = res => {
      state.chatLoading = false;
      if (res.ok && res.text) {
        state.turns.push({ role: 'ai', model: res.model || 'gemini-4-hydrogen', text: res.text });
      } else {
        state.turns.push({
          role: 'ai',
          model: 'fallback',
          text: `${localActionableAdvice(plot)}${res.needsKey ? '' : ' (' + (res.error || 'Offline') + ')'}`
        });
      }
      render();
    };
    window.WahaNative.askGemini(reqId, buildGeminiPromptPayload(plot, question));
  }

  window.sendChat = function (e) {
    if (e) e.preventDefault();
    const input = document.getElementById('chatInput');
    if (!input) return;
    const q = input.value.trim();
    if (!q) return;
    input.value = '';
    sendChatMessage(q);
  };

  window.askQuick = function (idx) {
    const q = L().quickPrompts[idx];
    if (q) sendChatMessage(q);
  };

  window.triggerVoice = function () {
    if (window.WahaNative) window.WahaNative.startVoiceInput(state.lang);
  };

  window.openKeyModal = function () {
    state.showKeyModal = true;
    render();
  };

  window.closeKeyModal = function () {
    state.showKeyModal = false;
    render();
  };

  window.saveApiKey = function (e) {
    e.preventDefault();
    const v = document.getElementById('geminiKeyInput').value.trim();
    if (window.WahaNative) {
      window.WahaNative.setGeminiApiKey(v);
      state.geminiStatus = JSON.parse(window.WahaNative.getGeminiKeyStatus());
    }
    state.aiBriefCache = {};
    state.showKeyModal = false;
    render();
    const plot = activePlot();
    if (plot && state.page === 'map') fetchPlotAiBrief(plot);
  };

  // Icons
  const ICONS = {
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>',
    scan: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3"/></svg>',
    chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    farm: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"/></svg>',
    speaker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="19" x2="12" y2="22"/></svg>',
    nav: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>',
    google: '<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M22.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h6a5.1 5.1 0 0 1-2.2 3.3v2.7h3.5c2.1-1.9 3.3-4.6 3.3-7.9z"/><path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.9l-3.5-2.7c-1 .7-2.2 1.1-3.8 1.1-2.9 0-5.4-2-6.3-4.6H2.1v2.8A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.7 13.9a6.7 6.7 0 0 1 0-3.8V7.3H2.1a11 11 0 0 0 0 9.4z"/><path fill="#EA4335" d="M12 5.5c1.7 0 3.1.6 4.2 1.6l3.1-3.1A10.6 10.6 0 0 0 12 1a11 11 0 0 0-9.9 6.3l3.6 2.8A6.6 6.6 0 0 1 12 5.5z"/></svg>'
  };

  const palmShape = '<path fill="#926642" d="M49 34 56 34 61 94 44 94Z"/><g class="leaf" fill="#246449"><path d="M52 36Q22 6 6 39Q29 26 52 36M52 36Q29 18 17 58Q38 36 52 36M52 36Q47 4 27 7Q43 24 52 36M52 36Q67 0 82 12Q64 21 52 36M52 36Q78 15 98 38Q75 32 52 36M52 36Q78 31 84 59Q66 40 52 36"/></g>';
  const palmSvg = '<svg viewBox="0 0 104 100">' + palmShape + '</svg>';

  const PLOT_POLYS = [
    { pts: '46,24 166,20 172,94 52,102', cx: 109, cy: 60 },
    { pts: '176,20 292,34 282,110 182,100', cx: 233, cy: 66 },
    { pts: '54,110 156,104 162,162 60,168', cx: 108, cy: 136 },
    { pts: '166,104 280,116 272,174 170,164', cx: 222, cy: 139 },
    { pts: '62,174 268,180 262,216 68,214', cx: 165, cy: 196 }
  ];

  const TIER_FILL = {
    low: '#98c9a3',
    moderate: '#eab664',
    high: '#df6b62'
  };

  function farmMapSvg(farm, guideMode) {
    const plots = farm.plots || [];
    const shapes = plots.map((p, idx) => {
      const geo = PLOT_POLYS[idx % PLOT_POLYS.length];
      const tierKey = p.prediction.tierKey;
      const isSel = idx === state.plotIdx;
      const fill = TIER_FILL[tierKey];
      const stroke = isSel ? '#121f19' : '#f6f6f1';
      const sw = isSel ? 3.5 : 2.5;
      const pulse = tierKey === 'high'
        ? `<circle class="plot-pulse" cx="${geo.cx}" cy="${geo.cy}" r="16" fill="none" stroke="#b42318" stroke-width="2.5"/>`
        : '';
      const badgeBg = tierKey === 'high' ? '#b42318' : (tierKey === 'moderate' ? '#9e5807' : '#0e6f3e');
      const symbol = tierKey === 'high' ? '!' : (tierKey === 'moderate' ? '~' : '✓');
      return `<g class="zone" onclick="pickPlot(${idx})">
        <polygon points="${geo.pts}" fill="${fill}" fill-opacity="${isSel ? '0.96' : '0.82'}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>
        ${pulse}
        <circle cx="${geo.cx}" cy="${geo.cy}" r="13" fill="${badgeBg}"/>
        <text x="${geo.cx}" y="${geo.cy + 4.5}" text-anchor="middle" fill="#fff" font-size="13" font-weight="800" font-family="system-ui">${symbol}</text>
      </g>`;
    }).join('');

    let routeLayer = '';
    if (guideMode && plots[state.plotIdx]) {
      const target = PLOT_POLYS[state.plotIdx % PLOT_POLYS.length];
      routeLayer = `
        <path class="route" d="M40 202 Q90 165 ${target.cx} ${target.cy}" fill="none" stroke="#1d4ed8" stroke-width="3.5" stroke-linecap="round"/>
        <circle cx="40" cy="202" r="9" fill="#1d4ed8" stroke="#fff" stroke-width="2.5"/>
      `;
    }

    return `<svg class="map-svg" viewBox="0 0 336 232">
      <rect width="336" height="232" fill="#e9e2ca"/>
      <path d="M-12 204 Q46 196 42 104 T78 -12" fill="none" stroke="#9fc9bf" stroke-width="14" stroke-opacity="0.7"/>
      <g transform="translate(274 176) scale(0.42)" opacity="0.88">${palmShape}</g>
      ${shapes}
      ${routeLayer}
    </svg>`;
  }

  function audioButton(audioId, text) {
    const t = L();
    const isThis = state.activeAudioId === audioId;
    const isPlaying = isThis && state.audioState === 'playing';
    const isLoading = isThis && state.audioState === 'loading';
    const safeText = JSON.stringify(text).replace(/"/g, '&quot;');
    const inner = isPlaying
      ? `<span class="eq-bars"><span></span><span></span><span></span></span> ${t.stopAudio}`
      : (isLoading ? `${t.loadingAudio}` : `${ICONS.speaker} ${t.listen}`);
    return `<button type="button" class="audio-btn" onclick="toggleAudio('${audioId}', ${safeText})">${inner}</button>`;
  }

  function topBar(withBack, stepNum) {
    const t = L();
    let right = '';
    if (stepNum) {
      right = '<div class="step-pills">' +
        [1, 2, 3].map(n => `<span class="step-pill ${n === stepNum ? 'active' : (n < stepNum ? 'done' : '')}"></span>`).join('') +
        '</div>';
    } else {
      right = `<select class="lang-chip" aria-label="Language" onchange="setLang(this.value)">
        ${langs.map((c, i) => `<option value="${c}" ${state.lang === c ? 'selected' : ''}>${['English', 'العربية', 'हिन्दी'][i]}</option>`).join('')}
      </select>`;
    }
    const left = withBack
      ? `<button type="button" class="icon-btn" onclick="back()">${ICONS.back} ${t.back}</button>`
      : `<span class="brand-word"><span class="brand-dot"></span>${t.brand}</span>`;
    return `<header class="topbar">${left}${right}</header>`;
  }

  function bottomNav() {
    const t = L();
    const items = [
      ['map', t.tabs.map, ICONS.map],
      ['scan', t.tabs.scan, ICONS.scan],
      ['chat', t.tabs.chat, ICONS.chat],
      ['profile', t.tabs.profile, ICONS.farm]
    ];
    return `<nav class="bottom-nav">
      ${items.map(([id, label, icon]) =>
        `<button type="button" class="nav-item ${state.page === id ? 'active' : ''}" onclick="go('${id}')">${icon}<span>${label}</span></button>`
      ).join('')}
    </nav>`;
  }

  function renderKeyModal() {
    if (!state.showKeyModal) return '';
    const t = L();
    return `<div class="modal-backdrop" onclick="if(event.target===this)closeKeyModal()">
      <div class="modal-sheet screen-enter">
        <h2>${t.aiKeyTitle}</h2>
        <p class="sub">${t.aiKeySub}</p>
        <form onsubmit="saveApiKey(event)">
          <div class="field">
            <label for="geminiKeyInput">Gemini API Key</label>
            <input id="geminiKeyInput" class="input" type="password" dir="ltr" placeholder="AIza..." autocomplete="off">
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-secondary" onclick="closeKeyModal()">${t.cancel}</button>
            <button type="submit" class="btn">${t.saveKey}</button>
          </div>
        </form>
      </div>
    </div>`;
  }

  function render() {
    const t = L();
    document.documentElement.lang = state.lang;
    document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';

    const mainTabs = ['map', 'scan', 'chat', 'profile'];
    root.className = mainTabs.includes(state.page) ? 'has-nav' : '';

    let html = '';

    if (state.page === 'splash') {
      html = `<div class="splash">${palmSvg}<div class="splash-title">Waha · واحة</div></div>`;
      root.innerHTML = html;
      return;
    }

    if (state.page === 'languages') {
      html = `${topBar(false, 1)}
        <div class="onboard-body screen-enter">
          <h1>${t.chooseLang}</h1>
          <p class="sub">${t.chooseLangSub}</p>
          <div class="choice-list">
            ${[['en', 'English'], ['ar', 'العربية'], ['hi', 'हिन्दी']].map(([code, label]) =>
              `<button type="button" class="choice-card" aria-pressed="${state.lang === code}" onclick="setLang('${code}')">
                <span>${label}</span><span class="choice-check">${state.lang === code ? '✓' : ''}</span>
              </button>`
            ).join('')}
          </div>
        </div>
        <div class="onboard-footer"><button type="button" class="btn" onclick="go('welcome')">${t.next}</button></div>`;
    }

    if (state.page === 'welcome') {
      html = `${topBar(true, 2)}
        <div class="onboard-body screen-enter">
          <div class="palm-scene"><div class="palm-stage" aria-hidden="true"></div></div>
          <h1>${t.welcomeTitle}</h1>
          <p class="sub">${t.welcomeSub}</p>
        </div>
        <div class="onboard-footer"><button type="button" class="btn" onclick="go('guidance')">${t.next}</button></div>`;
    }

    if (state.page === 'guidance') {
      html = `${topBar(true, 3)}
        <div class="onboard-body screen-enter">
          <div class="advice-scene">
            <svg viewBox="0 0 336 166" aria-hidden="true">
              <rect width="336" height="166" rx="18" fill="#ece6cf"/>
              <polygon points="32,24 148,18 156,88 38,96" fill="#df6b62" stroke="#f6f6f1" stroke-width="3"/>
              <polygon points="164,18 294,32 284,122 172,110" fill="#98c9a3" stroke="#f6f6f1" stroke-width="3"/>
              <polygon points="40,108 156,100 164,150 48,154" fill="#eab664" stroke="#f6f6f1" stroke-width="3"/>
              <g class="alert-pin">
                <circle cx="96" cy="56" r="16" fill="#b42318"/>
                <text x="96" y="62" text-anchor="middle" fill="#fff" font-size="18" font-weight="800">!</text>
              </g>
            </svg>
            <div class="action-note">
              <h3>${t.guidanceCardTitle}</h3>
              <p class="sub" style="margin:4px 0 0;font-size:13.5px">${t.guidanceCardBody}</p>
            </div>
          </div>
          <h1>${t.guidanceTitle}</h1>
          <p class="sub">${t.guidanceSub}</p>
        </div>
        <div class="onboard-footer"><button type="button" class="btn" onclick="go('login')">${t.getStarted}</button></div>`;
    }

    if (state.page === 'login') {
      html = `${topBar(true, 0)}
        <div class="auth-wrap screen-enter">
          <div class="auth-mark" aria-hidden="true">${palmSvg}</div>
          <h1>${t.authTitle}</h1>
          <p class="sub">${t.authSub}</p>
          ${state.authError ? `<div class="banner-error">${esc(state.authError)}</div>` : ''}
          <form onsubmit="submitPhoneAuth(event)">
            <div class="field">
              <label for="phoneInput">${t.phoneLabel}</label>
              <input id="phoneInput" class="input" type="tel" dir="ltr" inputmode="tel" autocomplete="tel" placeholder="+971 50 123 4567" required>
            </div>
            <button type="submit" class="btn" ${state.authLoading ? 'disabled' : ''}>${t.sendOtp}</button>
          </form>
          <div class="divider">${t.or}</div>
          <div class="auth-methods">
            <button type="button" class="btn btn-secondary" onclick="loginGoogle()" ${state.authLoading ? 'disabled' : ''}>${ICONS.google} ${t.continueGoogle}</button>
            <button type="button" class="btn btn-secondary" onclick="go('email')" ${state.authLoading ? 'disabled' : ''}>${t.continueEmail}</button>
            <button type="button" class="btn btn-soft" onclick="loginGuest()" ${state.authLoading ? 'disabled' : ''}>${t.continueGuest}</button>
          </div>
        </div>`;
    }

    if (state.page === 'phone_otp') {
      html = `${topBar(true, 0)}
        <div class="auth-wrap screen-enter">
          <h1>${t.otpTitle}</h1>
          <p class="sub">${t.otpSub} <strong dir="ltr">${esc(state.pendingPhone)}</strong></p>
          ${state.authError ? `<div class="banner-error">${esc(state.authError)}</div>` : ''}
          <form onsubmit="submitOtpCode(event)">
            <div class="field">
              <input id="otpInput" class="input" type="text" dir="ltr" inputmode="numeric" maxlength="6" placeholder="123456" required>
            </div>
            <button type="submit" class="btn" ${state.authLoading ? 'disabled' : ''}>${t.verifyCode}</button>
          </form>
        </div>`;
    }

    if (state.page === 'email') {
      html = `${topBar(true, 0)}
        <div class="auth-wrap screen-enter">
          <h1>${state.emailSignUp ? t.createAccount : t.continueEmail}</h1>
          <p class="sub">${t.authSub}</p>
          ${state.authError ? `<div class="banner-error">${esc(state.authError)}</div>` : ''}
          <form onsubmit="submitEmailAuth(event)">
            <div class="field">
              <label for="emailInput">${t.emailLabel}</label>
              <input id="emailInput" class="input" type="email" dir="ltr" autocomplete="email" placeholder="farmer@example.com" required>
            </div>
            <div class="field">
              <label for="passInput">${t.passLabel}</label>
              <input id="passInput" class="input" type="password" dir="ltr" minlength="6" required>
            </div>
            <button type="submit" class="btn" ${state.authLoading ? 'disabled' : ''}>${state.emailSignUp ? t.createAccount : t.signIn}</button>
          </form>
          <button type="button" class="btn btn-ghost" style="margin-top:10px" onclick="toggleEmailMode()">
            ${state.emailSignUp ? t.switchToSignIn : t.switchToSignUp}
          </button>
        </div>`;
    }

    if (state.page === 'setup') {
      const farms = state.farms.length ? state.farms : (state.farms = window.WahaModel.getFarms());
      const curFarm = activeFarm();
      html = `${topBar(true, 0)}
        <div class="screen-enter">
          <h1>${t.setupTitle}</h1>
          <p class="sub">${t.setupSub}</p>
          <form onsubmit="saveSetup(event)">
            <div class="card">
              <div class="field">
                <label for="farmAreaSelect">${t.areaLabel}</label>
                <select id="farmAreaSelect" class="select-input" onchange="setSetupField('farmId', this.value)">
                  ${farms.map(f => `<option value="${f.id}" ${f.id === state.farmId ? 'selected' : ''}>${esc(f.name[state.lang] || f.name.en)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label for="farmNameInput">${t.farmNameLabel}</label>
                <input id="farmNameInput" class="input" maxlength="50" value="${esc(state.customFarmName || (curFarm.name[state.lang] || curFarm.name.en))}">
              </div>
              <div class="field">
                <label>${t.cropLabel}</label>
                <div class="chip-grid">
                  ${Object.entries(t.crops).map(([k, lbl]) =>
                    `<button type="button" class="chip-opt" aria-pressed="${state.crop === k}" onclick="setSetupField('crop','${k}')">${lbl}</button>`
                  ).join('')}
                </div>
              </div>
              <div class="field" style="margin-bottom:0">
                <label>${t.irrigationLabel}</label>
                <div class="chip-grid">
                  ${Object.entries(t.irrigations).map(([k, lbl]) =>
                    `<button type="button" class="chip-opt" aria-pressed="${state.irrigation === k}" onclick="setSetupField('irrigation','${k}')">${lbl}</button>`
                  ).join('')}
                </div>
              </div>
            </div>
            <div style="margin-top:16px">
              <button type="submit" class="btn">${t.openMap}</button>
            </div>
          </form>
        </div>`;
    }

    if (state.page === 'map') {
      const farm = activeFarm();
      const plot = activePlot();
      const pred = plot.prediction;
      const cacheKey = `${plot.id}_${state.crop}_${state.irrigation}_${state.lang}`;
      const cachedAi = state.aiBriefCache[cacheKey];
      const adviceText = cachedAi ? cachedAi.text : localActionableAdvice(plot);
      const driverText = pred.drivers.map(k => t.drivers[k]).join(' ');
      const tierLabel = t.tiers[pred.tierKey];

      html = `${topBar(false, 0)}
        <div class="screen-enter">
          <div class="farm-header-meta">
            <span class="meta-pill">${esc(farm.area[state.lang] || farm.area.en)}</span>
            <span class="meta-pill">${t.crops[state.crop]} · ${t.irrigations[state.irrigation]}</span>
          </div>
          <h1>${esc(farmDisplayName(farm))}</h1>
          <p class="sub" style="margin-bottom:12px">${t.mapHint}</p>

          <div class="map-card">
            ${farmMapSvg(farm, false)}
            <div class="plot-strip">
              ${farm.plots.map((p, i) => `
                <button type="button" class="plot-chip ${i === state.plotIdx ? 'active' : ''}" onclick="pickPlot(${i})">
                  <span class="dot ${p.prediction.tierKey}"></span>
                  <span>${esc(plotDisplayName(p))}</span>
                </button>
              `).join('')}
            </div>
          </div>

          <div class="card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
              <div>
                <div style="font-size:13px;color:var(--ink-2);font-weight:600">${esc(plotDisplayName(plot))}</div>
                <h2 style="margin-top:2px">${tierLabel}</h2>
              </div>
              <span class="tier-badge ${pred.tierKey}"><span class="dot ${pred.tierKey}"></span>${tierLabel}</span>
            </div>

            <p class="sub" style="margin:6px 0 12px;font-size:14px">${esc(t.tierDesc[pred.tierKey])}</p>

            <div class="driver-box">
              <strong>${t.whyFlagged}:</strong> ${driverText}
            </div>

            <div class="ai-guidance-card">
              <div class="ai-guidance-head">
                <strong style="font-size:13.5px;color:var(--brand)">${t.whatToDo}</strong>
                ${audioButton('plot_' + plot.id, adviceText)}
              </div>
              <div style="font-size:14.5px;line-height:1.48">${esc(adviceText)}</div>
            </div>

            <div class="btn-row">
              <button type="button" class="btn" onclick="go('guide')">${ICONS.nav} ${t.guideMe}</button>
              <button type="button" class="btn btn-secondary" onclick="go('chat')">${t.askAboutPlot}</button>
            </div>
          </div>
        </div>
        ${bottomNav()}`;
    }

    if (state.page === 'guide') {
      const farm = activeFarm();
      const plot = activePlot();
      const myLat = state.gps ? state.gps.lat : farm.center[1];
      const myLon = state.gps ? state.gps.lon : farm.center[0];
      const distM = Math.round(window.WahaModel.haversineMeters(myLat, myLon, plot.lat, plot.lon));
      const bearing = Math.round(window.WahaModel.bearingDeg(myLat, myLon, plot.lat, plot.lon));

      html = `${topBar(true, 0)}
        <div class="screen-enter">
          <span class="meta-pill">${t.walkingTitle}</span>
          <h1 style="margin-top:8px">${esc(plotDisplayName(plot))}</h1>
          <p class="sub">${state.gps ? t.gpsLocked : t.gpsSimulated}</p>

          <div class="card compass-card">
            <div>
              <div class="metric-label">${t.distanceAway}</div>
              <div class="metric-value num" style="font-size:28px">${distM > 1000 ? (distM / 1000).toFixed(1) + ' km' : distM + ' m'}</div>
              <div style="font-size:13px;color:var(--ink-2);margin-top:4px">${esc(farmDisplayName(farm))}</div>
            </div>
            <div class="compass-dial">
              <svg class="compass-arrow" style="transform:rotate(${bearing}deg)" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2L19 20l-7-4-7 4z"/>
              </svg>
            </div>
          </div>

          <div class="map-card">${farmMapSvg(farm, true)}</div>

          ${state.arrived ? `<div class="banner-info"><strong>${t.arrivedTitle}</strong><br>${t.arrivedSub}</div>` : ''}

          <div class="btn-row">
            <button type="button" class="btn" onclick="state.arrived=true;render()">${t.imHere}</button>
            <button type="button" class="btn btn-secondary" onclick="go('map')">${t.backToMap}</button>
          </div>
        </div>`;
    }

    if (state.page === 'scan') {
      const farms = state.farms.length ? state.farms : (state.farms = window.WahaModel.getFarms());
      html = `${topBar(false, 0)}
        <div class="screen-enter">
          <h1>${t.scanTitle}</h1>
          <p class="sub">${t.scanSub}</p>

          <div class="card" style="margin-bottom:14px">
            <button type="button" class="btn" onclick="runGpsScan()">${ICONS.scan} ${t.scanGpsBtn}</button>
            ${state.scanResult ? `
              <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
                <div style="display:flex;justify-content:space-between;align-items:center">
                  <strong>${t.scanResultTitle}</strong>
                  <span class="tier-badge ${state.scanResult.prediction.tierKey}">${t.tiers[state.scanResult.prediction.tierKey]}</span>
                </div>
                <div style="margin-top:6px;font-size:13.5px;color:var(--ink-2)">
                  ${esc(t.tierDesc[state.scanResult.prediction.tierKey])}
                </div>
              </div>
            ` : ''}
          </div>

          <div>
            ${farms.map(f => {
              const highCount = f.plots.filter(p => p.prediction.tier === 2).length;
              return `<button type="button" class="farm-item ${f.id === state.farmId ? 'active' : ''}" onclick="selectFarmHub('${f.id}')">
                <div>
                  <h3>${esc(f.name[state.lang] || f.name.en)}</h3>
                  <div style="font-size:13px;color:var(--ink-2)">${esc(f.area[state.lang] || f.area.en)} · ${f.plots.length} ${t.plotsCount}</div>
                </div>
                <span class="tier-badge ${highCount > 0 ? 'high' : 'low'}">${highCount > 0 ? highCount + ' !' : 'OK'}</span>
              </button>`;
            }).join('')}
          </div>
        </div>
        ${bottomNav()}`;
    }

    if (state.page === 'chat') {
      const plot = activePlot();
      const pred = plot.prediction;
      html = `${topBar(false, 0)}
        <div class="screen-enter">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px">
            <span class="meta-pill">${esc(plotDisplayName(plot))} · ${esc(t.tiers[pred.tierKey])}</span>
            ${!state.geminiStatus.configured ? `<button type="button" class="audio-btn" onclick="openKeyModal()">+ ${t.aiKeyTitle}</button>` : ''}
          </div>
          <h1>${t.askTitle}</h1>
          <p class="sub">${t.askSub}</p>

          <div class="quick-chips">
            ${t.quickPrompts.map((q, i) => `<button type="button" class="quick-chip" onclick="askQuick(${i})">${esc(q)}</button>`).join('')}
          </div>

          <div class="chat-list">
            ${state.turns.map((turn, idx) => {
              if (turn.role === 'user') return `<div class="bubble user">${esc(turn.text)}</div>`;
              return `<div class="bubble ai">
                <div>${esc(turn.text)}</div>
                <div class="bubble-foot">
                  <span>${esc(t.brand)}</span>
                  ${audioButton('chat_' + idx, turn.text)}
                </div>
              </div>`;
            }).join('')}
            ${state.chatLoading ? `<div class="bubble ai">${t.thinking}</div>` : ''}
          </div>

          <form class="composer" onsubmit="sendChat(event)">
            <button type="button" class="mic-btn ${state.voiceState === 'listening' ? 'active' : ''}" aria-label="Voice" onclick="triggerVoice()">${ICONS.mic}</button>
            <input id="chatInput" placeholder="${state.voiceState === 'listening' ? t.listening : t.inputPlaceholder}">
            <button type="submit" class="btn btn-sm">${t.send}</button>
          </form>
        </div>
        ${bottomNav()}`;
    }

    if (state.page === 'profile') {
      const accountText = state.auth.email || state.auth.phone || (state.auth.isAnonymous ? t.guestBadge : t.guestBadge);
      html = `${topBar(false, 0)}
        <div class="screen-enter">
          <h1>${t.tabs.profile}</h1>
          <p class="sub">${t.farmTagline}</p>

          <div class="card">
            <h3>${t.accountStatus}</h3>
            <p class="sub" style="margin-bottom:10px">${esc(accountText)} ${state.auth.firebaseReady ? '· Firebase' : ''}</p>
            <button type="button" class="btn btn-secondary btn-sm" onclick="signOutUser()">${t.signOut}</button>
          </div>

          <div class="card">
            <h3>${t.aiKeyTitle}</h3>
            <p class="sub" style="margin-bottom:10px">${state.geminiStatus.configured ? `${t.aiKeyConfigured} (${esc(state.geminiStatus.masked)})` : t.aiKeyMissing}</p>
            <button type="button" class="btn btn-soft btn-sm" onclick="openKeyModal()">${t.saveKey}</button>
          </div>

          <div class="card">
            <div class="field">
              <label>${t.languageLabel}</label>
              <select class="select-input" onchange="setLang(this.value)">
                ${langs.map((c, i) => `<option value="${c}" ${state.lang === c ? 'selected' : ''}>${['English', 'العربية', 'हिन्दी'][i]}</option>`).join('')}
              </select>
            </div>
            <button type="button" class="btn btn-secondary" onclick="go('setup')">${t.setupTitle}</button>
          </div>
        </div>
        ${bottomNav()}`;
    }

    html += renderKeyModal();
    root.innerHTML = html;

    if (state.page === 'welcome' && typeof window.animatePalm === 'function') {
      const stage = root.querySelector('.palm-stage');
      if (stage) window.animatePalm(stage);
    }
    if (state.page === 'map') {
      const p = activePlot();
      if (p) fetchPlotAiBrief(p);
    }
    if (state.page === 'chat' && state.turns.length) {
      window.scrollTo(0, document.body.scrollHeight);
    }
  }

  refreshNativeStatus();
  render();

  setTimeout(() => {
    refreshNativeStatus();
    if (state.auth.signedIn && localStorage.getItem('waha_setup_done') === '1') {
      window.go('map');
    } else {
      window.go('languages');
    }
  }, 1250);
})();
