/* =========================================================
   Traductor ES ⇄ EN
   Traducción online con proveedores de respaldo,
   dictado por voz (Web Speech API) y lectura en voz alta.
   ========================================================= */

(function () {
  'use strict';

  var MAX_CHARS = 500;
  var STORE_KEY = 'traductor.es-en.v1';
  var CACHE_LIMIT = 60;

  var LANGS = {
    es: { name: 'Español', code: 'es-ES', badge: 'ES', placeholder: 'Escribe en español o toca Dictar…' },
    en: { name: 'English', code: 'en-US', badge: 'EN', placeholder: 'Escribe en inglés o toca Dictar…' }
  };

  /* ---------- Estado ---------- */

  var state = {
    from: 'es',
    to: 'en',
    auto: true,
    theme: 'light',
    history: [],
    cache: {}
  };

  var current = { text: '', from: 'es', to: 'en' };

  /* ---------- Referencias ---------- */

  var els = {
    source: document.getElementById('sourceText'),
    target: document.getElementById('targetText'),
    charCount: document.getElementById('charCount'),
    statusText: document.getElementById('statusText'),
    fromPill: document.getElementById('fromPill'),
    toPill: document.getElementById('toPill'),
    swapBtn: document.getElementById('swapBtn'),
    translateBtn: document.getElementById('translateBtn'),
    micBtn: document.getElementById('micBtn'),
    listening: document.getElementById('listening'),
    listeningText: document.getElementById('listeningText'),
    bars: Array.prototype.slice.call(document.querySelectorAll('#eq i')),
    cardNote: document.getElementById('cardNote'),
    speakSourceBtn: document.getElementById('speakSourceBtn'),
    speakTargetBtn: document.getElementById('speakTargetBtn'),
    clearBtn: document.getElementById('clearBtn'),
    copyBtn: document.getElementById('copyBtn'),
    themeBtn: document.getElementById('themeBtn'),
    autoToggle: document.getElementById('autoToggle'),
    historySection: document.getElementById('historySection'),
    historyList: document.getElementById('historyList'),
    clearHistoryBtn: document.getElementById('clearHistoryBtn'),
    offlineChip: document.getElementById('offlineChip'),
    downloadBtn: document.getElementById('downloadModelBtn'),
    deleteBtn: document.getElementById('deleteModelBtn'),
    modelProgress: document.getElementById('modelProgress'),
    modelProgressBar: document.getElementById('modelProgressBar'),
    toast: document.getElementById('toast')
  };

  /* ---------- Utilidades ---------- */

  function decodeEntities(str) {
    var ta = document.createElement('textarea');
    ta.innerHTML = str;
    return ta.value;
  }

  function normalize(str) {
    return (str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  var toastTimer = null;
  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove('is-visible');
    }, 2600);
  }

  function setStatus(text, kind) {
    els.statusText.textContent = text;
    els.statusText.classList.toggle('is-busy', kind === 'busy');
    els.statusText.classList.toggle('is-error', kind === 'error');
  }

  function updateCount() {
    els.charCount.textContent = String(els.source.value.length);
  }

  /* ---------- Persistencia ---------- */

  function loadState() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (saved.theme === 'dark' || saved.theme === 'light') state.theme = saved.theme;
      if (typeof saved.auto === 'boolean') state.auto = saved.auto;
      if (saved.from === 'es' || saved.from === 'en') state.from = saved.from;
      if (saved.to === 'es' || saved.to === 'en') state.to = saved.to;
      if (state.from === state.to) state.to = state.from === 'es' ? 'en' : 'es';
      if (Array.isArray(saved.history)) {
        state.history = saved.history.filter(function (item) {
          return item && typeof item.src === 'string' && typeof item.tgt === 'string' &&
            LANGS[item.from] && LANGS[item.to];
        }).slice(0, 40);
      }
      if (saved.cache && typeof saved.cache === 'object') state.cache = saved.cache;
    } catch (e) {
      /* almacenamiento no disponible: se continúa sin persistencia */
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        from: state.from,
        to: state.to,
        auto: state.auto,
        theme: state.theme,
        history: state.history,
        cache: state.cache
      }));
    } catch (e) {
      /* cuota llena o modo privado */
    }
  }

  function trimCache() {
    var keys = Object.keys(state.cache);
    if (keys.length <= CACHE_LIMIT) return;
    keys.slice(0, keys.length - CACHE_LIMIT).forEach(function (key) {
      delete state.cache[key];
    });
  }

  /* ---------- Tema ---------- */

  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    var use = els.themeBtn.querySelector('use');
    if (use) use.setAttribute('href', theme === 'dark' ? '#i-sun' : '#i-moon');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#05110f' : '#0e7c6b');
  }

  /* ---------- Dirección ---------- */

  function renderDirection() {
    var f = LANGS[state.from];
    var t = LANGS[state.to];
    els.fromPill.innerHTML = '<span class="badge">' + f.badge + '</span><span class="lang-name">' + f.name + '</span>';
    els.toPill.innerHTML = '<span class="badge">' + t.badge + '</span><span class="lang-name">' + t.name + '</span>';
    els.source.placeholder = f.placeholder;
  }

  /* ---------- Traducción ---------- */

  function fetchJSON(url, ms) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, ms || 9000);
    return fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .finally(function () { clearTimeout(timer); });
  }

  /* Varios proveedores: el último que funcionó se intenta primero,
     y si falla se cae al siguiente sin que el usuario lo note. */
  var PROVIDER_IDS = ['google', 'google-alt', 'mymemory'];
  var preferredProvider = 'google';

  var providers = {
    google: function (text, from, to) {
      var url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + from +
        '&tl=' + to + '&dt=t&q=' + encodeURIComponent(text);
      return fetchJSON(url, 9000).then(function (data) {
        if (!Array.isArray(data) || !Array.isArray(data[0]) || !Array.isArray(data[0][0])) {
          throw new Error('shape');
        }
        var out = data[0].map(function (seg) { return (seg && seg[0]) || ''; }).join('').trim();
        if (!out) throw new Error('empty');
        return out;
      });
    },

    'google-alt': function (text, from, to) {
      var url = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=' + from +
        '&tl=' + to + '&q=' + encodeURIComponent(text);
      return fetchJSON(url, 9000).then(function (data) {
        if (!Array.isArray(data)) throw new Error('shape');
        var out = data.map(function (part) {
          if (typeof part === 'string') return part;
          if (Array.isArray(part)) return part[0] || '';
          return '';
        }).join('').trim();
        if (!out) throw new Error('empty');
        return out;
      });
    },

    mymemory: function (text, from, to) {
      var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) +
        '&langpair=' + from + '%7C' + to;
      return fetchJSON(url, 7000).then(function (data) {
        if (data && data.quotaFinished) throw new Error('quota');
        var out = data && data.responseData && data.responseData.translatedText;
        if (typeof out !== 'string' || !out.trim()) throw new Error('empty');
        if (/MYMEMORY WARNING/i.test(out)) throw new Error('quota');
        if (data.responseStatus && Number(data.responseStatus) !== 200) throw new Error('status');
        return decodeEntities(out).trim();
      });
    }
  };

  function orderedProviderIds() {
    return PROVIDER_IDS.slice().sort(function (a, b) {
      if (a === preferredProvider) return -1;
      if (b === preferredProvider) return 1;
      return 0;
    });
  }

  function translateViaProviders(text, from, to) {
    var ids = orderedProviderIds();
    var index = 0;

    function next() {
      if (index >= ids.length) return Promise.reject(new Error('all providers failed'));
      var id = ids[index++];
      return Promise.resolve()
        .then(function () { return providers[id](text, from, to); })
        .then(function (out) {
          preferredProvider = id;
          return out;
        })
        .catch(function (err) {
          console.warn('[traductor] proveedor sin respuesta:', id, err && err.message);
          return next();
        });
    }

    return next();
  }

  var reqId = 0;

  function translate(opts) {
    opts = opts || {};
    var text = els.source.value.trim();

    if (!text) {
      setStatus('Escribe o dicta algo primero', 'error');
      if (!opts.silent) toast('Escribe o dicta algo primero');
      els.source.focus();
      return;
    }

    var from = state.from;
    var to = state.to;
    var key = from + '>' + to + '|' + text;

    if (state.cache[key]) {
      renderTarget(state.cache[key], from, to);
      setStatus('Guardado');
      return;
    }

    var myId = ++reqId;
    setBusy(true);

    function finish(out, engine) {
      if (myId !== reqId) return;
      renderTarget(out, from, to);
      state.cache[key] = out;
      trimCache();
      addHistory(from, to, text, out);
      saveState();
      setStatus(engine === 'local' ? 'Listo · modelo local' : 'Listo');

      if (normalize(out) === normalize(text) && text.length > 3) {
        toast('El texto ya parece estar en ' + LANGS[to].name + '. Usa ⇄ para cambiar la dirección.');
      }
    }

    function viaLocal() {
      setStatus(navigator.onLine ? 'Servicio online caído · usando modelo local' : 'Sin conexión · modelo local', 'busy');
      return localTranslate(text, from, to, onModelProgress).then(function (out) {
        finish(out, 'local');
      });
    }

    if (!navigator.onLine) {
      viaLocal().catch(function (err) {
        if (myId !== reqId) return;
        console.warn('[traductor] modelo local no disponible:', err && err.message);
        setStatus('Sin conexión', 'error');
        toast('Sin conexión y el modelo local no está descargado. Conéctate y descárgalo en «Traducción sin conexión».');
      }).finally(function () {
        if (myId === reqId) setBusy(false);
      });
      return;
    }

    setStatus('Traduciendo…', 'busy');

    translateViaProviders(text, from, to).then(function (out) {
      finish(out, 'online');
    }).catch(function (err) {
      if (myId !== reqId) return;
      console.warn('[traductor] proveedores online sin respuesta, probando modelo local:', err && err.message);
      return viaLocal().catch(function () {
        if (myId !== reqId) return;
        setStatus('No se pudo traducir', 'error');
        toast('No se pudo traducir. Revisa tu conexión e inténtalo de nuevo.');
      });
    }).finally(function () {
      if (myId === reqId) setBusy(false);
    });
  }

  function setBusy(busy) {
    els.translateBtn.classList.toggle('is-loading', busy);
    els.translateBtn.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function renderTarget(text, from, to) {
    current = { text: text, from: from, to: to };
    els.target.textContent = text;
    els.target.classList.remove('is-empty');
  }

  function resetTarget() {
    current = { text: '', from: state.from, to: state.to };
    els.target.textContent = '';
    var p = document.createElement('p');
    p.className = 'placeholder';
    p.textContent = 'La traducción aparecerá aquí…';
    els.target.appendChild(p);
    els.target.classList.add('is-empty');
  }

  /* ---------- Historial ---------- */

  function addHistory(from, to, src, tgt) {
    if (!src || !tgt) return;
    state.history = state.history.filter(function (item) {
      return !(item.from === from && item.to === to && item.src === src);
    });
    state.history.unshift({ from: from, to: to, src: src, tgt: tgt, ts: Date.now() });
    state.history = state.history.slice(0, 40);
    renderHistory();
  }

  function renderHistory() {
    var list = els.historyList;
    list.textContent = '';
    els.historySection.hidden = state.history.length === 0;

    state.history.forEach(function (item, index) {
      var li = document.createElement('li');
      li.className = 'history-item';

      var main = document.createElement('button');
      main.type = 'button';
      main.className = 'history-main';
      main.dataset.index = String(index);

      var src = document.createElement('span');
      src.className = 'history-src';
      src.textContent = item.src;

      var tgt = document.createElement('span');
      tgt.className = 'history-tgt';
      tgt.textContent = LANGS[item.to].badge + ' · ' + item.tgt;

      main.append(src, tgt);

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'history-del';
      del.dataset.del = String(index);
      del.setAttribute('aria-label', 'Eliminar esta entrada del historial');
      del.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#i-x"/></svg>';

      li.append(main, del);
      list.append(li);
    });
  }

  /* ---------- Voz: lectura ---------- */

  var voices = [];

  function refreshVoices() {
    try {
      voices = window.speechSynthesis ? (window.speechSynthesis.getVoices() || []) : [];
    } catch (e) {
      voices = [];
    }
  }

  var VOICE_PREFS = {
    es: ['Google español', 'Mónica', 'Monica', 'Paulina', 'Sabina', 'Helena', 'Elvira', 'Lucia', 'Laura'],
    en: ['Google US English', 'Samantha', 'Aria', 'Jenny', 'Zira', 'Daniel', 'Google UK English Female']
  };

  function pickVoice(langKey) {
    var prefix = LANGS[langKey].code.slice(0, 2);
    var pool = voices.filter(function (voice) {
      return (voice.lang || '').toLowerCase().replace('_', '-').indexOf(prefix) === 0;
    });
    if (!pool.length) return null;

    /* Sin conexión, las voces "Google" no responden: se usa la voz instalada en el sistema. */
    if (!navigator.onLine) {
      var installed = pool.filter(function (voice) { return voice.localService; });
      if (installed.length) return installed[0];
    }

    var prefs = VOICE_PREFS[langKey] || [];
    for (var i = 0; i < prefs.length; i++) {
      var needle = prefs[i].toLowerCase();
      var hit = pool.filter(function (voice) {
        return (voice.name || '').toLowerCase().indexOf(needle) !== -1;
      })[0];
      if (hit) return hit;
    }
    return pool.filter(function (voice) { return voice.localService; })[0] || pool[0];
  }

  function clearSpeakingStates() {
    els.speakSourceBtn.classList.remove('is-speaking');
    els.speakTargetBtn.classList.remove('is-speaking');
  }

  function speak(text, langKey, btn) {
    if (!('speechSynthesis' in window)) {
      toast('Este navegador no permite la lectura en voz alta');
      return;
    }
    text = (text || '').trim();
    if (!text) {
      toast('No hay texto para escuchar');
      return;
    }

    var synth = window.speechSynthesis;
    synth.cancel();
    clearSpeakingStates();

    var utterance = new SpeechSynthesisUtterance(text.slice(0, 700));
    utterance.lang = LANGS[langKey].code;
    utterance.rate = 0.97;
    utterance.pitch = 1;
    utterance.volume = 1;

    if (!voices.length) refreshVoices();
    var voice = pickVoice(langKey);
    if (voice) utterance.voice = voice;

    if (btn) {
      btn.classList.add('is-speaking');
      utterance.onend = function () { btn.classList.remove('is-speaking'); };
      utterance.onerror = function () { btn.classList.remove('is-speaking'); };
    }

    synth.speak(utterance);
    if (synth.paused) synth.resume();
  }

  /* ---------- Voz: dictado ---------- */

  var SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

  var dict = {
    active: false,
    rec: null,
    base: '',
    stream: null,
    ctx: null,
    analyser: null,
    buffer: null,
    raf: 0,
    peak: 0,
    sessionStart: 0,
    shortEnds: 0,
    hadResult: false,
    audioWarned: false,
    voiceWarned: false,
    captureRetry: false,
    fatal: null
  };

  var DICT_ERRORS = {
    'not-allowed': 'Micrófono bloqueado. Abre el candado de la barra de direcciones y permite el micrófono.',
    'service-not-allowed': 'El navegador bloqueó el servicio de dictado. Revisa los permisos del micrófono.',
    'audio-capture': 'No se encontró un micrófono disponible en este equipo.',
    'network': 'El dictado necesita internet: el audio se envía al servicio de voz del navegador.',
    'no-speech': 'No se detectó voz. Acércate al micrófono y habla con claridad.',
    'language-not-supported': 'El idioma de dictado no está disponible en este equipo.',
    'bad-grammar': 'El servicio de voz rechazó la solicitud. Inténtalo otra vez.'
  };

  function setNote(text, kind) {
    if (!els.cardNote) return;
    if (!text) {
      els.cardNote.hidden = true;
      els.cardNote.textContent = '';
      els.cardNote.className = 'card-note';
      return;
    }
    els.cardNote.hidden = false;
    els.cardNote.textContent = text;
    els.cardNote.className = 'card-note' + (kind ? ' is-' + kind : '');
  }

  function showListenBar(text) {
    els.listening.hidden = false;
    els.listeningText.textContent = text;
  }

  function hideListenBar() {
    els.listening.hidden = true;
    els.bars.forEach(function (bar) { bar.style.height = '4px'; });
  }

  function micErrorMessage(err) {
    var name = (err && err.name) || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return 'Micrófono bloqueado por el navegador o por Windows. Permite el acceso y revisa Privacidad › Micrófono.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No hay ningún micrófono conectado a este equipo.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'El micrófono está siendo usado por otra aplicación.';
    }
    return 'No se pudo acceder al micrófono.';
  }

  /* Abre el micrófono para verificar que llega audio y alimentar el medidor. */
  function openMeter() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.resolve(false);
    }
    return navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      dict.stream = stream;
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return true;
      dict.ctx = new AudioCtx();
      var source = dict.ctx.createMediaStreamSource(stream);
      var analyser = dict.ctx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      dict.analyser = analyser;
      dict.buffer = new Uint8Array(analyser.fftSize);
      return true;
    }).catch(function (err) {
      setNote(micErrorMessage(err), 'error');
      return false;
    });
  }

  function releaseMeter() {
    if (dict.raf) {
      cancelAnimationFrame(dict.raf);
      dict.raf = 0;
    }
    if (dict.stream) {
      dict.stream.getTracks().forEach(function (track) { track.stop(); });
      dict.stream = null;
    }
    if (dict.ctx && dict.ctx.state !== 'closed') {
      dict.ctx.close().catch(function () { });
      dict.ctx = null;
    }
    dict.analyser = null;
    dict.buffer = null;
    els.bars.forEach(function (bar) { bar.style.height = '4px'; });
  }

  function startMeter() {
    if (!dict.analyser) return;
    var weights = [0.55, 1, 1.35, 0.9, 0.5];

    function tick() {
      if (!dict.active || !dict.analyser) return;

      dict.analyser.getByteTimeDomainData(dict.buffer);
      var sum = 0;
      for (var i = 0; i < dict.buffer.length; i++) {
        var v = (dict.buffer[i] - 128) / 128;
        sum += v * v;
      }
      var rms = Math.sqrt(sum / dict.buffer.length);
      var level = Math.min(1, rms * 7);
      if (level > dict.peak) dict.peak = level;

      els.bars.forEach(function (bar, index) {
        var weight = weights[index] || 1;
        bar.style.height = (4 + Math.round(level * 10 * weight)) + 'px';
      });

      diagnose(level);
      dict.raf = requestAnimationFrame(tick);
    }

    dict.raf = requestAnimationFrame(tick);
  }

  function diagnose(level) {
    if (dict.hadResult) return;
    var elapsed = Date.now() - dict.sessionStart;

    if (!dict.audioWarned && elapsed > 3500 && dict.peak < 0.05) {
      dict.audioWarned = true;
      els.listeningText.textContent = 'Sin señal de audio';
      setNote('No llega audio del micrófono: revisa que no esté silenciado, el dispositivo de entrada de Windows y Privacidad › Micrófono.', 'warn');
      return;
    }

    if (!dict.voiceWarned && elapsed > 6500 && dict.peak >= 0.05) {
      dict.voiceWarned = true;
      els.listeningText.textContent = 'Se oye audio, pero no se reconoce voz';
      setNote('Se detecta audio pero el servicio no reconoce palabras. Acércate al micrófono, habla claro y evita ruido de fondo.', 'warn');
    }
  }

  function ensureRecognition() {
    if (!SpeechRec) return null;
    if (dict.rec) return dict.rec;

    var rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = function (event) {
      var interim = '';
      var finalText = '';
      for (var i = event.resultIndex; i < event.results.length; i++) {
        var result = event.results[i];
        var chunk = result[0] ? result[0].transcript : '';
        if (result.isFinal) finalText += chunk;
        else interim += chunk;
      }

      if (finalText) {
        dict.base = (dict.base + ' ' + finalText).replace(/\s+/g, ' ').replace(/^\s+/, '');
      }

      els.source.value = (dict.base + (interim ? ' ' + interim : '')).slice(0, MAX_CHARS);
      updateCount();

      if (finalText || interim) {
        dict.hadResult = true;
        dict.shortEnds = 0;
        els.listeningText.textContent = 'Escuchando… habla ahora';
        if (!els.cardNote.hidden && els.cardNote.classList.contains('is-warn')) setNote('');
      }
      if (finalText) scheduleAuto();
    };

    rec.onerror = function (event) {
      if (event.error === 'aborted') return;

      /* Si el micrófono está ocupado por el medidor, se libera y se reintenta una vez. */
      if (event.error === 'audio-capture' && dict.stream && !dict.captureRetry) {
        dict.captureRetry = true;
        releaseMeter();
        setTimeout(function () {
          if (!dict.active) return;
          try {
            dict.sessionStart = Date.now();
            dict.rec.start();
          } catch (err) {
            stopListening();
          }
        }, 350);
        return;
      }

      dict.fatal = event.error;

      if (event.error === 'no-speech' && dict.peak < 0.04) {
        setNote('El navegador no recibe audio: revisa que el micrófono no esté silenciado, que sea el dispositivo de entrada de Windows y que Chrome tenga permiso.', 'error');
        stopListening();
        return;
      }

      if (event.error === 'no-speech') {
        setNote('Se detecta audio pero no se reconocen palabras. Acércate al micrófono, habla claro y vuelve a intentarlo.', 'warn');
        stopListening();
        return;
      }

      setNote(DICT_ERRORS[event.error] || 'El dictado se detuvo inesperadamente.', 'error');
      stopListening();
    };

    rec.onend = function () {
      if (!dict.active || dict.fatal) return;

      var sessionMs = Date.now() - dict.sessionStart;
      if (sessionMs < 400) dict.shortEnds += 1;
      else dict.shortEnds = 0;

      /* Chrome cierra la sesión tras un silencio: se reanuda sin perder lo dictado. */
      if (dict.shortEnds < 3) {
        setTimeout(function () {
          if (!dict.active || dict.fatal) return;
          try {
            dict.sessionStart = Date.now();
            dict.rec.start();
          } catch (err) {
            stopListening();
          }
        }, 300);
        return;
      }

      stopListening();
      if (!dict.hadResult) {
        setNote('El dictado se cerró sin captar voz. Comprueba el micrófono y vuelve a intentarlo.', 'warn');
      }
    };

    dict.rec = rec;
    return rec;
  }

  function startListening() {
    if (dict.active) return;

    if (location.protocol === 'file:') {
      setNote('El dictado no funciona abriendo el archivo directamente. Sirve la carpeta con python -m http.server 8080 y entra a http://localhost:8080.', 'error');
      return;
    }
    if (!window.isSecureContext) {
      setNote('El dictado solo funciona en https o en localhost. Ábrela como http://localhost:8080.', 'error');
      return;
    }
    if (!SpeechRec) {
      setNote('Este navegador no admite dictado. Usa Chrome, Edge o Safari actualizados.', 'error');
      return;
    }

    if ('speechSynthesis' in window) window.speechSynthesis.cancel();

    dict.active = true;
    dict.base = els.source.value.trim() ? els.source.value.trim() + ' ' : '';
    dict.sessionStart = Date.now();
    dict.shortEnds = 0;
    dict.hadResult = false;
    dict.peak = 0;
    dict.audioWarned = false;
    dict.voiceWarned = false;
    dict.fatal = null;
    dict.captureRetry = false;

    setNote('');
    showListenBar('Escuchando… habla ahora');
    els.micBtn.classList.add('is-active');
    els.micBtn.setAttribute('aria-pressed', 'true');
    setStatus('Dictando', 'busy');

    openMeter().then(function () {
      if (!dict.active) return;
      startMeter();
      var rec = ensureRecognition();
      if (!rec) { stopListening(); return; }
      rec.lang = LANGS[state.from].code;
      try {
        dict.sessionStart = Date.now();
        rec.start();
      } catch (err) {
        if (err && err.name === 'InvalidStateError') return;
        dict.fatal = 'start';
        setNote('No se pudo iniciar el dictado. Recarga la página e inténtalo otra vez.', 'error');
        stopListening();
      }
    });
  }

  function stopListening(showIdle) {
    dict.active = false;

    if (dict.rec) {
      try { dict.rec.stop(); } catch (e) { /* ya detenido */ }
    }
    releaseMeter();
    hideListenBar();
    els.micBtn.classList.remove('is-active');
    els.micBtn.setAttribute('aria-pressed', 'false');
    if (showIdle !== false) setStatus('Listo');
  }

  /* ---------- Portapapeles ---------- */

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* sin soporte */ }
    document.body.removeChild(ta);
  }

  function copyTranslation() {
    if (!current.text) {
      toast('No hay traducción para copiar');
      return;
    }
    var done = function () { toast('Traducción copiada'); };
    var fail = function () {
      legacyCopy(current.text);
      toast('Traducción copiada');
    };

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(current.text).then(done).catch(fail);
    } else {
      fail();
    }
  }

  /* ---------- Intercambio ---------- */

  function swapLanguages() {
    var previousTarget = current.text;
    var hadTarget = !!previousTarget;
    var from = state.from;
    state.from = state.to;
    state.to = from;

    els.swapBtn.classList.add('is-swapping');
    setTimeout(function () { els.swapBtn.classList.remove('is-swapping'); }, 360);

    if (previousTarget) els.source.value = previousTarget.slice(0, MAX_CHARS);
    resetTarget();
    renderDirection();
    updateCount();
    refreshOfflineUI();
    saveState();

    if (state.auto && hadTarget && els.source.value.trim()) {
      translate();
    } else {
      setStatus('Listo');
    }
  }

  /* ---------- Auto traducción ---------- */

  var autoTimer = null;
  var lastTranslated = '';

  function scheduleAuto() {
    clearTimeout(autoTimer);
    if (!state.auto) return;
    var text = els.source.value.trim();
    if (text.length < 2 || text === lastTranslated) return;
    autoTimer = setTimeout(function () {
      lastTranslated = els.source.value.trim();
      translate({ silent: true });
    }, 850);
  }

  /* ---------- Motor local (traducción sin conexión) ---------- */

  var TRANSFORMERS_URL = 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/transformers.min.js';
  var MODEL_CACHE_NAME = 'transformers-cache';
  var transformersLib = null;
  var localEngines = { 'es>en': null, 'en>es': null };
  var modelState = { 'es>en': false, 'en>es': false, busy: false };
  var lastProgressPaint = 0;

  function currentDir() {
    return state.from + '>' + state.to;
  }

  function dirLabel() {
    return LANGS[state.from].badge + ' → ' + LANGS[state.to].badge;
  }

  function loadTransformers() {
    if (transformersLib) return Promise.resolve(transformersLib);
    return import(TRANSFORMERS_URL).then(function (mod) {
      mod.env.allowLocalModels = false;
      mod.env.useBrowserCache = true;
      transformersLib = mod;
      return mod;
    });
  }

  function modelIdFor(from, to) {
    return (from === 'es' && to === 'en') ? 'Xenova/opus-mt-es-en' : 'Xenova/opus-mt-en-es';
  }

  function onModelProgress(info) {
    if (!info || info.status !== 'progress' || !info.total) return;
    var pct = Math.min(99, Math.round((info.loaded / info.total) * 100));
    if (Date.now() - lastProgressPaint < 200) return;
    lastProgressPaint = Date.now();

    els.modelProgress.hidden = false;
    els.modelProgressBar.style.width = pct + '%';
    els.offlineChip.textContent = 'Descargando ' + pct + '%';
    els.offlineChip.className = 'chip is-busy';
    setStatus('Descargando modelo ' + pct + '%', 'busy');
  }

  function localTranslate(text, from, to, onProgress) {
    var dir = from + '>' + to;

    return loadTransformers().then(function (mod) {
      if (localEngines[dir]) return localEngines[dir];
      var options = { quantized: true };
      if (onProgress) options.progress_callback = onProgress;
      return mod.pipeline('translation', modelIdFor(from, to), options).then(function (pipe) {
        localEngines[dir] = pipe;
        return pipe;
      });
    }).then(function (pipe) {
      return pipe(text, { max_length: 512 });
    }).then(function (output) {
      var first = Array.isArray(output) ? output[0] : output;
      var translated = (first && (first.translation_text || first.generated_text)) || '';
      if (!String(translated).trim()) throw new Error('local-empty');
      return String(translated).trim();
    });
  }

  function refreshOfflineUI() {
    if (!els.downloadBtn) return;

    var dir = currentDir();
    var done = modelState[dir];
    var anyDone = modelState['es>en'] || modelState['en>es'];

    els.downloadBtn.textContent = done
      ? 'Modelo ' + dirLabel() + ' descargado'
      : 'Descargar modelo ' + dirLabel() + ' (≈115 MB)';
    els.downloadBtn.disabled = modelState.busy || done;
    els.deleteBtn.disabled = modelState.busy || !anyDone;

    if (modelState.busy) return;

    if (done) {
      els.offlineChip.textContent = 'Listo sin conexión';
      els.offlineChip.className = 'chip is-ok';
    } else {
      els.offlineChip.textContent = navigator.onLine ? 'Sin descargar' : 'Sin conexión';
      els.offlineChip.className = 'chip';
    }
    els.modelProgress.hidden = true;
    els.modelProgressBar.style.width = '0%';
  }

  function detectModels() {
    if (!('caches' in window)) {
      refreshOfflineUI();
      return Promise.resolve();
    }
    return caches.keys().then(function (names) {
      return Promise.all(names.map(function (name) {
        return caches.open(name).then(function (cache) {
          return cache.keys();
        }).then(function (requests) {
          requests.forEach(function (request) {
            if (request.url.indexOf('opus-mt-es-en') !== -1) modelState['es>en'] = true;
            if (request.url.indexOf('opus-mt-en-es') !== -1) modelState['en>es'] = true;
          });
        });
      }));
    }).then(refreshOfflineUI).catch(refreshOfflineUI);
  }

  function downloadModel() {
    if (modelState.busy) return;
    if (!navigator.onLine) {
      toast('Necesitas conexión para descargar el modelo');
      return;
    }

    var dir = currentDir();
    modelState.busy = true;
    refreshOfflineUI();
    els.modelProgress.hidden = false;
    setStatus('Descargando modelo…', 'busy');

    localTranslate('Hola, buenos días.', state.from, state.to, onModelProgress).then(function () {
      modelState[dir] = true;
      toast('Modelo listo: ya puedes traducir sin conexión');
    }).catch(function (err) {
      console.error('[traductor] descarga del modelo:', err);
      toast('No se pudo descargar el modelo. Inténtalo de nuevo.');
    }).finally(function () {
      modelState.busy = false;
      refreshOfflineUI();
      setStatus(navigator.onLine ? 'Listo' : 'Sin conexión');
    });
  }

  function deleteModels() {
    var jobs = [];
    if ('caches' in window) jobs.push(caches.delete(MODEL_CACHE_NAME));

    Promise.all(jobs).then(function () {
      localEngines['es>en'] = null;
      localEngines['en>es'] = null;
      modelState['es>en'] = false;
      modelState['en>es'] = false;
      refreshOfflineUI();
      toast('Modelos borrados del navegador');
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    navigator.serviceWorker.register('sw.js').catch(function (err) {
      console.warn('[traductor] service worker no registrado:', err && err.message);
    });
  }

  /* ---------- Eventos ---------- */

  function bind() {
    els.source.addEventListener('input', function () {
      updateCount();
      scheduleAuto();
    });

    els.source.addEventListener('keydown', function (event) {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        clearTimeout(autoTimer);
        lastTranslated = els.source.value.trim();
        translate();
      }
      if (event.key === 'Escape' && dict.active) stopListening();
    });

    els.translateBtn.addEventListener('click', function () {
      clearTimeout(autoTimer);
      lastTranslated = els.source.value.trim();
      translate();
    });

    els.swapBtn.addEventListener('click', swapLanguages);

    els.micBtn.addEventListener('click', function () {
      if (dict.active) stopListening();
      else startListening();
    });

    els.speakSourceBtn.addEventListener('click', function () {
      speak(els.source.value, state.from, els.speakSourceBtn);
    });

    els.speakTargetBtn.addEventListener('click', function () {
      speak(current.text, current.to, els.speakTargetBtn);
    });

    els.clearBtn.addEventListener('click', function () {
      els.source.value = '';
      updateCount();
      resetTarget();
      setStatus('Listo');
      els.source.focus();
    });

    els.copyBtn.addEventListener('click', copyTranslation);

    els.autoToggle.addEventListener('change', function () {
      state.auto = els.autoToggle.checked;
      saveState();
      toast(state.auto ? 'Traducción automática activada' : 'Traducción automática desactivada');
      if (state.auto && els.source.value.trim()) translate({ silent: true });
    });

    els.themeBtn.addEventListener('click', function () {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      saveState();
    });

    els.historyList.addEventListener('click', function (event) {
      var delBtn = event.target.closest('.history-del');
      if (delBtn) {
        var delIndex = Number(delBtn.dataset.del);
        state.history.splice(delIndex, 1);
        renderHistory();
        saveState();
        return;
      }

      var mainBtn = event.target.closest('.history-main');
      if (!mainBtn) return;

      var item = state.history[Number(mainBtn.dataset.index)];
      if (!item) return;

      state.from = item.from;
      state.to = item.to;
      els.source.value = item.src.slice(0, MAX_CHARS);
      updateCount();
      renderDirection();
      saveState();

      if (state.cache[item.from + '>' + item.to + '|' + item.src]) {
        renderTarget(item.tgt, item.from, item.to);
        setStatus('Guardado');
      } else {
        resetTarget();
        translate({ silent: true });
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    els.clearHistoryBtn.addEventListener('click', function () {
      state.history = [];
      renderHistory();
      saveState();
      toast('Historial borrado');
    });

    els.downloadBtn.addEventListener('click', downloadModel);
    els.deleteBtn.addEventListener('click', deleteModels);

    window.addEventListener('online', function () {
      setStatus('Listo');
      refreshOfflineUI();
    });
    window.addEventListener('offline', function () {
      setStatus('Sin conexión', 'error');
      refreshOfflineUI();
    });
  }

  /* ---------- Arranque ---------- */

  function init() {
    loadState();

    if (!localStorage.getItem(STORE_KEY)) {
      var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      state.theme = prefersDark ? 'dark' : 'light';
    }

    applyTheme(state.theme);
    els.autoToggle.checked = state.auto;
    renderDirection();
    renderHistory();
    resetTarget();
    updateCount();
    refreshOfflineUI();
    detectModels();
    registerServiceWorker();

    if (!SpeechRec) {
      els.micBtn.title = 'Este navegador no admite dictado: usa Chrome, Edge o Safari';
    }

    if (!('speechSynthesis' in window)) {
      els.speakSourceBtn.disabled = true;
      els.speakTargetBtn.disabled = true;
      els.speakSourceBtn.title = 'Lectura en voz alta no disponible';
      els.speakTargetBtn.title = 'Lectura en voz alta no disponible';
    } else {
      refreshVoices();
      if (typeof window.speechSynthesis.onvoiceschanged !== 'undefined') {
        window.speechSynthesis.onvoiceschanged = refreshVoices;
      }
    }

    bind();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
