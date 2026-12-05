# 長者健康助手（HealthBot）網頁前端

PolyU SPEED Group 2 專案網頁。提供長者友善的登入介面與大字聊天室，並透過 Botpress Webchat 連接到已發佈的 HealthBot。

**成員：** CTY（Chan Tsz Yan）、HTC（Hu Tsz Chung）、KKH（KU Ka Ho）、SHK（Sung Hok Kan）

**線上網站：** https://ai-chatbot-bd1a8.web.app

---

## 功能

- 登入／註冊畫面（帳密會傳給 Botpress 自動登入）
- 大字聊天介面（字級可調）
- 主選單快捷按鈕（健康資訊、測驗、懷舊歌曲與照片、我的賬號）
- 「開新對話」：重開 Botpress 對話並自動重新登入
- 語音輸入（「講嘢」）
- 免責聲明：內容只供參考，不能代替醫生

---

## 技術

| 項目 | 說明 |
|------|------|
| 前端 | React 18 + Vite |
| 聊天 | `@botpress/webchat` |
| 託管 | Firebase Hosting（專案 `ai-chatbot-bd1a8`） |

Botpress Webchat `CLIENT_ID` 寫在 `src/App.jsx`。網站連的是**已 Publish** 的 bot，不是本機 `.bpz` 檔名。

---

## 本機執行

需要 Node.js 18 或以上。

```bash
npm install
npm run dev
```

瀏覽器開啟終端機顯示的本機網址（通常是 `http://localhost:5173`）。

建置正式檔：

```bash
npm run build
npm run preview
```

產出在 `dist/`。

---

## 部署到 Firebase

```bash
npm run build
npx firebase deploy --only hosting
```

需已登入 Firebase，且專案對應 `.firebaserc` 裡的 `ai-chatbot-bd1a8`。

---

## 資料夾結構

```
├── index.html
├── package.json
├── vite.config.js
├── firebase.json
├── .firebaserc
└── src
    ├── main.jsx      # 進入點
    ├── App.jsx       # 登入頁 + 聊天室邏輯
    └── styles.css    # 長者友善樣式
```

---

## 注意

- `node_modules/`、`dist/`、`.firebase/` 不納入版本庫，請自行 `npm install`。
- 更換 Botpress bot 或 Webchat 設定後，請同步更新 `src/App.jsx` 的 `CLIENT_ID`，重新建置並部署。
- 聊天內容與帳號資料由 Botpress 雲端處理；本前端只負責介面與連線。
