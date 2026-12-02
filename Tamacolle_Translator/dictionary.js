// dictionary.js
let allEntries = [];
let duplicateEntries = [];
let currentTab = 'ALL';

document.addEventListener('DOMContentLoaded', () => {
  loadDictionary();

  document.getElementById('searchInput').addEventListener('input', (e) => {
    filterTable(e.target.value.toLowerCase());
  });

  document.getElementById('tabAllBtn').addEventListener('click', () => switchTab('ALL'));
  document.getElementById('tabDupBtn').addEventListener('click', () => switchTab('DUP'));

  document.getElementById('cleanGarbageBtn').addEventListener('click', cleanGarbageEntries);
  document.getElementById('mergeDupBtn').addEventListener('click', mergeDuplicateEntries);

  document.getElementById('exportBtn').addEventListener('click', exportDictionaryJSON);
  document.getElementById('importBtn').addEventListener('click', () => document.getElementById('fileInput').click());
  document.getElementById('fileInput').addEventListener('change', importDictionaryJSON);
  document.getElementById('clearBtn').addEventListener('click', clearAllDictionary);
});

function isValidJapaneseText(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 500) return false;
  if (trimmed.includes('\uFFFD')) return false;
  if (/[\x00-\x09\x0B\x0C\x0E-\x1F]/.test(trimmed)) return false;

  const hasJapaneseScript = /[\u3040-\u309f\u30a0-\u30ff\u4e00-\u9faf]/.test(trimmed);
  if (!hasJapaneseScript) return false;

  const isAssetOrPath = /\.(png|jpg|jpeg|gif|webp|ico|mp3|ogg|wav|wasm|bin|plist|atlas|css|js|json|skel|prefab|uuid)$/i.test(trimmed) ||
                        /^(data:image|data:text|base64,)/i.test(trimmed) ||
                        /^(http:\/\/|https:\/\/|\/assets\/|\/res\/|db:\/\/)/i.test(trimmed);
  if (isAssetOrPath) return false;

  return true;
}

function loadDictionary() {
  chrome.storage.local.get(['dictionaryMap'], (res) => {
    const dictObj = res.dictionaryMap || {};
    allEntries = Object.entries(dictObj).map(([jp, vn]) => ({ jp, vn }));
    
    findDuplicates();

    if (currentTab === 'ALL') {
      renderTable(allEntries);
    } else {
      renderTable(duplicateEntries);
    }
  });
}

function findDuplicates() {
  const seenVn = new Map();
  duplicateEntries = [];

  allEntries.forEach(item => {
    if (seenVn.has(item.vn)) {
      duplicateEntries.push(item);
    } else {
      seenVn.set(item.vn, item.jp);
    }
  });

  document.getElementById('dupCount').textContent = duplicateEntries.length;
}

function switchTab(tab) {
  currentTab = tab;
  document.getElementById('tabAllBtn').className = tab === 'ALL' ? 'tab-btn active' : 'tab-btn';
  document.getElementById('tabDupBtn').className = tab === 'DUP' ? 'tab-btn active' : 'tab-btn';
  
  renderTable(tab === 'ALL' ? allEntries : duplicateEntries);
}

function renderTable(data) {
  const tbody = document.getElementById('dictTableBody');
  document.getElementById('totalCount').textContent = data.length;

  if (data.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align: center; color: #888;">Không tìm thấy dữ liệu phù hợp.</td></tr>';
    return;
  }

  tbody.innerHTML = data.map((item, index) => `
    <tr>
      <td>${index + 1}</td>
      <td class="jp-col">${escapeHtml(item.jp)}</td>
      <td class="vn-col">
        <input type="text" class="edit-vn-input" data-jp="${escapeAttr(item.jp)}" value="${escapeAttr(item.vn)}" style="width: 85%; padding: 4px; border: 1px solid #ccc; border-radius: 4px;">
      </td>
      <td class="action-col" style="white-space: nowrap;">
        <button class="btn btn-save-row" data-jp="${escapeAttr(item.jp)}" style="background-color: #1a73e8; padding: 4px 8px; font-size: 11px;">💾 Lưu</button>
        <button class="btn btn-delete-row" data-jp="${escapeAttr(item.jp)}" style="background-color: #ea4335; padding: 4px 8px; font-size: 11px;">🗑️ Xóa</button>
      </td>
    </tr>
  `).join('');

  // LƯU SỬA TRỰC TIẾP
  document.querySelectorAll('.btn-save-row').forEach(btn => {
    btn.onclick = function () {
      const jpKey = this.getAttribute('data-jp');
      const inputEl = document.querySelector(`.edit-vn-input[data-jp="${cssEscape(jpKey)}"]`);
      if (inputEl) {
        saveSingleEdit(jpKey, inputEl.value.trim());
      }
    };
  });

  // XÓA CHÍNH XÁC TỪNG CÂU
  document.querySelectorAll('.btn-delete-row').forEach(btn => {
    btn.onclick = function () {
      const jpKey = this.getAttribute('data-jp');
      deleteSingleEntry(jpKey);
    };
  });
}

function cssEscape(str) {
  return str.replace(/["\\]/g, '\\$&');
}

function saveSingleEdit(jpKey, newVnVal) {
  if (!newVnVal) {
    alert('Văn bản dịch không được để trống!');
    return;
  }
  chrome.storage.local.get(['dictionaryMap'], (res) => {
    const currentMap = res.dictionaryMap || {};
    currentMap[jpKey] = newVnVal;
    chrome.storage.local.set({ dictionaryMap: currentMap }, () => {
      alert('Đã lưu chỉnh sửa thành công!');
      loadDictionary();
    });
  });
}

function deleteSingleEntry(jpKey) {
  if (confirm(`Bạn có chắc muốn xóa câu này khỏi từ điển không?`)) {
    chrome.storage.local.get(['dictionaryMap'], (res) => {
      const currentMap = res.dictionaryMap || {};
      delete currentMap[jpKey];
      chrome.storage.local.set({ dictionaryMap: currentMap }, () => {
        loadDictionary();
      });
    });
  }
}

function cleanGarbageEntries() {
  chrome.storage.local.get(['dictionaryMap'], (res) => {
    const currentMap = res.dictionaryMap || {};
    let cleanCount = 0;

    Object.keys(currentMap).forEach(jp => {
      if (!isValidJapaneseText(jp)) {
        delete currentMap[jp];
        cleanCount++;
      }
    });

    chrome.storage.local.set({ dictionaryMap: currentMap }, () => {
      alert(`Đã dọn dẹp thành công ${cleanCount} câu mã rác không hợp lệ!`);
      loadDictionary();
    });
  });
}

function mergeDuplicateEntries() {
  if (duplicateEntries.length === 0) {
    alert('Không có câu trùng lặp nào!');
    return;
  }

  if (confirm(`Tìm thấy ${duplicateEntries.length} câu bị trùng lặp. Bấm OK để tự động dọn dẹp và gộp trùng?`)) {
    const cleanMap = {};
    allEntries.forEach(item => {
      if (isValidJapaneseText(item.jp)) {
        cleanMap[item.jp] = item.vn;
      }
    });

    chrome.storage.local.set({ dictionaryMap: cleanMap }, () => {
      alert('Đã lọc và gộp trùng lặp thành công!');
      loadDictionary();
    });
  }
}

function filterTable(keyword) {
  if (!keyword) {
    renderTable(currentTab === 'ALL' ? allEntries : duplicateEntries);
    return;
  }
  const source = currentTab === 'ALL' ? allEntries : duplicateEntries;
  const filtered = source.filter(item => 
    item.jp.toLowerCase().includes(keyword) || 
    item.vn.toLowerCase().includes(keyword)
  );
  renderTable(filtered);
}

function escapeHtml(str) {
  return (str || '').replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(str) {
  return (str || '').replace(/"/g, "&quot;");
}

function exportDictionaryJSON() {
  if (allEntries.length === 0) {
    alert('Từ điển hiện đang trống!');
    return;
  }
  const exportObj = {};
  let validCount = 0;
  allEntries.forEach(item => {
    if (item.jp && item.vn) {
      exportObj[item.jp] = item.vn;
      validCount++;
    }
  });

  if (validCount === 0) {
    alert('Không có từ vựng hợp lệ để xuất!');
    return;
  }

  const jsonStr = JSON.stringify(exportObj, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute("href", url);
  downloadAnchor.setAttribute("download", `dictionary_export_${Date.now()}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
  URL.revokeObjectURL(url);
}

function importDictionaryJSON(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    try {
      const importedData = JSON.parse(event.target.result);
      if (typeof importedData !== 'object' || importedData === null) {
        alert('File JSON không đúng cấu trúc từ điển!');
        e.target.value = '';
        return;
      }
      chrome.storage.local.get(['dictionaryMap'], (res) => {
        const currentMap = res.dictionaryMap || {};
        let addedCount = 0;
        Object.entries(importedData).forEach(([jp, vn]) => {
          if (typeof jp === 'string' && typeof vn === 'string' && jp.trim() && vn.trim()) {
            currentMap[jp.trim()] = vn.trim();
            addedCount++;
          }
        });
        chrome.storage.local.set({ dictionaryMap: currentMap }, () => {
          alert(`Nhập từ điển thành công! Đã cập nhật ${addedCount} cặp từ vựng.`);
          loadDictionary();
          e.target.value = '';
        });
      });
    } catch (err) {
      alert('Lỗi đọc file JSON: File không hợp lệ hoặc bị lỗi cú pháp!');
      e.target.value = '';
    }
  };
  reader.readAsText(file);
}

function clearAllDictionary() {
  if (confirm('Bạn có chắc muốn XÓA TOÀN BỘ từ điển không?')) {
    const clearGen = Date.now();
    chrome.storage.local.set({
      dictionaryMap: {},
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
      alert('Đã xóa sạch toàn bộ từ điển!');
      loadDictionary();
    });
  }
}