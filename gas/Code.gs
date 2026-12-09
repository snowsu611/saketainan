/**
 * 台灣清酒協會 電子會員卡｜Google Apps Script 後端 API（雙試算表＋一次性 QR 核銷完整版）
 *
 * 1. 公告試算表 (1IyzY2G5clvdfVh81eU9TkyZ0C0rif3WtIbNHNXxTvrk)
 *    - 「最新公告」：時間 | 公告標題 | 公告內容
 *    - 「本月推薦」：圖片網址 | 酒款名稱 | 風味描述 | 推薦人 | 廠商優惠價 | 販售資訊 | 更新時間
 *    - 「品酒筆記」：圖片網址 | 酒款名稱 | 風味描述 | 推薦人 | 會員編號 | 更新時間
 *    - 「問題回報」：時間 | 類型 | 相關店家/主旨 | 內容說明 | 姓名/暱稱 | 會員編號
 *    - 「系統設定」（自動建立）：儲存會員卡最新封面網址
 *
 * 2. 會員名冊試算表 (1yQ5ymnFYzlg85tFK-aTEY6wMoFrnGVA5EUCyffiMMJE)
 *    - 「會員資料」：會員編號 | 姓名 | 等級 | 到期日 | 狀態 | 信箱 | 電話
 *    - 「特約商店」：店家名稱 | 優惠內容 | 電話 | 地區 | 地址
 *    - 「驗證紀錄（未來用）」：時間 | 會員編號 | 店家 | 結果
 *
 * 部署／更新方式：
 * - 初次部署：「部署」→「新增部署作業」→ 網頁應用程式 → 執行身分「我」→ 存取權限「所有人」。
 * - 之後更新：「部署」→「管理部署作業」→ 點鉛筆 → 版本選「建立新版本」→「部署」（網址不變，不用改 config.js）。
 */

const CONFIG = {
  // 公告／本月推薦／問題回報／系統設定 試算表 ID
  NEWS_SPREADSHEET_ID: "1IyzY2G5clvdfVh81eU9TkyZ0C0rif3WtIbNHNXxTvrk",
  NEWS_SHEET_NAME: "最新公告",
  RECOMMENDATIONS_SHEET_NAME: "本月推薦",
  TASTING_NOTES_SHEET_NAME: "品酒筆記",
  FEEDBACK_SHEET_NAME: "問題回報",
  SETTINGS_SHEET_NAME: "系統設定",

  // 會員名冊／特約商店／驗證紀錄 試算表 ID
  MEMBERS_SPREADSHEET_ID: "1yQ5ymnFYzlg85tFK-aTEY6wMoFrnGVA5EUCyffiMMJE",
  MEMBERS_SHEET_NAME: "會員資料",
  SHOPS_SHEET_NAME: "特約商店",
  VERIFY_LOG_SHEET_NAME: "驗證紀錄（未來用）",

  // 一次性 QR Code 有效秒數（5 分鐘 = 300 秒）
  QR_TTL_SECONDS: 300,

  // 後台管理員帳號密碼（與前端「協會資訊 → 管理介面登入」對應）
  ADMIN_USERNAME: "admin",
  ADMIN_PASSWORD: "1960",

  // 上傳圖片時使用的 Google Drive 資料夾名稱
  COVER_DRIVE_FOLDER_NAME: "台灣清酒協會_會員卡封面",
  REC_DRIVE_FOLDER_NAME: "台灣清酒協會_本月推薦酒款",
  NOTES_DRIVE_FOLDER_NAME: "台灣清酒協會_品酒筆記",

  // 協會個人入會申請表網址
  JOIN_FORM_URL:
    "https://docs.google.com/forms/d/e/1FAIpQLSdHoGU6FoujNDonQ4_nOBZlY8DRsyCZm8pAkA_MzZnGzHS9fg/viewform",
};

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function nowTaipei() {
  return Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss");
}

function verifyAdmin(body) {
  const u = String((body && body.username) || "").trim();
  const p = String((body && body.password) || "").trim();
  return u === CONFIG.ADMIN_USERNAME && p === CONFIG.ADMIN_PASSWORD;
}

/**
 * GET API:
 * - ?action=public                                          -> 本月推薦、最新公告、特約商店、名片封面
 * - ?action=login&name=蘇富聖&phoneTail=2171                 -> 驗證會員名冊並回傳會員資料
 * - ?action=issue_qr&name=蘇富聖&phoneTail=2171&memberNo=... -> 簽發 5 分鐘一次性核銷 QR Token
 * - ?action=check_qr&token=TSA-XXXXXXXX                     -> 掃碼查驗 Token 狀態（不消耗）
 * - ?action=redeem_qr&token=TSA-XXXXXXXX&shopName=...       -> 確認核銷（立即作廢並寫入驗證紀錄）
 */
function doGet(e) {
  const params = (e && e.parameter) || {};
  const action = String(params.action || "public").trim().toLowerCase();

  try {
    if (action === "login") {
      return handleMemberLogin(params.name || "", params.phoneTail || "");
    }
    if (action === "issue_qr") {
      return handleIssueQr(params.name || "", params.phoneTail || "", params.memberNo || "");
    }
    if (action === "check_qr") {
      return handleCheckQr(params.token || "");
    }
    if (action === "redeem_qr") {
      return handleRedeemQr(params.token || "", params.shopName || "");
    }
    return handlePublicData();
  } catch (err) {
    return jsonResponse({
      success: false,
      message: "系統讀取失敗：" + err.message,
    });
  }
}

/**
 * POST API:
 * - action="feedback"          -> 寫入公告試算表「問題回報」分頁
 * - action="redeem_qr"         -> 確認核銷一次性 QR（亦支援 GET）
 * - action="admin_verify"      -> 驗證管理員帳密
 * - action="admin_update_cover"-> 上傳更新名片封面
 * - action="admin_add_rec"     -> 新增酒款至公告試算表「本月推薦」分頁
 * - action="admin_update_rec"  -> 更新「本月推薦」酒款
 * - action="admin_delete_rec"  -> 移除「本月推薦」酒款
 * - action="admin_add_shop"    -> 新增特約商店
 * - action="admin_update_shop" -> 更新特約商店
 * - action="admin_delete_shop" -> 刪除特約商店
 * - action="admin_add_news"    -> 新增公告
 * - action="admin_update_news" -> 修改公告
 * - action="admin_delete_news" -> 刪除公告
 */
function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) || "{}";
    const body = JSON.parse(raw);
    const action = String(body.action || "feedback").trim();

    if (action === "feedback") {
      return handleFeedback(body);
    }

    if (action === "redeem_qr") {
      return handleRedeemQr(body.token || "", body.shopName || "");
    }

    if (action === "add_tasting_note") {
      return handleAddTastingNote(body);
    }

    if (action === "admin_verify") {
      if (!verifyAdmin(body)) {
        return jsonResponse({ success: false, message: "管理帳號或密碼錯誤" });
      }
      return jsonResponse({ success: true });
    }

    if (!verifyAdmin(body)) {
      return jsonResponse({ success: false, message: "管理權限驗證失敗，請重新登入" });
    }

    if (action === "admin_update_cover") return handleUpdateCover(body);
    if (action === "admin_add_rec") return handleAddRec(body.rec || {});
    if (action === "admin_update_rec") return handleUpdateRec(body.rec || {});
    if (action === "admin_delete_rec") return handleDeleteRec(body.rec || {});
    if (action === "admin_update_note") return handleUpdateNote(body.note || {});
    if (action === "admin_delete_note") return handleDeleteNote(body.note || {});
    if (action === "admin_add_shop") return handleAddShop(body.shop || {});
    if (action === "admin_update_shop") return handleUpdateShop(body.shop || {});
    if (action === "admin_delete_shop") return handleDeleteShop(body.shop || {});
    if (action === "admin_add_news") return handleAddNews(body.news || {});
    if (action === "admin_update_news") return handleUpdateNews(body.news || {});
    if (action === "admin_delete_news") return handleDeleteNews(body.news || {});

    return jsonResponse({ success: false, message: "不支援的操作類型：" + action });
  } catch (err) {
    return jsonResponse({ success: false, message: "操作失敗：" + err.message });
  }
}

/* =========================================================
   One-Time QR Token System (5-Minute TTL, Single-Use, Sheet Log)
   ========================================================= */
function generateRandomToken() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return "TSA-" + code;
}

function qrCacheKey(token) {
  return "qr_token_" + String(token || "").trim().toUpperCase();
}

function findActiveMember(name, phoneTail, memberNo) {
  const cleanName = String(name || "").trim();
  const cleanTail = String(phoneTail || "").trim().replace(/\D/g, "").slice(-4);
  const cleanNo = String(memberNo || "").trim();

  const ss = SpreadsheetApp.openById(CONFIG.MEMBERS_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.MEMBERS_SHEET_NAME);
  if (!sheet) throw new Error("找不到工作表：" + CONFIG.MEMBERS_SHEET_NAME);

  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return null;

  const headers = values[0].map((h) => String(h).trim());
  const idxNo = findCol(headers, ["會員編號", "編號"], 0);
  const idxName = findCol(headers, ["姓名", "會員姓名"], 1);
  const idxLevel = findCol(headers, ["等級", "會員等級"], 2);
  const idxExpiry = findCol(headers, ["到期日", "有效日期", "效期"], 3);
  const idxStatus = findCol(headers, ["狀態", "會籍狀態"], 4);
  const idxPhone = findCol(headers, ["電話", "手機", "聯絡電話"], 6);

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const rowNo = String(row[idxNo] || "").trim();
    const rowName = String(row[idxName] || "").trim();
    const rowPhoneDigits = String(row[idxPhone] || "").replace(/\D/g, "");
    const rowTail = rowPhoneDigits.slice(-4);

    const matchedByCreds = cleanName && cleanTail.length === 4 && rowName === cleanName && rowTail === cleanTail;
    const matchedByNoAndName = cleanNo && cleanName && rowNo === cleanNo && rowName === cleanName;

    if (matchedByCreds || matchedByNoAndName) {
      const status = String(row[idxStatus] || "").trim();
      return {
        memberNo: rowNo,
        name: rowName,
        level: String(row[idxLevel] || "一般會員").trim(),
        expiry: String(row[idxExpiry] || "").trim(),
        status: status || "有效",
        suspended: Boolean(status && status.indexOf("停權") !== -1),
      };
    }
  }
  return null;
}

function handleIssueQr(name, phoneTail, memberNo) {
  const member = findActiveMember(name, phoneTail, memberNo);
  if (!member) {
    return jsonResponse({
      success: false,
      message: "無法核對會員身分，請重新登入會員卡",
    });
  }
  if (member.suspended) {
    return jsonResponse({
      success: false,
      message: "此會員資格目前為「停權」狀態，無法產生核銷 QR",
    });
  }

  const cache = CacheService.getScriptCache();
  let token = generateRandomToken();
  for (let tries = 0; tries < 5 && cache.get(qrCacheKey(token)); tries++) {
    token = generateRandomToken();
  }

  const nowMs = Date.now();
  const ttl = CONFIG.QR_TTL_SECONDS;
  const expiresAt = nowMs + ttl * 1000;

  const record = {
    token,
    memberNo: member.memberNo,
    name: member.name,
    level: member.level,
    expiry: member.expiry,
    createdAt: nowTaipei(),
    expiresAt,
    used: false,
    usedAt: "",
    shopName: "",
  };

  cache.put(qrCacheKey(token), JSON.stringify(record), ttl);

  return jsonResponse({
    success: true,
    token,
    expiresAt,
    ttlSeconds: ttl,
    member: {
      memberNo: member.memberNo,
      name: member.name,
      level: member.level,
      expiry: member.expiry,
    },
  });
}

function handleCheckQr(token) {
  const cleanToken = String(token || "").trim().toUpperCase();
  if (!cleanToken) {
    return jsonResponse({
      success: false,
      status: "invalid",
      message: "缺少驗證代碼，請掃描會員卡上的一次性 QR Code",
    });
  }

  const cache = CacheService.getScriptCache();
  const raw = cache.get(qrCacheKey(cleanToken));
  if (!raw) {
    return jsonResponse({
      success: false,
      status: "expired",
      message: "此 QR Code 已逾時失效或不存在，請會員點擊「重新產生」",
    });
  }

  const record = JSON.parse(raw);
  if (record.used) {
    return jsonResponse({
      success: false,
      status: "used",
      message: "此 QR Code 已經核銷使用過，無法重複使用",
      usedAt: record.usedAt,
      shopName: record.shopName,
      member: {
        memberNo: record.memberNo,
        name: record.name,
        level: record.level,
        expiry: record.expiry,
      },
    });
  }

  const remainingSeconds = Math.max(0, Math.floor((record.expiresAt - Date.now()) / 1000));
  if (remainingSeconds <= 0) {
    return jsonResponse({
      success: false,
      status: "expired",
      message: "此 QR Code 已超過 5 分鐘效期，請會員點擊「重新產生」",
    });
  }

  return jsonResponse({
    success: true,
    status: "valid",
    token: record.token,
    expiresAt: record.expiresAt,
    remainingSeconds,
    member: {
      memberNo: record.memberNo,
      name: record.name,
      level: record.level,
      expiry: record.expiry,
    },
  });
}

function handleRedeemQr(token, shopName) {
  const cleanToken = String(token || "").trim().toUpperCase();
  const cleanShop = String(shopName || "").trim() || "現場核銷";

  if (!cleanToken) {
    return jsonResponse({
      success: false,
      status: "invalid",
      message: "無效的驗證代碼",
    });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(5000);
  } catch (err) {
    return jsonResponse({
      success: false,
      status: "busy",
      message: "系統忙碌中，請再點一次確認核銷",
    });
  }

  try {
    const cache = CacheService.getScriptCache();
    const key = qrCacheKey(cleanToken);
    const raw = cache.get(key);

    if (!raw) {
      return jsonResponse({
        success: false,
        status: "expired",
        message: "此 QR Code 已逾時失效，請會員點擊「重新產生」",
      });
    }

    const record = JSON.parse(raw);
    if (record.used) {
      return jsonResponse({
        success: false,
        status: "used",
        message: "此 QR Code 已經核銷使用過，無法重複使用",
        usedAt: record.usedAt,
        shopName: record.shopName,
        member: {
          memberNo: record.memberNo,
          name: record.name,
          level: record.level,
          expiry: record.expiry,
        },
      });
    }

    if (Date.now() > record.expiresAt) {
      return jsonResponse({
        success: false,
        status: "expired",
        message: "此 QR Code 已超過 5 分鐘效期，請會員重新產生",
      });
    }

    const usedAt = nowTaipei();
    record.used = true;
    record.usedAt = usedAt;
    record.shopName = cleanShop;
    // Keep used state in cache for 15 minutes so replay scans clearly report "already used"
    cache.put(key, JSON.stringify(record), 900);

    // Write verification log to 會員名冊試算表 -> 「驗證紀錄（未來用）」
    appendVerifyLog(usedAt, record.memberNo, cleanShop, "通過");

    return jsonResponse({
      success: true,
      status: "redeemed",
      usedAt,
      shopName: cleanShop,
      member: {
        memberNo: record.memberNo,
        name: record.name,
        level: record.level,
        expiry: record.expiry,
      },
    });
  } finally {
    lock.releaseLock();
  }
}

function appendVerifyLog(timeStr, memberNo, shopName, result) {
  const ss = SpreadsheetApp.openById(CONFIG.MEMBERS_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(CONFIG.VERIFY_LOG_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.VERIFY_LOG_SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["時間", "會員編號", "店家", "結果"]);
  }
  sheet.appendRow([timeStr, memberNo, shopName, result]);
}

/* =========================================================
   Shared Google Drive Image Upload Helper
   ========================================================= */
function saveImageIfDataUrl(imageStr, folderName, filePrefix) {
  const str = String(imageStr || "").trim();
  if (!str) return "";
  if (str.indexOf("data:image/") !== 0) return str;

  const parts = str.split(",");
  const mimeMatch = parts[0].match(/data:(image\/[a-zA-Z0-9.+-]+);base64/);
  const mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
  const ext =
    mimeType.indexOf("webp") !== -1
      ? "webp"
      : mimeType.indexOf("png") !== -1
      ? "png"
      : "jpg";
  const bytes = Utilities.base64Decode(parts[1]);
  const fileName =
    filePrefix +
    "_" +
    Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd_HHmmss") +
    "." +
    ext;
  const blob = Utilities.newBlob(bytes, mimeType, fileName);

  const folder = getOrCreateFolder(folderName);
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return "https://lh3.googleusercontent.com/d/" + file.getId();
}

function getOrCreateFolder(folderName) {
  const it = DriveApp.getFoldersByName(folderName);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(folderName);
}

/* =========================================================
   Member Login (會員名冊試算表 -> 會員資料)
   ========================================================= */
function handleMemberLogin(name, phoneTail) {
  const cleanName = String(name).trim();
  const cleanTail = String(phoneTail).trim().replace(/\D/g, "").slice(-4);

  if (!cleanName || cleanTail.length !== 4) {
    return jsonResponse({
      success: false,
      message: "請輸入完整會員姓名與 4 碼註冊電話末四碼",
    });
  }

  const member = findActiveMember(cleanName, cleanTail, "");
  if (!member) {
    return jsonResponse({
      success: false,
      message: "查無此會員資料，請確認姓名與註冊電話末四碼是否正確",
    });
  }

  if (member.suspended) {
    return jsonResponse({
      success: false,
      message: "此會員資格目前為「停權」狀態，請聯繫台灣清酒協會辦理續會",
    });
  }

  return jsonResponse({
    success: true,
    member: {
      memberNo: member.memberNo,
      name: member.name,
      level: member.level,
      expiry: member.expiry,
      status: member.status,
      qrUrl: CONFIG.JOIN_FORM_URL,
    },
  });
}

/* =========================================================
   Public Data Fetch (本月推薦 + 最新公告 + 特約商店 + 封面)
   ========================================================= */
function handlePublicData() {
  const newsSs = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  const membersSs = SpreadsheetApp.openById(CONFIG.MEMBERS_SPREADSHEET_ID);

  const recommendations = readRecommendations(newsSs);
  const tastingNotes = readTastingNotes(newsSs);
  const announcements = readNews(newsSs);
  const shops = readShops(membersSs);
  const cardCoverUrl = readSetting(newsSs, "cardCoverUrl");
  const updatedAt = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm");

  return jsonResponse({
    success: true,
    updatedAt,
    cardCoverUrl,
    recommendations,
    tastingNotes,
    announcements,
    shops,
  });
}

function readRecommendations(newsSs) {
  const sheet = newsSs.getSheetByName(CONFIG.RECOMMENDATIONS_SHEET_NAME);
  if (!sheet) return [];
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];

  const headers = values[0].map((h) => String(h).trim());
  const idxImg = findCol(headers, ["圖片網址", "圖片", "照片"], 0);
  const idxName = findCol(headers, ["酒款名稱", "酒款", "名稱"], 1);
  const idxFlavor = findCol(headers, ["風味描述", "風味", "描述"], 2);
  const idxRec = findCol(headers, ["推薦人", "推薦"], 3);
  const idxPromo = findCol(headers, ["廠商優惠價", "優惠價", "價格"], -1);
  const idxSales = findCol(headers, ["販售資訊", "購買資訊", "販售"], -1);

  const list = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const name = String(row[idxName] || "").trim();
    if (!name) continue;
    list.push({
      id: "rec-row-" + (i + 1),
      rowIndex: i + 1,
      imageUrl: String(row[idxImg] || "").trim(),
      name,
      flavor: String(row[idxFlavor] || "").trim(),
      recommender: String(row[idxRec] || "").trim(),
      promoPrice: idxPromo >= 0 ? String(row[idxPromo] || "").trim() : "",
      salesInfo: idxSales >= 0 ? String(row[idxSales] || "").trim() : "",
    });
  }
  return list.reverse();
}

function readTastingNotes(newsSs) {
  const sheet = newsSs.getSheetByName(CONFIG.TASTING_NOTES_SHEET_NAME);
  if (!sheet) return [];
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];

  const headers = values[0].map((h) => String(h).trim());
  const idxImg = findCol(headers, ["圖片網址", "圖片", "照片"], 0);
  const idxName = findCol(headers, ["酒款名稱", "酒款", "名稱"], 1);
  const idxFlavor = findCol(headers, ["風味描述", "風味", "描述"], 2);
  const idxRec = findCol(headers, ["推薦人", "推薦", "作者"], 3);
  const idxNo = findCol(headers, ["會員編號", "編號"], 4);
  const idxTime = findCol(headers, ["更新時間", "時間", "日期"], 5);

  const list = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const name = String(row[idxName] || "").trim();
    if (!name) continue;
    list.push({
      id: "note-row-" + (i + 1),
      rowIndex: i + 1,
      imageUrl: String(row[idxImg] || "").trim(),
      name,
      flavor: String(row[idxFlavor] || "").trim(),
      recommender: String(row[idxRec] || "").trim(),
      memberNo: idxNo >= 0 ? String(row[idxNo] || "").trim() : "",
      createdAt: idxTime >= 0 ? String(row[idxTime] || "").trim() : "",
    });
  }
  return list.reverse();
}

function readNews(newsSs) {
  const sheet = newsSs.getSheetByName(CONFIG.NEWS_SHEET_NAME);
  if (!sheet) return [];
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];

  const headers = values[0].map((h) => String(h).trim());
  const idxDate = findCol(headers, ["時間", "日期"], 0);
  const idxTitle = findCol(headers, ["公告標題", "標題"], 1);
  const idxContent = findCol(headers, ["公告內容", "內容"], 2);

  const list = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const title = String(row[idxTitle] || "").trim();
    if (!title) continue;
    list.push({
      id: "news-row-" + (i + 1),
      rowIndex: i + 1,
      date: String(row[idxDate] || "").trim(),
      title,
      category: "協會公告",
      content: String(row[idxContent] || "").trim(),
    });
  }
  return list.reverse();
}

function readShops(membersSs) {
  const sheet = membersSs.getSheetByName(CONFIG.SHOPS_SHEET_NAME);
  if (!sheet) return [];
  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) return [];

  const headers = values[0].map((h) => String(h).trim());
  const idxName = findCol(headers, ["店家名稱", "店名"], 0);
  const idxBenefit = findCol(headers, ["優惠內容", "優惠"], 1);
  const idxPhone = findCol(headers, ["電話", "聯絡電話"], 2);
  const idxZone = findCol(headers, ["地區", "縣市"], 3);
  const idxAddress = findCol(headers, ["地址", "店家地址"], 4);

  const list = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const name = String(row[idxName] || "").trim();
    if (!name) continue;
    list.push({
      id: "shop-row-" + (i + 1),
      rowIndex: i + 1,
      name,
      benefit: String(row[idxBenefit] || "").trim(),
      phone: String(row[idxPhone] || "").trim(),
      zone: String(row[idxZone] || "其他地區").trim(),
      address: String(row[idxAddress] || "").trim(),
    });
  }
  return list;
}

/* =========================================================
   Feedback Submission (公告試算表 -> 問題回報)
   ========================================================= */
function handleFeedback(body) {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(CONFIG.FEEDBACK_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.FEEDBACK_SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["時間", "類型", "相關店家/主旨", "內容說明", "姓名/暱稱", "會員編號"]);
    sheet.getRange(1, 1, 1, 6).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }

  sheet.appendRow([
    nowTaipei(),
    String(body.type || "其他建議").trim(),
    String(body.target || "").trim(),
    String(body.message || "").trim(),
    String(body.nickname || "匿名酒友").trim(),
    String(body.memberNo || "").trim(),
  ]);

  return jsonResponse({ success: true });
}

/* =========================================================
   Admin: Monthly Recommendations CRUD (公告試算表 -> 本月推薦)
   欄位：圖片網址 | 酒款名稱 | 風味描述 | 推薦人 | 廠商優惠價 | 販售資訊 | 更新時間
   ========================================================= */
function getOrInitRecSheet() {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(CONFIG.RECOMMENDATIONS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.RECOMMENDATIONS_SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["圖片網址", "酒款名稱", "風味描述", "推薦人", "廠商優惠價", "販售資訊", "更新時間"]);
    sheet.getRange(1, 1, 1, 7).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function handleAddRec(rec) {
  const sheet = getOrInitRecSheet();
  const imgUrl = saveImageIfDataUrl(
    rec.imageUrl || "",
    CONFIG.REC_DRIVE_FOLDER_NAME,
    "tsa_sake_rec"
  );
  sheet.appendRow([
    imgUrl,
    String(rec.name || "").trim(),
    String(rec.flavor || "").trim(),
    String(rec.recommender || "").trim(),
    String(rec.promoPrice || "").trim(),
    String(rec.salesInfo || "").trim(),
    nowTaipei(),
  ]);
  return jsonResponse({ success: true, imageUrl: imgUrl });
}

function handleUpdateRec(rec) {
  const sheet = getOrInitRecSheet();
  const rowIdx = Number(rec.rowIndex);
  if (!rowIdx || rowIdx < 2 || rowIdx > sheet.getLastRow()) {
    return jsonResponse({ success: false, message: "找不到指定的推薦項目，請重新整理後再試" });
  }
  const imgUrl = saveImageIfDataUrl(
    rec.imageUrl || "",
    CONFIG.REC_DRIVE_FOLDER_NAME,
    "tsa_sake_rec"
  );
  sheet.getRange(rowIdx, 1, 1, 7).setValues([[
    imgUrl,
    String(rec.name || "").trim(),
    String(rec.flavor || "").trim(),
    String(rec.recommender || "").trim(),
    String(rec.promoPrice || "").trim(),
    String(rec.salesInfo || "").trim(),
    nowTaipei(),
  ]]);
  return jsonResponse({ success: true, imageUrl: imgUrl });
}

function handleDeleteRec(rec) {
  const sheet = getOrInitRecSheet();
  const rowIdx = Number(rec.rowIndex);
  if (!rowIdx || rowIdx < 2 || rowIdx > sheet.getLastRow()) {
    return jsonResponse({ success: false, message: "找不到指定的推薦項目" });
  }
  sheet.deleteRow(rowIdx);
  return jsonResponse({ success: true });
}

/* =========================================================
   Member Tasting Notes (公告試算表 -> 品酒筆記)
   欄位：圖片網址 | 酒款名稱 | 風味描述 | 推薦人 | 會員編號 | 更新時間
   ========================================================= */
function getOrInitNotesSheet() {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(CONFIG.TASTING_NOTES_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.TASTING_NOTES_SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["圖片網址", "酒款名稱", "風味描述", "推薦人", "會員編號", "更新時間"]);
    sheet.getRange(1, 1, 1, 6).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function handleAddTastingNote(body) {
  const m = (body && body.member) || {};
  const note = (body && body.note) || {};

  // Verify active association member before allowing upload
  const member = findActiveMember(m.name || "", m.phoneTail || "", m.memberNo || "");
  if (!member) {
    return jsonResponse({ success: false, message: "會員身分驗證失敗，請重新登入電子會員卡" });
  }
  if (member.suspended) {
    return jsonResponse({ success: false, message: "此會員目前為停權狀態，無法發布品酒筆記" });
  }

  const name = String(note.name || "").trim();
  const flavor = String(note.flavor || "").trim();
  const recommender = String(note.recommender || member.name).trim();
  if (!name || !flavor) {
    return jsonResponse({ success: false, message: "請填寫酒款名稱與風味描述" });
  }

  const sheet = getOrInitNotesSheet();
  const imgUrl = saveImageIfDataUrl(
    note.imageUrl || "",
    CONFIG.NOTES_DRIVE_FOLDER_NAME,
    "tsa_note"
  );

  sheet.appendRow([
    imgUrl,
    name,
    flavor,
    recommender,
    member.memberNo,
    nowTaipei(),
  ]);
  return jsonResponse({ success: true, imageUrl: imgUrl });
}

function handleUpdateNote(note) {
  const sheet = getOrInitNotesSheet();
  const rowIdx = Number(note.rowIndex);
  if (!rowIdx || rowIdx < 2 || rowIdx > sheet.getLastRow()) {
    return jsonResponse({ success: false, message: "找不到指定的品酒筆記列" });
  }
  const existingRow = sheet.getRange(rowIdx, 1, 1, 6).getDisplayValues()[0];
  sheet.getRange(rowIdx, 1, 1, 6).setValues([[
    existingRow[0],
    String(note.name || existingRow[1]).trim(),
    String(note.flavor || existingRow[2]).trim(),
    String(note.recommender || existingRow[3]).trim(),
    existingRow[4],
    nowTaipei(),
  ]]);
  return jsonResponse({ success: true });
}

function handleDeleteNote(note) {
  const sheet = getOrInitNotesSheet();
  const rowIdx = Number(note.rowIndex);
  if (!rowIdx || rowIdx < 2 || rowIdx > sheet.getLastRow()) {
    return jsonResponse({ success: false, message: "找不到指定的品酒筆記列" });
  }
  sheet.deleteRow(rowIdx);
  return jsonResponse({ success: true });
}

/* =========================================================
   Admin: Cover Image Upload & Settings (系統設定)
   ========================================================= */
function handleUpdateCover(body) {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  const coverData = String((body && body.coverData) || "").trim();

  if (!coverData) {
    writeSetting(ss, "cardCoverUrl", "");
    return jsonResponse({ success: true, cardCoverUrl: "" });
  }

  const finalUrl = saveImageIfDataUrl(
    coverData,
    CONFIG.COVER_DRIVE_FOLDER_NAME,
    "tsa_card_cover"
  );
  writeSetting(ss, "cardCoverUrl", finalUrl);
  return jsonResponse({ success: true, cardCoverUrl: finalUrl });
}

function readSetting(ss, key) {
  const sheet = ss.getSheetByName(CONFIG.SETTINGS_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return "";
  const values = sheet.getDataRange().getDisplayValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === key) {
      return String(values[i][1] || "").trim();
    }
  }
  return "";
}

function writeSetting(ss, key, value) {
  let sheet = ss.getSheetByName(CONFIG.SETTINGS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SETTINGS_SHEET_NAME);
    sheet.appendRow(["設定鍵", "設定值", "更新時間"]);
  }
  const values = sheet.getDataRange().getDisplayValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === key) {
      sheet.getRange(i + 1, 2, 1, 2).setValues([[value, nowTaipei()]]);
      return;
    }
  }
  sheet.appendRow([key, value, nowTaipei()]);
}

/* =========================================================
   Admin: Partner Shops CRUD (會員名冊試算表 -> 特約商店)
   ========================================================= */
function handleAddShop(shop) {
  const ss = SpreadsheetApp.openById(CONFIG.MEMBERS_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.SHOPS_SHEET_NAME);
  if (!sheet) return jsonResponse({ success: false, message: "找不到「特約商店」工作表" });

  sheet.appendRow([
    String(shop.name || "").trim(),
    String(shop.benefit || "").trim(),
    String(shop.phone || "").trim(),
    String(shop.zone || "").trim(),
    String(shop.address || "").trim(),
  ]);
  return jsonResponse({ success: true });
}

function handleUpdateShop(shop) {
  const ss = SpreadsheetApp.openById(CONFIG.MEMBERS_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.SHOPS_SHEET_NAME);
  if (!sheet) return jsonResponse({ success: false, message: "找不到「特約商店」工作表" });

  const rowIdx = Number(shop.rowIndex);
  if (!rowIdx || rowIdx < 2 || rowIdx > sheet.getLastRow()) {
    return jsonResponse({ success: false, message: "找不到指定的特約商店列" });
  }
  sheet.getRange(rowIdx, 1, 1, 5).setValues([[
    String(shop.name || "").trim(),
    String(shop.benefit || "").trim(),
    String(shop.phone || "").trim(),
    String(shop.zone || "").trim(),
    String(shop.address || "").trim(),
  ]]);
  return jsonResponse({ success: true });
}

function handleDeleteShop(shop) {
  const ss = SpreadsheetApp.openById(CONFIG.MEMBERS_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.SHOPS_SHEET_NAME);
  if (!sheet) return jsonResponse({ success: false, message: "找不到「特約商店」工作表" });

  const rowIdx = Number(shop.rowIndex);
  if (!rowIdx || rowIdx < 2 || rowIdx > sheet.getLastRow()) {
    return jsonResponse({ success: false, message: "找不到指定的特約商店列" });
  }
  sheet.deleteRow(rowIdx);
  return jsonResponse({ success: true });
}

/* =========================================================
   Admin: Announcements CRUD (公告試算表 -> 最新公告)
   ========================================================= */
function handleAddNews(news) {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.NEWS_SHEET_NAME);
  if (!sheet) return jsonResponse({ success: false, message: "找不到「最新公告」工作表" });

  sheet.appendRow([
    String(news.date || "").trim(),
    String(news.title || "").trim(),
    String(news.content || "").trim(),
  ]);
  return jsonResponse({ success: true });
}

function handleUpdateNews(news) {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.NEWS_SHEET_NAME);
  if (!sheet) return jsonResponse({ success: false, message: "找不到「最新公告」工作表" });

  const rowIdx = Number(news.rowIndex);
  if (!rowIdx || rowIdx < 2 || rowIdx > sheet.getLastRow()) {
    return jsonResponse({ success: false, message: "找不到指定的公告列" });
  }
  sheet.getRange(rowIdx, 1, 1, 3).setValues([[
    String(news.date || "").trim(),
    String(news.title || "").trim(),
    String(news.content || "").trim(),
  ]]);
  return jsonResponse({ success: true });
}

function handleDeleteNews(news) {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.NEWS_SHEET_NAME);
  if (!sheet) return jsonResponse({ success: false, message: "找不到「最新公告」工作表" });

  const rowIdx = Number(news.rowIndex);
  if (!rowIdx || rowIdx < 2 || rowIdx > sheet.getLastRow()) {
    return jsonResponse({ success: false, message: "找不到指定的公告列" });
  }
  sheet.deleteRow(rowIdx);
  return jsonResponse({ success: true });
}

function findCol(headers, keywords, fallbackIdx) {
  for (let k = 0; k < keywords.length; k++) {
    const kw = keywords[k].toLowerCase();
    for (let i = 0; i < headers.length; i++) {
      if (headers[i].toLowerCase().includes(kw)) return i;
    }
  }
  return fallbackIdx;
}

/**
 * 一次性初始化工具：在 Apps Script 上方函式下拉選單選「setupSheetHeaders」按「執行」，
 * 就會自動在「本月推薦」「品酒筆記」「問題回報」寫好第一列欄位名稱、加粗底色並凍結第一列！
 */
function setupSheetHeaders() {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  const targets = [
    {
      name: CONFIG.RECOMMENDATIONS_SHEET_NAME,
      headers: ["圖片網址", "酒款名稱", "風味描述", "推薦人", "廠商優惠價", "販售資訊", "更新時間"],
    },
    {
      name: CONFIG.TASTING_NOTES_SHEET_NAME,
      headers: ["圖片網址", "酒款名稱", "風味描述", "推薦人", "會員編號", "更新時間"],
    },
    {
      name: CONFIG.FEEDBACK_SHEET_NAME,
      headers: ["時間", "類型", "相關店家/主旨", "內容說明", "姓名/暱稱", "會員編號"],
    },
  ];

  targets.forEach(function (t) {
    let sheet = ss.getSheetByName(t.name);
    if (!sheet) sheet = ss.insertSheet(t.name);
    const range = sheet.getRange(1, 1, 1, t.headers.length);
    range.setValues([t.headers]);
    range.setFontWeight("bold");
    range.setBackground("#1f2430");
    range.setFontColor("#dfcfb8");
    sheet.setFrozenRows(1);
  });
}
