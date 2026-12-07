# 台灣清酒協會｜網頁版電子會員卡 PWA 部署與串接指南

這份專案已將原本的 Google Apps Script 窄版電子會員卡，升級為跟 **「靠餐優」** 一樣架構的 **響應式網頁版 ＋ 手機可安裝 PWA**，並精準對齊你提供的兩份協會 Google 試算表與內建後台管理介面。

---

## 新版功能重點

- **統一黑金尊榮網頁版（桌機＋手機 RWD）**：
  - 桌機寬螢幕採「左側電子會員卡＋右側會員摘要／最新公告／特約商戶」雙欄排版；手機版自動單欄置中、無橫向破版。
  - 保留原版台灣清酒協會會員卡視覺，新增 **「放大 QR Code」**、**「複製編號」**、**「存成圖片 PNG」**，以及首次登入後本機記住會員卡（離線秒開）。
- **PWA 手機安裝＋離線快取**：可一鍵加到手機桌面全螢幕開啟。
- **跨區搜尋、收藏清單與一鍵撥號／開地圖**：點選特約商店電話或地址會一鍵複製並跳出底部 Toast 快捷按鈕。
- **頁尾與互動視窗**：
  - `Designed by TaiwanSakeAssociation 2026`
  - `🍶 請我喝杯酒`（請富聖喝杯酒）
  - `💬 回報問題／推薦特約`（直接寫入公告試算表的 **`問題回報`** 分頁）
- **「協會資訊」內建管理介面**：
  - 預設管理帳號：`admin`、密碼：`1960`
  - 支援 **上傳更新名片封面**、**新增／編輯／刪除特約商店與優惠**、**新增／更新／刪除協會公告**。

---

## 步驟一：部署 Google Apps Script API（串接你的兩份試算表）

`gas/Code.gs` 已經寫好你的兩份試算表 ID 與實際工作表名稱：
- 公告試算表（`1IyzY2G5clvdfVh81eU9TkyZ0C0rif3WtIbNHNXxTvrk`）：`最新公告`、`問題回報`、`系統設定`（自動建立）
- 會員名冊試算表（`1yQ5ymnFYzlg85tFK-aTEY6wMoFrnGVA5EUCyffiMMJE`）：`會員資料`、`特約商店`

操作步驟：
1. 打開任一份上述 Google 試算表 → 上方選單 **擴充功能 → Apps Script**。
2. 將本專案 `gas/Code.gs` 完整內容貼進去並存檔。
3. 點右上角 **部署 → 新增部署作業**：
   - 類型選 **網頁應用程式**
   - 執行身分選 **我**
   - 誰可以存取選 **所有人**
   - 按 **部署**，初次請完成 Google 試算表與雲端硬碟授權（供後台直接上傳會員卡封面圖）。
4. 複製產生的 `https://script.google.com/macros/s/.../exec` 網址，貼到專案內的 `config.js` → `GAS_API_URL`。

---

## 步驟二：上傳到 `snowsu611/saketainan` 並開啟 GitHub Pages

```powershell
cd C:\Users\user\.gemini\antigravity\scratch\saketainan
git init -b main
git add .
git commit -m "feat: Taiwan Sake Association web PWA with admin portal and sheet sync"
git remote add origin https://github.com/snowsu611/saketainan.git
git push -u origin main
```

接著打開 `https://github.com/snowsu611/saketainan` → **Settings → Pages** → **Source** 選擇 **GitHub Actions**，等跑完綠勾勾就能使用正式網址：
`https://snowsu611.github.io/saketainan/`
