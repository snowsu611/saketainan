(() => {
  "use strict";

  const CFG = window.SAKE_CONFIG || {};
  const DEFAULT_COVER_SRC = "./assets/card-bg.webp";

  const STORAGE_KEYS = {
    MEMBER: "saketainan_member_v1",
    CACHE_PUBLIC: "saketainan_public_cache_v2",
    FAV_SHOPS: "saketainan_fav_shops_v1",
    FAV_NEWS: "saketainan_fav_news_v1",
    NICKNAME: "saketainan_nickname_v1",
    CUSTOM_COVER: "saketainan_custom_cover_v1",
    LOCAL_OVERRIDES: "saketainan_admin_overrides_v1",
    ADMIN_SESSION: "saketainan_admin_session_v1",
  };

  const FEEDBACK_PLACEHOLDERS = {
    推薦特約商店: "例如：推薦台南中西區某某清酒吧加入協會特約，可提供會員專屬試飲或折扣～",
    會員資料異動: "例如：會員蘇富聖（SK0000026）手機號碼已更換，麻煩協助更新註冊資料。",
    優惠勘誤: "例如：光‧咖啡10號店最新會員贈送活動已有調整，提供現場資訊給協會更新。",
    其他建議: "介面使用心得、希望新增的功能或對協會活動的建議都歡迎填寫！",
  };

  // App State
  const state = {
    activeTab: "card",
    dataMode: "fallback", // "live_gas" | "cached" | "fallback"
    updatedAt: "",
    member: null,
    cardCoverSrc: DEFAULT_COVER_SRC,
    pendingCoverPreview: null,
    announcements: [],
    shops: [],
    demoMembers: [],
    openNewsIds: new Set(),
    newsFilter: "all",
    selectedZone: "ALL",
    globalQuery: "",
    favShops: new Set(),
    favNews: new Set(),
    selectedFeedbackType: "推薦特約商店",
    deferredInstallPrompt: null,
    isRefreshing: false,
    adminAuth: null, // { username, password }
    activeAdminTab: "cover",
  };

  // DOM Helpers
  const $ = (id) => document.getElementById(id);

  let toastTimer = null;
  let searchTimer = null;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function linkifyText(str) {
    const escaped = escapeHtml(str);
    return escaped.replace(
      /(https?:\/\/[^\s<]+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );
  }

  function extractFirstUrl(text) {
    const m = String(text || "").match(/https?:\/\/[^\s]+/);
    return m ? m[0] : "";
  }

  function buildGoogleMapUrl(address) {
    const clean = String(address || "").trim();
    if (!clean) return "";
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(clean)}`;
  }

  function vibrate(pattern = 14) {
    if (navigator.vibrate) {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore on unsupported devices
      }
    }
  }

  function showToast(message, action = null, duration = 2900) {
    const elToast = $("toast");
    if (!elToast) return;
    clearTimeout(toastTimer);

    elToast.innerHTML = "";
    const span = document.createElement("span");
    span.textContent = message;
    elToast.appendChild(span);

    if (action && action.label && action.href) {
      const a = document.createElement("a");
      a.className = "toast-action-btn";
      a.href = action.href;
      if (!action.href.startsWith("tel:")) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
      a.textContent = action.label;
      elToast.appendChild(a);
    }

    elToast.classList.add("show");
    toastTimer = setTimeout(() => {
      elToast.classList.remove("show");
    }, duration);
  }

  async function copyText(text, successMsg, action = null) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      vibrate(14);
      showToast(successMsg || `已複製：${text}`, action, action ? 4200 : 2400);
    } catch {
      showToast("無法自動複製，請手動選取內容");
    }
  }

  // --- Favorites Persistence ---
  function loadFavorites() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEYS.FAV_SHOPS) || "[]");
      const n = JSON.parse(localStorage.getItem(STORAGE_KEYS.FAV_NEWS) || "[]");
      state.favShops = new Set(Array.isArray(s) ? s : []);
      state.favNews = new Set(Array.isArray(n) ? n : []);
    } catch {
      state.favShops = new Set();
      state.favNews = new Set();
    }
    updateFavBadge();
  }

  function saveFavorites() {
    try {
      localStorage.setItem(STORAGE_KEYS.FAV_SHOPS, JSON.stringify([...state.favShops]));
      localStorage.setItem(STORAGE_KEYS.FAV_NEWS, JSON.stringify([...state.favNews]));
    } catch {
      // Ignore
    }
    updateFavBadge();
  }

  function updateFavBadge() {
    const total = state.favShops.size + state.favNews.size;
    const badge = $("favTotalBadge");
    if (badge) badge.textContent = String(total);
  }

  function toggleFavShop(shopId) {
    if (state.favShops.has(shopId)) {
      state.favShops.delete(shopId);
      showToast("已從收藏移除此特約商店", null, 1800);
    } else {
      state.favShops.add(shopId);
      vibrate(12);
      showToast("★ 已加入我的收藏", null, 1800);
    }
    saveFavorites();
    renderAllViews();
  }

  function toggleFavNews(newsId) {
    if (state.favNews.has(newsId)) {
      state.favNews.delete(newsId);
      showToast("已從收藏移除此公告", null, 1800);
    } else {
      state.favNews.add(newsId);
      vibrate(12);
      showToast("★ 已收藏此公告", null, 1800);
    }
    saveFavorites();
    renderAllViews();
  }

  // --- QR Code Rendering (100% Offline via bundled qrcode.min.js) ---
  function renderQrInto(container, text, size) {
    if (!container) return;
    container.innerHTML = "";
    const content = text || CFG.DEFAULT_QR_URL || "https://www.facebook.com/TaiwanSakeAssociation.TSA";
    if (typeof window.QRCode === "function") {
      new window.QRCode(container, {
        text: content,
        width: size,
        height: size,
        colorDark: "#111111",
        colorLight: "#ffffff",
        correctLevel: window.QRCode.CorrectLevel.M,
      });
    } else {
      container.textContent = "QR";
    }
  }

  // --- Card Cover Helper ---
  function applyCardCover(src) {
    const finalSrc = src && String(src).trim() ? String(src).trim() : DEFAULT_COVER_SRC;
    state.cardCoverSrc = finalSrc;
    const cardBg = $("cardBgImg");
    if (cardBg) cardBg.src = finalSrc;
    const previewImg = $("adminCoverPreviewImg");
    if (previewImg && !state.pendingCoverPreview) {
      previewImg.src = finalSrc;
    }
  }

  function loadLocalCoverOverride() {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CUSTOM_COVER);
      if (saved) applyCardCover(saved);
    } catch {
      // Ignore
    }
  }

  // --- Data Layer (GAS JSON API + Local Overrides + Fallback JSON) ---
  function hasLiveGasApi() {
    return Boolean(CFG.GAS_API_URL && CFG.GAS_API_URL.trim().startsWith("https://"));
  }

  function normalizePublicPayload(raw) {
    const announcements = (raw.announcements || []).map((item, idx) => ({
      id: item.id || `news-${idx + 1}`,
      rowIndex: item.rowIndex || null,
      date: item.date || "",
      title: item.title || "協會公告",
      category: item.category || "協會公告",
      content: item.content || "",
      url: item.url || extractFirstUrl(item.content || ""),
      linkLabel: item.linkLabel || "開啟相關連結",
    }));

    const shops = (raw.shops || []).map((item, idx) => {
      const address = item.address || "";
      return {
        id: item.id || `shop-${idx + 1}`,
        rowIndex: item.rowIndex || null,
        name: item.name || "特約商店",
        zone: item.zone || "其他地區",
        benefit: item.benefit || "",
        phone: item.phone || "",
        address,
        mapUrl: item.mapUrl || buildGoogleMapUrl(address),
      };
    });

    return {
      updatedAt: raw.updatedAt || new Date().toLocaleDateString("zh-TW"),
      cardCoverUrl: raw.cardCoverUrl || "",
      announcements,
      shops,
      demoMembers: raw.demoMembers || [],
    };
  }

  function applyLocalAdminOverridesIfNoGas() {
    if (hasLiveGasApi()) return;
    try {
      const overrides = JSON.parse(localStorage.getItem(STORAGE_KEYS.LOCAL_OVERRIDES) || "null");
      if (overrides) {
        if (Array.isArray(overrides.announcements)) {
          state.announcements = overrides.announcements;
        }
        if (Array.isArray(overrides.shops)) {
          state.shops = overrides.shops;
        }
      }
    } catch {
      // Ignore
    }
    loadLocalCoverOverride();
  }

  function saveLocalAdminOverrides() {
    try {
      localStorage.setItem(
        STORAGE_KEYS.LOCAL_OVERRIDES,
        JSON.stringify({
          announcements: state.announcements,
          shops: state.shops,
        })
      );
    } catch {
      // Ignore
    }
  }

  async function loadPublicData(forceRemote = false) {
    // 1. Live GAS API if configured & online
    if (hasLiveGasApi() && navigator.onLine) {
      try {
        const sep = CFG.GAS_API_URL.includes("?") ? "&" : "?";
        const res = await fetch(`${CFG.GAS_API_URL}${sep}action=public&t=${Date.now()}`, {
          cache: "no-store",
        });
        if (res.ok) {
          const json = await res.json();
          if (json && (Array.isArray(json.announcements) || Array.isArray(json.shops))) {
            const norm = normalizePublicPayload(json);
            state.announcements = norm.announcements;
            state.shops = norm.shops;
            state.updatedAt = norm.updatedAt;
            state.dataMode = "live_gas";
            applyCardCover(norm.cardCoverUrl || DEFAULT_COVER_SRC);
            try {
              localStorage.setItem(STORAGE_KEYS.CACHE_PUBLIC, JSON.stringify(norm));
            } catch {
              // Ignore
            }
            updateStatusBar();
            renderAllViews();
            return true;
          }
        }
      } catch {
        // Fall through to cache / fallback
      }
    }

    // 2. Cached payload
    if (!forceRemote) {
      try {
        const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.CACHE_PUBLIC) || "null");
        if (cached && Array.isArray(cached.announcements)) {
          state.announcements = cached.announcements;
          state.shops = cached.shops || [];
          state.updatedAt = cached.updatedAt || "";
          state.dataMode = "cached";
          applyCardCover(cached.cardCoverUrl || DEFAULT_COVER_SRC);
          applyLocalAdminOverridesIfNoGas();
          updateStatusBar();
          renderAllViews();
          return true;
        }
      } catch {
        // Ignore
      }
    }

    // 3. Static bundled fallback JSON
    const res = await fetch("./data/fallback.json", { cache: "no-cache" });
    const raw = await res.json();
    const norm = normalizePublicPayload(raw);
    state.announcements = norm.announcements;
    state.shops = norm.shops;
    state.demoMembers = norm.demoMembers;
    state.updatedAt = norm.updatedAt;
    state.dataMode = hasLiveGasApi() ? "cached" : "fallback";

    applyLocalAdminOverridesIfNoGas();

    const demoHint = $("demoHintBox");
    if (demoHint) {
      demoHint.classList.toggle("hidden", hasLiveGasApi());
    }

    updateStatusBar();
    renderAllViews();
    return true;
  }

  async function verifyMemberCredentials(name, phoneTail) {
    const cleanName = name.trim();
    const cleanTail = phoneTail.trim();

    if (hasLiveGasApi()) {
      if (!navigator.onLine) {
        throw new Error("目前為離線狀態，首次驗證會員身分需連上網路");
      }
      const sep = CFG.GAS_API_URL.includes("?") ? "&" : "?";
      const url = `${CFG.GAS_API_URL}${sep}action=login&name=${encodeURIComponent(
        cleanName
      )}&phoneTail=${encodeURIComponent(cleanTail)}&t=${Date.now()}`;
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error("無法連線至協會會員系統，請稍後再試");
      const data = await res.json();
      if (!data || !data.success) {
        throw new Error(data?.message || "查無此會員資料，請確認姓名與註冊電話末四碼");
      }
      return {
        name: data.member.name || cleanName,
        phoneTail: cleanTail,
        level: data.member.level || "一般會員",
        memberNo: data.member.memberNo || "",
        expiry: data.member.expiry || "",
        qrUrl: data.member.qrUrl || CFG.DEFAULT_QR_URL,
      };
    }

    // Built-in preview demo verification
    const match = state.demoMembers.find(
      (m) => m.name === cleanName && String(m.phoneTail) === cleanTail
    );
    if (!match) {
      throw new Error("查無此會員資料（預覽模式請輸入：蘇富聖 / 2171，或於 config.js 串接試算表 API）");
    }
    return {
      ...match,
      qrUrl: match.qrUrl || CFG.DEFAULT_QR_URL,
    };
  }

  // --- GAS Admin POST Helper ---
  async function postToGas(payload) {
    if (!hasLiveGasApi()) {
      return { synced: false };
    }
    if (!navigator.onLine) {
      throw new Error("目前為離線狀態，請連上網路後再同步至 Google 試算表");
    }

    // Try CORS JSON first; fallback to no-cors text/plain if Apps Script blocks CORS on POST
    try {
      const res = await fetch(CFG.GAS_API_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        try {
          const json = await res.json();
          if (json && json.success === false) {
            throw new Error(json.message || "後端試算表寫入失敗");
          }
          return { synced: true, data: json };
        } catch (parseErr) {
          if (parseErr && parseErr.message && parseErr.message.includes("寫入失敗")) {
            throw parseErr;
          }
          return { synced: true };
        }
      }
    } catch (err) {
      if (err && err.message && err.message.includes("寫入失敗")) {
        throw err;
      }
      await fetch(CFG.GAS_API_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
      });
      return { synced: true };
    }
    return { synced: true };
  }

  // --- Member Session Persistence ---
  function loadSavedMember() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.MEMBER) || "null");
      if (saved && saved.name && saved.memberNo) {
        state.member = saved;
      }
    } catch {
      state.member = null;
    }
  }

  function saveMemberSession(member, remember) {
    state.member = member;
    try {
      if (remember) {
        localStorage.setItem(STORAGE_KEYS.MEMBER, JSON.stringify(member));
      } else {
        localStorage.removeItem(STORAGE_KEYS.MEMBER);
      }
    } catch {
      // Ignore
    }
  }

  function clearMemberSession() {
    state.member = null;
    try {
      localStorage.removeItem(STORAGE_KEYS.MEMBER);
    } catch {
      // Ignore
    }
    renderMemberCard();
    showToast("已登出目前會員卡，可重新輸入身分驗證");
  }

  // --- Admin Session & Auth ---
  function loadAdminSession() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEYS.ADMIN_SESSION) || "null");
      if (saved && saved.username && saved.password) {
        state.adminAuth = saved;
      }
    } catch {
      state.adminAuth = null;
    }
  }

  function saveAdminSession(auth) {
    state.adminAuth = auth;
    try {
      if (auth) {
        sessionStorage.setItem(STORAGE_KEYS.ADMIN_SESSION, JSON.stringify(auth));
      } else {
        sessionStorage.removeItem(STORAGE_KEYS.ADMIN_SESSION);
      }
    } catch {
      // Ignore
    }
  }

  function verifyAdminLocal(username, password) {
    const def = CFG.ADMIN_DEFAULT || { username: "admin", password: "1960" };
    return username.trim() === def.username && password.trim() === String(def.password);
  }

  // --- Image Resize & Optimize for Cover Upload ---
  function optimizeCoverFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("讀取圖片失敗"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("無法解析此圖片格式"));
        img.onload = () => {
          const targetW = 652;
          const targetH = 1184;
          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");

          // Cover-fit crop so any aspect ratio fills 326x592 cleanly
          const srcRatio = img.width / img.height;
          const dstRatio = targetW / targetH;
          let sx = 0, sy = 0, sw = img.width, sh = img.height;
          if (srcRatio > dstRatio) {
            sw = img.height * dstRatio;
            sx = (img.width - sw) / 2;
          } else {
            sh = img.width / dstRatio;
            sy = (img.height - sh) / 2;
          }
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);

          // Try WebP first for compact size, fallback to JPEG
          let dataUrl = canvas.toDataURL("image/webp", 0.82);
          if (!dataUrl.startsWith("data:image/webp")) {
            dataUrl = canvas.toDataURL("image/jpeg", 0.82);
          }
          resolve(dataUrl);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // --- Rendering ---
  function updateStatusBar() {
    const dot = $("statusPulseDot");
    const txt = $("statusText");
    const footerMeta = $("footerMeta");
    const adminSyncText = $("adminSyncText");

    const online = navigator.onLine;
    if (dot) dot.classList.toggle("offline", !online);

    if (!online) {
      if (txt) txt.textContent = "離線模式・已載入本機快取";
    } else if (state.dataMode === "live_gas") {
      if (txt) txt.textContent = "已連線協會試算表・離線可用";
    } else if (state.dataMode === "cached") {
      if (txt) txt.textContent = "本機快取模式・離線可用";
    } else {
      if (txt) txt.textContent = "網頁版 PWA・離線可用";
    }

    if (adminSyncText) {
      adminSyncText.textContent = hasLiveGasApi()
        ? "✅ 已連線協會 Google 試算表：以下變更將自動同步更新至雲端試算表與所有會員端。"
        : "ℹ️ 目前為本機預覽模式：以下變更會即時套用在本機瀏覽器；於 config.js 填入 GAS 網址即可同步寫入協會 Google 試算表。";
    }

    if (footerMeta) {
      const sourceLabel =
        state.dataMode === "live_gas"
          ? "Google 試算表即時同步"
          : "內建協會資料（可隨時於 config.js 串接試算表）";
      footerMeta.textContent = `最新公告 ${state.announcements.length} 則 ・ 特約商戶 ${state.shops.length} 間 ・ ${sourceLabel}${
        state.updatedAt ? ` ・ 更新日期 ${state.updatedAt}` : ""
      }`;
    }
  }

  function renderMemberCard() {
    const loginBox = $("loginCardBox");
    const cardStage = $("memberCardStage");
    const btnSwitch = $("btnSwitchMember");
    const switchLabel = $("switchMemberLabel");

    const summaryHeading = $("summaryHeading");
    const summaryDesc = $("summaryDesc");
    const summaryBadge = $("summaryStatusBadge");
    const summaryMetrics = $("summaryMetrics");

    const cardBg = $("cardBgImg");
    if (cardBg) cardBg.src = state.cardCoverSrc || DEFAULT_COVER_SRC;

    if (!state.member) {
      loginBox.classList.remove("hidden");
      cardStage.classList.add("hidden");
      btnSwitch.classList.add("hidden");

      summaryHeading.textContent = "歡迎使用網頁版電子會員卡";
      summaryDesc.textContent =
        "輸入「會員姓名」與「電話末四碼」即可領取專屬電子會員證。支援加到手機主畫面，展場或地下室無網路也能秒開出示。";
      summaryBadge.textContent = "尚未驗證";
      summaryBadge.classList.remove("verified");
      summaryMetrics.classList.add("hidden");
      return;
    }

    const m = state.member;
    loginBox.classList.add("hidden");
    cardStage.classList.remove("hidden");
    btnSwitch.classList.remove("hidden");
    if (switchLabel) switchLabel.textContent = `${m.name}・登出`;

    $("cardMemberLevel").textContent = m.level || "一般會員";
    $("cardMemberName").textContent = m.name;
    $("cardMemberNo").textContent = m.memberNo;
    $("cardMemberExpiry").textContent = m.expiry || "—";

    renderQrInto($("cardQrMount"), m.qrUrl, 220);

    summaryHeading.textContent = `${m.name}，歡迎回來`;
    summaryDesc.textContent =
      "你的電子會員卡已準備就緒！出示左側卡面或點選「放大 QR Code」即可快速完成展場報到與特約商店核銷。";
    summaryBadge.textContent = "有效會員";
    summaryBadge.classList.add("verified");
    summaryMetrics.classList.remove("hidden");
    $("metricLevel").textContent = m.level || "一般會員";
    $("metricNo").textContent = `NO.${m.memberNo}`;
    $("metricExpiry").textContent = m.expiry || "—";
  }

  function renderHubPreviews() {
    $("newsTabCount").textContent = String(state.announcements.length);
    $("shopsTabCount").textContent = String(state.shops.length);
    $("hubNewsCount").textContent = String(state.announcements.length);
    $("hubShopsCount").textContent = String(state.shops.length);

    const newsBox = $("hubNewsPreview");
    if (newsBox) {
      const topNews = state.announcements.slice(0, 3);
      if (!topNews.length) {
        newsBox.innerHTML = '<div class="empty-state">目前尚無公告</div>';
      } else {
        newsBox.innerHTML = topNews
          .map(
            (n) => `
            <div class="compact-row" data-open-news="${escapeHtml(n.id)}">
              <div class="compact-row-main">
                <div class="compact-meta">
                  <span class="date-tag">📅 ${escapeHtml(n.date)}</span>
                  <span class="cat-tag">${escapeHtml(n.category || "協會公告")}</span>
                </div>
                <div class="compact-title">${escapeHtml(n.title)}</div>
                <div class="compact-sub">${escapeHtml(n.content)}</div>
              </div>
              <span style="color:var(--accent);font-weight:700;">→</span>
            </div>`
          )
          .join("");
      }
    }

    const shopsBox = $("hubShopsPreview");
    if (shopsBox) {
      const topShops = state.shops.slice(0, 3);
      if (!topShops.length) {
        shopsBox.innerHTML = '<div class="empty-state">目前尚無特約商戶</div>';
      } else {
        shopsBox.innerHTML = topShops
          .map(
            (s) => `
            <div class="compact-row" data-jump-shop="${escapeHtml(s.id)}">
              <div class="compact-row-main">
                <div class="compact-meta">
                  <span class="cat-tag">${escapeHtml(s.zone)}</span>
                  ${s.phone ? `<span>📞 ${escapeHtml(s.phone)}</span>` : ""}
                </div>
                <div class="compact-title">${escapeHtml(s.name)}</div>
                <div class="compact-sub">🎁 ${escapeHtml(s.benefit || "出示電子會員卡享協會專屬禮遇")}</div>
              </div>
              <span style="color:var(--accent);font-weight:700;">→</span>
            </div>`
          )
          .join("");
      }
    }
  }

  function buildNewsCardHtml(item) {
    const isOpen = state.openNewsIds.has(item.id);
    const isFav = state.favNews.has(item.id);
    const url = item.url || extractFirstUrl(item.content);
    return `
      <article class="news-card ${isOpen ? "open" : ""}" data-news-id="${escapeHtml(item.id)}">
        <div class="news-card-head" data-toggle-news="${escapeHtml(item.id)}">
          <div class="news-head-left">
            <div class="news-meta-row">
              <span class="date-tag">📅 ${escapeHtml(item.date)}</span>
              <span class="cat-tag">${escapeHtml(item.category || "協會公告")}</span>
            </div>
            <h3 class="news-title">${escapeHtml(item.title)}</h3>
          </div>
          <div class="news-head-actions">
            <button
              class="fav-star-btn ${isFav ? "active" : ""}"
              type="button"
              data-fav-news="${escapeHtml(item.id)}"
              title="${isFav ? "取消收藏" : "加入收藏"}"
              aria-label="${isFav ? "取消收藏" : "加入收藏"}"
            >
              <svg viewBox="0 0 24 24" fill="${isFav ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>
            </button>
            <svg class="news-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
          </div>
        </div>
        <div class="news-card-body">
          <p class="news-content-text">${linkifyText(item.content)}</p>
          <div class="news-body-actions">
            ${
              url
                ? `<a class="btn btn-gold" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
                    item.linkLabel || "開啟相關連結"
                  )} ↗</a>
                   <button class="btn btn-ghost" type="button" data-copy-url="${escapeHtml(url)}" data-copy-title="${escapeHtml(
                    item.title
                  )}">複製連結</button>`
                : ""
            }
            <button class="btn btn-ghost" type="button" data-copy-news="${escapeHtml(item.id)}">複製公告文字</button>
          </div>
        </div>
      </article>
    `;
  }

  function renderNewsFull() {
    const container = $("newsListFull");
    if (!container) return;

    let list = state.announcements;
    if (state.newsFilter === "favorites") {
      list = list.filter((n) => state.favNews.has(n.id));
    }

    if (!list.length) {
      container.innerHTML = `<div class="empty-state">${
        state.newsFilter === "favorites"
          ? "尚未收藏任何公告，點選公告右上角的 ★ 即可收藏"
          : "目前尚無協會公告"
      }</div>`;
      return;
    }

    container.innerHTML = list.map(buildNewsCardHtml).join("");
  }

  function buildShopCardHtml(shop) {
    const isFav = state.favShops.has(shop.id);
    const benefitText =
      shop.benefit && shop.benefit.trim()
        ? shop.benefit.trim()
        : "出示台灣清酒協會電子會員卡享專屬特約禮遇。";
    const mapUrl = shop.mapUrl || buildGoogleMapUrl(shop.address);

    return `
      <article class="shop-card" data-shop-id="${escapeHtml(shop.id)}">
        <div class="shop-card-top">
          <div>
            <span class="shop-zone-badge">📍 ${escapeHtml(shop.zone)}</span>
            <h3 class="shop-name">${escapeHtml(shop.name)}</h3>
          </div>
          <button
            class="fav-star-btn ${isFav ? "active" : ""}"
            type="button"
            data-fav-shop="${escapeHtml(shop.id)}"
            title="${isFav ? "取消收藏" : "收藏此特約商店"}"
            aria-label="${isFav ? "取消收藏" : "收藏此特約商店"}"
          >
            <svg viewBox="0 0 24 24" fill="${isFav ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2"><path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>
          </button>
        </div>

        <div class="shop-benefit-box">
          🎁 ${escapeHtml(benefitText)}
        </div>

        <div class="shop-info-rows">
          ${
            shop.phone
              ? `<button class="shop-info-btn" type="button" data-copy-phone="${escapeHtml(
                  shop.phone
                )}" title="點擊複製電話並快速撥號">
                  <span>📞</span>
                  <span>${escapeHtml(shop.phone)}</span>
                </button>`
              : ""
          }
          ${
            shop.address
              ? `<button class="shop-info-btn" type="button" data-copy-address="${escapeHtml(
                  shop.address
                )}" data-map-url="${escapeHtml(mapUrl)}" title="點擊複製地址並開啟 Google 地圖">
                  <span>🗺️</span>
                  <span>${escapeHtml(shop.address)}</span>
                </button>`
              : ""
          }
        </div>

        <div class="shop-actions-row">
          ${
            shop.phone
              ? `<a class="btn btn-ghost" href="tel:${escapeHtml(shop.phone.replace(/[^\d+]/g, ""))}">撥打電話</a>`
              : ""
          }
          ${
            mapUrl
              ? `<a class="btn btn-gold" href="${escapeHtml(mapUrl)}" target="_blank" rel="noopener noreferrer">開啟地圖 ↗</a>`
              : ""
          }
        </div>
      </article>
    `;
  }

  function renderZoneControls() {
    const zones = [...new Set(state.shops.map((s) => s.zone).filter(Boolean))];
    const select = $("zoneSelect");
    const pills = $("zonePills");

    if (select) {
      select.innerHTML =
        '<option value="ALL">全部地區（依排序）</option>' +
        zones.map((z) => `<option value="${escapeHtml(z)}">${escapeHtml(z)}</option>`).join("");
      select.value = zones.includes(state.selectedZone) ? state.selectedZone : "ALL";
    }

    if (pills) {
      const items = [{ value: "ALL", label: `全部地區 (${state.shops.length})` }].concat(
        zones.map((z) => ({
          value: z,
          label: `${z} (${state.shops.filter((s) => s.zone === z).length})`,
        }))
      );
      pills.innerHTML = items
        .map(
          (item) => `
          <button class="chip ${state.selectedZone === item.value ? "active" : ""}" type="button" data-zone="${escapeHtml(
            item.value
          )}">
            ${escapeHtml(item.label)}
          </button>`
        )
        .join("");
    }
  }

  function renderShopsFull() {
    renderZoneControls();
    const grid = $("shopsGridFull");
    if (!grid) return;

    const list =
      state.selectedZone === "ALL"
        ? state.shops
        : state.shops.filter((s) => s.zone === state.selectedZone);

    if (!list.length) {
      grid.innerHTML =
        '<div class="empty-state">此地區目前尚無特約商戶，歡迎點擊頁尾「推薦特約」提供給協會！</div>';
      return;
    }

    grid.innerHTML = list.map(buildShopCardHtml).join("");
  }

  // --- Admin Portal Rendering ---
  function renderAdminPortal() {
    const isLoggedIn = Boolean(state.adminAuth);
    const loginView = $("adminLoginView");
    const workView = $("adminWorkspaceView");
    const badge = $("adminStatusBadge");
    const logoutBtn = $("btnAdminLogout");

    if (loginView) loginView.classList.toggle("hidden", isLoggedIn);
    if (workView) workView.classList.toggle("hidden", !isLoggedIn);
    if (logoutBtn) logoutBtn.classList.toggle("hidden", !isLoggedIn);

    if (badge) {
      badge.textContent = isLoggedIn ? `已登入 (${state.adminAuth.username})` : "未登入";
      badge.classList.toggle("verified", isLoggedIn);
    }

    if (!isLoggedIn) return;

    // Cover preview
    const previewImg = $("adminCoverPreviewImg");
    if (previewImg) {
      previewImg.src = state.pendingCoverPreview || state.cardCoverSrc || DEFAULT_COVER_SRC;
    }

    // Admin Shops list
    const adminShopsList = $("adminShopsList");
    if (adminShopsList) {
      if (!state.shops.length) {
        adminShopsList.innerHTML = '<div class="empty-state">目前尚無特約商店</div>';
      } else {
        adminShopsList.innerHTML = state.shops
          .map(
            (s) => `
            <div class="admin-item-row">
              <div class="admin-item-info">
                <div class="admin-item-title">
                  <span class="cat-tag" style="margin-right:6px;">${escapeHtml(s.zone)}</span>${escapeHtml(s.name)}
                </div>
                <div class="admin-item-sub">
                  🎁 ${escapeHtml(s.benefit || "尚無填寫優惠內容")} ${s.phone ? `｜📞 ${escapeHtml(s.phone)}` : ""}
                </div>
              </div>
              <div class="admin-item-actions">
                <button class="btn btn-ghost btn-sm" type="button" data-admin-edit-shop="${escapeHtml(s.id)}">編輯</button>
                <button class="btn btn-danger btn-sm" type="button" data-admin-del-shop="${escapeHtml(s.id)}">刪除</button>
              </div>
            </div>`
          )
          .join("");
      }
    }

    // Admin News list
    const adminNewsList = $("adminNewsList");
    if (adminNewsList) {
      if (!state.announcements.length) {
        adminNewsList.innerHTML = '<div class="empty-state">目前尚無協會公告</div>';
      } else {
        adminNewsList.innerHTML = state.announcements
          .map(
            (n) => `
            <div class="admin-item-row">
              <div class="admin-item-info">
                <div class="admin-item-title">
                  <span class="date-tag" style="margin-right:8px;">${escapeHtml(n.date)}</span>${escapeHtml(n.title)}
                </div>
                <div class="admin-item-sub">${escapeHtml(n.content)}</div>
              </div>
              <div class="admin-item-actions">
                <button class="btn btn-ghost btn-sm" type="button" data-admin-edit-news="${escapeHtml(n.id)}">編輯</button>
                <button class="btn btn-danger btn-sm" type="button" data-admin-del-news="${escapeHtml(n.id)}">刪除</button>
              </div>
            </div>`
          )
          .join("");
      }
    }
  }

  function switchAdminSubtab(subKey) {
    state.activeAdminTab = subKey;
    document.querySelectorAll("#adminSubtabs .chip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.adminTab === subKey);
    });
    document.querySelectorAll(".admin-pane").forEach((pane) => {
      pane.classList.toggle("hidden", pane.dataset.adminPane !== subKey);
    });
  }

  function resetAdminShopForm() {
    $("adminShopEditId").value = "";
    $("adminShopName").value = "";
    $("adminShopZone").value = "";
    $("adminShopPhone").value = "";
    $("adminShopAddress").value = "";
    $("adminShopBenefit").value = "";
    $("adminShopFormTitle").textContent = "新增特約商店";
    $("btnSubmitAdminShop").textContent = "＋ 新增特約商店";
    $("btnCancelShopEdit").classList.add("hidden");
  }

  function resetAdminNewsForm() {
    $("adminNewsEditId").value = "";
    $("adminNewsDate").value = "";
    $("adminNewsTitle").value = "";
    $("adminNewsContent").value = "";
    $("adminNewsFormTitle").textContent = "新增／發布協會公告";
    $("btnSubmitAdminNews").textContent = "＋ 發布協會公告";
    $("btnCancelNewsEdit").classList.add("hidden");
  }

  function renderFavoritesModalBody() {
    const body = $("favoritesListBody");
    if (!body) return;

    const favShops = state.shops.filter((s) => state.favShops.has(s.id));
    const favNews = state.announcements.filter((n) => state.favNews.has(n.id));

    if (!favShops.length && !favNews.length) {
      body.innerHTML =
        '<div class="empty-state">尚未收藏任何特約商店或公告。<br/>點選項目右上角的 ★ 即可收藏，離線也能快速查閱！</div>';
      return;
    }

    let html = "";
    if (favShops.length) {
      html += `<span class="eyebrow">收藏的特約商店 (${favShops.length})</span>`;
      html += `<div class="shops-grid">${favShops.map(buildShopCardHtml).join("")}</div>`;
    }
    if (favNews.length) {
      html += `<span class="eyebrow" style="margin-top:8px;">收藏的協會公告 (${favNews.length})</span>`;
      html += `<div class="cards-stack">${favNews.map(buildNewsCardHtml).join("")}</div>`;
    }
    body.innerHTML = html;
  }

  function runGlobalSearch(rawQuery) {
    const q = rawQuery.trim().toLowerCase();
    state.globalQuery = q;

    const resultsSec = $("globalResultsSection");
    const resultsList = $("globalResultsList");
    const resultsTitle = $("globalResultsTitle");

    if (!q) {
      resultsSec.classList.add("hidden");
      switchTab(state.activeTab, false);
      return;
    }

    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.add("hidden"));
    resultsSec.classList.remove("hidden");

    const matchedShops = state.shops.filter((s) =>
      `${s.name} ${s.zone} ${s.benefit} ${s.address} ${s.phone}`.toLowerCase().includes(q)
    );
    const matchedNews = state.announcements.filter((n) =>
      `${n.title} ${n.date} ${n.category} ${n.content}`.toLowerCase().includes(q)
    );

    const total = matchedShops.length + matchedNews.length;
    resultsTitle.textContent = `搜尋「${rawQuery.trim()}」找到 ${total} 筆結果`;

    if (!total) {
      resultsList.innerHTML =
        '<div class="empty-state">找不到符合關鍵字的公告或特約商店，試試其他關鍵字吧！</div>';
      return;
    }

    let html = "";
    if (matchedShops.length) {
      html += `<span class="eyebrow">特約商店 (${matchedShops.length})</span>`;
      html += `<div class="shops-grid">${matchedShops.map(buildShopCardHtml).join("")}</div>`;
    }
    if (matchedNews.length) {
      html += `<span class="eyebrow" style="margin-top:10px;">協會公告 (${matchedNews.length})</span>`;
      html += `<div class="cards-stack">${matchedNews.map(buildNewsCardHtml).join("")}</div>`;
    }
    resultsList.innerHTML = html;
  }

  function renderAllViews() {
    renderMemberCard();
    renderHubPreviews();
    renderNewsFull();
    renderShopsFull();
    renderAdminPortal();
    if (!$("favoritesModal").classList.contains("hidden")) {
      renderFavoritesModalBody();
    }
    if (state.globalQuery) {
      runGlobalSearch($("globalSearchInput").value);
    }
  }

  // --- Tabs ---
  function switchTab(tabKey, clearSearch = true) {
    state.activeTab = tabKey;
    if (clearSearch && $("globalSearchInput").value) {
      $("globalSearchInput").value = "";
      state.globalQuery = "";
      $("globalResultsSection").classList.add("hidden");
    }

    document.querySelectorAll("#mainTabs .tab-pill").forEach((btn) => {
      const active = btn.dataset.tab === tabKey;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });

    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("hidden", panel.dataset.panel !== tabKey);
    });
  }

  // --- Modals ---
  function closeAllModals() {
    ["qrModal", "favoritesModal", "sakeTreatModal", "feedbackModal"].forEach((id) => {
      const el = $(id);
      if (el) el.classList.add("hidden");
    });
    document.body.style.overflow = "";
  }

  function openModal(id) {
    closeAllModals();
    const el = $(id);
    if (!el) return;
    el.classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function openQrModal() {
    if (!state.member) return;
    const m = state.member;
    $("qrModalLevel").textContent = m.level || "一般會員";
    $("qrModalName").textContent = m.name;
    $("qrModalNo").textContent = `NO.${m.memberNo}`;
    const link = m.qrUrl || CFG.DEFAULT_QR_URL;
    $("btnOpenQrLink").href = link;
    openModal("qrModal");
    renderQrInto($("modalQrMount"), link, 236);
  }

  function openFavoritesModal() {
    renderFavoritesModalBody();
    openModal("favoritesModal");
  }

  function setFeedbackType(type) {
    state.selectedFeedbackType = type;
    document.querySelectorAll("#fbTypePills .type-pill").forEach((pill) => {
      const active = pill.dataset.type === type;
      pill.classList.toggle("active", active);
      pill.setAttribute("aria-checked", active ? "true" : "false");
    });
    const msg = $("fbMessage");
    if (msg && FEEDBACK_PLACEHOLDERS[type]) {
      msg.placeholder = FEEDBACK_PLACEHOLDERS[type];
    }
  }

  function openFeedbackModal(defaultType = "推薦特約商店") {
    setFeedbackType(defaultType);
    const nick = $("fbNickname");
    if (nick && !nick.value) {
      try {
        nick.value =
          (state.member && state.member.name) ||
          localStorage.getItem(STORAGE_KEYS.NICKNAME) ||
          "";
      } catch {
        // Ignore
      }
    }
    openModal("feedbackModal");
  }

  // --- Save Membership Card as High-Res PNG ---
  async function saveMembershipCardAsPng() {
    if (!state.member) return;
    const m = state.member;

    try {
      const W = 652;
      const H = 1184;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");

      const bgImg = new Image();
      bgImg.crossOrigin = "anonymous";
      await new Promise((resolve, reject) => {
        bgImg.onload = resolve;
        bgImg.onerror = reject;
        bgImg.src = state.cardCoverSrc || DEFAULT_COVER_SRC;
      });
      ctx.drawImage(bgImg, 0, 0, W, H);

      const leftX = W * 0.21;
      const topY = H * 0.505;
      ctx.font = '600 24px "Noto Sans TC", sans-serif';
      const levelText = m.level || "一般會員";
      const tw = ctx.measureText(levelText).width;
      const bw = tw + 42;
      const bh = 44;
      ctx.fillStyle = "rgba(15, 16, 19, 0.55)";
      ctx.strokeStyle = "rgba(223, 207, 184, 0.6)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(leftX, topY, bw, bh, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#e8dac5";
      ctx.textBaseline = "middle";
      ctx.fillText(levelText, leftX + 21, topY + bh / 2 + 1);

      ctx.font = '700 72px "Noto Serif TC", serif';
      ctx.fillStyle = "#e6d8c3";
      ctx.textBaseline = "top";
      ctx.fillText(m.name.split("").join(" "), leftX, topY + 64);

      ctx.font = '700 28px "Inter", "Noto Sans TC", sans-serif';
      ctx.fillStyle = "#efe2cf";
      ctx.fillText(`NO.${m.memberNo}`, leftX, topY + 162);

      ctx.font = '500 26px "Noto Sans TC", sans-serif';
      ctx.fillStyle = "#d6c6af";
      ctx.fillText(`有效日期：${m.expiry || "—"}`, leftX, topY + 206);

      const qrBoxX = W * 0.204;
      const qrBoxY = H * 0.755;
      const qrBoxW = W * 0.398;
      const qrBoxH = H * 0.218;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(qrBoxX, qrBoxY, qrBoxW, qrBoxH);

      const qrCanvasOrImg =
        document.querySelector("#cardQrMount canvas") ||
        document.querySelector("#cardQrMount img");
      if (qrCanvasOrImg) {
        const pad = 12;
        const size = Math.min(qrBoxW, qrBoxH) - pad * 2;
        const ox = qrBoxX + (qrBoxW - size) / 2;
        const oy = qrBoxY + (qrBoxH - size) / 2;
        ctx.drawImage(qrCanvasOrImg, ox, oy, size, size);
      }

      const link = document.createElement("a");
      link.download = `台灣清酒協會會員卡_${m.name}_${m.memberNo}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
      vibrate([12, 24, 16]);
      showToast("✓ 已下載電子會員卡圖片！");
    } catch {
      showToast("匯出圖片時發生問題，請直接截圖保存");
    }
  }

  // --- PWA Installation & Online/Offline Events ---
  function initPwaFeatures() {
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {
          // Ignore
        });
      });
    }

    const btnInstall = $("btnInstallApp");
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      if (btnInstall) btnInstall.classList.remove("hidden");
    });

    if (btnInstall) {
      btnInstall.addEventListener("click", async () => {
        if (!state.deferredInstallPrompt) return;
        state.deferredInstallPrompt.prompt();
        const choice = await state.deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === "accepted") {
          btnInstall.classList.add("hidden");
        }
        state.deferredInstallPrompt = null;
      });
    }

    window.addEventListener("appinstalled", () => {
      state.deferredInstallPrompt = null;
      if (btnInstall) btnInstall.classList.add("hidden");
      showToast("已安裝到主畫面！下次可從桌面直接開啟會員卡");
    });

    window.addEventListener("online", () => {
      updateStatusBar();
      showToast("已恢復網路連線");
    });

    window.addEventListener("offline", () => {
      updateStatusBar();
      showToast("目前為離線模式，已自動啟用本機快取會員卡");
    });
  }

  // --- Event Binding ---
  function bindEvents() {
    // Tabs
    $("mainTabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".tab-pill");
      if (!btn || !btn.dataset.tab) return;
      switchTab(btn.dataset.tab);
    });

    // Global Search
    $("globalSearchInput").addEventListener("input", (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runGlobalSearch(e.target.value), 160);
    });

    $("btnClearGlobalSearch").addEventListener("click", () => {
      $("globalSearchInput").value = "";
      runGlobalSearch("");
    });

    // Member Login Form
    $("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("inputName").value.trim();
      const tail = $("inputPhoneTail").value.trim();
      const remember = $("rememberMemberCheck").checked;
      const errBox = $("loginErrorMsg");
      const btn = $("submitLoginBtn");

      errBox.classList.add("hidden");
      if (!name || tail.length !== 4) {
        errBox.textContent = "請輸入完整會員姓名與 4 碼註冊電話末四碼";
        errBox.classList.remove("hidden");
        return;
      }

      btn.disabled = true;
      btn.textContent = "身分驗證中...";

      try {
        const member = await verifyMemberCredentials(name, tail);
        saveMemberSession(member, remember);
        vibrate([14, 30, 18]);
        renderMemberCard();
        showToast(`✓ 歡迎回來，${member.name}（NO.${member.memberNo}）`);
      } catch (err) {
        errBox.textContent = err.message || "登入失敗，請稍後再試";
        errBox.classList.remove("hidden");
      } finally {
        btn.disabled = false;
        btn.textContent = "確認身分並登入";
      }
    });

    const btnDemo = $("btnFillDemo");
    if (btnDemo) {
      btnDemo.addEventListener("click", () => {
        $("inputName").value = "蘇富聖";
        $("inputPhoneTail").value = "2171";
        $("loginForm").requestSubmit();
      });
    }

    // Member card quick actions
    $("btnZoomQrFromCard").addEventListener("click", openQrModal);
    $("btnOpenQrModal").addEventListener("click", openQrModal);
    $("btnCopyMemberNo").addEventListener("click", () => {
      if (!state.member) return;
      copyText(state.member.memberNo, `已複製會員編號：${state.member.memberNo}`);
    });
    $("cardMemberNoRow").addEventListener("click", () => {
      if (!state.member) return;
      copyText(state.member.memberNo, `已複製會員編號：${state.member.memberNo}`);
    });
    $("metricNoBox").addEventListener("click", () => {
      if (!state.member) return;
      copyText(state.member.memberNo, `已複製會員編號：${state.member.memberNo}`);
    });
    $("btnSaveCardPng").addEventListener("click", saveMembershipCardAsPng);
    $("btnSwitchMember").addEventListener("click", clearMemberSession);

    // Refresh button
    $("btnRefreshAll").addEventListener("click", async () => {
      if (state.isRefreshing) return;
      state.isRefreshing = true;
      const icon = $("btnRefreshAll").querySelector(".spin-target");
      const label = $("refreshBtnLabel");
      if (icon) icon.classList.add("spinning");
      if (label) label.textContent = "更新中...";

      try {
        await loadPublicData(true);
        showToast("✓ 已同步最新公告與特約商店資料！");
      } catch {
        showToast("目前無法連網更新，已維持本機快取資料");
      } finally {
        state.isRefreshing = false;
        if (icon) icon.classList.remove("spinning");
        if (label) label.textContent = "立即更新";
      }
    });

    // News filters
    $("newsFilterChips").addEventListener("click", (e) => {
      const chip = e.target.closest(".chip");
      if (!chip || !chip.dataset.newsFilter) return;
      state.newsFilter = chip.dataset.newsFilter;
      document.querySelectorAll("#newsFilterChips .chip").forEach((c) => {
        c.classList.toggle("active", c === chip);
      });
      renderNewsFull();
    });

    // Shop zone select & pills
    $("zoneSelect").addEventListener("change", (e) => {
      state.selectedZone = e.target.value;
      renderShopsFull();
    });

    $("zonePills").addEventListener("click", (e) => {
      const chip = e.target.closest(".chip");
      if (!chip || !chip.dataset.zone) return;
      state.selectedZone = chip.dataset.zone;
      renderShopsFull();
    });

    // --- Admin Portal Events ---
    $("adminLoginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = $("adminUsername").value.trim();
      const password = $("adminPassword").value.trim();
      const errBox = $("adminLoginError");
      const btn = $("btnAdminLoginSubmit");

      errBox.classList.add("hidden");
      if (!username || !password) {
        errBox.textContent = "請輸入管理帳號與密碼";
        errBox.classList.remove("hidden");
        return;
      }

      btn.disabled = true;
      btn.textContent = "驗證中...";
      try {
        if (hasLiveGasApi() && navigator.onLine) {
          const result = await postToGas({
            action: "admin_verify",
            username,
            password,
          });
          if (result && result.data && result.data.success === false) {
            throw new Error(result.data.message || "管理帳號或密碼錯誤");
          }
        } else if (!verifyAdminLocal(username, password)) {
          throw new Error("管理帳號或密碼錯誤，請重新確認");
        }

        saveAdminSession({ username, password });
        $("adminPassword").value = "";
        vibrate([12, 24, 15]);
        renderAdminPortal();
        switchAdminSubtab(state.activeAdminTab);
        showToast("✓ 已登入協會管理介面");
      } catch (err) {
        errBox.textContent = err.message || "登入失敗";
        errBox.classList.remove("hidden");
      } finally {
        btn.disabled = false;
        btn.textContent = "登入管理介面";
      }
    });

    $("btnAdminLogout").addEventListener("click", () => {
      saveAdminSession(null);
      state.pendingCoverPreview = null;
      resetAdminShopForm();
      resetAdminNewsForm();
      renderAdminPortal();
      showToast("已登出協會管理介面");
    });

    $("adminSubtabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip");
      if (!btn || !btn.dataset.adminTab) return;
      switchAdminSubtab(btn.dataset.adminTab);
    });

    // Admin Cover Upload & URL
    $("adminCoverFile").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await optimizeCoverFile(file);
        state.pendingCoverPreview = dataUrl;
        $("adminCoverUrlInput").value = "";
        $("adminCoverPreviewImg").src = dataUrl;
        showToast("已載入新封面預覽，請點選「儲存並套用新封面」完成更新");
      } catch (err) {
        showToast(err.message || "圖片處理失敗");
      }
    });

    $("adminCoverUrlInput").addEventListener("input", (e) => {
      const val = e.target.value.trim();
      if (val.startsWith("https://") || val.startsWith("http://")) {
        state.pendingCoverPreview = val;
        $("adminCoverPreviewImg").src = val;
      }
    });

    $("btnSaveCover").addEventListener("click", async () => {
      if (!state.adminAuth) return;
      const urlVal = $("adminCoverUrlInput").value.trim();
      const newCover = state.pendingCoverPreview || urlVal;
      if (!newCover) {
        showToast("請先選擇圖片檔案或輸入圖片網址");
        return;
      }

      const btn = $("btnSaveCover");
      btn.disabled = true;
      btn.textContent = "更新中...";
      try {
        if (hasLiveGasApi()) {
          const res = await postToGas({
            action: "admin_update_cover",
            username: state.adminAuth.username,
            password: state.adminAuth.password,
            coverData: newCover,
          });
          const remoteUrl = (res && res.data && res.data.cardCoverUrl) || newCover;
          applyCardCover(remoteUrl);
        } else {
          localStorage.setItem(STORAGE_KEYS.CUSTOM_COVER, newCover);
          applyCardCover(newCover);
        }
        state.pendingCoverPreview = null;
        $("adminCoverFile").value = "";
        vibrate([12, 24, 16]);
        showToast(
          hasLiveGasApi()
            ? "✓ 已更新名片封面並同步至協會雲端！"
            : "✓ 已套用新名片封面！（切回「電子會員卡」分頁即可查看）",
          null,
          3600
        );
      } catch (err) {
        showToast(err.message || "封面儲存失敗");
      } finally {
        btn.disabled = false;
        btn.textContent = "儲存並套用新封面";
      }
    });

    $("btnResetCover").addEventListener("click", async () => {
      if (!state.adminAuth) return;
      try {
        if (hasLiveGasApi()) {
          await postToGas({
            action: "admin_update_cover",
            username: state.adminAuth.username,
            password: state.adminAuth.password,
            coverData: "",
          });
        } else {
          localStorage.removeItem(STORAGE_KEYS.CUSTOM_COVER);
        }
        state.pendingCoverPreview = null;
        $("adminCoverFile").value = "";
        $("adminCoverUrlInput").value = "";
        applyCardCover(DEFAULT_COVER_SRC);
        showToast("已還原預設黑金會員卡封面");
      } catch (err) {
        showToast(err.message || "還原失敗");
      }
    });

    // Admin Partner Shop Add / Update
    $("btnCancelShopEdit").addEventListener("click", resetAdminShopForm);

    $("adminShopForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.adminAuth) return;

      const editId = $("adminShopEditId").value.trim();
      const name = $("adminShopName").value.trim();
      const zone = $("adminShopZone").value.trim();
      const phone = $("adminShopPhone").value.trim();
      const address = $("adminShopAddress").value.trim();
      const benefit = $("adminShopBenefit").value.trim();

      if (!name || !zone) {
        showToast("請填寫店家名稱與地區");
        return;
      }

      const btn = $("btnSubmitAdminShop");
      btn.disabled = true;
      btn.textContent = "儲存中...";

      try {
        const existing = editId ? state.shops.find((s) => s.id === editId) : null;
        const shopObj = {
          id: editId || `shop-${Date.now()}`,
          rowIndex: existing ? existing.rowIndex : null,
          name,
          zone,
          phone,
          address,
          benefit,
          mapUrl: buildGoogleMapUrl(address),
        };

        if (hasLiveGasApi()) {
          await postToGas({
            action: existing ? "admin_update_shop" : "admin_add_shop",
            username: state.adminAuth.username,
            password: state.adminAuth.password,
            shop: shopObj,
          });
          await loadPublicData(true);
        } else {
          if (existing) {
            state.shops = state.shops.map((s) => (s.id === editId ? shopObj : s));
          } else {
            state.shops = [shopObj, ...state.shops];
          }
          saveLocalAdminOverrides();
          updateStatusBar();
          renderAllViews();
        }

        resetAdminShopForm();
        vibrate([12, 24, 15]);
        showToast(existing ? "✓ 已更新特約商店資訊！" : "✓ 已新增特約商店與優惠內容！");
      } catch (err) {
        showToast(err.message || "儲存特約商店失敗");
      } finally {
        btn.disabled = false;
        btn.textContent = $("adminShopEditId").value ? "儲存特約修改" : "＋ 新增特約商店";
      }
    });

    // Admin Announcement Add / Update
    $("btnCancelNewsEdit").addEventListener("click", resetAdminNewsForm);

    $("adminNewsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.adminAuth) return;

      const editId = $("adminNewsEditId").value.trim();
      const date = $("adminNewsDate").value.trim();
      const title = $("adminNewsTitle").value.trim();
      const content = $("adminNewsContent").value.trim();

      if (!date || !title || !content) {
        showToast("請填寫日期、公告標題與內容");
        return;
      }

      const btn = $("btnSubmitAdminNews");
      btn.disabled = true;
      btn.textContent = "儲存中...";

      try {
        const existing = editId ? state.announcements.find((n) => n.id === editId) : null;
        const newsObj = {
          id: editId || `news-${Date.now()}`,
          rowIndex: existing ? existing.rowIndex : null,
          date,
          title,
          category: (existing && existing.category) || "協會公告",
          content,
          url: extractFirstUrl(content),
          linkLabel: "開啟相關連結",
        };

        if (hasLiveGasApi()) {
          await postToGas({
            action: existing ? "admin_update_news" : "admin_add_news",
            username: state.adminAuth.username,
            password: state.adminAuth.password,
            news: newsObj,
          });
          await loadPublicData(true);
        } else {
          if (existing) {
            state.announcements = state.announcements.map((n) => (n.id === editId ? newsObj : n));
          } else {
            state.announcements = [newsObj, ...state.announcements];
          }
          saveLocalAdminOverrides();
          updateStatusBar();
          renderAllViews();
        }

        resetAdminNewsForm();
        vibrate([12, 24, 15]);
        showToast(existing ? "✓ 已更新協會公告！" : "✓ 已發布新公告！");
      } catch (err) {
        showToast(err.message || "公告儲存失敗");
      } finally {
        btn.disabled = false;
        btn.textContent = $("adminNewsEditId").value ? "儲存公告修改" : "＋ 發布協會公告";
      }
    });

    // Delegated clicks across stage, admin lists, and favorites modal
    document.addEventListener("click", async (e) => {
      // Admin Edit Shop
      const editShopBtn = e.target.closest("[data-admin-edit-shop]");
      if (editShopBtn) {
        const shop = state.shops.find((s) => s.id === editShopBtn.dataset.adminEditShop);
        if (shop) {
          $("adminShopEditId").value = shop.id;
          $("adminShopName").value = shop.name;
          $("adminShopZone").value = shop.zone;
          $("adminShopPhone").value = shop.phone || "";
          $("adminShopAddress").value = shop.address || "";
          $("adminShopBenefit").value = shop.benefit || "";
          $("adminShopFormTitle").textContent = `編輯特約商店：${shop.name}`;
          $("btnSubmitAdminShop").textContent = "儲存特約修改";
          $("btnCancelShopEdit").classList.remove("hidden");
          $("adminShopForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        return;
      }

      // Admin Delete Shop
      const delShopBtn = e.target.closest("[data-admin-del-shop]");
      if (delShopBtn && state.adminAuth) {
        const id = delShopBtn.dataset.adminDelShop;
        const shop = state.shops.find((s) => s.id === id);
        if (!shop) return;
        try {
          if (hasLiveGasApi()) {
            await postToGas({
              action: "admin_delete_shop",
              username: state.adminAuth.username,
              password: state.adminAuth.password,
              shop,
            });
            await loadPublicData(true);
          } else {
            state.shops = state.shops.filter((s) => s.id !== id);
            saveLocalAdminOverrides();
            updateStatusBar();
            renderAllViews();
          }
          showToast(`已刪除特約商店「${shop.name}」`);
        } catch (err) {
          showToast(err.message || "刪除失敗");
        }
        return;
      }

      // Admin Edit News
      const editNewsBtn = e.target.closest("[data-admin-edit-news]");
      if (editNewsBtn) {
        const item = state.announcements.find((n) => n.id === editNewsBtn.dataset.adminEditNews);
        if (item) {
          $("adminNewsEditId").value = item.id;
          $("adminNewsDate").value = item.date;
          $("adminNewsTitle").value = item.title;
          $("adminNewsContent").value = item.content;
          $("adminNewsFormTitle").textContent = `編輯公告：${item.title}`;
          $("btnSubmitAdminNews").textContent = "儲存公告修改";
          $("btnCancelNewsEdit").classList.remove("hidden");
          $("adminNewsForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        return;
      }

      // Admin Delete News
      const delNewsBtn = e.target.closest("[data-admin-del-news]");
      if (delNewsBtn && state.adminAuth) {
        const id = delNewsBtn.dataset.adminDelNews;
        const item = state.announcements.find((n) => n.id === id);
        if (!item) return;
        try {
          if (hasLiveGasApi()) {
            await postToGas({
              action: "admin_delete_news",
              username: state.adminAuth.username,
              password: state.adminAuth.password,
              news: item,
            });
            await loadPublicData(true);
          } else {
            state.announcements = state.announcements.filter((n) => n.id !== id);
            saveLocalAdminOverrides();
            updateStatusBar();
            renderAllViews();
          }
          showToast(`已刪除公告「${item.title}」`);
        } catch (err) {
          showToast(err.message || "刪除失敗");
        }
        return;
      }

      // Jump tab buttons
      const jumpBtn = e.target.closest("[data-jump-tab]");
      if (jumpBtn) {
        switchTab(jumpBtn.dataset.jumpTab);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      // Preview news click -> jump to news tab & open accordion
      const previewNews = e.target.closest("[data-open-news]");
      if (previewNews) {
        const id = previewNews.dataset.openNews;
        state.openNewsIds.add(id);
        switchTab("news");
        renderNewsFull();
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      // Preview shop click -> jump to shops tab
      const previewShop = e.target.closest("[data-jump-shop]");
      if (previewShop) {
        switchTab("shops");
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      // Favorite news star
      const favNewsBtn = e.target.closest("[data-fav-news]");
      if (favNewsBtn) {
        e.stopPropagation();
        toggleFavNews(favNewsBtn.dataset.favNews);
        return;
      }

      // Favorite shop star
      const favShopBtn = e.target.closest("[data-fav-shop]");
      if (favShopBtn) {
        e.stopPropagation();
        toggleFavShop(favShopBtn.dataset.favShop);
        return;
      }

      // Toggle news accordion
      const toggleNews = e.target.closest("[data-toggle-news]");
      if (toggleNews) {
        const id = toggleNews.dataset.toggleNews;
        if (state.openNewsIds.has(id)) {
          state.openNewsIds.delete(id);
        } else {
          state.openNewsIds.add(id);
        }
        const card = toggleNews.closest(".news-card");
        if (card) card.classList.toggle("open", state.openNewsIds.has(id));
        return;
      }

      // Copy URL
      const copyUrlBtn = e.target.closest("[data-copy-url]");
      if (copyUrlBtn) {
        const url = copyUrlBtn.dataset.copyUrl;
        copyText(url, `已複製「${copyUrlBtn.dataset.copyTitle || "連結"}」網址`, {
          label: "立即開啟 ↗",
          href: url,
        });
        return;
      }

      // Copy full announcement text
      const copyNewsBtn = e.target.closest("[data-copy-news]");
      if (copyNewsBtn) {
        const n = state.announcements.find((item) => item.id === copyNewsBtn.dataset.copyNews);
        if (n) {
          copyText(`【${n.title}】(${n.date})\n${n.content}`, "已複製完整公告內容");
        }
        return;
      }

      // Copy phone with one-tap call action in Toast
      const phoneBtn = e.target.closest("[data-copy-phone]");
      if (phoneBtn) {
        const phone = phoneBtn.dataset.copyPhone;
        copyText(phone, `已複製電話：${phone}`, {
          label: "立即撥號 ↗",
          href: `tel:${phone.replace(/[^\d+]/g, "")}`,
        });
        return;
      }

      // Copy address with one-tap Google Maps action in Toast
      const addrBtn = e.target.closest("[data-copy-address]");
      if (addrBtn) {
        const addr = addrBtn.dataset.copyAddress;
        const mapUrl = addrBtn.dataset.mapUrl;
        copyText(addr, "已複製店家地址", mapUrl ? { label: "開啟地圖 ↗", href: mapUrl } : null);
        return;
      }
    });

    // Header & Footer Modals
    $("btnOpenFavorites").addEventListener("click", openFavoritesModal);
    $("btnOpenSakeTreat").addEventListener("click", () => openModal("sakeTreatModal"));
    $("btnOpenFeedback").addEventListener("click", () => openFeedbackModal("推薦特約商店"));
    $("aboutFeedbackBtn").addEventListener("click", () => openFeedbackModal("推薦特約商店"));

    $("closeQrModal").addEventListener("click", closeAllModals);
    $("closeFavoritesModal").addEventListener("click", closeAllModals);
    $("closeSakeTreatModal").addEventListener("click", closeAllModals);
    $("closeFeedbackModal").addEventListener("click", closeAllModals);
    $("btnCancelFeedback").addEventListener("click", closeAllModals);

    $("btnCopyQrLink").addEventListener("click", () => {
      const link = (state.member && state.member.qrUrl) || CFG.DEFAULT_QR_URL;
      copyText(link, "已複製 QR Code 連結");
    });

    $("btnSendVirtualSake").addEventListener("click", () => {
      vibrate([18, 40, 22]);
      closeAllModals();
      showToast("🍶 收到你的乾杯心意了！下次見面記得請富聖喝一杯喔 😄", null, 3600);
    });

    $("btnSakeToFeedback").addEventListener("click", () => {
      openFeedbackModal("推薦特約商店");
    });

    $("fbTypePills").addEventListener("click", (e) => {
      const pill = e.target.closest(".type-pill");
      if (!pill || !pill.dataset.type) return;
      setFeedbackType(pill.dataset.type);
    });

    // Feedback form submission -> writes directly to 公告試算表 -> 「問題回報」分頁
    $("feedbackForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const message = $("fbMessage").value.trim();
      if (!message) {
        showToast("請填寫詳細說明內容");
        return;
      }

      const nickname = $("fbNickname").value.trim();
      if (nickname) {
        try {
          localStorage.setItem(STORAGE_KEYS.NICKNAME, nickname);
        } catch {
          // Ignore
        }
      }

      if (!hasLiveGasApi()) {
        closeAllModals();
        showToast(
          "✓ 預覽模式已收到回報（於 config.js 填入 GAS 網址後即自動寫入公告試算表「問題回報」分頁）",
          null,
          4400
        );
        $("fbMessage").value = "";
        $("fbTarget").value = "";
        return;
      }

      if (!navigator.onLine) {
        showToast("目前離線中，請恢復網路後再送出回報");
        return;
      }

      const btn = $("btnSubmitFeedback");
      btn.disabled = true;
      btn.textContent = "傳送中...";

      try {
        await postToGas({
          action: "feedback",
          type: state.selectedFeedbackType,
          target: $("fbTarget").value.trim(),
          message,
          nickname: nickname || "匿名酒友",
          memberNo: state.member ? state.member.memberNo : "",
        });
        vibrate([15, 35, 20]);
        closeAllModals();
        $("fbMessage").value = "";
        $("fbTarget").value = "";
        showToast("✓ 已送出！資料已寫入公告試算表「問題回報」分頁，感謝協助 🙏", null, 3800);
      } catch {
        showToast("送出失敗，請檢查網路連線後再試一次");
      } finally {
        btn.disabled = false;
        btn.textContent = "送出回報";
      }
    });

    // Backdrop & ESC close
    ["qrModal", "favoritesModal", "sakeTreatModal", "feedbackModal"].forEach((id) => {
      const el = $(id);
      if (el) {
        el.addEventListener("click", (e) => {
          if (e.target === el) closeAllModals();
        });
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAllModals();
    });
  }

  // --- Bootstrap ---
  async function init() {
    loadFavorites();
    loadSavedMember();
    loadAdminSession();
    initPwaFeatures();
    bindEvents();

    if (CFG.ASSOCIATION_LINKS) {
      if (CFG.ASSOCIATION_LINKS.facebook) {
        $("hubFbLink").href = CFG.ASSOCIATION_LINKS.facebook;
        $("aboutFbLink").href = CFG.ASSOCIATION_LINKS.facebook;
      }
      if (CFG.ASSOCIATION_LINKS.apply) {
        $("aboutApplyLink").href = CFG.ASSOCIATION_LINKS.apply;
      }
      if (CFG.ASSOCIATION_LINKS.checkinForm) {
        $("aboutCheckinLink").href = CFG.ASSOCIATION_LINKS.checkinForm;
      }
    }

    await loadPublicData(false);
    if (state.announcements.length) {
      state.openNewsIds.add(state.announcements[0].id);
      renderNewsFull();
    }
  }

  init().catch((err) => {
    const meta = $("footerMeta");
    if (meta) meta.textContent = `載入失敗：${err.message}`;
    showToast("載入資料時發生錯誤，請重新整理頁面");
  });
})();
