/**
 * 台灣清酒協會 電子會員卡 - 系統設定檔
 *
 * 已內建兩份協會 Google 試算表 ID 對應說明：
 * - 公告／問題回報試算表：1IyzY2G5clvdfVh81eU9TkyZ0C0rif3WtIbNHNXxTvrk
 * - 會員名冊／特約商店試算表：1yQ5ymnFYzlg85tFK-aTEY6wMoFrnGVA5EUCyffiMMJE
 *
 * 將 gas/Code.gs 部署為網頁應用程式（存取權限選「所有人」）後，
 * 把產生的 https://script.google.com/macros/s/.../exec 網址貼到下方 GAS_API_URL，
 * 即可即時同步全體會員登入驗證、公告更新、特約商店管理、封面更換與「問題回報」寫入！
 */
window.SAKE_CONFIG = {
  // Google Apps Script Web App API 網址（由 gas/Code.gs 部署產生）
  GAS_API_URL: "https://script.google.com/macros/s/AKfycbxPe9QYCVKlFdckiHu2sbUbZAkNFQlF3nFgFP55YKbzdssLUd7kSEIf49h2eyIvBZWY/exec",

  // 預設會員卡 QR Code 網址
  DEFAULT_QR_URL:
    "https://docs.google.com/forms/d/e/1FAIpQLSdHoGU6FoujNDonQ4_nOBZlY8DRsyCZm8pAkA_MzZnGzHS9fg/viewform",

  // 協會官方常用連結
  ASSOCIATION_LINKS: {
    facebook: "https://www.facebook.com/TaiwanSakeAssociation.TSA",
    apply: "https://bit.ly/sakeapply",
    checkinForm:
      "https://docs.google.com/forms/d/e/1FAIpQLSdHoGU6FoujNDonQ4_nOBZlY8DRsyCZm8pAkA_MzZnGzHS9fg/viewform"
  },

  // 預設管理員登入設定（正式串接 GAS 後，後端 Code.gs 也會同步驗證）
  ADMIN_DEFAULT: {
    username: "admin",
    password: "1960"
  }
};
