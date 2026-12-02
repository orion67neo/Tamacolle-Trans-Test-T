// popup.js
document.addEventListener('DOMContentLoaded', () => {
  const statusBadge = document.getElementById('statusBadge');

  function renderPopupChapter(chapId, remarks) {
    const mainEl = document.getElementById('popupChapterRemark');
    const subEl = document.getElementById('popupChapterId');
    if (!mainEl || !subEl) return;

    if (!chapId || chapId === 'default_chapter') {
      mainEl.textContent = 'Chưa xác định';
      mainEl.title = 'Chưa xác định';
      subEl.style.display = 'none';
      subEl.textContent = '';
      return;
    }

    const remark = remarks ? remarks[chapId] : null;
    if (remark && remark !== chapId) {
      mainEl.textContent = remark;
      mainEl.title = remark;
      subEl.textContent = chapId;
      subEl.title = chapId;
      subEl.style.display = 'block';
    } else {
      mainEl.textContent = chapId;
      mainEl.title = chapId;
      subEl.style.display = 'none';
      subEl.textContent = '';
    }
  }

  function updatePopupStats() {
    chrome.storage.local.get(['dictionaryMap', 'sessionAddedCount', 'currentChapterId', 'chapterRemarks', 'learnedPhrases', 'learnedTerminology', 'learnedPatterns'], (res) => {
      const dictMap = res.dictionaryMap || {};
      const dictEl = document.getElementById('statDictSize');
      const addedEl = document.getElementById('statNewlyAdded');
      const learnedEl = document.getElementById('statLearnedRulesCount');

      const totalLearned = Object.keys(res.learnedPhrases || {}).length +
                           Object.keys(res.learnedTerminology || {}).length +
                           Object.keys(res.learnedPatterns || {}).length;

      if (dictEl) dictEl.textContent = `${Object.keys(dictMap).length} câu`;
      if (addedEl) addedEl.textContent = `${res.sessionAddedCount || 0} câu`;
      if (learnedEl) learnedEl.textContent = `${totalLearned} quy tắc`;

      renderPopupChapter(res.currentChapterId, res.chapterRemarks || {});
    });
  }

  // Đảm bảo cấu hình luôn ở trạng thái bật
  chrome.storage.local.set({ enabled: true, autoSaveDict: true });

  updatePopupStats();
  chrome.storage.onChanged.addListener(updatePopupStats);

  const openStoryBtn = document.getElementById('openStoryBtn');
  if (openStoryBtn) {
    openStoryBtn.addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('story.html') });
    });
  }

  const playGameBtn = document.getElementById('playGameBtn');
  if (playGameBtn) {
    playGameBtn.addEventListener('click', () => {
      chrome.tabs.create({ url: 'https://nijitama.app/games/tamacolle/index_20260716.html' });
    });
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'STATS_UPDATE') {
      const qSize = document.getElementById('statQueueSize');
      const hit = document.getElementById('statHit');
      const miss = document.getElementById('statMiss');
      if (qSize) qSize.textContent = msg.queueSize ?? 0;
      if (hit) hit.textContent = msg.cacheHit ?? 0;
      if (miss) miss.textContent = msg.cacheMiss ?? 0;

      if (msg.currentChapterId) {
        chrome.storage.local.get(['chapterRemarks'], (res) => {
          renderPopupChapter(msg.currentChapterId, res.chapterRemarks || {});
        });
      }

      updateStatusBadge(msg.isTranslating ? 'translating' : 'idle', msg.isTranslating ? `Đang dịch (${msg.queueSize} câu)...` : 'Đang hoạt động');
    }
  });

  function updateStatusBadge(state, text) {
    if (!statusBadge) return;
    statusBadge.className = 'status-badge';
    if (state === 'translating') {
      statusBadge.classList.add('status-translating');
      statusBadge.textContent = text || 'Đang dịch...';
    } else {
      statusBadge.classList.add('status-idle');
      statusBadge.textContent = text || 'Đang hoạt động';
    }
  }
});