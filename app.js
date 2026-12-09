(() => {
  "use strict";

  const CFG = window.SAKE_CONFIG || {};
  const DEFAULT_COVER_SRC = "./assets/card-bg.webp";
  const DEFAULT_REC_IMG = "./assets/sake-sample.svg";

  const STORAGE_KEYS = {
    MEMBER: "saketainan_member_v1",
    CACHE_PUBLIC: "saketainan_public_cache_v3",
    NICKNAME: "saketainan_nickname_v1",
    CUSTOM_COVER: "saketainan_custom_cover_v1",
    LOCAL_OVERRIDES: "saketainan_admin_overrides_v2",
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
    member: null,
    cardCoverSrc: DEFAULT_COVER_SRC,
    pendingCoverPreview: null,
    pendingRecImage: null,
    pendingMemberNoteImage: null,
    recommendations: [],
    tastingNotes: [],
    announcements: [],
    shops: [],
    demoMembers: [],
    openNewsIds: new Set(),
    selectedZone: "ALL",
    selectedFeedbackType: "推薦特約商店",
    deferredInstallPrompt: null,
    adminAuth: null,
    activeAdminTab: "cover",
    oneTimeQr: null, // { token, url, expiresAt, isDemo }
    isIssuingQr: false,
  };

  const $ = (id) => document.getElementById(id);
  let toastTimer = null;
  let qrCountdownTimer = null;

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
        // Ignore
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

  // --- One-Time 5-Minute Verification QR Code ---
  function getJoinFormUrl() {
    return (
      (CFG.ASSOCIATION_LINKS && CFG.ASSOCIATION_LINKS.checkinForm) ||
      CFG.DEFAULT_QR_URL ||
      "https://docs.google.com/forms/d/e/1FAIpQLSdHoGU6FoujNDonQ4_nOBZlY8DRsyCZm8pAkA_MzZnGzHS9fg/viewform"
    );
  }

  function buildVerifyPageUrl(token, demoMember = null, expiresAt = 0) {
    const base = new URL("./verify.html", window.location.href);
    base.searchParams.set("token", token);
    if (demoMember) {
      base.searchParams.set("name", demoMember.name || "");
      base.searchParams.set("no", demoMember.memberNo || "");
      base.searchParams.set("lv", demoMember.level || "一般會員");
      base.searchParams.set("ex", demoMember.expiry || "");
      base.searchParams.set("exp", String(expiresAt));
    }
    return base.toString();
  }

  function formatMMSS(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = String(Math.floor(s / 60)).padStart(2, "0");
    const r = String(s % 60).padStart(2, "0");
    return `${m}:${r}`;
  }

  function isOneTimeQrExpired() {
    return !state.oneTimeQr || Date.now() >= state.oneTimeQr.expiresAt;
  }

  function updateQrCountdownUI() {
    const barText = $("qrTimerText");
    const modalPill = $("qrModalTimerPill");
    const expiredOverlay = $("cardQrExpiredOverlay");
    const verifyLink = $("btnOpenVerifyLink");

    if (!state.oneTimeQr) {
      if (barText) {
        barText.textContent = "⏱ 一次性核銷 QR・產生中...";
        barText.className = "qr-timer-text";
      }
      if (expiredOverlay) expiredOverlay.classList.add("hidden");
      return;
    }

    const left = Math.max(0, Math.floor((state.oneTimeQr.expiresAt - Date.now()) / 1000));
    if (verifyLink && state.oneTimeQr.url) {
      verifyLink.href = state.oneTimeQr.url;
    }

    if (left <= 0) {
      clearInterval(qrCountdownTimer);
      if (barText) {
        barText.textContent = "⏱ QR Code 已逾時，請重新產生";
        barText.className = "qr-timer-text expired";
      }
      if (modalPill) {
        modalPill.textContent = "⏱ 此 QR Code 已逾時，請重新產生";
        modalPill.classList.add("expired");
      }
      if (expiredOverlay) expiredOverlay.classList.remove("hidden");
      return;
    }

    const timeStr = formatMMSS(left);
    if (barText) {
      barText.textContent = `⏱ 一次性核銷 QR・剩餘 ${timeStr}`;
      barText.className = left <= 60 ? "qr-timer-text warning" : "qr-timer-text";
    }
    if (modalPill) {
      modalPill.textContent = `⏱ 有效倒數 ${timeStr}`;
      modalPill.classList.remove("expired");
    }
    if (expiredOverlay) expiredOverlay.classList.add("hidden");
  }

  function startQrCountdown() {
    clearInterval(qrCountdownTimer);
    updateQrCountdownUI();
    qrCountdownTimer = setInterval(updateQrCountdownUI, 1000);
  }

  function generateFallbackDemoToken() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return `DEMO-${code}`;
  }

  async function requestOneTimeQr(forceNew = false, notify = false) {
    if (!state.member) return;
    if (!forceNew && state.oneTimeQr && Date.now() < state.oneTimeQr.expiresAt - 15000) {
      renderQrInto($("cardQrMount"), state.oneTimeQr.url, 220);
      if (!$("qrModal").classList.contains("hidden")) {
        renderQrInto($("modalQrMount"), state.oneTimeQr.url, 236);
      }
      startQrCountdown();
      return;
    }

    if (state.isIssuingQr) return;
    state.isIssuingQr = true;

    const m = state.member;
    const barText = $("qrTimerText");
    if (barText) {
      barText.textContent = "⏱ 正在產生新的一次性 QR...";
      barText.className = "qr-timer-text";
    }

    let issued = null;
    if (hasLiveGasApi() && navigator.onLine) {
      try {
        const sep = CFG.GAS_API_URL.includes("?") ? "&" : "?";
        const url = `${CFG.GAS_API_URL}${sep}action=issue_qr&name=${encodeURIComponent(
          m.name || ""
        )}&phoneTail=${encodeURIComponent(m.phoneTail || "")}&memberNo=${encodeURIComponent(
          m.memberNo || ""
        )}&t=${Date.now()}`;
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data && data.success && data.token) {
            const exp = Number(data.expiresAt) || Date.now() + 300000;
            issued = {
              token: data.token,
              url: buildVerifyPageUrl(data.token),
              expiresAt: exp,
              isDemo: false,
            };
          }
        }
      } catch {
        // Fallback below if offline or old GAS version not yet updated
      }
    }

    if (!issued) {
      const token = generateFallbackDemoToken();
      const exp = Date.now() + 300000;
      issued = {
        token,
        url: buildVerifyPageUrl(token, m, exp),
        expiresAt: exp,
        isDemo: true,
      };
    }

    state.oneTimeQr = issued;
    state.isIssuingQr = false;

    renderQrInto($("cardQrMount"), issued.url, 220);
    if (!$("qrModal").classList.contains("hidden")) {
      renderQrInto($("modalQrMount"), issued.url, 236);
    }
    startQrCountdown();

    if (notify) {
      vibrate(14);
      showToast("✓ 已產生新的一次性核銷 QR（5 分鐘內有效）");
    }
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

  // --- Data Layer ---
  function hasLiveGasApi() {
    return Boolean(CFG.GAS_API_URL && CFG.GAS_API_URL.trim().startsWith("https://"));
  }

  function normalizePublicPayload(raw) {
    const recommendations = (raw.recommendations || []).map((item, idx) => ({
      id: item.id || `rec-${idx + 1}`,
      rowIndex: item.rowIndex || null,
      imageUrl: item.imageUrl || DEFAULT_REC_IMG,
      name: item.name || "精選清酒",
      flavor: item.flavor || "",
      recommender: item.recommender || "台灣清酒協會",
      promoPrice: item.promoPrice || "",
      salesInfo: item.salesInfo || "",
    }));

    const tastingNotes = (raw.tastingNotes || []).map((item, idx) => ({
      id: item.id || `note-${idx + 1}`,
      rowIndex: item.rowIndex || null,
      imageUrl: item.imageUrl || DEFAULT_REC_IMG,
      name: item.name || "未命名酒款",
      flavor: item.flavor || "",
      recommender: item.recommender || "協會會員",
      memberNo: item.memberNo || "",
      createdAt: item.createdAt || "",
    }));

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
      cardCoverUrl: raw.cardCoverUrl || "",
      recommendations,
      tastingNotes,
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
        if (Array.isArray(overrides.recommendations)) {
          state.recommendations = overrides.recommendations;
        }
        if (Array.isArray(overrides.tastingNotes)) {
          state.tastingNotes = overrides.tastingNotes;
        }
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
          recommendations: state.recommendations,
          tastingNotes: state.tastingNotes,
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
            state.recommendations = norm.recommendations;
            state.tastingNotes = norm.tastingNotes;
            state.announcements = norm.announcements;
            state.shops = norm.shops;
            applyCardCover(norm.cardCoverUrl || DEFAULT_COVER_SRC);
            try {
              localStorage.setItem(STORAGE_KEYS.CACHE_PUBLIC, JSON.stringify(norm));
            } catch {
              // Ignore
            }
            renderAllViews();
            return true;
          }
        }
      } catch {
        // Fall through
      }
    }

    // 2. Cached payload
    if (!forceRemote) {
      try {
        const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.CACHE_PUBLIC) || "null");
        if (cached && Array.isArray(cached.announcements)) {
          state.recommendations = cached.recommendations || [];
          state.tastingNotes = cached.tastingNotes || [];
          state.announcements = cached.announcements;
          state.shops = cached.shops || [];
          applyCardCover(cached.cardCoverUrl || DEFAULT_COVER_SRC);
          applyLocalAdminOverridesIfNoGas();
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
    state.recommendations = norm.recommendations;
    state.tastingNotes = norm.tastingNotes;
    state.announcements = norm.announcements;
    state.shops = norm.shops;
    state.demoMembers = norm.demoMembers;

    applyLocalAdminOverridesIfNoGas();

    const demoHint = $("demoHintBox");
    if (demoHint) {
      demoHint.classList.toggle("hidden", hasLiveGasApi());
    }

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

    const match = state.demoMembers.find(
      (m) => m.name === cleanName && String(m.phoneTail) === cleanTail
    );
    if (!match) {
      throw new Error("查無此會員資料，請確認姓名與電話末四碼");
    }
    return {
      ...match,
      qrUrl: match.qrUrl || CFG.DEFAULT_QR_URL,
    };
  }

  async function postToGas(payload) {
    if (!hasLiveGasApi()) {
      return { synced: false };
    }
    if (!navigator.onLine) {
      throw new Error("目前為離線狀態，請連上網路後再試");
    }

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
            throw new Error(json.message || "儲存失敗");
          }
          return { synced: true, data: json };
        } catch (parseErr) {
          if (parseErr && parseErr.message && parseErr.message.includes("失敗")) {
            throw parseErr;
          }
          return { synced: true };
        }
      }
    } catch (err) {
      if (err && err.message && err.message.includes("失敗")) {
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

  // --- Member Session ---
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
    state.oneTimeQr = null;
    clearInterval(qrCountdownTimer);
    try {
      localStorage.removeItem(STORAGE_KEYS.MEMBER);
    } catch {
      // Ignore
    }
    renderMemberCard();
    showToast("已登出目前會員卡");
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

  // --- Image Optimization via Canvas ---
  function optimizeImageFile(file, targetW, targetH) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("讀取圖片失敗"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("無法解析此圖片格式"));
        img.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");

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
  function updateTabCounts() {
    $("recTabCount").textContent = String(state.recommendations.length);
    $("notesTabCount").textContent = String(state.tastingNotes.length);
    $("newsTabCount").textContent = String(state.announcements.length);
    $("shopsTabCount").textContent = String(state.shops.length);
  }

  function renderMemberCard() {
    const loginBox = $("loginCardBox");
    const cardStage = $("memberCardStage");
    const btnSwitch = $("btnSwitchMember");
    const cardBg = $("cardBgImg");

    if (cardBg) cardBg.src = state.cardCoverSrc || DEFAULT_COVER_SRC;

    if (!state.member) {
      loginBox.classList.remove("hidden");
      cardStage.classList.add("hidden");
      btnSwitch.classList.add("hidden");
      return;
    }

    const m = state.member;
    loginBox.classList.add("hidden");
    cardStage.classList.remove("hidden");
    btnSwitch.classList.remove("hidden");

    $("cardMemberLevel").textContent = m.level || "一般會員";
    $("cardMemberName").textContent = m.name;
    $("cardMemberNo").textContent = m.memberNo;
    $("cardMemberExpiry").textContent = m.expiry || "—";

    requestOneTimeQr(false, false);
  }

  function renderRecommendationsFull() {
    const grid = $("recGridFull");
    if (!grid) return;

    if (!state.recommendations.length) {
      grid.innerHTML =
        '<div class="empty-state">本月推薦酒款籌備中，敬請期待！</div>';
      return;
    }

    grid.innerHTML = state.recommendations
      .map((rec) => {
        const hasPromo = Boolean(rec.promoPrice && rec.promoPrice.trim());
        const hasSales = Boolean(rec.salesInfo && rec.salesInfo.trim());
        const extraHtml =
          hasPromo || hasSales
            ? `<div class="rec-extra-wrap">
                ${
                  hasPromo
                    ? `<div class="rec-promo-box">
                        <span class="rec-promo-label">🏷️ 廠商優惠價</span>
                        <span class="rec-promo-val">${escapeHtml(rec.promoPrice)}</span>
                      </div>`
                    : ""
                }
                ${
                  hasSales
                    ? `<div class="rec-sales-box">
                        <span class="rec-field-label" style="display:block;margin-bottom:3px;">📍 販售資訊</span>
                        ${linkifyText(rec.salesInfo)}
                      </div>`
                    : ""
                }
              </div>`
            : "";

        return `
        <article class="rec-card" data-rec-id="${escapeHtml(rec.id)}">
          <div class="rec-media">
            <img src="${escapeHtml(rec.imageUrl || DEFAULT_REC_IMG)}" alt="${escapeHtml(rec.name)}" loading="lazy" />
          </div>
          <div class="rec-body">
            <div class="rec-field">
              <span class="rec-field-label">酒款名稱</span>
              <h3 class="rec-name">${escapeHtml(rec.name)}</h3>
            </div>
            <div class="rec-field">
              <span class="rec-field-label">風味描述</span>
              <p class="rec-flavor">${escapeHtml(rec.flavor || "—")}</p>
            </div>
            ${extraHtml}
            <div class="rec-recommender-bar">
              <span>推薦人</span>
              <span class="rec-recommender-val">${escapeHtml(rec.recommender || "台灣清酒協會")}</span>
            </div>
          </div>
        </article>`;
      })
      .join("");
  }

  function renderTastingNotesFull() {
    const listEl = $("notesListFull");
    if (!listEl) return;

    if (!state.tastingNotes.length) {
      listEl.innerHTML =
        '<div class="empty-state">目前尚無會員品酒筆記，點擊上方「＋ 新增品酒筆記」成為第一位分享者吧！</div>';
      return;
    }

    listEl.innerHTML = state.tastingNotes
      .map(
        (note) => `
        <button class="note-list-row" type="button" data-open-note-detail="${escapeHtml(note.id)}">
          <span class="note-row-title">${escapeHtml(note.name)}</span>
          <span class="note-row-right">
            <span class="note-row-author">推薦人：${escapeHtml(note.recommender || "協會會員")}</span>
            <span class="note-row-arrow">→</span>
          </span>
        </button>`
      )
      .join("");
  }

  function buildNewsCardHtml(item) {
    const isOpen = state.openNewsIds.has(item.id);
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
          <svg class="news-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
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

    if (!state.announcements.length) {
      container.innerHTML = '<div class="empty-state">目前尚無協會公告</div>';
      return;
    }

    container.innerHTML = state.announcements.map(buildNewsCardHtml).join("");
  }

  function buildShopCardHtml(shop) {
    const benefitText =
      shop.benefit && shop.benefit.trim()
        ? shop.benefit.trim()
        : "出示台灣清酒協會電子會員卡享專屬特約禮遇。";
    const mapUrl = shop.mapUrl || buildGoogleMapUrl(shop.address);

    return `
      <article class="shop-card" data-shop-id="${escapeHtml(shop.id)}">
        <div>
          <span class="shop-zone-badge">📍 ${escapeHtml(shop.zone)}</span>
          <h3 class="shop-name">${escapeHtml(shop.name)}</h3>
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

    const previewImg = $("adminCoverPreviewImg");
    if (previewImg) {
      previewImg.src = state.pendingCoverPreview || state.cardCoverSrc || DEFAULT_COVER_SRC;
    }

    // Admin Recommendations list
    const adminRecsList = $("adminRecsList");
    if (adminRecsList) {
      if (!state.recommendations.length) {
        adminRecsList.innerHTML = '<div class="empty-state">目前尚無本月推薦酒款</div>';
      } else {
        adminRecsList.innerHTML = state.recommendations
          .map(
            (r) => `
            <div class="admin-item-row">
              <img class="admin-item-thumb" src="${escapeHtml(r.imageUrl || DEFAULT_REC_IMG)}" alt="" />
              <div class="admin-item-info">
                <div class="admin-item-title">${escapeHtml(r.name)}</div>
                <div class="admin-item-sub">推薦人：${escapeHtml(r.recommender || "—")}${r.promoPrice ? ` ｜🏷️ ${escapeHtml(r.promoPrice)}` : ""} ｜ ${escapeHtml(r.flavor || "")}</div>
              </div>
              <div class="admin-item-actions">
                <button class="btn btn-ghost btn-sm" type="button" data-admin-edit-rec="${escapeHtml(r.id)}">編輯</button>
                <button class="btn btn-danger btn-sm" type="button" data-admin-del-rec="${escapeHtml(r.id)}">移除</button>
              </div>
            </div>`
          )
          .join("");
      }
    }

    // Admin Tasting Notes list
    const adminNotesList = $("adminNotesList");
    if (adminNotesList) {
      if (!state.tastingNotes.length) {
        adminNotesList.innerHTML = '<div class="empty-state">目前尚無會員品酒筆記</div>';
      } else {
        adminNotesList.innerHTML = state.tastingNotes
          .map(
            (n) => `
            <div class="admin-item-row">
              <img class="admin-item-thumb" src="${escapeHtml(n.imageUrl || DEFAULT_REC_IMG)}" alt="" />
              <div class="admin-item-info">
                <div class="admin-item-title">${escapeHtml(n.name)}</div>
                <div class="admin-item-sub">推薦人：${escapeHtml(n.recommender || "—")}${n.createdAt ? ` ｜ ${escapeHtml(n.createdAt)}` : ""} ｜ ${escapeHtml(n.flavor || "")}</div>
              </div>
              <div class="admin-item-actions">
                <button class="btn btn-ghost btn-sm" type="button" data-admin-edit-note="${escapeHtml(n.id)}">編輯</button>
                <button class="btn btn-danger btn-sm" type="button" data-admin-del-note="${escapeHtml(n.id)}">移除</button>
              </div>
            </div>`
          )
          .join("");
      }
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

  function resetAdminRecForm() {
    $("adminRecEditId").value = "";
    $("adminRecName").value = "";
    $("adminRecRecommender").value = "";
    $("adminRecFlavor").value = "";
    $("adminRecPromoPrice").value = "";
    $("adminRecSalesInfo").value = "";
    $("adminRecImageUrl").value = "";
    $("adminRecFile").value = "";
    state.pendingRecImage = null;
    $("adminRecPreviewImg").src = DEFAULT_REC_IMG;
    $("adminRecFormTitle").textContent = "新增本月推薦酒款";
    $("btnSubmitAdminRec").textContent = "＋ 新增本月推薦";
    $("btnCancelRecEdit").classList.add("hidden");
  }

  function resetAdminNoteForm() {
    $("adminNoteEditId").value = "";
    $("adminNoteName").value = "";
    $("adminNoteRecommender").value = "";
    $("adminNoteFlavor").value = "";
    $("adminNoteForm").classList.add("hidden");
  }

  function resetMemberNoteForm() {
    $("memberNoteName").value = "";
    $("memberNoteFlavor").value = "";
    $("memberNoteImageUrl").value = "";
    $("memberNoteFile").value = "";
    state.pendingMemberNoteImage = null;
    $("memberNotePreviewImg").src = DEFAULT_REC_IMG;
    if (state.member && state.member.name) {
      $("memberNoteRecommender").value = state.member.name;
    }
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

  function renderAllViews() {
    updateTabCounts();
    renderMemberCard();
    renderRecommendationsFull();
    renderTastingNotesFull();
    renderNewsFull();
    renderShopsFull();
    renderAdminPortal();
  }

  // --- Tabs ---
  function switchTab(tabKey) {
    state.activeTab = tabKey;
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
    ["qrModal", "joinModal", "noteDetailModal", "addNoteModal", "sakeTreatModal", "feedbackModal"].forEach((id) => {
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

  async function openQrModal() {
    if (!state.member) return;
    const m = state.member;
    $("qrModalLevel").textContent = m.level || "一般會員";
    $("qrModalName").textContent = m.name;
    $("qrModalNo").textContent = `NO.${m.memberNo}`;
    openModal("qrModal");
    if (isOneTimeQrExpired()) {
      await requestOneTimeQr(true, false);
    } else {
      renderQrInto($("modalQrMount"), state.oneTimeQr.url, 236);
      updateQrCountdownUI();
    }
  }

  function openJoinModal() {
    const joinUrl = getJoinFormUrl();
    $("btnOpenJoinLink").href = joinUrl;
    openModal("joinModal");
    renderQrInto($("joinQrMount"), joinUrl, 236);
  }

  function openNoteDetailModal(noteId) {
    const note = state.tastingNotes.find((n) => n.id === noteId);
    if (!note) return;
    $("noteDetailTitle").textContent = note.name;
    $("noteDetailMeta").textContent = `推薦人：${note.recommender || "協會會員"}${note.createdAt ? ` · ${note.createdAt}` : ""}`;
    $("noteDetailImg").src = note.imageUrl || DEFAULT_REC_IMG;
    $("noteDetailName").textContent = note.name;
    $("noteDetailFlavor").innerHTML = linkifyText(note.flavor || "—");
    $("noteDetailRecommender").textContent = note.recommender || "協會會員";
    openModal("noteDetailModal");
  }

  function openAddNoteModal() {
    const loggedIn = Boolean(state.member);
    $("addNoteLoginPrompt").classList.toggle("hidden", loggedIn);
    $("addNoteForm").classList.toggle("hidden", !loggedIn);
    if (loggedIn) {
      resetMemberNoteForm();
    }
    openModal("addNoteModal");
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

  // --- PWA Installation ---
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
  }

  // --- Event Binding ---
  function bindEvents() {
    // Tabs
    $("mainTabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".tab-pill");
      if (!btn || !btn.dataset.tab) return;
      switchTab(btn.dataset.tab);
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
        showToast(`✓ 登入成功（NO.${member.memberNo}）`);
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
    $("btnZoomQrFromCard").addEventListener("click", () => {
      if (isOneTimeQrExpired()) {
        requestOneTimeQr(true, true);
      } else {
        openQrModal();
      }
    });
    $("btnOpenQrModal").addEventListener("click", openQrModal);
    $("btnOpenJoinModal").addEventListener("click", openJoinModal);
    $("btnRegenerateQr").addEventListener("click", () => requestOneTimeQr(true, true));
    $("btnModalRegenerateQr").addEventListener("click", () => requestOneTimeQr(true, true));
    $("cardMemberNoRow").addEventListener("click", () => {
      if (!state.member) return;
      copyText(state.member.memberNo, `已複製會員編號：${state.member.memberNo}`);
    });
    $("btnSaveCardPng").addEventListener("click", saveMembershipCardAsPng);
    $("btnSwitchMember").addEventListener("click", clearMemberSession);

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
      resetAdminRecForm();
      resetAdminNoteForm();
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

    // Admin Subtab 1: Cover Upload & Save
    $("adminCoverFile").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await optimizeImageFile(file, 652, 1184);
        state.pendingCoverPreview = dataUrl;
        $("adminCoverUrlInput").value = "";
        $("adminCoverPreviewImg").src = dataUrl;
        showToast("已載入新封面預覽，請點選「儲存並套用新封面」");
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
        showToast("✓ 已套用新名片封面！");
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

    // Admin Subtab 2: Monthly Recommendations (本月推薦) CRUD
    $("adminRecFile").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await optimizeImageFile(file, 800, 600);
        state.pendingRecImage = dataUrl;
        $("adminRecImageUrl").value = "";
        $("adminRecPreviewImg").src = dataUrl;
        showToast("已載入酒款圖片預覽");
      } catch (err) {
        showToast(err.message || "圖片處理失敗");
      }
    });

    $("adminRecImageUrl").addEventListener("input", (e) => {
      const val = e.target.value.trim();
      if (val.startsWith("https://") || val.startsWith("http://")) {
        state.pendingRecImage = val;
        $("adminRecPreviewImg").src = val;
      }
    });

    $("btnCancelRecEdit").addEventListener("click", resetAdminRecForm);

    $("adminRecForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.adminAuth) return;

      const editId = $("adminRecEditId").value.trim();
      const name = $("adminRecName").value.trim();
      const recommender = $("adminRecRecommender").value.trim();
      const flavor = $("adminRecFlavor").value.trim();
      const promoPrice = $("adminRecPromoPrice").value.trim();
      const salesInfo = $("adminRecSalesInfo").value.trim();
      const urlInput = $("adminRecImageUrl").value.trim();

      if (!name || !recommender || !flavor) {
        showToast("請填寫酒款名稱、風味描述與推薦人");
        return;
      }

      const existing = editId ? state.recommendations.find((r) => r.id === editId) : null;
      const imageUrl =
        state.pendingRecImage ||
        urlInput ||
        (existing && existing.imageUrl) ||
        DEFAULT_REC_IMG;

      const btn = $("btnSubmitAdminRec");
      btn.disabled = true;
      btn.textContent = "儲存中...";

      try {
        const recObj = {
          id: editId || `rec-${Date.now()}`,
          rowIndex: existing ? existing.rowIndex : null,
          imageUrl,
          name,
          flavor,
          recommender,
          promoPrice,
          salesInfo,
        };

        if (hasLiveGasApi()) {
          await postToGas({
            action: existing ? "admin_update_rec" : "admin_add_rec",
            username: state.adminAuth.username,
            password: state.adminAuth.password,
            rec: recObj,
          });
          await loadPublicData(true);
        } else {
          if (existing) {
            state.recommendations = state.recommendations.map((r) =>
              r.id === editId ? recObj : r
            );
          } else {
            state.recommendations = [recObj, ...state.recommendations];
          }
          saveLocalAdminOverrides();
          renderAllViews();
        }

        resetAdminRecForm();
        vibrate([12, 24, 15]);
        showToast(existing ? "✓ 已更新本月推薦資訊！" : "✓ 已新增本月推薦酒款！");
      } catch (err) {
        showToast(err.message || "儲存本月推薦失敗");
      } finally {
        btn.disabled = false;
        btn.textContent = $("adminRecEditId").value ? "儲存推薦修改" : "＋ 新增本月推薦";
      }
    });

    // --- Member Tasting Notes Events ---
    $("btnOpenAddNoteModal").addEventListener("click", openAddNoteModal);
    $("btnNoteGoLogin").addEventListener("click", () => {
      closeAllModals();
      switchTab("card");
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    $("memberNoteFile").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const dataUrl = await optimizeImageFile(file, 800, 600);
        state.pendingMemberNoteImage = dataUrl;
        $("memberNoteImageUrl").value = "";
        $("memberNotePreviewImg").src = dataUrl;
        showToast("已載入酒款照片預覽");
      } catch (err) {
        showToast(err.message || "圖片處理失敗");
      }
    });

    $("memberNoteImageUrl").addEventListener("input", (e) => {
      const val = e.target.value.trim();
      if (val.startsWith("https://") || val.startsWith("http://")) {
        state.pendingMemberNoteImage = val;
        $("memberNotePreviewImg").src = val;
      }
    });

    $("addNoteForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.member) {
        openAddNoteModal();
        return;
      }

      const name = $("memberNoteName").value.trim();
      const recommender = $("memberNoteRecommender").value.trim();
      const flavor = $("memberNoteFlavor").value.trim();
      const urlInput = $("memberNoteImageUrl").value.trim();

      if (!name || !recommender || !flavor) {
        showToast("請填寫酒款名稱、推薦人與風味描述");
        return;
      }

      const imageUrl = state.pendingMemberNoteImage || urlInput || DEFAULT_REC_IMG;
      const btn = $("btnSubmitMemberNote");
      btn.disabled = true;
      btn.textContent = "上傳中...";

      try {
        const noteObj = {
          id: `note-${Date.now()}`,
          rowIndex: null,
          imageUrl,
          name,
          flavor,
          recommender,
          memberNo: state.member.memberNo || "",
          createdAt: new Date().toLocaleDateString("zh-TW"),
        };

        if (hasLiveGasApi()) {
          await postToGas({
            action: "add_tasting_note",
            member: {
              name: state.member.name,
              phoneTail: state.member.phoneTail || "",
              memberNo: state.member.memberNo || "",
            },
            note: noteObj,
          });
          await loadPublicData(true);
        } else {
          state.tastingNotes = [noteObj, ...state.tastingNotes];
          saveLocalAdminOverrides();
          renderAllViews();
        }

        resetMemberNoteForm();
        closeAllModals();
        vibrate([12, 24, 16]);
        showToast("✓ 已發布你的品酒筆記！");
      } catch (err) {
        showToast(err.message || "發布失敗，請稍後再試");
      } finally {
        btn.disabled = false;
        btn.textContent = "發布品酒筆記";
      }
    });

    // Admin Subtab 2B: Manage Tasting Notes (Edit)
    $("btnCancelNoteEdit").addEventListener("click", resetAdminNoteForm);

    $("adminNoteForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.adminAuth) return;

      const editId = $("adminNoteEditId").value.trim();
      const existing = state.tastingNotes.find((n) => n.id === editId);
      if (!existing) return;

      const name = $("adminNoteName").value.trim();
      const recommender = $("adminNoteRecommender").value.trim();
      const flavor = $("adminNoteFlavor").value.trim();
      if (!name || !recommender || !flavor) {
        showToast("請填寫完整欄位");
        return;
      }

      const btn = $("btnSubmitAdminNote");
      btn.disabled = true;
      btn.textContent = "儲存中...";

      try {
        const updated = { ...existing, name, recommender, flavor };
        if (hasLiveGasApi()) {
          await postToGas({
            action: "admin_update_note",
            username: state.adminAuth.username,
            password: state.adminAuth.password,
            note: updated,
          });
          await loadPublicData(true);
        } else {
          state.tastingNotes = state.tastingNotes.map((n) => (n.id === editId ? updated : n));
          saveLocalAdminOverrides();
          renderAllViews();
        }
        resetAdminNoteForm();
        showToast("✓ 已更新品酒筆記！");
      } catch (err) {
        showToast(err.message || "更新失敗");
      } finally {
        btn.disabled = false;
        btn.textContent = "儲存筆記修改";
      }
    });

    // Admin Subtab 3: Partner Shops CRUD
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

    // Admin Subtab 4: Announcements CRUD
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

    // Delegated clicks
    document.addEventListener("click", async (e) => {
      // Open Tasting Note Detail Modal
      const openNoteBtn = e.target.closest("[data-open-note-detail]");
      if (openNoteBtn) {
        openNoteDetailModal(openNoteBtn.dataset.openNoteDetail);
        return;
      }

      // Admin Edit Note
      const editNoteBtn = e.target.closest("[data-admin-edit-note]");
      if (editNoteBtn) {
        const note = state.tastingNotes.find((n) => n.id === editNoteBtn.dataset.adminEditNote);
        if (note) {
          $("adminNoteEditId").value = note.id;
          $("adminNoteName").value = note.name;
          $("adminNoteRecommender").value = note.recommender || "";
          $("adminNoteFlavor").value = note.flavor || "";
          $("adminNoteFormTitle").textContent = `編輯品酒筆記：${note.name}`;
          $("adminNoteForm").classList.remove("hidden");
          $("adminNoteForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        return;
      }

      // Admin Delete Note
      const delNoteBtn = e.target.closest("[data-admin-del-note]");
      if (delNoteBtn && state.adminAuth) {
        const id = delNoteBtn.dataset.adminDelNote;
        const note = state.tastingNotes.find((n) => n.id === id);
        if (!note) return;
        try {
          if (hasLiveGasApi()) {
            await postToGas({
              action: "admin_delete_note",
              username: state.adminAuth.username,
              password: state.adminAuth.password,
              note,
            });
            await loadPublicData(true);
          } else {
            state.tastingNotes = state.tastingNotes.filter((n) => n.id !== id);
            saveLocalAdminOverrides();
            renderAllViews();
          }
          showToast(`已移除品酒筆記「${note.name}」`);
        } catch (err) {
          showToast(err.message || "移除失敗");
        }
        return;
      }

      // Admin Edit Rec
      const editRecBtn = e.target.closest("[data-admin-edit-rec]");
      if (editRecBtn) {
        const rec = state.recommendations.find((r) => r.id === editRecBtn.dataset.adminEditRec);
        if (rec) {
          $("adminRecEditId").value = rec.id;
          $("adminRecName").value = rec.name;
          $("adminRecRecommender").value = rec.recommender || "";
          $("adminRecFlavor").value = rec.flavor || "";
          $("adminRecPromoPrice").value = rec.promoPrice || "";
          $("adminRecSalesInfo").value = rec.salesInfo || "";
          $("adminRecImageUrl").value =
            rec.imageUrl && rec.imageUrl.startsWith("http") ? rec.imageUrl : "";
          state.pendingRecImage = rec.imageUrl || DEFAULT_REC_IMG;
          $("adminRecPreviewImg").src = state.pendingRecImage;
          $("adminRecFormTitle").textContent = `編輯本月推薦：${rec.name}`;
          $("btnSubmitAdminRec").textContent = "儲存推薦修改";
          $("btnCancelRecEdit").classList.remove("hidden");
          $("adminRecForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
        return;
      }

      // Admin Delete Rec
      const delRecBtn = e.target.closest("[data-admin-del-rec]");
      if (delRecBtn && state.adminAuth) {
        const id = delRecBtn.dataset.adminDelRec;
        const rec = state.recommendations.find((r) => r.id === id);
        if (!rec) return;
        try {
          if (hasLiveGasApi()) {
            await postToGas({
              action: "admin_delete_rec",
              username: state.adminAuth.username,
              password: state.adminAuth.password,
              rec,
            });
            await loadPublicData(true);
          } else {
            state.recommendations = state.recommendations.filter((r) => r.id !== id);
            saveLocalAdminOverrides();
            renderAllViews();
          }
          showToast(`已移除「${rec.name}」`);
        } catch (err) {
          showToast(err.message || "移除失敗");
        }
        return;
      }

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
            renderAllViews();
          }
          showToast(`已刪除公告「${item.title}」`);
        } catch (err) {
          showToast(err.message || "刪除失敗");
        }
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

    // Modals
    $("btnOpenSakeTreat").addEventListener("click", () => openModal("sakeTreatModal"));
    $("btnOpenFeedback").addEventListener("click", () => openFeedbackModal("推薦特約商店"));
    $("aboutFeedbackBtn").addEventListener("click", () => openFeedbackModal("推薦特約商店"));

    $("closeQrModal").addEventListener("click", closeAllModals);
    $("closeJoinModal").addEventListener("click", closeAllModals);
    $("closeNoteDetailModal").addEventListener("click", closeAllModals);
    $("closeAddNoteModal").addEventListener("click", closeAllModals);
    $("btnCancelAddNote").addEventListener("click", closeAllModals);
    $("closeSakeTreatModal").addEventListener("click", closeAllModals);
    $("closeFeedbackModal").addEventListener("click", closeAllModals);
    $("btnCancelFeedback").addEventListener("click", closeAllModals);

    $("btnCopyJoinLink").addEventListener("click", () => {
      const link = getJoinFormUrl();
      copyText(link, "已複製入會申請表連結", {
        label: "前往申請表 ↗",
        href: link,
      });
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

    // Feedback form submission -> writes to 公告試算表 -> 「問題回報」分頁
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
        showToast("✓ 已收到你的回報，感謝協助 🙏", null, 3400);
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
        showToast("✓ 已送出回報，感謝協助 🙏", null, 3600);
      } catch {
        showToast("送出失敗，請檢查網路連線後再試一次");
      } finally {
        btn.disabled = false;
        btn.textContent = "送出回報";
      }
    });

    ["qrModal", "joinModal", "noteDetailModal", "addNoteModal", "sakeTreatModal", "feedbackModal"].forEach((id) => {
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
    loadSavedMember();
    loadAdminSession();
    initPwaFeatures();
    bindEvents();

    if (CFG.ASSOCIATION_LINKS) {
      if (CFG.ASSOCIATION_LINKS.facebook) {
        $("aboutFbLink").href = CFG.ASSOCIATION_LINKS.facebook;
      }
      if (CFG.ASSOCIATION_LINKS.apply) {
        $("aboutApplyLink").href = CFG.ASSOCIATION_LINKS.apply;
      }
    }

    await loadPublicData(false);
    if (state.announcements.length) {
      state.openNewsIds.add(state.announcements[0].id);
      renderNewsFull();
    }
  }

  init().catch(() => {
    showToast("載入資料時發生錯誤，請重新整理頁面");
  });
})();
