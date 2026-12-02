// story.js
let storyEntries = {};
let chapterRemarks = {};
let filteredEntries = [];
let currentFilter = 'ALL';
let currentChapter = 'ALL';
let currentNewSentenceFilter = 'ALL';
let currentSort = 'ORDER_ASC';
let searchQuery = '';
let activeSentenceKey = null;
let currentActiveGameChapterId = null;

let currentHistoryPage = 1;
const HISTORY_PAGE_SIZE = 50;

let autosaveTimer = null;
let isClearingStoryData = false;

document.addEventListener('DOMContentLoaded', () => {
  loadStoryData();

  // Storage listener for real-time updates from game
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local') {
      if (changes.currentChapterId) {
        currentActiveGameChapterId = changes.currentChapterId.newValue || null;
        updateChapterDropdown();
      }
      if (changes.translationHistory) {
        if (document.getElementById('translationHistoryModal')?.classList.contains('active')) {
          loadAndRenderHistoryList();
        }
      }
      if (changes.storyEntries) {
        storyEntries = changes.storyEntries.newValue || {};
        updateStats();
        updateChapterDropdown();
        applyFilterAndRender();

        if (activeSentenceKey && storyEntries[activeSentenceKey]) {
          renderEditorHistory(storyEntries[activeSentenceKey]);
        }
      }
      if (changes.chapterRemarks) {
        chapterRemarks = changes.chapterRemarks.newValue || {};
        updateChapterDropdown();
        applyFilterAndRender();
      }
    }
  });

  // Event Listeners for Filters, Search, Chapter & Sort
  document.getElementById('searchStoryInput').addEventListener('input', (e) => {
    searchQuery = e.target.value.toLowerCase().trim();
    applyFilterAndRender();
  });

  const newSentenceSelect = document.getElementById('newSentenceFilterSelect');
  if (newSentenceSelect) {
    newSentenceSelect.addEventListener('change', (e) => {
      currentNewSentenceFilter = e.target.value;
      applyFilterAndRender();
    });
  }

  document.querySelectorAll('.filter-tabs .tab-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      document.querySelectorAll('.filter-tabs .tab-btn').forEach(b => b.classList.remove('active'));
      e.target.classList.add('active');
      currentFilter = e.target.getAttribute('data-filter');
      applyFilterAndRender();
    });
  });

  document.getElementById('chapterStorySelect').addEventListener('change', (e) => {
    currentChapter = e.target.value;
    applyFilterAndRender();
  });

  document.getElementById('btnEditChapterRemark').addEventListener('click', openChapterRenameModal);

  document.getElementById('sortStorySelect').addEventListener('change', (e) => {
    currentSort = e.target.value;
    applyFilterAndRender();
  });

  // Header Actions
  document.getElementById('btnOpenLearningCenter').addEventListener('click', openLearningCenterModal);
  document.getElementById('cleanDupStoryBtn').addEventListener('click', () => cleanUpStoryDuplicates(true));
  document.getElementById('exportChapterBtn').addEventListener('click', exportChapterJSON);
  document.getElementById('exportStoryBtn').addEventListener('click', exportStoryJSON);
  document.getElementById('importStoryBtn').addEventListener('click', () => document.getElementById('storyFileInput').click());
  document.getElementById('storyFileInput').addEventListener('change', importStoryJSON);
  document.getElementById('clearStoryBtn').addEventListener('click', clearAllStoryData);

  // Learning Center Modal Controls
  document.getElementById('btnCloseLearningCenter').addEventListener('click', closeLearningCenterModal);
  document.getElementById('btnCloseLearningFooter').addEventListener('click', closeLearningCenterModal);
  document.getElementById('btnClearAllLearningBtn').addEventListener('click', clearAllLearningData);
  document.getElementById('searchLearningInput').addEventListener('input', loadAndRenderLearningRules);
  document.getElementById('filterLearningType').addEventListener('change', loadAndRenderLearningRules);
  document.getElementById('filterLearningConfidence').addEventListener('change', loadAndRenderLearningRules);
  document.getElementById('filterLearningStatus').addEventListener('change', loadAndRenderLearningRules);
  document.getElementById('sortLearningSelect').addEventListener('change', loadAndRenderLearningRules);

  // History Center Modal Controls
  document.getElementById('btnOpenHistoryCenter').addEventListener('click', openHistoryCenterModal);
  document.getElementById('btnCloseHistoryCenter').addEventListener('click', closeHistoryCenterModal);
  document.getElementById('btnCloseHistoryFooter').addEventListener('click', closeHistoryCenterModal);
  document.getElementById('btnClearAllHistoryBtn').addEventListener('click', clearAllTranslationHistory);
  document.getElementById('searchHistoryInput').addEventListener('input', () => { currentHistoryPage = 1; loadAndRenderHistoryList(); });
  document.getElementById('filterHistoryMode').addEventListener('change', () => { currentHistoryPage = 1; loadAndRenderHistoryList(); });
  document.getElementById('filterHistoryChapter').addEventListener('change', () => { currentHistoryPage = 1; loadAndRenderHistoryList(); });
  
  const btnPrevPage = document.getElementById('btnPrevHistoryPage');
  if (btnPrevPage) {
    btnPrevPage.addEventListener('click', () => {
      if (currentHistoryPage > 1) {
        currentHistoryPage--;
        loadAndRenderHistoryList();
      }
    });
  }

  const btnNextPage = document.getElementById('btnNextHistoryPage');
  if (btnNextPage) {
    btnNextPage.addEventListener('click', () => {
      currentHistoryPage++;
      loadAndRenderHistoryList();
    });
  }

  // Chapter Rename Modal Controls
  document.getElementById('btnCloseChapterModal').addEventListener('click', closeChapterRenameModal);
  document.getElementById('btnCancelRenameChapter').addEventListener('click', closeChapterRenameModal);
  document.getElementById('btnSaveChapterRename').addEventListener('click', saveChapterRename);
  document.getElementById('renameChapterSelect').addEventListener('change', (e) => {
    onSelectRenameChapter(e.target.value);
  });

  // Sentence Editor Controls
  document.getElementById('btnCloseEditor').addEventListener('click', closeEditorModal);
  document.getElementById('btnSaveEditor').addEventListener('click', () => saveCurrentEditorEntry(true));
  document.getElementById('btnRevertGoogle').addEventListener('click', revertCurrentEditorToGoogle);
  document.getElementById('btnDeleteEditorSentence').addEventListener('click', () => {
    if (activeSentenceKey) deleteSingleStoryEntry(activeSentenceKey);
  });
  document.getElementById('btnPrevSentence').addEventListener('click', navigateToPrevSentence);
  document.getElementById('btnNextSentence').addEventListener('click', navigateToNextSentence);

  // Copy Buttons
  document.getElementById('btnCopyJp').addEventListener('click', () => copyToClipboard(document.getElementById('editorJpText').textContent, 'Đã copy tiếng Nhật!'));
  document.getElementById('btnCopyGoogle').addEventListener('click', () => copyToClipboard(document.getElementById('editorGoogleText').textContent, 'Đã copy bản Google!'));
  document.getElementById('btnCopyEdited').addEventListener('click', () => copyToClipboard(document.getElementById('editStoryInput').value, 'Đã copy bản chỉnh sửa!'));

  // Textarea input with autosave debounce
  const editInput = document.getElementById('editStoryInput');
  editInput.addEventListener('input', () => {
    setSaveStatus('Đang lưu...', '#b06000');
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      saveCurrentEditorEntry(false);
    }, 500);
  });

  // Global Keyboard Shortcuts
  document.addEventListener('keydown', (e) => {
    const sentenceModalActive = document.getElementById('storyEditorModal').classList.contains('active');
    const chapterModalActive = document.getElementById('chapterRenameModal').classList.contains('active');
    
    if (e.key === 'Escape') {
      if (chapterModalActive) {
        closeChapterRenameModal();
        return;
      }
      if (sentenceModalActive) {
        closeEditorModal();
        return;
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && sentenceModalActive) {
      e.preventDefault();
      saveCurrentEditorEntry(true);
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && sentenceModalActive) {
      e.preventDefault();
      saveCurrentEditorEntry(true);
      navigateToNextSentence();
      return;
    }

    if (sentenceModalActive && document.activeElement !== editInput) {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        navigateToPrevSentence();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        navigateToNextSentence();
      }
    }
  });
});

function loadStoryData() {
  chrome.storage.local.get(['storyEntries', 'chapterRemarks', 'currentChapterId'], (res) => {
    storyEntries = res.storyEntries || {};
    chapterRemarks = res.chapterRemarks || {};
    currentActiveGameChapterId = res.currentChapterId || null;
    cleanUpStoryDuplicates(false);
    updateStats();
    updateChapterDropdown();
    applyFilterAndRender();
  });
}

function updateChapterDropdown() {
  const select = document.getElementById('chapterStorySelect');
  if (!select) return;

  const currentVal = select.value;
  const chapterMap = new Map();

  Object.values(storyEntries).forEach(entry => {
    const chapId = entry.chapterId || 'default_chapter';
    if (!chapterMap.has(chapId)) {
      chapterMap.set(chapId, { total: 0, edited: 0, newCount: 0 });
    }
    const stat = chapterMap.get(chapId);
    stat.total++;
    if (entry.editedTranslation) {
      stat.edited++;
    }
    if (entry.isNew === true || entry.statusState === 'NEW') {
      stat.newCount++;
    }
  });

  let optionsHtml = '<option value="ALL">📁 Tất cả Chapter ▼</option>';

  chapterMap.forEach((stat, chapId) => {
    const remark = chapterRemarks[chapId] || chapId;
    const pct = stat.total > 0 ? Math.round((stat.edited / stat.total) * 100) : 0;
    const isActiveGameChapter = currentActiveGameChapterId && (chapId === currentActiveGameChapterId || chapId.includes(currentActiveGameChapterId) || currentActiveGameChapterId.includes(chapId));

    let statusIcon = '⚪';
    if (isActiveGameChapter) {
      statusIcon = '🟢';
    } else if (pct === 100) {
      statusIcon = '✅';
    } else if (pct > 0) {
      statusIcon = '⏳';
    }

    let chapLabel = `${statusIcon} ${escapeHtml(remark)}`;
    if (stat.newCount > 0) {
      chapLabel += ` — 🆕 ${stat.newCount} câu mới`;
    }
    chapLabel += ` — ${pct}% (${stat.edited}/${stat.total})`;

    if (isActiveGameChapter) {
      chapLabel += ` — ▶ ĐANG CHƠI`;
    }

    optionsHtml += `<option value="${escapeAttr(chapId)}">${chapLabel}</option>`;
  });

  select.innerHTML = optionsHtml;
  select.value = chapterMap.has(currentVal) ? currentVal : 'ALL';
}

function openChapterRenameModal() {
  const chapters = new Set();
  Object.values(storyEntries).forEach(entry => {
    if (entry.chapterId) chapters.add(entry.chapterId);
  });

  if (chapters.size === 0) {
    alert('Chưa có Chapter nào trong dữ liệu cốt truyện!');
    return;
  }

  const renameSelect = document.getElementById('renameChapterSelect');
  let optionsHtml = '';
  chapters.forEach(chapId => {
    const remark = chapterRemarks[chapId] || chapId;
    optionsHtml += `<option value="${escapeAttr(chapId)}">${escapeHtml(remark)} (${escapeHtml(chapId)})</option>`;
  });
  renameSelect.innerHTML = optionsHtml;

  const mainSelectVal = document.getElementById('chapterStorySelect').value;
  const targetChapId = (mainSelectVal !== 'ALL' && chapters.has(mainSelectVal)) ? mainSelectVal : Array.from(chapters)[0];
  renameSelect.value = targetChapId;

  onSelectRenameChapter(targetChapId);

  document.getElementById('chapterRenameModal').classList.add('active');
  setTimeout(() => document.getElementById('renameChapterNameInput').focus(), 100);
}

function onSelectRenameChapter(chapId) {
  document.getElementById('renameChapterIdInput').value = chapId;
  const currentRemark = chapterRemarks[chapId] || chapId;
  document.getElementById('renameChapterNameInput').value = currentRemark;
}

function closeChapterRenameModal() {
  document.getElementById('chapterRenameModal').classList.remove('active');
}

function saveChapterRename() {
  const chapId = document.getElementById('renameChapterIdInput').value;
  const newName = document.getElementById('renameChapterNameInput').value.trim();

  if (!chapId) {
    alert('Vui lòng chọn Chapter hợp lệ!');
    return;
  }

  const finalName = newName || chapId;

  const existingOtherChap = Object.entries(chapterRemarks).find(([k, v]) => v === finalName && k !== chapId);
  if (existingOtherChap) {
    if (!confirm(`Tên hiển thị "${finalName}" đã trùng với Chapter [${existingOtherChap[0]}]. Bạn có muốn dùng chung tên hiển thị này không? (ID gốc của từng Chapter vẫn giữ riêng an toàn).`)) {
      return;
    }
  }

  chapterRemarks[chapId] = finalName;

  Object.values(storyEntries).forEach(entry => {
    if ((entry.chapterId || 'default_chapter') === chapId) {
      entry.chapterRemark = finalName;
    }
  });

  chrome.storage.local.set({ chapterRemarks: chapterRemarks, storyEntries: storyEntries }, () => {
    closeChapterRenameModal();
    showToastMsg('Đã đổi tên Chapter thành công!');
    updateChapterDropdown();
    applyFilterAndRender();
  });
}

function cleanUpStoryDuplicates(showToast = false) {
  const keys = Object.keys(storyEntries);
  if (keys.length === 0) {
    if (showToast) alert('Chưa có dữ liệu cốt truyện để dọn dẹp!');
    return;
  }

  const sortedEntries = Object.values(storyEntries).sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0));
  let removedCount = 0;
  const toDelete = new Set();

  for (let i = 0; i < sortedEntries.length; i++) {
    const entryA = sortedEntries[i];
    const keyA = entryA.japanese ? ((entryA.chapterId || 'default_chapter') + '::' + entryA.japanese) : null;
    if (!keyA || toDelete.has(keyA)) continue;

    for (let j = i + 1; j < sortedEntries.length; j++) {
      const entryB = sortedEntries[j];
      const keyB = entryB.japanese ? ((entryB.chapterId || 'default_chapter') + '::' + entryB.japanese) : null;
      if (!keyB || toDelete.has(keyB)) continue;

      const sameChap = (entryA.chapterId || 'default_chapter') === (entryB.chapterId || 'default_chapter');
      const timeDiff = Math.abs((entryB.firstSeenAt || 0) - (entryA.firstSeenAt || 0));
      const isTimeAdjacent = timeDiff <= 20000 || Math.abs((entryB.orderIndex || 0) - (entryA.orderIndex || 0)) <= 15;
      
      const normA = entryA.japanese;
      const normB = entryB.japanese;

      if (sameChap && isTimeAdjacent && (normB.startsWith(normA) || normA.startsWith(normB))) {
        if (normB.length > normA.length && !entryA.editedTranslation) {
          toDelete.add(keyA);
          removedCount++;
        } else if (normA.length > normB.length && !entryB.editedTranslation) {
          toDelete.add(keyB);
          removedCount++;
        }
      }
    }
  }

  if (removedCount > 0) {
    toDelete.forEach(k => delete storyEntries[k]);
    let idx = 1;
    Object.values(storyEntries)
      .sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0))
      .forEach(e => { e.orderIndex = idx++; });

    chrome.storage.local.set({ storyEntries: storyEntries }, () => {
      if (showToast) alert(`Đã dọn dẹp và gộp thành công ${removedCount} câu phân mảnh Typewriter trùng lặp!`);
      updateStats();
      applyFilterAndRender();
    });
  } else {
    if (showToast) alert('Không tìm thấy câu trùng lặp Typewriter nào cần dọn dẹp.');
  }
}

function updateStats() {
  const entries = Object.values(storyEntries);
  const total = entries.length;
  const edited = entries.filter(e => !!e.editedTranslation).length;
  const unedited = total - edited;
  const visible = entries.filter(e => !!e.isCurrentlyVisible).length;
  const newCount = entries.filter(e => e.isNew === true || e.statusState === 'NEW').length;

  document.getElementById('statTotalStory').textContent = total;
  document.getElementById('statEditedStory').textContent = edited;
  document.getElementById('statUneditedStory').textContent = unedited;
  document.getElementById('statVisibleStory').textContent = visible;

  const newStatEl = document.getElementById('statNewSentencesCount');
  if (newStatEl) newStatEl.textContent = newCount;

  const tabNewBtn = document.getElementById('tabNewSentences');
  if (tabNewBtn) tabNewBtn.textContent = `🆕 Câu mới (${newCount})`;

  // CHAPTER STATS CALCULATION
  const chapterMap = new Map();

  entries.forEach(e => {
    const chapId = e.chapterId || 'default_chapter';
    if (!chapterMap.has(chapId)) {
      chapterMap.set(chapId, { total: 0, edited: 0 });
    }
    const stat = chapterMap.get(chapId);
    stat.total++;
    if (e.editedTranslation) {
      stat.edited++;
    }
  });

  const totalChapCount = chapterMap.size;
  let editedChapCount = 0;
  let uneditedChapCount = 0;

  chapterMap.forEach(stat => {
    if (stat.edited > 0) {
      editedChapCount++;
    } else {
      uneditedChapCount++;
    }
  });

  const totalChapEl = document.getElementById('statTotalChapters');
  const editedChapEl = document.getElementById('statEditedChapters');
  const uneditedChapEl = document.getElementById('statUneditedChapters');

  if (totalChapEl) totalChapEl.textContent = totalChapCount;
  if (editedChapEl) editedChapEl.textContent = editedChapCount;
  if (uneditedChapEl) uneditedChapEl.textContent = uneditedChapCount;
}

function applyFilterAndRender() {
  let entries = Object.values(storyEntries);

  // 1. Filter by Chapter
  if (currentChapter && currentChapter !== 'ALL') {
    entries = entries.filter(e => (e.chapterId || 'default_chapter') === currentChapter);
  }

  // 1b. Filter by New Sentence Status Dropdown
  if (currentNewSentenceFilter !== 'ALL') {
    const chapNewMap = new Map();
    Object.values(storyEntries).forEach(e => {
      const cId = e.chapterId || 'default_chapter';
      if (!chapNewMap.has(cId)) chapNewMap.set(cId, { totalNew: 0, unprocessedNew: 0 });
      const stat = chapNewMap.get(cId);
      const isEntryNew = e.isNew === true || e.statusState === 'NEW';
      if (isEntryNew) {
        stat.totalNew++;
        if (!e.editedTranslation) stat.unprocessedNew++;
      }
    });

    if (currentNewSentenceFilter === 'HAS_NEW') {
      entries = entries.filter(e => (chapNewMap.get(e.chapterId || 'default_chapter')?.totalNew || 0) > 0);
    } else if (currentNewSentenceFilter === 'UNPROCESSED_NEW') {
      entries = entries.filter(e => (e.isNew === true || e.statusState === 'NEW') && !e.editedTranslation);
    } else if (currentNewSentenceFilter === 'NO_NEW') {
      entries = entries.filter(e => (chapNewMap.get(e.chapterId || 'default_chapter')?.totalNew || 0) === 0);
    }
  }

  // 2. Filter by Tab
  if (currentFilter === 'NEW_SENTENCES') {
    entries = entries.filter(e => e.isNew === true || e.statusState === 'NEW');
  } else if (currentFilter === 'STARRED') {
    entries = entries.filter(e => !!e.isStarred);
  } else if (currentFilter === 'EDITED') {
    entries = entries.filter(e => !!e.editedTranslation);
  } else if (currentFilter === 'UNEDITED') {
    entries = entries.filter(e => !e.editedTranslation);
  } else if (currentFilter === 'VISIBLE') {
    entries = entries.filter(e => !!e.isCurrentlyVisible);
  } else if (currentFilter === 'HISTORICAL') {
    entries = entries.filter(e => !e.isCurrentlyVisible);
  }

  // 3. Filter by Search Query
  if (searchQuery) {
    entries = entries.filter(e => {
      const jp = (e.japanese || '').toLowerCase();
      const goog = (e.googleTranslation || '').toLowerCase();
      const edit = (e.editedTranslation || '').toLowerCase();
      const chap = (e.chapterId || '').toLowerCase();
      const remark = (chapterRemarks[e.chapterId] || '').toLowerCase();
      return jp.includes(searchQuery) || goog.includes(searchQuery) || edit.includes(searchQuery) || chap.includes(searchQuery) || remark.includes(searchQuery);
    });
  }

  // 4. Sort Entries
  if (currentSort === 'ORDER_ASC') {
    entries.sort((a, b) => (a.seq || a.orderIndex || 0) - (b.seq || b.orderIndex || 0));
  } else if (currentSort === 'ORDER_DESC') {
    entries.sort((a, b) => (b.seq || b.orderIndex || 0) - (a.seq || a.orderIndex || 0));
  } else if (currentSort === 'EDITED_RECENT') {
    entries.sort((a, b) => (b.lastEditedAt || 0) - (a.lastEditedAt || 0));
  } else if (currentSort === 'SEEN_RECENT') {
    entries.sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
  }

  filteredEntries = entries;
  renderStoryList(filteredEntries);
}

function renderStoryList(data) {
  const container = document.getElementById('storyListContainer');

  if (data.length === 0) {
    container.innerHTML = `
      <div style="background: #fff; border-radius: 10px; padding: 40px; text-align: center; color: #7f8c8d;">
        Không tìm thấy câu thoại nào phù hợp.
      </div>
    `;
    return;
  }

  container.innerHTML = data.map((item, index) => {
    const isEdited = !!item.editedTranslation;
    const isVisible = !!item.isCurrentlyVisible;
    const isStarred = !!item.isStarred;
    const isNew = item.isNew === true || item.statusState === 'NEW';
    const displayTrans = item.editedTranslation || item.googleTranslation || item.japanese;
    const itemKey = getEntryStorageKey(item);
    const chapDisplay = chapterRemarks[item.chapterId] || item.chapterId || 'default';

    return `
      <div class="sentence-card" id="card_${escapeId(itemKey)}">
        <div class="card-header">
          <div class="card-meta">
            <span class="card-id">#${item.seq || item.orderIndex || (index + 1)}</span>
            <span class="badge" style="background: #eef2ff; color: #4338ca;">🏷️ ${escapeHtml(chapDisplay)}</span>
            ${isNew ? '<span class="badge" style="background: #fef3c7; color: #d97706; border: 1px solid #fcd34d;">🆕 CÂU MỚI</span>' : ''}
            <span class="badge ${isVisible ? 'badge-visible' : 'badge-invisible'}">
              ${isVisible ? '🟢 ĐANG HIỂN THỊ' : '⚪ Không hiển thị'}
            </span>
            <span class="badge ${isEdited ? 'badge-edited' : 'badge-unedited'}" id="status_badge_${escapeId(itemKey)}">
              ${isEdited ? '🔴 Đã sửa thủ công' : '⚪ Chưa sửa (Google)'}
            </span>
            ${isStarred ? '<span class="badge" style="background: #fef3c7; color: #92400e;">⭐ Đã đánh dấu</span>' : ''}
          </div>
          <div style="font-size: 11px; color: #888;">
            Lần nhìn thấy cuối: ${formatTime(item.lastSeenAt)}
          </div>
        </div>

        <div class="card-body">
          <div class="text-section">
            <span class="text-label">Tiếng Nhật gốc</span>
            <div class="text-jp">${escapeHtml(item.japanese)}</div>
          </div>

          <div class="text-section">
            <span class="text-label">Bản dịch hiện tại (Click vào để Chỉnh sửa nhanh)</span>
            <div class="text-trans ${isEdited ? 'edited' : ''} quick-edit-box" 
                 data-key="${escapeAttr(itemKey)}"
                 title="Click trực tiếp vào đây để sửa nhanh bản dịch">
              ${escapeHtml(displayTrans)}
            </div>
          </div>
        </div>

        <div class="card-actions">
          <button class="btn ${isStarred ? 'btn-warning' : 'btn-light'} btn-star-card" data-key="${escapeAttr(itemKey)}" style="${isStarred ? 'background: #f59e0b; color: #fff;' : ''}">
            ${isStarred ? '⭐ Đã đánh dấu' : '☆ Đánh dấu câu'}
          </button>
          <button class="btn btn-light btn-copy-card-jp" data-jp="${escapeAttr(item.japanese)}">📋 Copy JP</button>
          <button class="btn btn-light btn-copy-card-trans" data-text="${escapeAttr(displayTrans)}">📋 Copy Dịch</button>
          <button class="btn btn-primary btn-edit-card" data-key="${escapeAttr(itemKey)}">✏️ Chỉnh Sửa Ngay</button>
          <button class="btn btn-danger btn-delete-card" data-key="${escapeAttr(itemKey)}" style="background: #dc2626; color: #fff;">🗑️ Xóa</button>
        </div>
      </div>
    `;
  }).join('');

  // WIRE EVENT LISTENERS WITH DELEGATION & CLEAN BINDING
  container.querySelectorAll('.btn-star-card').forEach(btn => {
    btn.onclick = function() {
      const key = this.getAttribute('data-key');
      toggleStarEntry(key);
    };
  });

  container.querySelectorAll('.btn-edit-card').forEach(btn => {
    btn.onclick = function() {
      const key = this.getAttribute('data-key');
      openEditorModal(key);
    };
  });

  container.querySelectorAll('.btn-delete-card').forEach(btn => {
    btn.onclick = function() {
      const key = this.getAttribute('data-key');
      deleteSingleStoryEntry(key);
    };
  });

  container.querySelectorAll('.btn-copy-card-jp').forEach(btn => {
    btn.onclick = function() {
      const text = this.getAttribute('data-jp');
      copyToClipboard(text, 'Đã copy tiếng Nhật!');
    };
  });

  container.querySelectorAll('.btn-copy-card-trans').forEach(btn => {
    btn.onclick = function() {
      const text = this.getAttribute('data-text');
      copyToClipboard(text, 'Đã copy bản dịch!');
    };
  });

  // QUICK EDIT INLINE LISTENERS
  container.querySelectorAll('.quick-edit-box').forEach(box => {
    box.onclick = function(e) {
      if (box.querySelector('textarea')) return;

      const itemKey = this.getAttribute('data-key');
      const item = findStoryItemByKey(itemKey);
      if (!item) return;

      const currentVal = item.editedTranslation || item.googleTranslation || item.japanese;

      this.innerHTML = `
        <textarea class="editor-textarea inline-quick-edit-input" style="min-height: 60px; font-size: 14px;">${escapeHtml(currentVal)}</textarea>
        <div style="font-size: 10px; color: #666; margin-top: 4px;">Blur / Ctrl+Enter: Lưu | Esc: Hủy</div>
      `;

      const input = this.querySelector('textarea');
      input.focus();
      input.select();

      let isFinished = false;

      const commitQuickEdit = () => {
        if (isFinished) return;
        isFinished = true;

        const newVal = input.value.trim();
        const googleText = item.googleTranslation || '';
        const finalEdited = (newVal && newVal !== googleText) ? newVal : null;

        if (item.editedTranslation !== finalEdited) {
          const history = item.history || [];
          if (finalEdited) {
            history.push({ editedTranslation: finalEdited, updatedAt: Date.now() });
            extractAndSaveLearningRules(item.japanese, item.googleTranslation, finalEdited, item.chapterId);
          }
          item.history = history;
          item.editedTranslation = finalEdited;
          item.lastEditedAt = Date.now();

          chrome.storage.local.set({ storyEntries: storyEntries }, () => {
            showToastMsg('Đã lưu Quick Edit!');
            notifyRealtimeEditToGame(item.japanese, item.editedTranslation, item.googleTranslation, item.chapterId, item.chapterRemark);
            updateStats();
            applyFilterAndRender();
          });
        } else {
          applyFilterAndRender();
        }
      };

      const cancelQuickEdit = () => {
        if (isFinished) return;
        isFinished = true;
        applyFilterAndRender();
      };

      input.onblur = commitQuickEdit;

      input.onkeydown = (evt) => {
        if (evt.key === 'Escape') {
          evt.preventDefault();
          cancelQuickEdit();
        } else if (evt.key === 'Enter' && (evt.ctrlKey || evt.metaKey)) {
          evt.preventDefault();
          commitQuickEdit();
        }
      };
    };
  });
}

function deleteSingleStoryEntry(itemKey) {
  if (!itemKey) return;
  const item = findStoryItemByKey(itemKey);
  if (!item) return;

  const jpText = item.japanese || 'câu thoại này';
  if (!confirm(`Bạn có chắc muốn XÓA câu thoại này khỏi danh sách không?\n\nTiếng Nhật: "${jpText}"`)) return;

  const storageKey = getEntryStorageKey(item);
  delete storyEntries[storageKey];
  if (storyEntries[itemKey]) {
    delete storyEntries[itemKey];
  }

  chrome.storage.local.set({ storyEntries: storyEntries }, () => {
    showToastMsg('🗑️ Đã xóa câu thoại thành công!');
    if (activeSentenceKey === itemKey || activeSentenceKey === storageKey) {
      closeEditorModal();
    }
    updateStats();
    updateChapterDropdown();
    applyFilterAndRender();
  });
}

function toggleStarEntry(itemKey) {
  const item = findStoryItemByKey(itemKey);
  if (!item) return;

  item.isStarred = !item.isStarred;

  chrome.storage.local.set({ storyEntries: storyEntries }, () => {
    showToastMsg(item.isStarred ? '⭐ Đã đánh dấu câu cần sửa!' : '☆ Đã bỏ đánh dấu!');
    applyFilterAndRender();
  });
}

function getEntryStorageKey(item) {
  if (!item) return '';
  const chap = item.chapterId || 'default_chapter';
  const normJp = item.japanese;
  const compositeKey = chap + '::' + normJp;
  if (storyEntries[compositeKey]) return compositeKey;
  if (storyEntries[normJp]) return normJp;
  return compositeKey;
}

function findStoryItemByKey(key) {
  if (storyEntries[key]) return storyEntries[key];
  for (const [k, item] of Object.entries(storyEntries)) {
    if (k === key || item.japanese === key || k.endsWith('::' + key)) {
      return item;
    }
  }
  return null;
}

function openEditorModal(itemKey) {
  const item = findStoryItemByKey(itemKey);
  if (!item) return;

  activeSentenceKey = itemKey;
  const chapDisplay = chapterRemarks[item.chapterId] || item.chapterId || 'default';
  document.getElementById('editorModalTitle').textContent = `Chỉnh sửa câu #${item.seq || item.orderIndex || '---'} [${chapDisplay}]`;
  document.getElementById('editorJpText').textContent = item.japanese;
  document.getElementById('editorGoogleText').textContent = item.googleTranslation || item.japanese;
  
  const editInput = document.getElementById('editStoryInput');
  editInput.value = item.editedTranslation || item.googleTranslation || '';

  renderEditorHistory(item);
  setSaveStatus('Đã lưu', '#34a853');

  if (item.isNew === true || item.statusState === 'NEW') {
    item.isNew = false;
    item.statusState = item.editedTranslation ? 'EDITED' : 'SEEN';
    chrome.storage.local.set({ storyEntries: storyEntries }, () => {
      updateStats();
      updateChapterDropdown();
    });
  }

  document.getElementById('storyEditorModal').classList.add('active');
  setTimeout(() => editInput.focus(), 100);
}

function closeEditorModal() {
  document.getElementById('storyEditorModal').classList.remove('active');
  activeSentenceKey = null;
}

function renderEditorHistory(item) {
  const historyContainer = document.getElementById('editorHistoryContainer');
  const history = item.history || [];

  if (history.length === 0) {
    historyContainer.innerHTML = '<div style="color: #888;">Chưa có lịch sử chỉnh sửa.</div>';
    return;
  }

  historyContainer.innerHTML = history.slice().reverse().map(h => `
    <div class="history-item">
      <strong>[${formatTime(h.updatedAt)}]</strong>: ${escapeHtml(h.editedTranslation)}
    </div>
  `).join('');
}

function saveCurrentEditorEntry(showToast = false) {
  if (!activeSentenceKey) return;
  const item = findStoryItemByKey(activeSentenceKey);
  if (!item) return;

  const editInput = document.getElementById('editStoryInput');
  const newText = editInput.value.trim();

  const googleText = item.googleTranslation || '';
  const finalEdited = (newText && newText !== googleText) ? newText : null;

  if (item.editedTranslation !== finalEdited) {
    const history = item.history || [];
    if (finalEdited) {
      history.push({
        editedTranslation: finalEdited,
        updatedAt: Date.now()
      });
      extractAndSaveLearningRules(item.japanese, item.googleTranslation, finalEdited, item.chapterId);
    }
    item.history = history;
    item.editedTranslation = finalEdited;
    item.lastEditedAt = Date.now();

    chrome.storage.local.set({ storyEntries: storyEntries }, () => {
      setSaveStatus('Đã lưu', '#34a853');
      if (showToast) showToastMsg('Đã lưu bản dịch và cập nhật Realtime!');
      
      notifyRealtimeEditToGame(item.japanese, item.editedTranslation, item.googleTranslation, item.chapterId, item.chapterRemark);
      
      updateStats();
      applyFilterAndRender();
    });
  } else {
    setSaveStatus('Đã lưu', '#34a853');
    if (showToast) showToastMsg('Đã lưu!');
  }
}

function revertCurrentEditorToGoogle() {
  if (!activeSentenceKey) return;
  const item = findStoryItemByKey(activeSentenceKey);
  if (!item) return;

  if (!item.editedTranslation) {
    alert('Câu này hiện đang dùng bản dịch Google gốc!');
    return;
  }

  if (confirm('Bạn có chắc muốn xóa bản chỉnh sửa và khôi phục câu này về bản dịch Google gốc không?')) {
    item.editedTranslation = null;
    item.lastEditedAt = Date.now();

    document.getElementById('editStoryInput').value = item.googleTranslation || '';

    chrome.storage.local.set({ storyEntries: storyEntries }, () => {
      setSaveStatus('Đã khôi phục Google gốc', '#1a73e8');
      showToastMsg('Đã khôi phục về bản Google gốc!');

      notifyRealtimeEditToGame(item.japanese, null, item.googleTranslation, item.chapterId, item.chapterRemark);

      updateStats();
      applyFilterAndRender();
    });
  }
}

function navigateToPrevSentence() {
  if (!activeSentenceKey || filteredEntries.length === 0) return;
  const currentIndex = filteredEntries.findIndex(e => getEntryStorageKey(e) === activeSentenceKey || e.japanese === activeSentenceKey);
  if (currentIndex > 0) {
    saveCurrentEditorEntry(false);
    openEditorModal(getEntryStorageKey(filteredEntries[currentIndex - 1]));
  }
}

function navigateToNextSentence() {
  if (!activeSentenceKey || filteredEntries.length === 0) return;
  const currentIndex = filteredEntries.findIndex(e => getEntryStorageKey(e) === activeSentenceKey || e.japanese === activeSentenceKey);
  if (currentIndex >= 0 && currentIndex < filteredEntries.length - 1) {
    saveCurrentEditorEntry(false);
    openEditorModal(getEntryStorageKey(filteredEntries[currentIndex + 1]));
  }
}

function notifyRealtimeEditToGame(japanese, editedTranslation, googleTranslation, chapterId, chapterRemark) {
  chrome.tabs.query({}, (tabs) => {
    if (tabs && tabs.length > 0) {
      tabs.forEach(tab => {
        if (tab.id && tab.url && tab.url.includes('nijitama.app')) {
          chrome.tabs.sendMessage(tab.id, {
            type: 'REALTIME_STORY_EDIT',
            japanese: japanese,
            editedTranslation: editedTranslation,
            googleTranslation: googleTranslation,
            chapterId: chapterId,
            chapterRemark: chapterRemark
          }, () => {
            if (chrome.runtime.lastError) {}
          });
        }
      });
    }
  });
}

function exportChapterJSON() {
  const chapters = new Set();
  Object.values(storyEntries).forEach(entry => {
    if (entry.chapterId) chapters.add(entry.chapterId);
  });

  if (chapters.size === 0) {
    alert('Chưa có dữ liệu Chapter nào để xuất!');
    return;
  }

  let selectedChapId = currentChapter;
  if (selectedChapId === 'ALL') {
    const listStr = Array.from(chapters).map((c, i) => `${i + 1}. ${chapterRemarks[c] || c} (${c})`).join('\n');
    const input = prompt(`Vui lòng nhập số thứ tự của Chapter bạn muốn xuất riêng:\n\n${listStr}`);
    if (!input) return;
    const index = parseInt(input.trim(), 10) - 1;
    const chapArray = Array.from(chapters);
    if (isNaN(index) || index < 0 || index >= chapArray.length) {
      alert('Lựa chọn không hợp lệ!');
      return;
    }
    selectedChapId = chapArray[index];
  }

  const remark = chapterRemarks[selectedChapId] || selectedChapId;
  const chapterEntries = Object.values(storyEntries).filter(e => (e.chapterId || 'default_chapter') === selectedChapId);

  if (chapterEntries.length === 0) {
    alert(`Không tìm thấy câu thoại nào thuộc Chapter [${remark}]!`);
    return;
  }

  const exportData = {
    formatVersion: 1,
    type: "tamacolle-chapter",
    exportedAt: Date.now(),
    chapter: {
      id: selectedChapId,
      remark: remark
    },
    totalEntries: chapterEntries.length,
    entries: chapterEntries.map((e, idx) => ({
      id: e.id || `story_${Date.now()}_${idx + 1}`,
      japanese: e.japanese,
      googleTranslation: e.googleTranslation || e.japanese,
      editedTranslation: e.editedTranslation || null,
      isStarred: e.isStarred || false,
      chapterId: e.chapterId || selectedChapId,
      chapterRemark: e.chapterRemark || remark,
      seq: e.seq || e.orderIndex || (idx + 1)
    }))
  };

  const jsonStr = JSON.stringify(exportData, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute('href', url);
  const cleanName = (remark || selectedChapId).replace(/[^a-zA-Z0-9_-]/g, '_');
  downloadAnchor.setAttribute('download', `tamacolle_chapter_${cleanName}_${Date.now()}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
  URL.revokeObjectURL(url);
}

function exportStoryJSON() {
  const entries = Object.values(storyEntries);
  if (entries.length === 0) {
    alert('Chưa có dữ liệu cốt truyện để xuất!');
    return;
  }

  const exportData = {
    formatVersion: 1,
    type: "tamacolle-full",
    exportedAt: Date.now(),
    totalEntries: entries.length,
    chapterRemarks: chapterRemarks,
    entries: entries.map(e => ({
      ...e,
      isStarred: e.isStarred || false
    }))
  };

  const jsonStr = JSON.stringify(exportData, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute('href', url);
  downloadAnchor.setAttribute('download', `tamacolle_full_export_${Date.now()}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
  URL.revokeObjectURL(url);
}

function importStoryJSON(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    let importedObj;
    try {
      importedObj = JSON.parse(event.target.result);
    } catch (err) {
      alert('⚠️ LỖI KHÔNG THỂ ĐỌC FILE JSON!\n\nFile bị lỗi cú pháp hoặc hỏng định dạng. Dữ liệu hiện tại của bạn hoàn toàn nguyên vẹn.');
      e.target.value = '';
      return;
    }

    if (!importedObj || typeof importedObj !== 'object') {
      alert('⚠️ Cấu trúc file JSON không hợp lệ!');
      e.target.value = '';
      return;
    }

    // In-memory backup for safety/rollback
    const backupStoryEntries = JSON.parse(JSON.stringify(storyEntries));
    const backupChapterRemarks = JSON.parse(JSON.stringify(chapterRemarks));

    const isChapterType = importedObj.type === 'tamacolle-chapter' || (importedObj.chapter && importedObj.chapter.id);
    const rawEntries = Array.isArray(importedObj.entries) 
      ? importedObj.entries 
      : (Array.isArray(importedObj) ? importedObj : (typeof importedObj === 'object' ? Object.values(importedObj) : []));

    if (!rawEntries || rawEntries.length === 0) {
      alert('⚠️ File JSON không chứa bất kỳ câu thoại hợp lệ nào!');
      e.target.value = '';
      return;
    }

    let importedChapId = null;
    let importedRemark = null;

    if (isChapterType && importedObj.chapter) {
      importedChapId = importedObj.chapter.id;
      importedRemark = importedObj.chapter.remark || importedChapId;
      if (importedChapId) {
        chapterRemarks[importedChapId] = importedRemark;
      }
    }

    if (importedObj.chapterRemarks && typeof importedObj.chapterRemarks === 'object') {
      chapterRemarks = { ...chapterRemarks, ...importedObj.chapterRemarks };
    }

    let addedCount = 0;
    let updatedCount = 0;
    let preservedManualCount = 0;
    let skippedCount = 0;

    rawEntries.forEach(entry => {
      if (!entry || !entry.japanese || typeof entry.japanese !== 'string') {
        skippedCount++;
        return;
      }

      const normJp = entry.japanese.trim();
      if (!normJp) {
        skippedCount++;
        return;
      }

      const targetChapId = entry.chapterId || importedChapId || 'default_chapter';
      const targetRemark = entry.chapterRemark || importedRemark || chapterRemarks[targetChapId] || targetChapId;

      if (!chapterRemarks[targetChapId]) {
        chapterRemarks[targetChapId] = targetRemark;
      }

      const compositeKey = targetChapId + '::' + normJp;

      let existingKey = null;
      let existingEntry = null;

      if (storyEntries[compositeKey]) {
        existingKey = compositeKey;
        existingEntry = storyEntries[compositeKey];
      } else if (storyEntries[normJp]) {
        existingKey = normJp;
        existingEntry = storyEntries[normJp];
      } else {
        const found = findStoryItemByKey(compositeKey);
        if (found) {
          existingEntry = found;
          existingKey = getEntryStorageKey(found);
        }
      }

      if (existingEntry && existingKey) {
        const hasExistingManual = !!existingEntry.editedTranslation;
        const incomingManual = entry.editedTranslation ? entry.editedTranslation.trim() : null;

        let finalEdited = existingEntry.editedTranslation;

        if (incomingManual && incomingManual !== existingEntry.googleTranslation) {
          finalEdited = incomingManual;
        } else if (hasExistingManual && !incomingManual) {
          preservedManualCount++;
        }

        const history = existingEntry.history || [];
        if (incomingManual && incomingManual !== existingEntry.editedTranslation) {
          history.push({ editedTranslation: incomingManual, updatedAt: Date.now() });
        }

        const isStarred = entry.isStarred !== undefined ? !!entry.isStarred : (existingEntry.isStarred || false);

        const incomingGoogle = (entry.googleTranslation && typeof entry.googleTranslation === 'string' && entry.googleTranslation.trim() && entry.googleTranslation.trim() !== normJp) ? entry.googleTranslation.trim() : null;
        const existingGoogle = (existingEntry && existingEntry.googleTranslation && typeof existingEntry.googleTranslation === 'string' && existingEntry.googleTranslation.trim() !== normJp) ? existingEntry.googleTranslation.trim() : null;
        const finalGoogle = incomingGoogle || existingGoogle || null;

        storyEntries[existingKey] = {
          ...existingEntry,
          googleTranslation: finalGoogle,
          editedTranslation: finalEdited,
          isStarred: isStarred,
          isNew: existingEntry.isNew !== undefined ? existingEntry.isNew : false,
          statusState: existingEntry.statusState || (finalEdited ? 'EDITED' : 'SEEN'),
          chapterId: targetChapId,
          chapterRemark: targetRemark,
          seq: entry.seq || existingEntry.seq || 1,
          lastSeenAt: Date.now(),
          history: history
        };

        updatedCount++;
      } else {
        const newKey = compositeKey;
        const finalEdited = entry.editedTranslation || null;
        const incomingGoogle = (entry.googleTranslation && typeof entry.googleTranslation === 'string' && entry.googleTranslation.trim() && entry.googleTranslation.trim() !== normJp) ? entry.googleTranslation.trim() : null;

        storyEntries[newKey] = {
          id: entry.id || ('story_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6)),
          orderIndex: Object.keys(storyEntries).length + 1,
          japanese: normJp,
          googleTranslation: incomingGoogle,
          editedTranslation: finalEdited,
          isStarred: !!entry.isStarred,
          isNew: finalEdited ? false : (entry.isNew !== undefined ? !!entry.isNew : false),
          statusState: finalEdited ? 'EDITED' : (entry.statusState || 'SEEN'),
          chapterId: targetChapId,
          chapterRemark: targetRemark,
          seq: entry.seq || 1,
          firstSeenAt: Date.now(),
          lastSeenAt: Date.now(),
          lastEditedAt: entry.editedTranslation ? Date.now() : null,
          isCurrentlyVisible: false,
          history: entry.history || []
        };
        addedCount++;
      }
    });

    chrome.storage.local.set({ storyEntries: storyEntries, chapterRemarks: chapterRemarks }, () => {
      if (chrome.runtime.lastError) {
        storyEntries = backupStoryEntries;
        chapterRemarks = backupChapterRemarks;
        alert('⚠️ Lỗi lưu dữ liệu storage! Đã khôi phục dữ liệu ban đầu.');
        e.target.value = '';
        return;
      }

      cleanUpStoryDuplicates(false);
      updateStats();
      updateChapterDropdown();
      applyFilterAndRender();

      const typeTitle = isChapterType 
        ? `Chapter riêng [${chapterRemarks[importedChapId] || importedChapId || 'Cơ bản'}]`
        : 'Toàn bộ dữ liệu (Full Backup)';

      alert(`✅ IMPORT JSON THÀNH CÔNG!\n\n` +
            `📂 Loại file: ${typeTitle}\n` +
            `- Thêm mới: ${addedCount} câu\n` +
            `- Cập nhật: ${updatedCount} câu\n` +
            `- Giữ nguyên bản dịch đã sửa: ${preservedManualCount} câu\n` +
            `- Bỏ qua / Lỗi: ${skippedCount} câu\n` +
            `- Tổng số câu đã xử lý: ${addedCount + updatedCount + skippedCount} câu`);

      e.target.value = '';
    });
  };
  reader.readAsText(file);
}

// XÓA TẤT CẢ AN TOÀN TUYỆT ĐỐI - KHÔNG GÂY LỖI KHI CLICK LIÊN TỤC
function clearAllStoryData() {
  if (isClearingStoryData) return;

  if (confirm('⚠️ BẠN CÓ CHẮC MUỐN XÓA TOÀN BỘ DỮ LIỆU BẢN DỊCH & TỪ ĐIỂN KHÔNG?\n\nLời khuyên: Bấm Cancel và xuất file Backup (Export JSON) trước khi xóa.')) {
    if (confirm('XÁC NHẬN LẦN 2: Thao tác này sẽ xóa sạch toàn bộ từ điển và cốt truyện đã lưu!')) {
      isClearingStoryData = true;
      const clearBtn = document.getElementById('clearStoryBtn');
      if (clearBtn) clearBtn.disabled = true;

      storyEntries = {};
      const clearGen = Date.now();

      chrome.storage.local.set({
        storyEntries: {},
        dictionaryMap: {},
        learnedPhrases: {},
        learnedTerminology: {},
        learnedPatterns: {},
        learningStats: {},
        translationHistory: [],
        sessionAddedCount: 0,
        clearGeneration: clearGen
      }, () => {
        chrome.tabs.query({}, (tabs) => {
          if (tabs && tabs.length > 0) {
            tabs.forEach(tab => {
              if (tab.id && tab.url && tab.url.includes('nijitama.app')) {
                chrome.tabs.sendMessage(tab.id, {
                  type: 'CLEAR_ALL_DATA',
                  clearGeneration: clearGen
                }, () => {
                  if (chrome.runtime.lastError) {}
                });
              }
            });
          }
        });

        showToastMsg('Đã xóa sạch toàn bộ dữ liệu cốt truyện & từ điển!');
        updateStats();
        updateChapterDropdown();
        applyFilterAndRender();

        isClearingStoryData = false;
        if (clearBtn) clearBtn.disabled = false;
      });
    }
  }
}

function setSaveStatus(text, color) {
  const statusEl = document.getElementById('editorSaveStatus');
  if (statusEl) {
    statusEl.textContent = text;
    statusEl.style.color = color;
  }
}

function showToastMsg(msg) {
  const toast = document.getElementById('toastMsg');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}

function copyToClipboard(text, msg) {
  if (!text) return;
  navigator.clipboard.writeText(text).then(() => {
    showToastMsg(msg);
  });
}

function formatTime(timestamp) {
  if (!timestamp) return 'Chưa rõ';
  const d = new Date(timestamp);
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' ' + d.toLocaleDateString('vi-VN');
}

function escapeHtml(str) {
  return (str || '').replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(str) {
  return (str || '').replace(/"/g, "&quot;");
}

function escapeId(str) {
  return (str || '').replace(/[^a-zA-Z0-9_-]/g, '_');
}

// LEARNING MANAGEMENT CENTER UI LOGIC
function openLearningCenterModal() {
  const modal = document.getElementById('learningCenterModal');
  if (modal) {
    modal.classList.add('active');
    loadAndRenderLearningRules();
  }
}

function closeLearningCenterModal() {
  const modal = document.getElementById('learningCenterModal');
  if (modal) modal.classList.remove('active');
}

function loadAndRenderLearningRules() {
  chrome.storage.local.get(['learnedPhrases', 'learnedTerminology', 'learnedPatterns', 'storyEntries'], (res) => {
    const phrases = Object.values(res.learnedPhrases || {});
    const terms = Object.values(res.learnedTerminology || {});
    const patterns = Object.values(res.learnedPatterns || {});
    const exactEdits = Object.values(res.storyEntries || {}).filter(e => !!e.editedTranslation);

    const allRules = [];

    exactEdits.forEach(e => {
      allRules.push({
        id: 'exact_' + (e.id || escapeId(e.japanese)),
        type: 'EXACT',
        sourceJp: e.japanese,
        targetVn: e.editedTranslation,
        confidence: 100,
        confidenceLevel: 'HIGH',
        usageCount: e.history ? e.history.length : 1,
        userConfirmed: true,
        enabled: true,
        priority: 1,
        priorityLabel: '#1 Exact Manual',
        scope: 'GLOBAL',
        chapterId: e.chapterId || 'default',
        lastUsedAt: e.lastEditedAt || e.lastSeenAt || Date.now()
      });
    });

    terms.forEach(t => {
      allRules.push({
        ...t,
        type: 'TERMINOLOGY',
        priority: 2,
        priorityLabel: '#2 Terminology'
      });
    });

    phrases.forEach(p => {
      allRules.push({
        ...p,
        type: 'PHRASE',
        priority: p.confidence >= 80 ? 3 : 5,
        priorityLabel: p.confidence >= 80 ? '#3 High Phrase' : '#5 Phrase'
      });
    });

    patterns.forEach(pt => {
      allRules.push({
        ...pt,
        type: 'PATTERN',
        priority: 4,
        priorityLabel: '#4 Structure Pattern'
      });
    });

    const statTotal = document.getElementById('statTotalLearnedRules');
    const statExact = document.getElementById('statLearnedExact');
    const statPhrases = document.getElementById('statLearnedPhrases');
    const statTerms = document.getElementById('statLearnedTerms');
    const statPatterns = document.getElementById('statLearnedPatterns');
    const statConfirmed = document.getElementById('statLearnedConfirmed');

    if (statTotal) statTotal.textContent = allRules.length;
    if (statExact) statExact.textContent = exactEdits.length;
    if (statPhrases) statPhrases.textContent = phrases.length;
    if (statTerms) statTerms.textContent = terms.length;
    if (statPatterns) statPatterns.textContent = patterns.length;
    if (statConfirmed) statConfirmed.textContent = allRules.filter(r => r.userConfirmed).length;

    const query = (document.getElementById('searchLearningInput')?.value || '').toLowerCase().trim();
    const typeFilter = document.getElementById('filterLearningType')?.value || 'ALL';
    const confFilter = document.getElementById('filterLearningConfidence')?.value || 'ALL';
    const statusFilter = document.getElementById('filterLearningStatus')?.value || 'ALL';
    const sortVal = document.getElementById('sortLearningSelect')?.value || 'PRIORITY';

    let filtered = allRules.filter(r => {
      if (query) {
        const matchJp = (r.sourceJp || '').toLowerCase().includes(query);
        const matchVn = (r.targetVn || '').toLowerCase().includes(query);
        if (!matchJp && !matchVn) return false;
      }

      if (typeFilter !== 'ALL' && r.type !== typeFilter) return false;

      if (confFilter !== 'ALL') {
        const cLevel = r.confidenceLevel || (r.confidence >= 80 ? 'HIGH' : (r.confidence >= 60 ? 'MEDIUM' : 'LOW'));
        if (confFilter === 'HIGH' && cLevel !== 'HIGH' && !r.userConfirmed) return false;
        if (confFilter === 'MEDIUM' && cLevel !== 'MEDIUM') return false;
        if (confFilter === 'LOW' && cLevel !== 'LOW') return false;
      }

      if (statusFilter !== 'ALL') {
        const isEnabled = r.enabled !== false;
        if (statusFilter === 'ENABLED' && !isEnabled) return false;
        if (statusFilter === 'DISABLED' && isEnabled) return false;
      }

      return true;
    });

    filtered.sort((a, b) => {
      if (sortVal === 'PRIORITY') return (a.priority || 9) - (b.priority || 9);
      if (sortVal === 'CONFIDENCE_DESC') return (b.confidence || 0) - (a.confidence || 0);
      if (sortVal === 'USAGE_DESC') return (b.usageCount || 0) - (a.usageCount || 0);
      if (sortVal === 'RECENT_DESC') return (b.lastUsedAt || 0) - (a.lastUsedAt || 0);
      return 0;
    });

    renderLearningRulesList(filtered);
  });
}

function renderLearningRulesList(rules) {
  const container = document.getElementById('learningRulesContainer');
  if (!container) return;

  if (rules.length === 0) {
    container.innerHTML = '<div style="text-align: center; color: #888; padding: 40px;">Không tìm thấy quy tắc đã học nào phù hợp với bộ lọc.</div>';
    return;
  }

  container.innerHTML = rules.map(rule => {
    const isEnabled = rule.enabled !== false;
    const confLevel = rule.confidenceLevel || (rule.confidence >= 80 ? 'HIGH' : (rule.confidence >= 60 ? 'MEDIUM' : 'LOW'));

    let typeClass = 'badge-learning-phrase';
    let typeText = '🔗 PHRASE';
    if (rule.type === 'EXACT') { typeClass = 'badge-learning-exact'; typeText = '📝 EXACT MANUAL'; }
    else if (rule.type === 'TERMINOLOGY') { typeClass = 'badge-learning-term'; typeText = '📚 TERMINOLOGY'; }
    else if (rule.type === 'PATTERN') { typeClass = 'badge-learning-pattern'; typeText = '🎯 PATTERN'; }

    let confClass = 'badge-confidence-high';
    if (confLevel === 'MEDIUM') confClass = 'badge-confidence-med';
    if (confLevel === 'LOW') confClass = 'badge-confidence-low';

    const confText = rule.userConfirmed ? `🟢 CONFIRMED (${rule.confidence || 98}%)` : `${confLevel} (${rule.confidence || 70}%)`;

    return `
      <div class="learning-rule-card ${!isEnabled ? 'disabled' : ''}">
        <div class="card-header">
          <div class="card-meta">
            <span class="badge ${typeClass}">${typeText}</span>
            <span class="badge ${confClass}">${confText}</span>
            <span class="badge badge-unedited" style="background: #e0f2fe; color: #0369a1;">${rule.priorityLabel || '#3 Priority'}</span>
            <span class="card-id">Sử dụng: ${rule.usageCount || 1} lần</span>
            <span class="card-id">Scope: ${rule.scope || 'GLOBAL'}</span>
          </div>
          <div>
            <span class="badge ${isEnabled ? 'badge-visible' : 'badge-invisible'}">${isEnabled ? '🟢 Đang sử dụng' : '⚪ Đã tắt'}</span>
          </div>
        </div>

        <div class="card-body" style="margin-bottom: 8px;">
          <div class="text-section">
            <span class="text-label">Cụm Tiếng Nhật Học Được (Source JP)</span>
            <div class="text-jp" style="font-size: 14px;">${escapeHtml(rule.sourceJp)}</div>
          </div>

          <div class="text-section">
            <span class="text-label">Bản Dịch Áp Dụng (Target VN)</span>
            <div class="text-trans edited" style="font-size: 14px;">${escapeHtml(rule.targetVn)}</div>
          </div>
        </div>

        ${rule.type !== 'EXACT' ? `
        <div class="card-actions" style="margin-top: 6px;">
          ${!rule.userConfirmed ? `
            <button class="btn btn-success btn-confirm-rule" data-id="${escapeAttr(rule.id)}" data-type="${escapeAttr(rule.type)}" data-jp="${escapeAttr(rule.sourceJp)}" style="padding: 4px 10px; font-size: 12px;">✓ Xác Nhận Tin Cậy</button>
          ` : ''}
          <button class="btn btn-light btn-toggle-rule" data-id="${escapeAttr(rule.id)}" data-type="${escapeAttr(rule.type)}" data-jp="${escapeAttr(rule.sourceJp)}" style="padding: 4px 10px; font-size: 12px;">
            ${isEnabled ? '⚪ Tắt Rule' : '🟢 Bật Rule'}
          </button>
          <button class="btn btn-danger btn-delete-rule" data-id="${escapeAttr(rule.id)}" data-type="${escapeAttr(rule.type)}" data-jp="${escapeAttr(rule.sourceJp)}" style="padding: 4px 10px; font-size: 12px;">🗑️ Xóa Rule</button>
        </div>
        ` : ''}
      </div>
    `;
  }).join('');

  container.querySelectorAll('.btn-confirm-rule').forEach(btn => {
    btn.onclick = function() {
      const type = this.getAttribute('data-type');
      const jp = this.getAttribute('data-jp');
      confirmLearningRule(type, jp);
    };
  });

  container.querySelectorAll('.btn-toggle-rule').forEach(btn => {
    btn.onclick = function() {
      const type = this.getAttribute('data-type');
      const jp = this.getAttribute('data-jp');
      toggleLearningRule(type, jp);
    };
  });

  container.querySelectorAll('.btn-delete-rule').forEach(btn => {
    btn.onclick = function() {
      const type = this.getAttribute('data-type');
      const jp = this.getAttribute('data-jp');
      deleteLearningRule(type, jp);
    };
  });
}

function confirmLearningRule(type, jpKey) {
  const storageKey = type === 'TERMINOLOGY' ? 'learnedTerminology' : (type === 'PATTERN' ? 'learnedPatterns' : 'learnedPhrases');

  chrome.storage.local.get([storageKey], (res) => {
    const mapObj = res[storageKey] || {};
    if (mapObj[jpKey]) {
      mapObj[jpKey].userConfirmed = true;
      mapObj[jpKey].confidence = 98;
      mapObj[jpKey].confidenceLevel = 'HIGH';

      chrome.storage.local.set({ [storageKey]: mapObj }, () => {
        showToastMsg('🟢 Đã xác nhận quy tắc học! Độ tin cậy nâng lên 98% (HIGH).');
        loadAndRenderLearningRules();
      });
    }
  });
}

function toggleLearningRule(type, jpKey) {
  const storageKey = type === 'TERMINOLOGY' ? 'learnedTerminology' : (type === 'PATTERN' ? 'learnedPatterns' : 'learnedPhrases');

  chrome.storage.local.get([storageKey], (res) => {
    const mapObj = res[storageKey] || {};
    if (mapObj[jpKey]) {
      mapObj[jpKey].enabled = mapObj[jpKey].enabled === false ? true : false;

      chrome.storage.local.set({ [storageKey]: mapObj }, () => {
        showToastMsg(mapObj[jpKey].enabled ? '🟢 Đã bật lại quy tắc học!' : '⚪ Đã tắt quy tắc học!');
        loadAndRenderLearningRules();
      });
    }
  });
}

function deleteLearningRule(type, jpKey) {
  if (!confirm('Bạn có chắc muốn XÓA quy tắc đã học này không?')) return;

  const storageKey = type === 'TERMINOLOGY' ? 'learnedTerminology' : (type === 'PATTERN' ? 'learnedPatterns' : 'learnedPhrases');

  chrome.storage.local.get([storageKey], (res) => {
    const mapObj = res[storageKey] || {};
    if (mapObj[jpKey]) {
      delete mapObj[jpKey];

      chrome.storage.local.set({ [storageKey]: mapObj }, () => {
        showToastMsg('🗑️ Đã xóa quy tắc khỏi dữ liệu học!');
        loadAndRenderLearningRules();
      });
    }
  });
}

function clearAllLearningData() {
  if (!confirm('⚠️ BẠN CÓ CHẮC MUỐN XÓA TOÀN BỘ DỮ LIỆU ĐÃ HỌC KHÔNG?\n\nLưu ý: Thao tác này sẽ xóa sạch các cụm từ, thuật ngữ & cấu trúc đã học, nhưng giữ nguyên các bản dịch thủ công của bạn.')) return;

  chrome.storage.local.set({
    learnedPhrases: {},
    learnedTerminology: {},
    learnedPatterns: {},
    learningStats: {}
  }, () => {
    showToastMsg('🗑️ Đã xóa sạch toàn bộ kiến thức đã học!');
    loadAndRenderLearningRules();
  });
}

// AUTO TRANSLATION HISTORY UI LOGIC
function openHistoryCenterModal() {
  const modal = document.getElementById('translationHistoryModal');
  if (modal) {
    modal.classList.add('active');
    loadAndRenderHistoryList();
  }
}

function closeHistoryCenterModal() {
  const modal = document.getElementById('translationHistoryModal');
  if (modal) modal.classList.remove('active');
}

function loadAndRenderHistoryList() {
  chrome.storage.local.get(['translationHistory', 'chapterRemarks'], (res) => {
    const history = res.translationHistory || [];
    const remarks = res.chapterRemarks || {};

    const statTotal = document.getElementById('statTotalHistory');
    const statManual = document.getElementById('statHistManual');
    const statLearning = document.getElementById('statHistLearning');
    const statGoogle = document.getElementById('statHistGoogle');
    const statFallback = document.getElementById('statHistFallback');

    const countManual = history.filter(h => h.translationMode === 'MANUAL').length;
    const countLearning = history.filter(h => h.translationMode === 'GOOGLE_LEARNING' || h.translationMode === 'GOOGLE_PARTIAL').length;
    const countGoogle = history.filter(h => h.translationMode === 'GOOGLE_FULL').length;
    const countFallback = history.filter(h => h.translationMode === 'FALLBACK' || h.validationStatus === 'REJECTED').length;

    // TOTAL LOGS COUNTER REFLECTS FULL STORAGE LENGTH (e.g. 247, 520, etc.)
    if (statTotal) statTotal.textContent = history.length;
    if (statManual) statManual.textContent = countManual;
    if (statLearning) statLearning.textContent = countLearning;
    if (statGoogle) statGoogle.textContent = countGoogle;
    if (statFallback) statFallback.textContent = countFallback;

    const chapterSelect = document.getElementById('filterHistoryChapter');
    if (chapterSelect) {
      const uniqueChaps = new Set(history.map(h => h.chapterId || 'default_chapter'));
      let selectHtml = '<option value="ALL">Tất cả Chapter</option>';
      uniqueChaps.forEach(c => {
        const name = remarks[c] || c;
        selectHtml += `<option value="${escapeAttr(c)}">${escapeHtml(name)}</option>`;
      });
      const curChap = chapterSelect.value;
      chapterSelect.innerHTML = selectHtml;
      if (uniqueChaps.has(curChap)) chapterSelect.value = curChap;
    }

    const query = (document.getElementById('searchHistoryInput')?.value || '').toLowerCase().trim();
    const modeFilter = document.getElementById('filterHistoryMode')?.value || 'ALL';
    const chapFilter = document.getElementById('filterHistoryChapter')?.value || 'ALL';

    // FILTER APPLIED TO FULL STORAGE ARRAY
    const filtered = history.filter(item => {
      if (query) {
        const matchJp = (item.sourceText || '').toLowerCase().includes(query);
        const matchVn = (item.finalTranslation || '').toLowerCase().includes(query);
        const matchGoogle = (item.googleTranslation || '').toLowerCase().includes(query);
        const matchChap = (item.chapterId || '').toLowerCase().includes(query);
        if (!matchJp && !matchVn && !matchGoogle && !matchChap) return false;
      }

      if (modeFilter !== 'ALL' && item.translationMode !== modeFilter) return false;
      if (chapFilter !== 'ALL' && (item.chapterId || 'default_chapter') !== chapFilter) return false;

      return true;
    });

    const totalFiltered = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalFiltered / HISTORY_PAGE_SIZE));

    if (currentHistoryPage > totalPages) {
      currentHistoryPage = totalPages;
    }

    const startIdx = (currentHistoryPage - 1) * HISTORY_PAGE_SIZE;
    const pagedRecords = filtered.slice(startIdx, startIdx + HISTORY_PAGE_SIZE);

    // Update Pagination UI Info & Buttons
    const pagInfo = document.getElementById('historyPaginationInfo');
    const pagLabel = document.getElementById('historyPageLabel');
    const btnPrev = document.getElementById('btnPrevHistoryPage');
    const btnNext = document.getElementById('btnNextHistoryPage');

    if (pagInfo) {
      if (totalFiltered === 0) {
        pagInfo.textContent = 'Hiển thị 0 / 0 nhật ký';
      } else {
        const endIdx = Math.min(startIdx + HISTORY_PAGE_SIZE, totalFiltered);
        pagInfo.textContent = `Hiển thị ${startIdx + 1}–${endIdx} / ${totalFiltered} nhật ký (Tổng lưu trữ: ${history.length})`;
      }
    }

    if (pagLabel) {
      pagLabel.textContent = `Trang ${currentHistoryPage} / ${totalPages}`;
    }

    if (btnPrev) btnPrev.disabled = currentHistoryPage <= 1;
    if (btnNext) btnNext.disabled = currentHistoryPage >= totalPages;

    renderHistoryLogsList(pagedRecords);
  });
}

function renderHistoryLogsList(records) {
  const container = document.getElementById('historyLogsContainer');
  if (!container) return;

  if (records.length === 0) {
    container.innerHTML = '<div style="text-align: center; color: #888; padding: 40px;">Không có nhật ký dịch nào phù hợp với bộ lọc.</div>';
    return;
  }

  container.innerHTML = records.map(rec => {
    let modeClass = 'badge-mode-google';
    let modeText = '🟦 GOOGLE FULL';

    if (rec.translationMode === 'MANUAL') {
      modeClass = 'badge-mode-manual';
      modeText = '🟪 MANUAL (SỬA THỦ CÔNG)';
    } else if (rec.translationMode === 'GOOGLE_LEARNING' || rec.translationMode === 'GOOGLE_PARTIAL') {
      modeClass = 'badge-mode-learning';
      modeText = '🟩 GOOGLE + LEARNING';
    } else if (rec.translationMode === 'FALLBACK' || rec.validationStatus === 'REJECTED') {
      modeClass = 'badge-mode-fallback';
      modeText = '🟧 FALLBACK (REJECTED)';
    }

    const timeStr = formatTime(rec.timestamp);
    const chapStr = rec.chapterId || 'default';
    const rulesCount = rec.appliedRules ? rec.appliedRules.length : 0;

    return `
      <div class="learning-rule-card" id="card_${escapeAttr(rec.id)}">
        <div class="card-header">
          <div class="card-meta">
            <span class="badge ${modeClass}">${modeText}</span>
            <span class="card-id">Chapter: ${escapeHtml(chapStr)}</span>
            <span class="card-id">Thời gian: ${escapeHtml(timeStr)}</span>
            ${rulesCount > 0 ? `<span class="badge badge-learning-phrase">🧠 ${rulesCount} Rules Applied</span>` : ''}
          </div>
          <div>
            <button class="btn btn-light btn-delete-hist-rec" data-id="${escapeAttr(rec.id)}" style="padding: 2px 8px; font-size: 11px;">🗑️ Xóa</button>
          </div>
        </div>

        <div class="card-body" style="margin-bottom: 6px;">
          <div class="text-section">
            <span class="text-label">Tiếng Nhật Gốc (Source JP)</span>
            <div class="text-jp" style="font-size: 14px;">${escapeHtml(rec.sourceText)}</div>
          </div>

          <div class="text-section">
            <span class="text-label">Kết Quả Cuối Cùng (Final Output)</span>
            <div class="text-trans edited" style="font-size: 14px;">${escapeHtml(rec.finalTranslation)}</div>
          </div>
        </div>

        <div style="display: flex; gap: 8px; margin-top: 8px;">
          <button class="btn btn-light btn-toggle-diff" data-id="${escapeAttr(rec.id)}" style="padding: 3px 10px; font-size: 12px;">🔍 So Sánh Google / Final</button>
          <button class="btn btn-light btn-toggle-details" data-id="${escapeAttr(rec.id)}" style="padding: 3px 10px; font-size: 12px;">👁️ Xem Chi Tiết Pipeline</button>
        </div>

        <div id="diff_${escapeAttr(rec.id)}" class="history-diff-box" style="display: none;">
          <div><strong style="color: #1e40af;">🌐 Google Base:</strong> ${escapeHtml(rec.googleTranslation || rec.sourceText)}</div>
          <div style="margin-top: 4px;"><strong style="color: #9f1239;">🎯 Final Output:</strong> ${escapeHtml(rec.finalTranslation)}</div>
        </div>

        <div id="det_${escapeAttr(rec.id)}" class="history-diff-box" style="display: none; background: #fff; border-color: #cbd5e1;">
          <div><strong>Trạng thái Validation:</strong> <span style="color: ${rec.validationStatus === 'SAFE' ? '#059669' : '#dc2626'}">${rec.validationStatus}</span> ${rec.validationReason ? `(${escapeHtml(rec.validationReason)})` : ''}</div>
          ${rec.appliedRules && rec.appliedRules.length > 0 ? `
            <div style="margin-top: 6px;"><strong>Quy tắc Learning đã dùng:</strong></div>
            <ul style="margin: 4px 0; padding-left: 20px; font-size: 12px;">
              ${rec.appliedRules.map(r => `
                <li><strong>${escapeHtml(r.type || 'PHRASE')}</strong>: [${escapeHtml(r.sourceJp)}] ➔ "${escapeHtml(r.targetVn)}" (Conf: ${r.confidence || 80}%)</li>
              `).join('')}
            </ul>
          ` : '<div style="margin-top: 4px; color: #666;">Không có quy tắc Learning nào được áp dụng cho câu này.</div>'}
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.btn-delete-hist-rec').forEach(btn => {
    btn.onclick = function() {
      const id = this.getAttribute('data-id');
      deleteHistoryRecord(id);
    };
  });

  container.querySelectorAll('.btn-toggle-diff').forEach(btn => {
    btn.onclick = function() {
      const id = this.getAttribute('data-id');
      const box = document.getElementById('diff_' + id);
      if (box) box.style.display = box.style.display === 'none' ? 'block' : 'none';
    };
  });

  container.querySelectorAll('.btn-toggle-details').forEach(btn => {
    btn.onclick = function() {
      const id = this.getAttribute('data-id');
      const box = document.getElementById('det_' + id);
      if (box) box.style.display = box.style.display === 'none' ? 'block' : 'none';
    };
  });
}

function deleteHistoryRecord(recordId) {
  chrome.storage.local.get(['translationHistory'], (res) => {
    let history = res.translationHistory || [];
    history = history.filter(h => h.id !== recordId);
    chrome.storage.local.set({ translationHistory: history }, () => {
      showToastMsg('🗑️ Đã xóa bản ghi nhật ký!');
      loadAndRenderHistoryList();
    });
  });
}

function clearAllTranslationHistory() {
  if (!confirm('⚠️ Bạn có chắc muốn XÓA TOÀN BỘ LỊCH SỬ DỊCH TỰ ĐỘNG không?\n\nLưu ý: Thao tác này chỉ xóa nhật ký dịch, KHÔNG xóa các bản dịch thủ công hay dữ liệu học của bạn.')) return;

  currentHistoryPage = 1;
  chrome.storage.local.set({ translationHistory: [] }, () => {
    showToastMsg('🗑️ Đã xóa sạch toàn bộ lịch sử dịch tự động!');
    loadAndRenderHistoryList();
  });
}
