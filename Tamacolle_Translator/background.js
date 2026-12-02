// TAMACOLLE TRANSLATOR PRO - BACKGROUND SCRIPT (MV2/MV3 COMPATIBLE)

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'TRANSLATE_BATCH' || request.type === 'TRANSLATE_BATCH_GOOGLE') {
    translateBatchWithGoogle(request.sentences, request.provider || 'default')
      .then(result => {
        sendResponse(result);
      })
      .catch(err => {
        sendResponse({ success: false, error: err.message, provider: request.provider });
      });
    return true; // Keep the messaging channel open for asynchronous response
  }
});

async function translateBatchWithGoogle(sentences, providerName) {
  if (!sentences || sentences.length === 0) {
    return { success: true, translations: [], provider: providerName };
  }

  const reqNonce = Math.random().toString(36).substring(2, 7);
  const taggedItems = sentences.map((s, idx) => `[[[REQ_${reqNonce}_${idx}]]] ${s}`);
  
  const combined = taggedItems.join('\n');
  const url = `https://translate.googleapis.com/translate_a/single?client=dict-chrome-ex&sl=ja&tl=vi&dt=t&q=${encodeURIComponent(combined)}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 14000);

  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: { 'Accept': 'application/json, text/javascript, */*' },
      signal: controller.signal
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Background Fetch Timeout (Network blocked or too slow)');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!res.ok) {
    throw new Error(`Google API Error: HTTP ${res.status}`);
  }

  const raw = await res.text();
  const data = JSON.parse(raw);

  let fullText = '';
  if (data && data[0]) {
    data[0].forEach(seg => {
      if (seg[0]) fullText += seg[0];
    });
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

  const isValid = resultMap.size === sentences.length;
  if (!isValid) {
    console.warn('Batch marker parsing mismatch', { expected: sentences.length, parsed: resultMap.size });
  }

  const translations = sentences.map((orig, i) => {
    const parsed = resultMap.get(i);
    return (parsed && parsed !== orig) ? parsed : (orig || '');
  });

  return { success: true, translations, provider: providerName };
}
