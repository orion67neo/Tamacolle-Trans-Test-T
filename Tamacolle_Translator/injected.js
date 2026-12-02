(async function () {
  console.log('[Game Translator Pro] Khởi chạy lõi Chỉnh Sửa Cốt Truyện Realtime Pro...');

  // [ULTIMATE IOS FIX]: Tiêu diệt Service Worker của Game để không bị đánh chặn (FetchEvent.respondWith)
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then(regs => {
        for (let reg of regs) {
          reg.unregister();
          console.log('[Tamacolle] Đã gỡ bỏ Service Worker cũ của game để mở đường cho Google API.');
        }
      });
      navigator.serviceWorker.register = function() {
        console.warn('[Tamacolle] Đã chặn game đăng ký Service Worker mới để chống lỗi Load Failed.');
        return Promise.reject(new Error('SW blocked by Translator'));
      };
    }
  } catch (e) {}

  // [AUDIO RECOVERY FIX]: Tự động khôi phục âm thanh khi thoát app/tab rồi quay lại (iOS/Mobile/Desktop)
  (function initAudioRecovery() {
    const trackedAudioContexts = new Set();
    const playingMediaBeforeHide = new Set();

    function registerAudioContext(ctx) {
      if (!ctx || trackedAudioContexts.has(ctx)) return;
      trackedAudioContexts.add(ctx);
      try {
        ctx.addEventListener('statechange', () => {
          if (!document.hidden && (ctx.state === 'suspended' || ctx.state === 'interrupted')) {
            ctx.resume().catch(() => {});
          }
        });
      } catch (e) {}
    }

    function wrapAudioContextCtor(name) {
      const OrigCtor = window[name];
      if (!OrigCtor || OrigCtor._tmcpWrapped) return;
      const WrappedCtor = function (...args) {
        const ctx = new OrigCtor(...args);
        registerAudioContext(ctx);
        return ctx;
      };
      WrappedCtor.prototype = OrigCtor.prototype;
      Object.setPrototypeOf(WrappedCtor, OrigCtor);
      WrappedCtor._tmcpWrapped = true;
      window[name] = WrappedCtor;
    }

    try {
      wrapAudioContextCtor('AudioContext');
      wrapAudioContextCtor('webkitAudioContext');
    } catch (e) {}

    function collectCocosAudioContexts() {
      try {
        const ccSysCtx = window.cc && window.cc.sys && window.cc.sys.__audioSupport && window.cc.sys.__audioSupport.context;
        if (ccSysCtx) registerAudioContext(ccSysCtx);
        const ae = window.cc && window.cc.audioEngine;
        if (ae && ae._id2audio) {
          Object.values(ae._id2audio).forEach(audio => {
            if (audio && audio._context) registerAudioContext(audio._context);
          });
        }
      } catch (e) {}
    }

    function resumeAllAudio() {
      if (document.hidden) return;
      collectCocosAudioContexts();

      trackedAudioContexts.forEach(ctx => {
        try {
          if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
            ctx.resume().catch(() => {});
          }
        } catch (e) {}
      });

      if (playingMediaBeforeHide.size > 0) {
        playingMediaBeforeHide.forEach(media => {
          try {
            if (media && media.paused && !media.ended) {
              media.play().catch(() => {});
            }
          } catch (e) {}
        });
        playingMediaBeforeHide.clear();
      }
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        try {
          document.querySelectorAll('audio, video').forEach(el => {
            if (!el.paused && !el.ended) {
              playingMediaBeforeHide.add(el);
            }
          });
        } catch (e) {}
      } else {
        resumeAllAudio();
        setTimeout(resumeAllAudio, 150);
        setTimeout(resumeAllAudio, 500);
      }
    });

    ['pageshow', 'focus'].forEach(evt => {
      window.addEventListener(evt, () => {
        resumeAllAudio();
        setTimeout(resumeAllAudio, 200);
      });
    });

    // Trên iOS WebKit, trạng thái 'interrupted' thường cần một lần chạm tay để resume AudioContext
    ['touchstart', 'touchend', 'pointerdown', 'mousedown', 'keydown'].forEach(evt => {
      window.addEventListener(evt, resumeAllAudio, { capture: true, passive: true });
    });
  })();

  const CONFIG = {
    enabled: true,
    autoSaveDict: true,
    maxBatchSize: 20,
    timeoutMs: 15000,
    maxConcurrentBatches: 2
  };

  const STATS = {
    dictSize: 0,
    newlyAdded: 0,
    queueSize: 0,
    cacheHit: 0,
    cacheMiss: 0,
    isTranslating: false
  };

  const dictionaryMap = new Map();
  const storyMap = new Map();
  const normJpToStoryMap = new Map();
  let storyCounter = 0;

  let currentChapterId = "default_chapter";
  let currentChapterRemark = "";
  const chapterSeqCounterMap = new Map();
  let cachedActiveSpeakerInfo = null;

  let activeGeneration = Date.now();
  const pretranslatedBaseMap = new Map();

  // TRANSLATION LEARNING ENGINE MAPS
  const learnedPhrasesMap = new Map();
  const learnedTerminologyMap = new Map();
  const learnedPatternsMap = new Map();

  const pendingRequests = new Map();
  const untranslatedQueue = new Set();

  function syncLearningMaps(phrasesObj, termsObj, patternsObj) {
    if (phrasesObj) {
      learnedPhrasesMap.clear();
      Object.entries(phrasesObj).forEach(([k, v]) => { if (k && v) learnedPhrasesMap.set(k, v); });
    }
    if (termsObj) {
      learnedTerminologyMap.clear();
      Object.entries(termsObj).forEach(([k, v]) => { if (k && v) learnedTerminologyMap.set(k, v); });
    }
    if (patternsObj) {
      learnedPatternsMap.clear();
      Object.entries(patternsObj).forEach(([k, v]) => { if (k && v) learnedPatternsMap.set(k, v); });
    }
  }

  const DUMMY_JAPANESE_PATTERNS = [
    'あいうえおかきくけこ',
    'たちつてとなにぬねの',
    'アイウエオカキクケコ',
    'タチツテトナニヌネノ'
  ];

  // INTERCEPT CHAPTER / FILE LOAD REQUESTS FROM GAME
  try {
    const origOpen = window.XMLHttpRequest.prototype.open;
    window.XMLHttpRequest.prototype.open = function (method, url) {
      if (typeof url === 'string') {
        const match = url.match(/([a-zA-Z0-9_-]+\.(txt|json|skel|plist|csv|scenario))/i);
        if (match) {
          if (currentChapterId !== match[1]) {
            currentChapterId = match[1];
            emitStats();
          }
        }
      }
      return origOpen.apply(this, arguments);
    };
  } catch (e) {}

  try {
    const origFetch = window.fetch;
    window.fetch = function (resource, init) {
      const url = typeof resource === 'string' ? resource : (resource && resource.url ? resource.url : '');
      if (url) {
        const match = url.match(/([a-zA-Z0-9_-]+\.(txt|json|skel|plist|csv|scenario))/i);
        if (match) {
          if (currentChapterId !== match[1]) {
            currentChapterId = match[1];
            emitStats();
          }
        }
      }
      return origFetch.apply(this, arguments);
    };
  } catch (e) {}

  function isDummyFontString(str) {
    if (!str || typeof str !== 'string') return true;
    return DUMMY_JAPANESE_PATTERNS.some(p => str.includes(p));
  }

  function containsJapanese(str) {
    return typeof str === 'string' && /[\u3000-\u303f\u3040-\u309f\u30a0-\u30ff\uff00-\uffef\u4e00-\u9faf]/.test(str);
  }

  function normalizeJpText(str) {
    if (typeof str !== 'string') return '';
    return str
      .replace(/<[^>]+>/g, '')
      .normalize('NFKC')
      .replace(/[\r\n\t\v\f\u200b\u200c\u200d\ufeff\u00ad\u200e\u200f\u2028\u2029]/g, '')
      .replace(/[\u3000\u00a0]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/」+$/, '');
  }

  // KIỂM TRA QUAN HỆ TIỀN TỐ (TYPEWRITER PROGRESSION)
  function isTypewriterProgression(strA, strB) {
    if (!strA || !strB) return false;
    const a = normalizeJpText(strA);
    const b = normalizeJpText(strB);
    if (!a || !b) return false;
    return a === b || b.startsWith(a) || a.startsWith(b);
  }

  // QUẢN LÝ TYPEWRITER THEO COMPONENT INSTANCE
  function handleComponentTypewriter(comp, newNorm) {
    if (!comp._typewriterTracker) {
      comp._typewriterTracker = {
        candidateJp: newNorm,
        lastUpdateMs: Date.now(),
        timer: null,
        isStable: false
      };
    }

    const tracker = comp._typewriterTracker;

    if (isTypewriterProgression(tracker.candidateJp, newNorm)) {
      if (newNorm.length >= tracker.candidateJp.length) {
        const oldKey = (currentChapterId || 'default_chapter') + '::' + tracker.candidateJp;
        if (tracker.candidateJp && tracker.candidateJp !== newNorm && storyMap.has(oldKey)) {
          const oldEntry = storyMap.get(oldKey);
          if (!oldEntry.editedTranslation) {
            storyMap.delete(oldKey);
          }
        }
        tracker.candidateJp = newNorm;
      }
      tracker.lastUpdateMs = Date.now();
      tracker.isStable = false;

      if (tracker.timer) clearTimeout(tracker.timer);
      tracker.timer = setTimeout(() => {
        finalizeComponentCandidate(comp);
      }, 400);

      return tracker.candidateJp;
    }

    finalizeComponentCandidate(comp);

    tracker.candidateJp = newNorm;
    tracker.lastUpdateMs = Date.now();
    tracker.isStable = false;

    if (tracker.timer) clearTimeout(tracker.timer);
    tracker.timer = setTimeout(() => {
      finalizeComponentCandidate(comp);
    }, 400);

    return newNorm;
  }

  function finalizeComponentCandidate(comp) {
    if (!comp || !comp._typewriterTracker) return;
    const tracker = comp._typewriterTracker;
    if (tracker.timer) {
      clearTimeout(tracker.timer);
      tracker.timer = null;
    }

    const stableText = tracker.candidateJp;
    if (!stableText || isDummyFontString(stableText)) return;

    tracker.isStable = true;

    if (CONFIG.enabled) {
      enqueueForTranslation(stableText);
    }
  }

  // Tải từ điển tĩnh đi kèm extension (Safe loader compatible with Chrome PC and WebKit/Orion iOS)
  async function loadPretranslatedDict(customUrl) {
    try {
      let targetUrl = customUrl || '';
      if (!targetUrl) {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
          targetUrl = chrome.runtime.getURL('pretranslated.json');
        }
      }
      if (!targetUrl) return;
      const res = await fetch(targetUrl);
      if (!res.ok) return;
      const localJson = await res.json();
      Object.entries(localJson).forEach(([k, v]) => {
        const normKey = normalizeJpText(k);
        if (normKey && !isDummyFontString(normKey)) {
          pretranslatedBaseMap.set(normKey, v);
          dictionaryMap.set(normKey, v);
        }
      });
    } catch (e) {}
  }
  loadPretranslatedDict();

  // Nhận cấu hình ban đầu và cập nhật cấu hình/story từ content.js
  window.addEventListener('message', (e) => {
    if (!e.data) return;

    if (e.data.type === 'INIT_TRANSLATOR_CONFIG') {
      CONFIG.enabled = e.data.enabled ?? true;
      CONFIG.autoSaveDict = e.data.autoSaveDict ?? true;

      if (e.data.pretranslatedUrl) {
        loadPretranslatedDict(e.data.pretranslatedUrl);
      }

      dictionaryMap.clear();
      pretranslatedBaseMap.forEach((v, k) => dictionaryMap.set(k, v));

      if (e.data.dictionaryMap) {
        Object.entries(e.data.dictionaryMap).forEach(([k, v]) => {
          const normKey = normalizeJpText(k);
          if (normKey && !isDummyFontString(normKey)) dictionaryMap.set(normKey, v);
        });
      }

      storyMap.clear();
      normJpToStoryMap.clear();
      if (e.data.storyEntries) {
        Object.entries(e.data.storyEntries).forEach(([k, entry]) => {
          if (k && entry) {
            storyMap.set(k, entry);
            if (entry.japanese) normJpToStoryMap.set(entry.japanese, entry);
          }
        });
        storyCounter = storyMap.size;
      }

      syncLearningMaps(e.data.learnedPhrases, e.data.learnedTerminology, e.data.learnedPatterns);

      STATS.dictSize = dictionaryMap.size;
      STATS.newlyAdded = e.data.sessionAddedCount || 0;
      emitStats();
      scanAndTranslateActiveScene();
    } else if (e.data.type === 'UPDATE_TRANSLATOR_CONFIG') {
      if (e.data.enabled !== undefined) {
        CONFIG.enabled = e.data.enabled;
        if (!CONFIG.enabled) {
          untranslatedQueue.clear();
          STATS.isTranslating = false;
          STATS.queueSize = 0;
          emitStats();
        }
      }
      if (e.data.autoSaveDict !== undefined) {
        CONFIG.autoSaveDict = e.data.autoSaveDict;
      }
      if (e.data.dictionaryMap !== undefined) {
        dictionaryMap.clear();
        pretranslatedBaseMap.forEach((v, k) => dictionaryMap.set(k, v));
        Object.entries(e.data.dictionaryMap).forEach(([k, v]) => {
          const normKey = normalizeJpText(k);
          if (normKey && !isDummyFontString(normKey)) dictionaryMap.set(normKey, v);
        });
        STATS.dictSize = dictionaryMap.size;
        emitStats();
      }
      scanAndTranslateActiveScene();
    } else if (e.data.type === 'UPDATE_STORY_ENTRIES') {
      if (e.data.storyEntries !== undefined) {
        storyMap.clear();
        normJpToStoryMap.clear();
        Object.entries(e.data.storyEntries).forEach(([k, entry]) => {
          if (k && entry) {
            storyMap.set(k, entry);
            if (entry.japanese) normJpToStoryMap.set(entry.japanese, entry);
          }
        });
        storyCounter = storyMap.size;
      }
      scanAndTranslateActiveScene();
    } else if (e.data.type === 'UPDATE_LEARNING_DATA') {
      syncLearningMaps(e.data.learnedPhrases, e.data.learnedTerminology, e.data.learnedPatterns);
      scanAndTranslateActiveScene();
    } else if (e.data.type === 'CLEAR_STORY_ENTRIES' || e.data.type === 'CLEAR_ALL_DATA') {
      activeGeneration = e.data.clearGeneration || Date.now();
      storyMap.clear();
      normJpToStoryMap.clear();
      dictionaryMap.clear();
      learnedPhrasesMap.clear();
      learnedTerminologyMap.clear();
      learnedPatternsMap.clear();
      untranslatedQueue.clear();
      pendingRequests.clear();
      chapterSeqCounterMap.clear();
      storyCounter = 0;

      pretranslatedBaseMap.forEach((v, k) => dictionaryMap.set(k, v));

      STATS.dictSize = dictionaryMap.size;
      STATS.newlyAdded = 0;
      STATS.queueSize = 0;
      STATS.cacheHit = 0;
      STATS.cacheMiss = 0;
      STATS.isTranslating = false;
      isBatchProcessing = false;

      emitStats();
      scanAndTranslateActiveScene();
    } else if (e.data.type === 'REALTIME_STORY_EDIT') {
      const normJp = normalizeJpText(e.data.japanese);
      const chapId = e.data.chapterId || currentChapterId || "default_chapter";
      const compositeKey = chapId + '::' + normJp;

      if (normJp) {
        let entry = storyMap.get(compositeKey) || normJpToStoryMap.get(normJp);
        if (!entry) {
          entry = {
            id: 'story_' + Date.now() + '_' + (++storyCounter),
            orderIndex: storyMap.size + 1,
            japanese: normJp,
            googleTranslation: e.data.googleTranslation || normJp,
            editedTranslation: e.data.editedTranslation || null,
            chapterId: chapId,
            chapterRemark: e.data.chapterRemark || "",
            seq: 1,
            firstSeenAt: Date.now(),
            lastSeenAt: Date.now(),
            lastEditedAt: Date.now(),
            isCurrentlyVisible: true,
            history: []
          };
          storyMap.set(compositeKey, entry);
          normJpToStoryMap.set(normJp, entry);
        } else {
          entry.editedTranslation = e.data.editedTranslation || null;
          entry.lastEditedAt = Date.now();
          if (e.data.googleTranslation) entry.googleTranslation = e.data.googleTranslation;
        }

        if (e.data.editedTranslation && e.data.editedTranslation.trim()) {
          logTranslationRecord({
            sourceText: normJp,
            googleTranslation: entry.googleTranslation || normJp,
            finalTranslation: e.data.editedTranslation.trim(),
            translationMode: 'MANUAL',
            appliedRules: [],
            validationStatus: 'SAFE'
          });
        }
        scanAndTranslateActiveScene();
      }
    } else if (e.data.type === 'POPUP_EVENT') {
      const { action, enabled, autoSaveDict } = e.data.detail || {};
      if (action === 'SET_TRANSLATION_STATE') {
        CONFIG.enabled = enabled;
        if (!CONFIG.enabled) {
          untranslatedQueue.clear();
          STATS.isTranslating = false;
          STATS.queueSize = 0;
          emitStats();
        }
        scanAndTranslateActiveScene();
      }
      if (action === 'SET_AUTO_SAVE_STATE') CONFIG.autoSaveDict = autoSaveDict;
    }
  });

  const JP_QUOTES = [
    { open: '「', close: '」' },
    { open: '『', close: '』' },
    { open: '（', close: '）' },
    { open: '【', close: '】' }
  ];

  const SPEAKER_PATTERN = /^([^「『（【:\n]+)[「『（【:](.+)[\n」』）】]?$/;

  // LOG TRANSLATION RECORD TO HISTORY
  function logTranslationRecord(record) {
    if (!record || !record.sourceText) return;
    try {
      window.postMessage({
        type: 'LOG_TRANSLATION_RECORD',
        record: {
          id: 'hist_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
          timestamp: Date.now(),
          chapterId: currentChapterId || 'default_chapter',
          sourceText: record.sourceText,
          googleTranslation: record.googleTranslation || record.sourceText,
          finalTranslation: record.finalTranslation || record.sourceText,
          translationMode: record.translationMode || 'GOOGLE_FULL',
          appliedRules: record.appliedRules || [],
          segments: record.segments || [],
          validationStatus: record.validationStatus || 'SAFE',
          validationReason: record.validationReason || null
        }
      }, '*');
    } catch (e) {}
  }

  // TRANSLATION LEARNING ENGINE PIPELINE (LEVEL 2, 3 & 4)
  function applyLearningEngine(jpText, baseGoogle, chapterId) {
    if (!baseGoogle || typeof baseGoogle !== 'string' || !baseGoogle.trim()) return { translation: baseGoogle, mode: 'GOOGLE_FULL', appliedRules: [], segments: [] };
    if (!jpText || typeof jpText !== 'string') return { translation: baseGoogle, mode: 'GOOGLE_FULL', appliedRules: [], segments: [] };

    const normJp = normalizeJpText(jpText);
    if (!normJp) return { translation: baseGoogle, mode: 'GOOGLE_FULL', appliedRules: [], segments: [] };

    if (learnedTerminologyMap.size === 0 && learnedPhrasesMap.size === 0 && learnedPatternsMap.size === 0) {
      return { translation: baseGoogle, mode: 'GOOGLE_FULL', appliedRules: [], segments: [{ type: 'GOOGLE', sourceJp: normJp, translation: baseGoogle }] };
    }

    const candidateRules = [];

    // 1. Terminology Rules
    learnedTerminologyMap.forEach((rule) => {
      if (!rule || rule.enabled === false) return;
      if (rule.sourceJp && normJp.includes(rule.sourceJp)) {
        if (rule.scope === 'CHAPTER' && rule.chapterId && rule.chapterId !== chapterId) return;
        candidateRules.push(rule);
      }
    });

    // 2. Phrase Rules
    learnedPhrasesMap.forEach((rule) => {
      if (!rule || rule.enabled === false) return;
      if (rule.sourceJp && normJp.includes(rule.sourceJp)) {
        if (rule.scope === 'CHAPTER' && rule.chapterId && rule.chapterId !== chapterId) return;
        candidateRules.push(rule);
      }
    });

    // 3. Pattern Rules
    learnedPatternsMap.forEach((rule) => {
      if (!rule || rule.enabled === false) return;
      if (rule.sourceJp && normJp.includes(rule.sourceJp)) {
        if (rule.scope === 'CHAPTER' && rule.chapterId && rule.chapterId !== chapterId) return;
        candidateRules.push(rule);
      }
    });

    if (candidateRules.length === 0) {
      return { translation: baseGoogle, mode: 'GOOGLE_FULL', appliedRules: [], segments: [{ type: 'GOOGLE', sourceJp: normJp, translation: baseGoogle }] };
    }

    // Sort matching rules by Priority & Confidence
    candidateRules.sort((a, b) => {
      const aScope = a.scope === 'CHAPTER' ? 2 : 1;
      const bScope = b.scope === 'CHAPTER' ? 2 : 1;
      if (aScope !== bScope) return bScope - aScope;

      const aConfFlag = a.userConfirmed ? 2 : 1;
      const bConfFlag = b.userConfirmed ? 2 : 1;
      if (aConfFlag !== bConfFlag) return bConfFlag - aConfFlag;

      const aLen = (a.sourceJp || '').length;
      const bLen = (b.sourceJp || '').length;
      if (aLen !== bLen) return bLen - aLen;

      return (b.confidence || 0) - (a.confidence || 0);
    });

    let currentTranslation = baseGoogle;
    const appliedRules = [];

    for (const rule of candidateRules) {
      if (!rule.targetVn || typeof rule.targetVn !== 'string') continue;
      const minConfidence = rule.userConfirmed ? 50 : 65;
      if ((rule.confidence || 0) < minConfidence) continue;

      if (rule.googleReplaceFrom && rule.googleReplaceFrom.length >= 2 && currentTranslation.includes(rule.googleReplaceFrom)) {
        const replaced = replaceWithUnicodeBoundary(currentTranslation, rule.googleReplaceFrom, rule.targetVn);
        if (replaced !== currentTranslation) {
          currentTranslation = replaced;
          appliedRules.push(rule);
        }
      }
    }

    if (appliedRules.length === 0) {
      return { translation: baseGoogle, mode: 'GOOGLE_FULL', appliedRules: [], segments: [{ type: 'GOOGLE', sourceJp: normJp, translation: baseGoogle }] };
    }

    if (!currentTranslation || currentTranslation.trim() === '') {
      return { translation: baseGoogle, mode: 'FALLBACK', appliedRules, validationStatus: 'REJECTED', validationReason: 'Empty merged string' };
    }

    // Safety validation: Only check duplicate words IF rules were actually applied by Learning Engine
    if (appliedRules.length > 0) {
      const words = currentTranslation.trim().split(/\s+/);
      for (let i = 0; i < words.length - 1; i++) {
        if (words[i].length > 3 && words[i].toLowerCase() === words[i + 1].toLowerCase()) {
          return { translation: baseGoogle, mode: 'FALLBACK', appliedRules, validationStatus: 'REJECTED', validationReason: 'Unsafe duplicate word merge by rules' };
        }
      }
    }

    return {
      translation: currentTranslation,
      mode: 'GOOGLE_LEARNING',
      appliedRules: appliedRules,
      validationStatus: 'SAFE',
      segments: [
        { type: 'LEARNED', sourceJp: normJp, translation: currentTranslation }
      ]
    };
  }

  // CONTEXT-AWARE 5-LEVEL TRANSLATION PIPELINE
  function translateSingleLine(line) {
    if (typeof line !== 'string' || !line.trim()) return line;
    const cleaned = normalizeJpText(line);
    if (!cleaned || isDummyFontString(cleaned)) return line;

    const chapId = currentChapterId || 'default_chapter';
    const activeSpeaker = (typeof cachedActiveSpeakerInfo !== 'undefined' && cachedActiveSpeakerInfo && cachedActiveSpeakerInfo.name) ? cachedActiveSpeakerInfo.name : '';

    // Context-scoped Key Priority Resolution:
    // 1. Chapter + Speaker + Japanese
    // 2. Chapter + Japanese
    // 3. Global Japanese Fallback
    const chapSpeakerKey = activeSpeaker ? `${chapId}::${activeSpeaker}::${cleaned}` : null;
    const chapKey = `${chapId}::${cleaned}`;

    let storyEntry = (chapSpeakerKey ? storyMap.get(chapSpeakerKey) : null) || storyMap.get(chapKey) || normJpToStoryMap.get(cleaned);

    // Always update runtime seen state for active gameplay
    if (storyEntry) {
      storyEntry.lastSeenAt = Date.now();
      storyEntry.isCurrentlyVisible = true;
    }

    // LEVEL 1: EXACT IMMUTABLE MANUAL TRANSLATION (Priority #1 - Never overwritten or modified)
    if (storyEntry && storyEntry.editedTranslation && storyEntry.editedTranslation.trim()) {
      STATS.cacheHit++;
      return storyEntry.editedTranslation;
    }

    // LEVEL 2, 3 & 4: BASE GOOGLE + LEARNING ENGINE BLENDING
    let baseGoogle = null;
    if (storyEntry && storyEntry.googleTranslation && storyEntry.googleTranslation.trim() && storyEntry.googleTranslation.trim() !== cleaned) {
      baseGoogle = storyEntry.googleTranslation.trim();
    } else if (dictionaryMap.has(cleaned) && dictionaryMap.get(cleaned).trim() !== cleaned) {
      baseGoogle = dictionaryMap.get(cleaned).trim();
    }

    if (baseGoogle) {
      STATS.cacheHit++;
      const result = applyLearningEngine(cleaned, baseGoogle, chapId);
      return result.translation;
    }

    STATS.cacheMiss++;

    // Tách thoại và nhân vật
    const match = cleaned.match(SPEAKER_PATTERN);
    if (match) {
      const speaker = normalizeJpText(match[1]);
      const dialogue = normalizeJpText(match[2]);
      if (containsJapanese(speaker) && !isDummyFontString(speaker) && !dictionaryMap.has(speaker) && !storyMap.has(speaker)) {
        enqueueForTranslation(speaker);
      }
      const transSpeaker = (storyMap.get(speaker)?.editedTranslation) || (storyMap.get(speaker)?.googleTranslation) || dictionaryMap.get(speaker) || speaker;
      const transDialogue = translateSingleLine(dialogue);
      return `${transSpeaker}「${transDialogue}」`;
    }

    let prefix = '', suffix = '', innerText = cleaned;
    for (const q of JP_QUOTES) {
      if (cleaned.startsWith(q.open) && cleaned.endsWith(q.close)) {
        prefix = q.open; suffix = q.close;
        innerText = normalizeJpText(cleaned.substring(1, cleaned.length - 1));
        break;
      }
    }

    const innerChapKey = (currentChapterId || 'default_chapter') + '::' + innerText;
    const innerStory = storyMap.get(innerChapKey) || normJpToStoryMap.get(innerText);
    if (innerStory) {
      if (innerStory.editedTranslation) return prefix + innerStory.editedTranslation + suffix;
      if (innerStory.googleTranslation && innerStory.googleTranslation !== innerText) return prefix + innerStory.googleTranslation + suffix;
    }

    if (dictionaryMap.has(innerText) && dictionaryMap.get(innerText) !== innerText) return prefix + dictionaryMap.get(innerText) + suffix;

    return line;
  }

  function processFullText(fullText) {
    if (typeof fullText !== 'string' || !fullText.trim()) return fullText;
    return fullText.split('\n').map(l => translateSingleLine(l)).join('\n');
  }

  function isFuriganaComponent(comp) {
    if (!comp || !comp.node) return false;
    if (comp._isFurigana) return true;

    const nodeName = (comp.node.name || '').toLowerCase();
    if (/ruby|furigana|rt|sub|kana|furi|yomi/.test(nodeName)) {
      comp._isFurigana = true;
      return true;
    }

    const parent = comp.node.parent;
    if (parent) {
      const parentName = (parent.name || '').toLowerCase();
      if (/ruby|furigana|rt|sub|kana|furi|yomi/.test(parentName)) {
        comp._isFurigana = true;
        return true;
      }
    }

    return false;
  }

  function cleanFuriganaSubNodes(labelNode) {
    if (!labelNode || !labelNode.node) return;
    try {
      (labelNode.node.children || []).forEach(child => {
        if (child) {
          const childName = (child.name || '').toLowerCase();
          if (/ruby|furigana|rt|sub|kana|furi|yomi/.test(childName)) {
            const cl = child.getComponent && (child.getComponent(window.cc.Label) || (window.cc.RichText && child.getComponent(window.cc.RichText)));
            if (cl) {
              cl._isFurigana = true;
            }
            child.active = false;
          }
        }
      });
    } catch (e) {}
  }

  let _measureCtx = null;
  function getMeasureContext(fontSize, fontFamily) {
    if (!_measureCtx) {
      const c = document.createElement('canvas');
      _measureCtx = c.getContext('2d');
    }
    _measureCtx.font = `${fontSize}px ${fontFamily || 'Segoe UI, Arial, Roboto, sans-serif'}`;
    return _measureCtx;
  }

  function measureTextWidth(str, fontSize, fontFamily) {
    if (!str) return 0;
    const plain = str.replace(/<[^>]+>/g, '');
    const ctx = getMeasureContext(fontSize, fontFamily);
    return ctx.measureText(plain).width;
  }

  function wrapVietnameseText(text, maxWidthPx, fontSize, fontFamily) {
    if (!text || maxWidthPx <= 0) return text;
    const rawLines = text.split('\n');
    const wrappedLines = [];

    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        wrappedLines.push('');
        continue;
      }

      const words = trimmed.split(/\s+/);
      let currentLine = words[0];

      for (let i = 1; i < words.length; i++) {
        const candidate = currentLine + ' ' + words[i];
        if (measureTextWidth(candidate, fontSize, fontFamily) <= maxWidthPx) {
          currentLine = candidate;
        } else {
          wrappedLines.push(currentLine);
          currentLine = words[i];
        }
      }
      wrappedLines.push(currentLine);
    }

    return wrappedLines.join('\n');
  }

  function calculateOptimalFontSize(text, boxWidth, boxHeight, fontFamily) {
    if (!text || boxWidth <= 0 || boxHeight <= 0) return 20;

    const minFont = 14;
    let maxFont = Math.min(32, Math.floor(boxHeight * 0.42));
    if (maxFont < minFont) maxFont = minFont;

    let bestFont = minFont;

    for (let f = maxFont; f >= minFont; f--) {
      const lineHeight = Math.round(f * 1.22);
      const wrapped = wrapVietnameseText(text, boxWidth, f, fontFamily);
      const totalWrappedLines = wrapped.split('\n').length;
      const totalHeight = totalWrappedLines * lineHeight;

      if (totalHeight <= boxHeight) {
        bestFont = f;
        break;
      }
    }

    return bestFont;
  }

  function isSmallOrSpecialNode(label) {
    if (!label || !label.node) return true;
    const node = label.node;
    const parent = node.parent;

    if (isFuriganaComponent(label)) return true;

    const nodeName = (node.name || '').toLowerCase();
    const parentName = parent ? (parent.name || '').toLowerCase() : '';

    const isBtn = /btn|button|toggle|tab|option|choice|select/.test(nodeName) || /btn|button|toggle|tab|option|choice|select/.test(parentName);
    if (isBtn) return true;

    const isNameTag = /name|speaker|chara|title|header|badge|label_name|name_label/.test(nodeName) || /name|speaker|chara|title|header|badge|name_bg/.test(parentName);
    if (isNameTag) return true;

    const nodeW = node.width || 0;
    const nodeH = node.height || 0;
    if (nodeH > 0 && nodeH < 45) return true;
    if (nodeW > 0 && nodeW < 140) return true;

    return false;
  }

  function formatCanvasLabel(label, text) {
    if (!label || typeof text !== 'string') return text;
    if (label._lastFormattedText === text && label.fontSize > 0) return text;

    try {
      const fontFamily = "Segoe UI, Arial, Roboto, sans-serif";
      if (label.useSystemFont !== undefined) {
        label.useSystemFont = true;
        label.font = null;
        label.fontFamily = fontFamily;
      }

      cleanFuriganaSubNodes(label);

      const node = label.node;
      const parentNode = node ? node.parent : null;

      if (isSmallOrSpecialNode(label)) {
        if (window.cc && window.cc.Label && window.cc.Label.Overflow) {
          label.overflow = window.cc.Label.Overflow.SHRINK !== undefined ? window.cc.Label.Overflow.SHRINK : 2;
        }
        // Tránh Cocos tự ngắt giữa từ tiếng Việt (vd: ngo\nài) trên nút/nhãn nhỏ
        if (label.enableWrap !== undefined) label.enableWrap = false;
        if (label.enableWrapText !== undefined) label.enableWrapText = false;
        label._lastFormattedText = text;
        return text;
      }

      if (!label._origWidth && node && node.width > 50) {
        label._origWidth = node.width;
      }
      if (!label._origHeight && node && node.height > 20) {
        label._origHeight = node.height;
      }

      const parentW = parentNode ? parentNode.width : 600;
      const parentH = parentNode ? parentNode.height : 300;

      let boxWidth = label._origWidth || node.width || 520;
      if (parentW > 150 && parentW < 1600) {
        boxWidth = Math.max(boxWidth, Math.round(parentW * 0.88));
      }

      let boxHeight = label._origHeight || node.height || 180;
      if (parentH > 60 && parentH < 800) {
        boxHeight = Math.max(boxHeight, Math.round(parentH * 0.82));
      }

      const safeWidth = Math.round(boxWidth * 0.88);
      const safeHeight = Math.round(boxHeight * 0.78);

      if (node) {
        node.width = safeWidth;
        node.height = safeHeight;
      }

      if (label.maxWidth !== undefined) {
        label.maxWidth = safeWidth;
      }

      // Tự ngắt dòng theo ranh giới từ tiếng Việt thay vì để Cocos ngắt giữa từ
      const wrapWidth = Math.round(safeWidth * 0.94);
      const optimalFontSize = calculateOptimalFontSize(text, wrapWidth, safeHeight, fontFamily);
      const wrappedText = wrapVietnameseText(text, wrapWidth, optimalFontSize, fontFamily);

      if (label.enableWrap !== undefined) label.enableWrap = false;
      if (label.enableWrapText !== undefined) label.enableWrapText = false;

      if (window.cc && window.cc.Label) {
        if (window.cc.Label.Overflow) {
          label.overflow = window.cc.Label.Overflow.SHRINK !== undefined ? window.cc.Label.Overflow.SHRINK : 2;
        }
        if (window.cc.Label.VerticalAlign) {
          label.verticalAlign = window.cc.Label.VerticalAlign.CENTER !== undefined ? window.cc.Label.VerticalAlign.CENTER : 1;
        }
      }

      label.fontSize = optimalFontSize;
      label.lineHeight = Math.round(optimalFontSize * 1.22);
      label._lastFormattedText = wrappedText;

      return wrappedText;
    } catch (e) {
      return text;
    }
  }

  function forceComponentRedraw(comp) {
    if (!comp) return;
    try {
      if (typeof comp._updateRenderData === 'function') {
        comp._updateRenderData(true);
      }
      if (typeof comp.setVertsDirty === 'function') {
        comp.setVertsDirty();
      }
      if (typeof comp._assembler !== 'undefined' && comp._assembler && typeof comp._assembler.updateRenderData === 'function') {
        comp._assembler.updateRenderData(comp);
      }
    } catch (e) {}
  }

  let isHooked = false;
  function hookCocosSetters() {
    if (isHooked || !window.cc) return;
    try {
      const LabelProto = window.cc.Label && window.cc.Label.prototype;
      const RichTextProto = window.cc.RichText && window.cc.RichText.prototype;

      if (LabelProto) {
        hookProto(LabelProto);
      }
      if (RichTextProto) {
        hookProto(RichTextProto);
      }
      isHooked = true;
      console.log('[Game Translator Pro] Redefined cc.Label and cc.RichText getters/setters.');
    } catch (e) {
      console.error('[Game Translator Pro] Failed to hook prototype setters:', e);
    }
  }

  function hookProto(proto) {
    const desc = Object.getOwnPropertyDescriptor(proto, 'string');
    if (!desc || !desc.set || proto._stringSetHooked) return;

    const originalGet = desc.get;
    const originalSet = desc.set;

    Object.defineProperty(proto, 'string', {
      get() {
        return originalGet.call(this);
      },
      set(val) {
        if (typeof val !== 'string') {
          originalSet.call(this, val);
          return;
        }

        if (isFuriganaComponent(this)) {
          originalSet.call(this, val);
          return;
        }

        const currentNorm = normalizeJpText(val);

        if (currentNorm === '') {
          this._rawJpText = "";
          this._lastTranslatedNorm = "";
          this._lastTranslatedString = "";
          originalSet.call(this, val);
          return;
        }

        if (this._lastTranslatedString && (val === this._lastTranslatedString || currentNorm === normalizeJpText(this._lastTranslatedString))) {
          originalSet.call(this, val);
          return;
        }

        if (containsJapanese(currentNorm) && !isDummyFontString(currentNorm)) {
          const candidateJp = handleComponentTypewriter(this, currentNorm);
          this._rawJpText = candidateJp;
          this._lastSeenRawText = candidateJp;
          this._lastChangeTime = Date.now();

          const translated = processFullText(candidateJp);
          if (translated && normalizeJpText(translated) !== candidateJp) {
            const fittedText = formatCanvasLabel(this, translated);
            this._lastTranslatedNorm = candidateJp;
            this._lastTranslatedString = fittedText;
            originalSet.call(this, fittedText);
            return;
          }

          originalSet.call(this, val);
        } else {
          if (this._rawJpText) {
            const translated = processFullText(this._rawJpText);
            if (translated && normalizeJpText(translated) !== this._rawJpText) {
              const fittedText = formatCanvasLabel(this, translated);
              this._lastTranslatedNorm = this._rawJpText;
              this._lastTranslatedString = fittedText;
              originalSet.call(this, fittedText);
              return;
            }
          }

          this._rawJpText = "";
          this._lastTranslatedNorm = currentNorm;
          this._lastTranslatedString = "";
          originalSet.call(this, val);
        }
      },
      configurable: true
    });
    proto._stringSetHooked = true;
  }

  let lastVisibleKeysJson = '';

  function scanAndTranslateActiveScene() {
    if (!window.cc || !window.cc.director || !window.cc.director.getScene) return;

    hookCocosSetters();

    try {
      const scene = window.cc.director.getScene();
      if (!scene) return;

      const labels = scene.getComponentsInChildren(window.cc.Label) || [];
      const richTexts = (window.cc.RichText ? scene.getComponentsInChildren(window.cc.RichText) : []) || [];
      const allComponents = [...labels, ...richTexts];
      const currentlyVisibleKeys = [];

      allComponents.forEach(comp => {
        if (!comp || !comp.node || comp.node.active === false) return;
        if (isFuriganaComponent(comp)) return;

        const currentStr = typeof comp.string === 'string' ? comp.string : '';
        const currentNorm = normalizeJpText(currentStr);

        if (comp._rawJpText) {
          // Nếu game đổi sang câu tiếng Nhật mới mà chưa qua setter hook, cập nhật lại _rawJpText
          if (
            containsJapanese(currentNorm) &&
            !isDummyFontString(currentNorm) &&
            currentNorm !== comp._rawJpText &&
            currentNorm !== normalizeJpText(comp._lastTranslatedString || '')
          ) {
            comp._rawJpText = handleComponentTypewriter(comp, currentNorm);
            comp._lastSeenRawText = comp._rawJpText;
          }

          currentlyVisibleKeys.push(comp._rawJpText);
          if (CONFIG.enabled) {
            const translated = processFullText(comp._rawJpText);
            if (translated && normalizeJpText(translated) !== comp._rawJpText) {
              const fittedText = formatCanvasLabel(comp, translated);
              if (comp.string !== fittedText || comp._lastTranslatedString !== fittedText) {
                comp._lastTranslatedNorm = comp._rawJpText;
                comp._lastTranslatedString = fittedText;
                comp.string = fittedText;
                forceComponentRedraw(comp);
              }
            } else if (!comp._typewriterTracker || comp._typewriterTracker.isStable) {
              // Đảm bảo câu bị kẹt chưa dịch trên bảng đang mở luôn được đẩy vào hàng chờ
              enqueueForTranslation(comp._rawJpText);
            }
          }
          return;
        }

        if (containsJapanese(currentNorm) && !isDummyFontString(currentNorm)) {
          const candidateJp = handleComponentTypewriter(comp, currentNorm);
          comp._rawJpText = candidateJp;
          comp._lastSeenRawText = candidateJp;
          currentlyVisibleKeys.push(candidateJp);

          if (CONFIG.enabled) {
            const translated = processFullText(candidateJp);
            if (translated && normalizeJpText(translated) !== candidateJp) {
              const fittedText = formatCanvasLabel(comp, translated);
              comp._lastTranslatedNorm = candidateJp;
              comp._lastTranslatedString = fittedText;
              comp.string = fittedText;
              forceComponentRedraw(comp);
            }
          }
        }
      });

      const visibleJson = JSON.stringify(currentlyVisibleKeys.sort());
      if (visibleJson !== lastVisibleKeysJson) {
        lastVisibleKeysJson = visibleJson;
        window.postMessage({ type: 'VISIBILITY_UPDATE', visibleKeys: currentlyVisibleKeys }, '*');
      }
    } catch (e) {}
  }

  const fastHookTimer = setInterval(() => {
    if (isHooked) {
      clearInterval(fastHookTimer);
      return;
    }
    hookCocosSetters();
  }, 150);

  setInterval(scanAndTranslateActiveScene, 1000);

  let activeBatchCount = 0;
  const inFlightSentencesSet = new Set();

  function getEntryStorageKey(entry) {
    if (!entry) return '';
    const chap = entry.chapterId || 'default_chapter';
    return chap + '::' + entry.japanese;
  }

  function getContextDedupKey(normJp, chapterId, speakerName) {
    const chap = chapterId || currentChapterId || 'default_chapter';
    const speaker = speakerName || (typeof cachedActiveSpeakerInfo !== 'undefined' && cachedActiveSpeakerInfo ? cachedActiveSpeakerInfo.name : '') || 'none';
    return `${chap}::${speaker}::${normJp}`;
  }

  function enqueueForTranslation(text) {
    if (!CONFIG.enabled) return;
    const norm = normalizeJpText(text);
    if (!norm || isDummyFontString(norm)) return;

    const entryChap = currentChapterId || 'default_chapter';
    const compositeKey = entryChap + '::' + norm;
    const dedupKey = getContextDedupKey(norm, entryChap);

    // Fast O(1) map lookup
    let storyEntry = storyMap.get(compositeKey) || normJpToStoryMap.get(norm);

    // Always update runtime seen state for active gameplay
    if (storyEntry) {
      storyEntry.lastSeenAt = Date.now();
      storyEntry.isCurrentlyVisible = true;
      if (entryChap !== 'default_chapter' && storyEntry.chapterId === 'default_chapter') {
        storyEntry.chapterId = entryChap;
        if (currentChapterRemark) storyEntry.chapterRemark = currentChapterRemark;
      }
    }

    const hasValidStoryTrans = storyEntry && ((storyEntry.editedTranslation && storyEntry.editedTranslation.trim()) || (storyEntry.googleTranslation && storyEntry.googleTranslation.trim() && storyEntry.googleTranslation.trim() !== norm));
    const dictTrans = dictionaryMap.get(norm);
    const hasValidDictTrans = dictTrans && dictTrans.trim() && dictTrans.trim() !== norm;

    if (!hasValidStoryTrans && !hasValidDictTrans && !untranslatedQueue.has(norm) && !inFlightSentencesSet.has(dedupKey)) {
      untranslatedQueue.add(norm);
      triggerBatchTranslation();
    }
  }

  // UNICODE VIETNAMESE WORD BOUNDARY MATCHER
  const VIETNAMESE_WORD_CHAR_REGEX = /[a-zA-Z0-9àáảãạâầấẩẫậăằắẳẵặèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđÀÁẢÃẠÂẦẤẨẪẬĂẰẮẲẴẶÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/;

  function isUnicodeWordBoundary(text, index, length) {
    const charBefore = index > 0 ? text[index - 1] : '';
    const charAfter = (index + length) < text.length ? text[index + length] : '';

    const isBeforeWord = charBefore && VIETNAMESE_WORD_CHAR_REGEX.test(charBefore);
    const isAfterWord = charAfter && VIETNAMESE_WORD_CHAR_REGEX.test(charAfter);

    return !isBeforeWord && !isAfterWord;
  }

  function replaceWithUnicodeBoundary(targetText, sourceFrom, replaceTo) {
    if (!targetText || !sourceFrom || !replaceTo) return targetText;

    const lowerTarget = targetText.toLowerCase();
    const lowerFrom = sourceFrom.toLowerCase();
    let result = '';
    let currIdx = 0;

    while (currIdx < targetText.length) {
      const matchIdx = lowerTarget.indexOf(lowerFrom, currIdx);
      if (matchIdx === -1) {
        result += targetText.substring(currIdx);
        break;
      }

      if (isUnicodeWordBoundary(targetText, matchIdx, sourceFrom.length)) {
        result += targetText.substring(currIdx, matchIdx) + replaceTo;
        currIdx = matchIdx + sourceFrom.length;
      } else {
        result += targetText.substring(currIdx, matchIdx + 1);
        currIdx = matchIdx + 1;
      }
    }

    return result;
  }

  function generateNonce() {
    return Math.random().toString(36).substring(2, 7) + Date.now().toString(36).substring(4, 7);
  }

  // NONCE-BASED PRE-TRANSLATION PLACEHOLDER TOKEN PROTECTION
  function applyPreTranslationPlaceholders(jpText, chapterId, reqNonce) {
    if (!jpText || typeof jpText !== 'string') return { protectedText: jpText, placeholderMap: {}, tokenMetaMap: {} };

    const normJp = normalizeJpText(jpText);
    if (!normJp) return { protectedText: jpText, placeholderMap: {}, tokenMetaMap: {} };

    const candidateTerms = [];

    learnedTerminologyMap.forEach((rule) => {
      if (!rule || rule.enabled === false) return;
      if (rule.scope === 'CHAPTER' && rule.chapterId && rule.chapterId !== chapterId) return;
      if (rule.sourceJp && normJp.includes(rule.sourceJp) && rule.targetVn) {
        candidateTerms.push({ sourceJp: rule.sourceJp, targetVn: rule.targetVn });
      }
    });

    learnedPhrasesMap.forEach((rule) => {
      if (!rule || rule.enabled === false) return;
      if (rule.scope === 'CHAPTER' && rule.chapterId && rule.chapterId !== chapterId) return;
      if (rule.sourceJp && normJp.includes(rule.sourceJp) && rule.targetVn) {
        candidateTerms.push({ sourceJp: rule.sourceJp, targetVn: rule.targetVn });
      }
    });

    dictionaryMap.forEach((targetVn, sourceJp) => {
      if (sourceJp && targetVn && targetVn !== sourceJp && sourceJp.length >= 2 && normJp.includes(sourceJp)) {
        candidateTerms.push({ sourceJp, targetVn });
      }
    });

    if (candidateTerms.length === 0) {
      return { protectedText: jpText, placeholderMap: {}, tokenMetaMap: {} };
    }

    // Longest-match-first to resolve term overlap cleanly
    candidateTerms.sort((a, b) => b.sourceJp.length - a.sourceJp.length);

    let protectedText = jpText;
    const placeholderMap = {};
    const tokenMetaMap = {};
    let tokenIndex = 0;
    const usedSources = new Set();

    candidateTerms.forEach((term) => {
      if (usedSources.has(term.sourceJp)) return;
      usedSources.add(term.sourceJp);

      const token = `__TMCP_${reqNonce}_${tokenIndex++}__`;
      placeholderMap[token] = term.targetVn;
      tokenMetaMap[token] = term;

      protectedText = protectedText.replaceAll(term.sourceJp, token);
    });

    return { protectedText, placeholderMap, tokenMetaMap };
  }

  // STRUCTURED PLACEHOLDER RESTORATION & INTEGRITY CHECK
  function restorePostTranslationPlaceholders(translatedText, placeholderMap, reqNonce) {
    if (!translatedText || typeof translatedText !== 'string' || !placeholderMap || Object.keys(placeholderMap).length === 0) {
      return { ok: true, text: translatedText, restored: [], missing: [], duplicate: [] };
    }

    let restoredText = translatedText;
    const restored = [];
    const missing = [];
    const duplicate = [];

    Object.entries(placeholderMap).forEach(([token, targetVn]) => {
      let isRestored = false;

      // 1. Exact Token Match Pass
      if (restoredText.includes(token)) {
        restoredText = restoredText.replaceAll(token, targetVn);
        isRestored = true;
      } else {
        // 2. Fuzzy Token Match Pass (Handles case/space/separator modifications by provider)
        const matchIndex = token.match(/__TMCP_[^_]+_(\d+)__/);
        if (matchIndex && matchIndex[1]) {
          const num = matchIndex[1];
          const fuzzyRegex = new RegExp(`_{0,2}TMCP[\\s_:\\-]*${reqNonce}[\\s_:\\-]*${num}[\\s_:\\-]*_{0,2}`, 'gi');
          if (fuzzyRegex.test(restoredText)) {
            restoredText = restoredText.replace(fuzzyRegex, targetVn);
            isRestored = true;
          }
        }
      }

      if (isRestored) {
        restored.push(token);
      } else {
        missing.push(token);
      }
    });

    // Strip leftover unrestored token patterns cleanly so no raw token text is shown in game UI
    const leftoverTokenRegex = /_{0,2}TMCP[^\s_]*_{0,2}/gi;
    if (leftoverTokenRegex.test(restoredText)) {
      restoredText = restoredText.replace(leftoverTokenRegex, '');
    }

    const ok = missing.length === 0;
    return { ok, text: restoredText, restored, missing, duplicate };
  }

  // THÊM LẠI: Mini Debug Panel cho iOS (Tự động ẩn)
  let hideDebugTimer = null;
  function logToMiniConsole(msg) {
    let debugPanel = document.getElementById('tmcp-mini-debug');
    if (!debugPanel) {
      debugPanel = document.createElement('div');
      debugPanel.id = 'tmcp-mini-debug';
      debugPanel.style.cssText = 'position:fixed;top:10px;left:10px;z-index:999999;background:rgba(0,0,0,0.8);color:lime;font-size:12px;padding:8px;pointer-events:none;max-width:85%;max-height:200px;overflow:hidden;border:2px solid red;border-radius:4px;transition:opacity 0.5s ease-in-out;opacity:1;';
      document.body.appendChild(debugPanel);
    }
    
    // Đảm bảo luôn hiện rõ khi có thông báo mới
    debugPanel.style.opacity = '1';

    const line = document.createElement('div');
    line.textContent = new Date().toLocaleTimeString() + ': ' + msg;
    debugPanel.appendChild(line);
    if (debugPanel.childElementCount > 6) {
      debugPanel.removeChild(debugPanel.firstChild);
    }

    // Tự động mờ dần và ẩn sau 5 giây không có lỗi mới
    if (hideDebugTimer) clearTimeout(hideDebugTimer);
    hideDebugTimer = setTimeout(() => {
      if (debugPanel) debugPanel.style.opacity = '0';
    }, 5000);
  }

  function requestBatchTranslation(sentences) {
    return new Promise((resolve) => {
      const requestId = 'req_' + Math.random().toString(36).substr(2, 9);
      const timer = setTimeout(() => {
        if (pendingRequests.has(requestId)) {
          pendingRequests.delete(requestId);
          resolve({ success: false, translations: [], error: 'Timeout 15000ms' });
        }
      }, CONFIG.timeoutMs);

      pendingRequests.set(requestId, (result) => {
        clearTimeout(timer);
        resolve(result);
      });

      window.postMessage({
        type: 'TRANSLATE_BATCH',
        requestId: requestId,
        sentences: sentences
      }, '*');
    });
  }

  let isApiCoolingDown = false;
  let apiCooldownTimer = null;

  function triggerBatchTranslation() {
    if (!CONFIG.enabled || untranslatedQueue.size === 0) return;
    if (isApiCoolingDown) return; // Tạm dừng nếu đang bị Google phạt (429)

    const maxConcurrent = CONFIG.maxConcurrentBatches || 2;
    if (activeBatchCount >= maxConcurrent) return;

    activeBatchCount++;
    const currentBatchGen = activeGeneration;
    const startTime = performance.now();
    const reqNonce = generateNonce();

    STATS.isTranslating = true;
    STATS.queueSize = untranslatedQueue.size;
    emitStats();

    const batch = [];
    for (const item of untranslatedQueue) {
      if (batch.length >= CONFIG.maxBatchSize) break;
      batch.push(item);
    }

    batch.forEach(item => {
      untranslatedQueue.delete(item);
      inFlightSentencesSet.add(item);
    });

    const preprocessedBatch = batch.map(orig => {
      const normOrig = normalizeJpText(orig);
      const { protectedText, placeholderMap, tokenMetaMap } = applyPreTranslationPlaceholders(normOrig, currentChapterId, reqNonce);
      return { original: orig, normOrig, protectedText, placeholderMap, tokenMetaMap };
    });

    const sentencesToSend = preprocessedBatch.map(item => item.protectedText);

    requestBatchTranslation(sentencesToSend).then(res => {
      batch.forEach(item => inFlightSentencesSet.delete(item));

      if (currentBatchGen !== activeGeneration) {
        activeBatchCount = Math.max(0, activeBatchCount - 1);
        STATS.isTranslating = activeBatchCount > 0;
        STATS.queueSize = untranslatedQueue.size;
        emitStats();
        return;
      }

      const durationMs = Math.round(performance.now() - startTime);

      if (res && res.success && res.translations) {

        const dictEntriesToSave = [];
        const newStoryEntries = {};

        batch.forEach((orig, idx) => {
          const info = preprocessedBatch[idx] || { original: orig, normOrig: normalizeJpText(orig), placeholderMap: {} };
          const normOrig = info.normOrig;
          const rawTrans = res.translations[idx];
          let rawCandidate = (rawTrans && typeof rawTrans === 'string' && rawTrans.trim() && rawTrans.trim() !== info.protectedText) ? rawTrans.trim() : null;

          let trans = null;
          let restoreRes = { ok: true, text: rawCandidate };

          if (rawCandidate) {
            restoreRes = restorePostTranslationPlaceholders(rawCandidate, info.placeholderMap, reqNonce);
            if (restoreRes.ok) {
              trans = restoreRes.text;
            } else {
              // Placeholder restoration failed (token was missing or corrupted by provider).
              // Drop translation from TM / Dictionary / History to prevent corrupt entry persistence!
              console.warn('[Placeholder Protection Warning] Missing token in response:', restoreRes.missing);
              trans = null;
            }
          }

          const entryChap = currentChapterId || 'default_chapter';
          const compositeKey = entryChap + '::' + normOrig;
          
          let storyEntry = storyMap.get(compositeKey) || normJpToStoryMap.get(normOrig);

          if (storyEntry) {
            if (!storyEntry.editedTranslation && trans) {
              storyEntry.googleTranslation = trans;
            }
            storyEntry.lastSeenAt = Date.now();
            storyEntry.isCurrentlyVisible = true;
            newStoryEntries[getEntryStorageKey(storyEntry)] = storyEntry;
          } else {
            const currentSeq = (chapterSeqCounterMap.get(entryChap) || 0) + 1;
            chapterSeqCounterMap.set(entryChap, currentSeq);

            storyEntry = {
              id: 'story_' + Date.now() + '_' + (++storyCounter),
              orderIndex: storyMap.size + 1,
              japanese: normOrig,
              googleTranslation: trans || normOrig,
              editedTranslation: null,
              chapterId: entryChap,
              chapterRemark: currentChapterRemark || "",
              seq: currentSeq,
              firstSeenAt: Date.now(),
              lastSeenAt: Date.now(),
              lastEditedAt: null,
              isCurrentlyVisible: true,
              isNew: true,
              statusState: 'NEW',
              history: []
            };
            storyMap.set(compositeKey, storyEntry);
            if (normOrig) normJpToStoryMap.set(normOrig, storyEntry);
            newStoryEntries[compositeKey] = storyEntry;
          }

          if (CONFIG.autoSaveDict && trans && !dictionaryMap.has(normOrig)) {
            dictionaryMap.set(normOrig, trans);
            dictEntriesToSave.push([normOrig, trans]);
          }

          if (trans && restoreRes.ok) {
            const learningRes = applyLearningEngine(normOrig, trans, entryChap);
            logTranslationRecord({
              sourceText: normOrig,
              googleTranslation: trans,
              finalTranslation: learningRes.translation,
              translationMode: learningRes.mode,
              appliedRules: learningRes.appliedRules || [],
              validationStatus: learningRes.validationStatus || 'SAFE',
              validationReason: learningRes.validationReason || null,
              segments: learningRes.segments || []
            });
          }
        });

        if (Object.keys(newStoryEntries).length > 0) {
          window.postMessage({ type: 'SAVE_STORY_ENTRIES', storyEntries: newStoryEntries }, '*');
        }

        if (CONFIG.autoSaveDict && dictEntriesToSave.length > 0) {
          STATS.newlyAdded += dictEntriesToSave.length;
          STATS.dictSize = dictionaryMap.size;
          window.postMessage({ type: 'SAVE_DICT_ENTRIES', entries: dictEntriesToSave }, '*');
        }

        STATS.apiSuccess++;
        emitStats();

        console.log('[Translation Performance]', {
          batchCount: batch.length,
          durationMs: durationMs,
          queueRemaining: untranslatedQueue.size,
          activeBatches: activeBatchCount - 1
        });

        if (CONFIG.enabled) {
          scanAndTranslateActiveScene();
        }
      } else {
        STATS.apiError++;
        batch.forEach(item => untranslatedQueue.add(item)); // QUAN TRỌNG: Trả lại hàng chờ
        if (res && res.error) {
          logToMiniConsole('Lỗi API: ' + res.error);
          if (res.error.includes('429')) {
             logToMiniConsole('Bị Google chặn Spam. Nghỉ 15s...');
          }
        } else {
          logToMiniConsole('Lỗi API: Không rõ nguyên nhân');
        }
        
        if (!isApiCoolingDown) {
          isApiCoolingDown = true;
          if (apiCooldownTimer) clearTimeout(apiCooldownTimer);
          apiCooldownTimer = setTimeout(() => { 
            isApiCoolingDown = false; 
            logToMiniConsole('Hết 15s, bắt đầu dịch lại...');
            triggerBatchTranslation(); 
          }, 15000);
        }
      }

      activeBatchCount = Math.max(0, activeBatchCount - 1);
      STATS.isTranslating = activeBatchCount > 0;
      STATS.queueSize = untranslatedQueue.size;
      emitStats();

      if (CONFIG.enabled && untranslatedQueue.size > 0 && !isApiCoolingDown) {
        setTimeout(triggerBatchTranslation, 0);
      }
    }).catch(err => {
      batch.forEach(item => {
        inFlightSentencesSet.delete(item);
        untranslatedQueue.add(item); // QUAN TRỌNG: Trả lại hàng chờ
      });
      activeBatchCount = Math.max(0, activeBatchCount - 1);
      STATS.apiError++;
      logToMiniConsole('Lỗi Catch: ' + (err ? (err.message || err) : 'Unknown'));
      
      if (!isApiCoolingDown) {
        isApiCoolingDown = true;
        if (apiCooldownTimer) clearTimeout(apiCooldownTimer);
        apiCooldownTimer = setTimeout(() => { 
          isApiCoolingDown = false; 
          logToMiniConsole('Hết 15s, bắt đầu dịch lại...');
          triggerBatchTranslation(); 
        }, 15000);
      }

      STATS.isTranslating = activeBatchCount > 0;
      STATS.queueSize = untranslatedQueue.size;
      emitStats();

      if (CONFIG.enabled && untranslatedQueue.size > 0 && !isApiCoolingDown) {
        setTimeout(triggerBatchTranslation, 100);
      }
    });

    if (CONFIG.enabled && untranslatedQueue.size > 0 && activeBatchCount < maxConcurrent && !isApiCoolingDown) {
      setTimeout(triggerBatchTranslation, 0);
    }
  }


  window.addEventListener('message', (e) => {
    if (e.data && (e.data.type === 'TRANSLATE_BATCH_RESPONSE' || e.data.type === 'GOOGLE_TRANSLATE_RESPONSE')) {
      const { requestId, success, translations, error } = e.data;
      if (pendingRequests.has(requestId)) {
        const resolve = pendingRequests.get(requestId);
        pendingRequests.delete(requestId);
        resolve({ success, translations, error });
      }
    }
  });

  function emitStats() {
    window.postMessage({ type: 'STATS_UPDATE', currentChapterId, ...STATS }, '*');
  }

  try {
    window.postMessage({ type: 'INJECTED_READY' }, '*');
  } catch (e) {}

  console.log('[Game Translator Pro] Đã kích hoạt phiên bản tối ưu riêng cho iOS Orion (Direct Fetch Only).');
  if (typeof logToMiniConsole === 'function') {
    logToMiniConsole('Đã cập nhật chiến thuật chặn Game (V2.1.0)');
  }
})();