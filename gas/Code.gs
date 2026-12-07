/**
 * 台灣清酒協會 電子會員卡｜Google Apps Script 後端 API（雙試算表完整串接版）
 *
 * 已預先綁定你的兩份協會試算表與實際工作表欄位：
 * 1. 公告試算表 (1IyzY2G5clvdfVh81eU9TkyZ0C0rif3WtIbNHNXxTvrk)
 *    - 「最新公告」：時間 | 公告標題 | 公告內容
 *    - 「問題回報」：時間 | 類型 | 相關店家/主旨 | 內容說明 | 姓名/暱稱 | 會員編號
 *    - 「系統設定」（自動建立）：儲存會員卡最新封面網址
 *
 * 2. 會員名冊試算表 (1yQ5ymnFYzlg85tFK-aTEY6wMoFrnGVA5EUCyffiMMJE)
 *    - 「會員資料」：會員編號 | 姓名 | 等級 | 到期日 | 狀態 | 信箱 | 電話
 *    - 「特約商店」：店家名稱 | 優惠內容 | 電話 | 地區 | 地址
 *
 * 部署方式：
 * 1. 在 Google Apps Script 貼上本程式碼（建議放在公告試算表或會員名冊試算表的 Apps Script 皆可）。
 * 2. 點右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」→ 執行身分「我」→ 存取權限「所有人」→ 部署。
 * 3. 初次授權請允許存取 Google 試算表與 Google 雲端硬碟（供後台直接上傳會員卡封面圖檔）。
 * 4. 複製產生的 https://script.google.com/macros/s/.../exec 網址貼到前端 config.js 的 GAS_API_URL！
 */

const CONFIG = {
  // 公告／問題回報／系統設定 試算表 ID
  NEWS_SPREADSHEET_ID: "1IyzY2G5clvdfVh81eU9TkyZ0C0rif3WtIbNHNXxTvrk",
  NEWS_SHEET_NAME: "最新公告",
  FEEDBACK_SHEET_NAME: "問題回報",
  SETTINGS_SHEET_NAME: "系統設定",

  // 會員名冊／特約商店 試算表 ID
  MEMBERS_SPREADSHEET_ID: "1yQ5ymnFYzlg85tFK-aTEY6wMoFrnGVA5EUCyffiMMJE",
  MEMBERS_SHEET_NAME: "會員資料",
  SHOPS_SHEET_NAME: "特約商店",

  // 後台管理員帳號密碼（與前端「協會資訊 → 管理介面登入」對應）
  ADMIN_USERNAME: "admin",
  ADMIN_PASSWORD: "1960",

  // 上傳會員卡封面時使用的 Google Drive 資料夾名稱
  COVER_DRIVE_FOLDER_NAME: "台灣清酒協會_會員卡封面",

  // 預設會員卡 QR Code 網址
  DEFAULT_QR_URL:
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
 * - ?action=public                          -> 取得最新公告、特約商店、最新名片封面
 * - ?action=login&name=蘇富聖&phoneTail=2171 -> 驗證會員名冊並回傳電子會員卡資料
 */
function doGet(e) {
  const params = (e && e.parameter) || {};
  const action = String(params.action || "public").trim().toLowerCase();

  try {
    if (action === "login") {
      return handleMemberLogin(params.name || "", params.phoneTail || "");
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
 * - action="feedback"          -> 直接寫入公告試算表的「問題回報」分頁
 * - action="admin_verify"      -> 驗證管理員帳密
 * - action="admin_update_cover"-> 上傳更新名片封面（圖檔存雲端硬碟並記錄網址到「系統設定」）
 * - action="admin_add_shop"    -> 新增特約商店到會員名冊試算表的「特約商店」分頁
 * - action="admin_update_shop" -> 更新現有特約商店
 * - action="admin_delete_shop" -> 刪除特約商店
 * - action="admin_add_news"    -> 新增公告到公告試算表的「最新公告」分頁
 * - action="admin_update_news" -> 修改現有公告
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

    if (action === "admin_verify") {
      if (!verifyAdmin(body)) {
        return jsonResponse({ success: false, message: "管理帳號或密碼錯誤" });
      }
      return jsonResponse({ success: true });
    }

    // All other admin actions require valid admin credentials
    if (!verifyAdmin(body)) {
      return jsonResponse({ success: false, message: "管理權限驗證失敗，請重新登入" });
    }

    if (action === "admin_update_cover") return handleUpdateCover(body);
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
   Member Verification (會員名冊試算表 -> 會員資料)
   欄位：會員編號 | 姓名 | 等級 | 到期日 | 狀態 | 信箱 | 電話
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

  const ss = SpreadsheetApp.openById(CONFIG.MEMBERS_SPREADSHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.MEMBERS_SHEET_NAME);
  if (!sheet) {
    return jsonResponse({
      success: false,
      message: "找不到工作表：" + CONFIG.MEMBERS_SHEET_NAME,
    });
  }

  const values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) {
    return jsonResponse({ success: false, message: "會員名冊目前沒有資料" });
  }

  const headers = values[0].map((h) => String(h).trim());
  const idxNo = findCol(headers, ["會員編號", "編號"], 0);
  const idxName = findCol(headers, ["姓名", "會員姓名"], 1);
  const idxLevel = findCol(headers, ["等級", "會員等級"], 2);
  const idxExpiry = findCol(headers, ["到期日", "有效日期", "效期"], 3);
  const idxStatus = findCol(headers, ["狀態", "會籍狀態"], 4);
  const idxPhone = findCol(headers, ["電話", "手機", "聯絡電話"], 6);

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const rowName = String(row[idxName] || "").trim();
    const rowPhoneDigits = String(row[idxPhone] || "").replace(/\D/g, "");
    const rowTail = rowPhoneDigits.slice(-4);

    if (rowName === cleanName && rowTail === cleanTail) {
      const status = String(row[idxStatus] || "").trim();
      if (status && status.indexOf("停權") !== -1) {
        return jsonResponse({
          success: false,
          message: "此會員資格目前為「停權」狀態，請聯繫台灣清酒協會辦理續會",
        });
      }

      return jsonResponse({
        success: true,
        member: {
          memberNo: String(row[idxNo] || "").trim(),
          name: rowName,
          level: String(row[idxLevel] || "一般會員").trim(),
          expiry: String(row[idxExpiry] || "").trim(),
          status: status || "有效",
          qrUrl: CONFIG.DEFAULT_QR_URL,
        },
      });
    }
  }

  return jsonResponse({
    success: false,
    message: "查無此會員資料，請確認姓名與註冊電話末四碼是否正確",
  });
}

/* =========================================================
   Public Data Fetch (最新公告 + 特約商店 + 系統設定封面)
   ========================================================= */
function handlePublicData() {
  const newsSs = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  const membersSs = SpreadsheetApp.openById(CONFIG.MEMBERS_SPREADSHEET_ID);

  const announcements = readNews(newsSs);
  const shops = readShops(membersSs);
  const cardCoverUrl = readSetting(newsSs, "cardCoverUrl");
  const updatedAt = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm");

  return jsonResponse({
    success: true,
    updatedAt,
    cardCoverUrl,
    announcements,
    shops,
  });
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
      rowIndex: i + 1, // 1-based sheet row
      date: String(row[idxDate] || "").trim(),
      title,
      category: "協會公告",
      content: String(row[idxContent] || "").trim(),
    });
  }
  // Newest announcements (bottom rows in sheet) displayed first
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
   Feedback Submission (寫入公告試算表 -> 問題回報)
   ========================================================= */
function handleFeedback(body) {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  let sheet = ss.getSheetByName(CONFIG.FEEDBACK_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.FEEDBACK_SHEET_NAME);
  }

  // If the feedback tab is currently blank, automatically write clean column headers
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["時間", "類型", "相關店家/主旨", "內容說明", "姓名/暱稱", "會員編號"]);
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
   Admin: Cover Image Upload & Settings (系統設定)
   ========================================================= */
function handleUpdateCover(body) {
  const ss = SpreadsheetApp.openById(CONFIG.NEWS_SPREADSHEET_ID);
  const coverData = String((body && body.coverData) || "").trim();

  if (!coverData) {
    writeSetting(ss, "cardCoverUrl", "");
    return jsonResponse({ success: true, cardCoverUrl: "" });
  }

  let finalUrl = coverData;
  // If admin uploaded a local image file (base64 data URL), store it cleanly in Google Drive
  if (coverData.indexOf("data:image/") === 0) {
    const parts = coverData.split(",");
    const mimeMatch = parts[0].match(/data:(image\/[a-zA-Z0-9.+-]+);base64/);
    const mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
    const ext = mimeType.indexOf("webp") !== -1 ? "webp" : mimeType.indexOf("png") !== -1 ? "png" : "jpg";
    const bytes = Utilities.base64Decode(parts[1]);
    const fileName = "tsa_card_cover_" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd_HHmmss") + "." + ext;
    const blob = Utilities.newBlob(bytes, mimeType, fileName);

    const folder = getOrCreateFolder(CONFIG.COVER_DRIVE_FOLDER_NAME);
    const file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    finalUrl = "https://lh3.googleusercontent.com/d/" + file.getId();
  }

  writeSetting(ss, "cardCoverUrl", finalUrl);
  return jsonResponse({ success: true, cardCoverUrl: finalUrl });
}

function getOrCreateFolder(folderName) {
  const it = DriveApp.getFoldersByName(folderName);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(folderName);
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
   欄位：店家名稱 | 優惠內容 | 電話 | 地區 | 地址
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
    return jsonResponse({ success: false, message: "找不到指定的特約商店列，請先按「立即更新」再試" });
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
   欄位：時間 | 公告標題 | 公告內容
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
    return jsonResponse({ success: false, message: "找不到指定的公告列，請先按「立即更新」再試" });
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
