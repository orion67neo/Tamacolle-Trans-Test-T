// Dán link Raw GitHub tới file injected.js của bạn vào đây để tự động cập nhật code khi tải lại trang game
// Ví dụ: 'https://raw.githubusercontent.com/ten-user/ten-repo/main/Tamacolle_Translator/injected.js'
const REMOTE_INJECTED_URL = '';

function injectLocalScript() {
  const script = document.createElement('script');
  script.src = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) ? chrome.runtime.getURL('injected.js') : 'injected.js';
  script.onload = () => script.remove();
  const target = document.head || document.documentElement;
  if (target) {
    target.appendChild(script);
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      const t = document.head || document.documentElement;
      if (t) t.appendChild(script);
    }, { once: true });
  }
}

function injectCodeString(code) {
  const target = document.head || document.documentElement;
  if (!target) {
    document.addEventListener('DOMContentLoaded', () => injectCodeString(code), { once: true });
    return;
  }
  try {
    const blob = new Blob([code], { type: 'application/javascript' });
    const blobUrl = URL.createObjectURL(blob);
    const script = document.createElement('script');
    script.src = blobUrl;
    script.onload = () => {
      URL.revokeObjectURL(blobUrl);
      script.remove();
    };
    script.onerror = () => {
      URL.revokeObjectURL(blobUrl);
      script.remove();
      injectLocalScript();
    };
    target.appendChild(script);
  } catch (e) {
    try {
      const inline = document.createElement('script');
      inline.textContent = code;
      target.appendChild(inline);
      inline.remove();
    } catch (e2) {
      injectLocalScript();
    }
  }
}

async function injectInjectedScriptSafely() {
  if (!REMOTE_INJECTED_URL) {
    injectLocalScript();
    return;
  }

  try {
    const sep = REMOTE_INJECTED_URL.includes('?') ? '&' : '?';
    const url = `${REMOTE_INJECTED_URL}${sep}t=${Date.now()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) throw new Error('HTTP ' + res.status);
    const code = await res.text();
    if (!code || code.length < 100) throw new Error('Empty remote script');

    console.log('[Tamacolle] Đang chạy injected.js bản mới nhất từ GitHub.');
    injectCodeString(code);
  } catch (e) {
    console.warn('[Tamacolle] Không tải được bản remote, dùng bản cục bộ dự phòng:', e && e.message);
    injectLocalScript();
  }
}
injectInjectedScriptSafely();

// HELPER KIỂM TRA EXTENSION CONTEXT HỢP LỆ (CHỐNG LỖI CONTEXT INVALIDATED)
function isExtensionContextValid() {
  try {
    return typeof chrome !== 'undefined' && !!chrome.runtime && !!chrome.runtime.id;
  } catch (e) {
    return false;
  }
}

// AN TOÀN KHI GỬI TIN NHẮN TỚI BACKGROUND / EXTENSION CONTEXT
function safeRuntimeSendMessage(msg, callback) {
  if (!isExtensionContextValid()) {
    if (typeof callback === 'function') callback(null, new Error('Extension context invalidated'));
    return false;
  }

  try {
    chrome.runtime.sendMessage(msg, (response) => {
      const err = chrome.runtime.lastError;
      if (err) {
        if (typeof callback === 'function') callback(null, err);
        return;
      }
      if (typeof callback === 'function') callback(response, null);
    });
    return true;
  } catch (e) {
    if (typeof callback === 'function') callback(null, e);
    return false;
  }
}

// AN TOÀN KHI THAO TÁC LOCAL STORAGE
function safeStorageGet(keys, callback) {
  if (!isExtensionContextValid()) return;
  try {
    chrome.storage.local.get(keys, (res) => {
      if (chrome.runtime.lastError) return;
      if (typeof callback === 'function') callback(res || {});
    });
  } catch (e) {}
}

function safeStorageSet(items, callback) {
  if (!isExtensionContextValid()) return;
  try {
    chrome.storage.local.set(items, () => {
      if (chrome.runtime.lastError) return;
      if (typeof callback === 'function') callback();
    });
  } catch (e) {}
}

// Reset số câu mới trong phiên về 0 khi bắt đầu mở game
safeStorageSet({ sessionAddedCount: 0 });

function initConfigToInjected() {
  safeStorageGet(['enabled', 'autoSaveDict', 'dictionaryMap', 'storyEntries', 'learnedPhrases', 'learnedTerminology', 'learnedPatterns'], (res) => {
    let pretranslatedUrl = '';
    try {
      if (isExtensionContextValid() && chrome.runtime.getURL) {
        pretranslatedUrl = chrome.runtime.getURL('pretranslated.json');
      }
    } catch (e) {}

    window.postMessage({
      type: 'INIT_TRANSLATOR_CONFIG',
      enabled: res.enabled ?? true,
      autoSaveDict: res.autoSaveDict ?? true,
      dictionaryMap: res.dictionaryMap || {},
      storyEntries: res.storyEntries || {},
      learnedPhrases: res.learnedPhrases || {},
      learnedTerminology: res.learnedTerminology || {},
      learnedPatterns: res.learnedPatterns || {},
      pretranslatedUrl: pretranslatedUrl,
      sessionAddedCount: 0
    }, '*');
  });
}

initConfigToInjected();

window.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'INJECTED_READY') {
    initConfigToInjected();
  }
});

// LẮNG NGHE THAY ĐỔI CẤU HÌNH VÀ STORY ENTRIES TỪ STORAGE
try {
  if (isExtensionContextValid() && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (!isExtensionContextValid()) return;
      if (areaName === 'local') {
        const updateMsg = { type: 'UPDATE_TRANSLATOR_CONFIG' };
        let hasConfigChange = false;
        if (changes.enabled !== undefined) {
          updateMsg.enabled = changes.enabled.newValue;
          hasConfigChange = true;
        }
        if (changes.autoSaveDict !== undefined) {
          updateMsg.autoSaveDict = changes.autoSaveDict.newValue;
          hasConfigChange = true;
        }
        if (changes.dictionaryMap !== undefined) {
          updateMsg.dictionaryMap = changes.dictionaryMap.newValue;
          hasConfigChange = true;
        }
        if (hasConfigChange) {
          window.postMessage(updateMsg, '*');
        }

        if (changes.storyEntries !== undefined) {
          window.postMessage({
            type: 'UPDATE_STORY_ENTRIES',
            storyEntries: changes.storyEntries.newValue || {}
          }, '*');
        }

        if (changes.learnedPhrases !== undefined || changes.learnedTerminology !== undefined || changes.learnedPatterns !== undefined) {
          safeStorageGet(['learnedPhrases', 'learnedTerminology', 'learnedPatterns'], (res) => {
            window.postMessage({
              type: 'UPDATE_LEARNING_DATA',
              learnedPhrases: res.learnedPhrases || {},
              learnedTerminology: res.learnedTerminology || {},
              learnedPatterns: res.learnedPatterns || {}
            }, '*');
          });
        }
      }
    });
  }
} catch (e) {}

// HÀNG CHỜ GHI ĐỒNG BỘ TỪ ĐIỂN (Atomic Dictionary Storage Queue)
let isWritingDict = false;
const dictWriteQueue = [];

function processDictWriteQueue() {
  if (!isExtensionContextValid() || isWritingDict || dictWriteQueue.length === 0) return;
  isWritingDict = true;

  const nextBatch = dictWriteQueue.shift();

  safeStorageGet(['dictionaryMap', 'sessionAddedCount'], (res) => {
    const currentMap = res.dictionaryMap || {};
    let currentSessionAdded = res.sessionAddedCount || 0;

    function normalizeKey(str) {
      if (typeof str !== 'string') return '';
      return str
        .replace(/<[^>]+>/g, '')
        .normalize('NFKC')
        .replace(/[\r\n\t\v\f\u200b\u200c\u200d\ufeff\u00ad\u200e\u200f\u2028\u2029]/g, '')
        .replace(/[\u3000\u00a0]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    nextBatch.forEach(([jp, vn]) => {
      const normJp = normalizeKey(jp);
      if (normJp) {
        if (!currentMap[normJp]) {
          currentSessionAdded++;
        }
        currentMap[normJp] = vn;
      }
    });

    safeStorageSet({
      dictionaryMap: currentMap,
      sessionAddedCount: currentSessionAdded
    }, () => {
      isWritingDict = false;
      if (dictWriteQueue.length > 0) {
        processDictWriteQueue();
      }
    });
  });
}

// HÀNG CHỜ GHI ĐỒNG BỘ CỐT TRUYỆN (Atomic Story Storage Queue)
let isWritingStory = false;
const storyWriteQueue = [];

function processStoryWriteQueue() {
  if (!isExtensionContextValid() || isWritingStory || storyWriteQueue.length === 0) return;
  isWritingStory = true;

  const nextEntries = storyWriteQueue.shift();

  safeStorageGet(['storyEntries'], (res) => {
    const currentStory = res.storyEntries || {};
    
    Object.entries(nextEntries).forEach(([normKey, entry]) => {
      // Dọn dẹp câu phân mảnh Typewriter ngắn hơn nếu câu này chưa được chỉnh sửa thủ công
      Object.keys(currentStory).forEach(oldKey => {
        if (oldKey !== normKey && (normKey.startsWith(oldKey) || oldKey.startsWith(normKey))) {
          const oldItem = currentStory[oldKey];
          if (!oldItem.editedTranslation) {
            delete currentStory[oldKey];
          }
        }
      });

      if (currentStory[normKey]) {
        currentStory[normKey] = {
          ...currentStory[normKey],
          ...entry,
          editedTranslation: currentStory[normKey].editedTranslation || entry.editedTranslation || null,
          history: currentStory[normKey].history || entry.history || []
        };
      } else {
        currentStory[normKey] = entry;
      }
    });

    safeStorageSet({ storyEntries: currentStory }, () => {
      isWritingStory = false;
      if (storyWriteQueue.length > 0) {
        processStoryWriteQueue();
      }
    });
  });
}

// LẮNG NGHE TIN NHẮN TỪ INJECTED.JS (PAGE CONTEXT)
window.addEventListener('message', (e) => {
  if (!e.data) return;

  if (e.data.type === 'SAVE_DICT_ENTRIES') {
    const newEntries = e.data.entries || [];
    if (newEntries.length > 0) {
      dictWriteQueue.push(newEntries);
      processDictWriteQueue();
    }
  } else if (e.data.type === 'SAVE_STORY_ENTRIES') {
    const newStoryEntries = e.data.storyEntries || {};
    if (Object.keys(newStoryEntries).length > 0) {
      storyWriteQueue.push(newStoryEntries);
      processStoryWriteQueue();
    }
  } else if (e.data.type === 'VISIBILITY_UPDATE') {
    const visibleKeys = e.data.visibleKeys || [];
    safeStorageGet(['storyEntries'], (res) => {
      const currentStory = res.storyEntries || {};
      let changed = false;
      const visibleSet = new Set(visibleKeys);

      Object.keys(currentStory).forEach(key => {
        const isVis = visibleSet.has(key) || visibleSet.has(currentStory[key].japanese);
        if (currentStory[key].isCurrentlyVisible !== isVis) {
          currentStory[key].isCurrentlyVisible = isVis;
          if (isVis) currentStory[key].lastSeenAt = Date.now();
          changed = true;
        }
      });

      if (changed) {
        safeStorageSet({ storyEntries: currentStory });
      }
    });
  } else if (e.data.type === 'TRANSLATE_BATCH' || e.data.type === 'CALL_GOOGLE_TRANSLATE') {
    const reqId = e.data.requestId;
    const sentences = e.data.sentences || [];

    // [IOS ORION FIX]: Tự gọi API trực tiếp từ Content Script (đã gỡ SW của game nên không sợ lỗi Load failed)
    async function executeDirectTranslation() {
      try {
        const reqNonce = Math.random().toString(36).substring(2, 7);
        const taggedItems = sentences.map((s, idx) => `[[[REQ_${reqNonce}_${idx}]]] ${s}`);
        const combined = taggedItems.join('\n');
        // Dùng dict-chrome-ex chống 429
        const url = `https://translate.googleapis.com/translate_a/single?client=dict-chrome-ex&sl=ja&tl=vi&dt=t&q=${encodeURIComponent(combined)}`;
        
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 14000);
        let res;
        try {
          res = await window.fetch(url, { headers: { 'Accept': 'application/json, text/javascript, */*' }, signal: controller.signal });
        } finally {
          clearTimeout(timeoutId);
        }

        if (!res.ok) throw new Error('HTTP ' + res.status);
        
        const raw = await res.text();
        const data = JSON.parse(raw);
        
        let fullText = '';
        if (data && data[0]) {
          data[0].forEach(seg => { if (seg[0]) fullText += seg[0]; });
        }
        
        const resultMap = new Map();
        const markerRegex = new RegExp(`\\[\\[\\[\\s*REQ[\\s_:\\-]*${reqNonce}[\\s_:\\-]*(\\d+)\\s*\\]\\]\\]\\s*([\\s\\S]*?)(?=\\[\\[\\[\\s*REQ|$)`, 'gi');
        let match;
        while ((match = markerRegex.exec(fullText)) !== null) {
          const idx = parseInt(match[1], 10);
          const transText = (match[2] || '').trim();
          if (!isNaN(idx) && idx >= 0 && idx < sentences.length && !resultMap.has(idx)) {
            resultMap.set(idx, transText);
          }
        }
        
        const translations = sentences.map((orig, i) => {
          const parsed = resultMap.get(i);
          return (parsed && parsed !== orig) ? parsed : (orig || '');
        });
        
        window.postMessage({
          type: 'TRANSLATE_BATCH_RESPONSE',
          requestId: reqId,
          success: true,
          translations: translations,
          provider: 'google_ios_direct',
          error: null
        }, '*');
      } catch (err) {
        window.postMessage({
          type: 'TRANSLATE_BATCH_RESPONSE',
          requestId: reqId,
          success: false,
          translations: [],
          error: err.name === 'AbortError' ? 'Direct Fetch Timeout' : (err.message || 'Direct Translation Error')
        }, '*');
      }
    }

    executeDirectTranslation();

  } else if (e.data.type === 'STATS_UPDATE') {
    if (e.data.currentChapterId) {
      safeStorageSet({ currentChapterId: e.data.currentChapterId });
    }
    safeRuntimeSendMessage(e.data, () => {});
  } else if (e.data.type === 'LOG_TRANSLATION_RECORD' && e.data.record) {
    queueHistoryRecord(e.data.record);
  }
});

let pendingHistoryQueue = [];
let historyFlushTimer = null;

function normalizeHistoryJpKey(text) {
  if (!text || typeof text !== 'string') return '';
  return text.toLowerCase().replace(/[\s\r\n\t「」『』【】（）()"'`.,!?]/g, '');
}

function getStableHistoryId(record) {
  const chap = record.chapterId || 'default_chapter';
  const normJp = normalizeHistoryJpKey(record.sourceText);
  return 'hist_' + chap + '_' + normJp;
}

function flushHistoryQueue() {
  if (pendingHistoryQueue.length === 0) return;
  const itemsToFlush = [...pendingHistoryQueue];
  pendingHistoryQueue = [];

  safeStorageGet(['translationHistory'], (res) => {
    let history = res.translationHistory || [];

    itemsToFlush.forEach(item => {
      if (!item || !item.sourceText) return;

      const normJp = normalizeHistoryJpKey(item.sourceText);
      const itemChap = item.chapterId || 'default_chapter';
      const itemFinal = (item.finalTranslation || '').trim();

      // Check if identical record (same chapter, same source JP, same final output) exists anywhere in history
      const existingIdx = history.findIndex(h => {
        if (!h || !h.sourceText) return false;
        const hNorm = normalizeHistoryJpKey(h.sourceText);
        const hChap = h.chapterId || 'default_chapter';
        const hFinal = (h.finalTranslation || '').trim();
        return hNorm === normJp && hChap === itemChap && hFinal === itemFinal;
      });

      if (existingIdx >= 0) {
        // Update existing record timestamp and bring to top without duplicating
        const existing = history.splice(existingIdx, 1)[0];
        existing.timestamp = item.timestamp || Date.now();
        existing.translationMode = item.translationMode || existing.translationMode;
        existing.appliedRules = item.appliedRules || existing.appliedRules;
        history.unshift(existing);
      } else {
        // Brand new unique translation event
        const stableRecord = {
          ...item,
          id: getStableHistoryId(item)
        };
        history.unshift(stableRecord);
      }
    });

    safeStorageSet({ translationHistory: history });
  });
}

function queueHistoryRecord(record) {
  if (!record || !record.sourceText) return;

  const normJp = normalizeHistoryJpKey(record.sourceText);
  const itemChap = record.chapterId || 'default_chapter';
  const itemFinal = (record.finalTranslation || '').trim();

  // Deduplicate against pending queue items
  const isDuplicateInQueue = pendingHistoryQueue.some(item => {
    const pNorm = normalizeHistoryJpKey(item.sourceText);
    const pChap = item.chapterId || 'default_chapter';
    const pFinal = (item.finalTranslation || '').trim();
    return pNorm === normJp && pChap === itemChap && pFinal === itemFinal;
  });

  if (isDuplicateInQueue) return;

  pendingHistoryQueue.push(record);

  if (pendingHistoryQueue.length >= 10) {
    if (historyFlushTimer) clearTimeout(historyFlushTimer);
    historyFlushTimer = null;
    flushHistoryQueue();
  } else if (!historyFlushTimer) {
    historyFlushTimer = setTimeout(() => {
      historyFlushTimer = null;
      flushHistoryQueue();
    }, 1500);
  }
}

// LẮNG NGHE TIN NHẮN TỪ POPUP / STORY EDITOR (EXTENSION CONTEXT)
try {
  if (isExtensionContextValid() && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (!isExtensionContextValid()) return;
      if (request.type === 'UPDATE_TRANSLATOR_CONFIG') {
        window.postMessage(request, '*');
        if (typeof sendResponse === 'function') sendResponse({ success: true });
      } else if (request.type === 'REALTIME_STORY_EDIT') {
        window.postMessage({
          type: 'REALTIME_STORY_EDIT',
          japanese: request.japanese,
          editedTranslation: request.editedTranslation,
          googleTranslation: request.googleTranslation,
          chapterId: request.chapterId,
          chapterRemark: request.chapterRemark
        }, '*');
        if (typeof sendResponse === 'function') sendResponse({ success: true });
      } else if (request.type === 'UPDATE_LEARNING_DATA') {
        window.postMessage({
          type: 'UPDATE_LEARNING_DATA',
          learnedPhrases: request.learnedPhrases || {},
          learnedTerminology: request.learnedTerminology || {},
          learnedPatterns: request.learnedPatterns || {}
        }, '*');
        if (typeof sendResponse === 'function') sendResponse({ success: true });
      } else if (request.type === 'CLEAR_STORY_ENTRIES' || request.type === 'CLEAR_ALL_DATA') {
        dictWriteQueue.length = 0;
        storyWriteQueue.length = 0;
        isWritingDict = false;
        isWritingStory = false;
        window.postMessage({
          type: 'CLEAR_ALL_DATA',
          clearGeneration: request.clearGeneration || Date.now()
        }, '*');
        if (typeof sendResponse === 'function') sendResponse({ success: true });
      }
    });
  }
} catch (e) {}