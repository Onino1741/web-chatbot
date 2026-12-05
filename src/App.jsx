import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWebchat } from "@botpress/webchat";

const CLIENT_ID = "4a9f91a1-fe8b-4829-8e80-c61c2ddd5285";
const TIMEOUT_MS = 20000; // 第一次逾時：自動換新對話重試一次
const CRED_KEY = "hb-cred";
const NUDGE_TEXT = "請再提供另一則不同的健康資訊。";
const ANSWER_NUDGE = "請依我上一則問題分段回答。";
const INTRO_TEXT = "歡迎！這個聊天機器人是由以下學生開發的：PolyU SPEED: CTY, HTC, KKH, SHK";
const WEBCHAT_KEY = "healthbot-webchat-3";
const ACTIVE_KEY = "hb3-active-session";
const LAST_USER_KEY = "hb3-last-user";

function historyKey(username) {
  return "hb3-history-from:" + String(username || "").trim().toLowerCase();
}

function tsKey(username) {
  return "hb3-ts:" + String(username || "").trim().toLowerCase();
}

function convKey(username) {
  return "hb3-conv:" + String(username || "").trim().toLowerCase();
}

function loadActive() {
  try {
    return JSON.parse(localStorage.getItem(ACTIVE_KEY) || "null");
  } catch {
    return null;
  }
}

function saveActive(data) {
  localStorage.setItem(ACTIVE_KEY, JSON.stringify(data));
}

function clearActive() {
  localStorage.removeItem(ACTIVE_KEY);
}

/* 只放在這個分頁的 sessionStorage，關掉分頁就消失；用來「開新對話」時自動重新登入 */
function saveCred(u, p) {
  try {
    sessionStorage.setItem(CRED_KEY, JSON.stringify({ u, p }));
  } catch {}
}
function loadCred() {
  try {
    return JSON.parse(sessionStorage.getItem(CRED_KEY) || "null");
  } catch {
    return null;
  }
}
function clearCred() {
  try {
    sessionStorage.removeItem(CRED_KEY);
  } catch {}
}

/* ---------- 小工具 ---------- */

function textOf(m) {
  const b = m.block || {};
  if (b.type === "bloc") {
    return (b.items || []).map((i) => i.text || "").join("\n");
  }
  if (b.type === "card") return [b.title, b.subtitle].filter(Boolean).join("\n");
  return b.text || "";
}

function optionsOf(m) {
  const b = m.block || {};
  if (b.type === "choice" || b.type === "dropdown") return b.options || [];
  return [];
}

function isMenuChoice(m) {
  const opts = optionsOf(m);
  const labels = opts.map((o) => o.label + o.value).join("|");
  return /登入/.test(labels) && /注冊|註冊/.test(labels);
}

function isServiceMenu(m) {
  const labels = optionsOf(m)
    .map((o) => o.label + o.value)
    .join("|");
  return /健康資訊/.test(labels) && /登出|我的賬號/.test(labels);
}

function cleanText(t) {
  return String(t || "")
    .replace(/\\n/g, "\n")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/`/g, "")
    .replace(/昵稱/g, "暱稱");
}

let speakToken = 0;
let speakKeep = 0;
let speakIdle = () => {};

function speechSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

function spokenWords(text) {
  return cleanText(text)
    .replace(/\*\*/g, "")
    .replace(/[*_#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function bestVoice() {
  const list = window.speechSynthesis.getVoices() || [];
  const score = (v) => {
    const lang = String(v.lang || "").toLowerCase();
    const name = String(v.name || "").toLowerCase();
    if (lang.startsWith("zh-hk") || lang.includes("yue")) return 0;
    if (name.includes("hong kong") || name.includes("cantonese") || name.includes("廣東")) return 1;
    if (lang.startsWith("zh-tw") || lang.startsWith("zh-hant")) return 2;
    if (lang.startsWith("zh")) return 3;
    return 9;
  };
  return list.filter((v) => score(v) < 9).sort((a, b) => score(a) - score(b))[0] || null;
}

function stopAloud() {
  speakToken += 1;
  if (speakKeep) {
    clearInterval(speakKeep);
    speakKeep = 0;
  }
  if (speechSupported()) window.speechSynthesis.cancel();
  speakIdle();
}

function speakPieces(words) {
  const parts = [];
  let buf = "";
  for (let i = 0; i < words.length; i++) {
    buf += words.charAt(i);
    const mark = "。！？；，".indexOf(words.charAt(i)) >= 0;
    if ((mark && buf.length >= 24) || buf.length >= 60) {
      parts.push(buf);
      buf = "";
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts.length ? parts : [words];
}

function sayAloud(text, onDone, onError) {
  const words = spokenWords(text);
  if (!words || !speechSupported()) {
    if (onDone) onDone();
    return false;
  }
  const synth = window.speechSynthesis;
  const busy = !!(synth.speaking || synth.pending);
  if (speakKeep) {
    clearInterval(speakKeep);
    speakKeep = 0;
  }
  speakToken += 1;
  if (busy) synth.cancel();
  const token = speakToken;
  const voice = bestVoice();
  const parts = speakPieces(words);
  let left = parts.length;
  let failed = false;

  const done = () => {
    if (token !== speakToken) return;
    if (speakKeep) {
      clearInterval(speakKeep);
      speakKeep = 0;
    }
    if (failed) {
      if (onError) onError();
    } else if (onDone) onDone();
  };
  const finishOne = () => {
    if (token !== speakToken) return;
    left -= 1;
    if (left <= 0) done();
  };

  const queue = () => {
    if (token !== speakToken) return;
    try {
      synth.resume();
    } catch (_) {}
    parts.forEach((part) => {
      const u = new SpeechSynthesisUtterance(part);
      u.lang = voice ? voice.lang : "zh-HK";
      if (voice) u.voice = voice;
      u.rate = 0.95;
      u.onend = finishOne;
      u.onerror = (ev) => {
        if (token !== speakToken) return;
        const err = ev && ev.error;
        if (err === "interrupted" || err === "canceled" || err === "cancelled") {
          finishOne();
          return;
        }
        failed = true;
        finishOne();
      };
      synth.speak(u);
    });
    try {
      synth.resume();
    } catch (_) {}
    speakKeep = window.setInterval(() => {
      if (token !== speakToken || !synth.speaking) {
        clearInterval(speakKeep);
        speakKeep = 0;
        return;
      }
      try {
        synth.resume();
      } catch (_) {}
    }, 5000);
  };

  // 手機上 cancel() 後立刻 speak() 會被一起取消，所以只有正在播時才延後。
  if (busy) window.setTimeout(queue, 80);
  else queue();
  return true;
}

function loginLine(mode, statusText) {
  const title =
    mode === "register"
      ? "建立新賬號。請輸入賬號、密碼，和找回密碼的答案，然後按註冊並登入。"
      : mode === "forgot"
      ? "忘記密碼。請輸入賬號、新密碼，和找回密碼的答案，然後按重設密碼並登入。"
      : "歡迎回來。請輸入賬號和密碼，然後按登入。如果忘記了密碼，可以按忘記密碼。";
  return statusText ? title + " " + statusText : title;
}

function speechForMessage(m) {
  const b = m.block || {};
  const bits = [];
  const t = spokenWords(textOf(m));
  if (t && b.type !== "card" && b.type !== "carousel") bits.push(t);
  const cards = b.type === "carousel" ? b.cards || [] : b.type === "card" ? [b] : [];
  cards.forEach((c) => {
    if (c.title) bits.push(spokenWords(c.title));
    if (c.subtitle) bits.push(spokenWords(c.subtitle));
  });
  const opts = optionsOf(m).map((o) => showLabel(o.label)).filter(Boolean);
  if (opts.length) bits.push("可以選擇：" + opts.join("，"));
  return bits.filter(Boolean).join("。");
}

function splitParagraphs(t) {
  const s = cleanText(t).replace(/\r\n/g, "\n").trim();
  const blocks = s.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  blocks.forEach((block) => {
    const sentences = block.split(/(?<=。)/).filter((x) => x.trim());
    if (block.length > 70 && sentences.length > 2) {
      let buf = "";
      let n = 0;
      sentences.forEach((sentence) => {
        buf += sentence;
        n += 1;
        if (n >= 2) {
          out.push(buf.trim());
          buf = "";
          n = 0;
        }
      });
      if (buf.trim()) out.push(buf.trim());
    } else {
      out.push(block);
    }
  });
  return out;
}

function richNodes(text) {
  const s = String(text || "");
  const re = /(\*\*[^*]+\*\*|\*[^*\n]+\*|https?:\/\/[^\s)）]+)/g;
  const parts = [];
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    if (m.index > last) parts.push(s.slice(last, m.index));
    const raw = m[0];
    if (/^https?:/.test(raw)) {
      parts.push(
        <a key={parts.length} className="textlink" href={raw} target="_blank" rel="noreferrer">
          打開官方網頁
        </a>
      );
      last = m.index + raw.length;
      continue;
    }
    const inner = raw.startsWith("**") ? raw.slice(2, -2) : raw.slice(1, -1);
    parts.push(
      <strong key={parts.length} className="emph">
        {inner}
      </strong>
    );
    last = m.index + raw.length;
  }
  if (last < s.length) parts.push(s.slice(last));
  return parts.length ? parts : s;
}

function Paragraphs({ text }) {
  const parts = splitParagraphs(text);
  if (!parts.length) return null;
  return parts.map((p, i) => {
    const lines = p.split("\n").map((x) => x.trim()).filter(Boolean);
    // 單行短標題（沒有粗體標記時）也加粗，方便一眼看到段落名
    if (lines.length === 1 && lines[0].length <= 18 && !/[。！？]/.test(lines[0]) && !/\*\*/.test(lines[0])) {
      return (
        <p key={i} className="heading">
          <strong className="emph">{lines[0]}</strong>
        </p>
      );
    }
    if (lines.length > 1 && lines[0].length <= 18 && !/[。！？]/.test(lines[0])) {
      return (
        <p key={i}>
          <strong className="emph">{richNodes(lines[0].replace(/^\*\*|\*\*$/g, "").replace(/^\*|\*$/g, ""))}</strong>
          {"\n"}
          {richNodes(lines.slice(1).join("\n"))}
        </p>
      );
    }
    return <p key={i}>{richNodes(p)}</p>;
  });
}

function showLabel(label) {
  return String(label || "").replace(/昵稱/g, "暱稱");
}

function emojiFor(label) {
  if (/我的賬號/.test(label)) return "👤";
  if (/登入/.test(label)) return "🔓";
  if (/注冊|註冊/.test(label)) return "📝";
  if (/健康資訊|健康資料|查健康/.test(label)) return "🩺";
  if (/小測驗|測驗/.test(label)) return "🧠";
  if (/歌曲|照片|懷舊/.test(label)) return "🎵";
  if (/昵稱|暱稱|名稱/.test(label)) return "✏️";
  if (/密碼/.test(label)) return "🔑";
  if (/登出/.test(label)) return "🚪";
  if (/提問|問題/.test(label)) return "💬";
  if (/主選單|返回/.test(label)) return "🏠";
  if (/繼續|下一/.test(label)) return "➡️";
  return "👉";
}

/* ---------- 主程式 ---------- */

export default function App() {
  const chat = useWebchat({
    clientId: CLIENT_ID,
    apiUrl: "https://webchat.botpress.cloud",
    storageLocation: "localStorage",
    storageKey: WEBCHAT_KEY,
  });
  const { client, clientState, user, isTyping, newConversation, conversationId } = chat;

  const messages = useMemo(
    () =>
      [...(chat.messages || [])].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      ),
    [chat.messages]
  );

  const [screen, setScreen] = useState("login"); // login | chat
  const [mode, setMode] = useState("login"); // login | register
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [recovery, setRecovery] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [status, setStatus] = useState({ kind: "idle", text: "" });
  const [chatFromId, setChatFromId] = useState(null);
  const [tick, setTick] = useState(0);
  const [displayName, setDisplayName] = useState("");
  const [hello, setHello] = useState(false);
  const [speakingKey, setSpeakingKey] = useState("");
  const [speakHint, setSpeakHint] = useState("");
  const [fontLevel, setFontLevel] = useState(() => {
    const raw = localStorage.getItem("hb-font");
    const v = raw === null ? NaN : Number(raw);
    return v >= 0 && v <= 2 ? v : 1;
  });

  const job = useRef(null);
  const busy = useRef(false);
  const timer = useRef(null);
  const resumeDone = useRef(false);
  const kicked = useRef(false);
  const convRef = useRef(null);
  const pendingPw = useRef(null);

  convRef.current = conversationId;
  const connected = clientState === "connected" && !!client;
  const isOut = useCallback((m) => !!user && m.authorId === user.userId, [user]);

  useEffect(() => {
    document.documentElement.dataset.font = String(fontLevel);
    localStorage.setItem("hb-font", String(fontLevel));
  }, [fontLevel]);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty("--kb", inset + "px");
    };
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    fit();
    return () => {
      vv.removeEventListener("resize", fit);
      vv.removeEventListener("scroll", fit);
    };
  }, []);

  /* 重新整理：同一人繼續同一個對話，直接回到聊天畫面 */
  useEffect(() => {
    if (!connected || resumeDone.current) return;
    resumeDone.current = true;
    const active = loadActive();
    if (!active || !active.username) return;
    if (active.conversationId && conversationId && active.conversationId !== conversationId) {
      newConversation(active.conversationId);
    }
    setUsername(active.username);
    setDisplayName(active.displayName || active.username);
    setChatFromId(active.chatFromId || null);
    setScreen("chat");
  }, [connected, conversationId]); // eslint-disable-line

  /* 若 Botpress 沒有自動打招呼，輕輕推一下（僅登入頁、而且不是正在登入） */
  useEffect(() => {
    if (!connected || kicked.current || screen !== "login" || job.current?.active) return;
    const t = setTimeout(() => {
      if (job.current?.active) return;
      const hasBot = messages.some((m) => !isOut(m));
      if (!hasBot && !kicked.current && screen === "login") {
        kicked.current = true;
        client.sendMessage({ type: "text", text: "hi" }).catch(() => {});
      }
    }, 4500);
    return () => clearTimeout(t);
  }, [connected, messages.length, screen]); // eslint-disable-line

  /* 登入中，若新對話 1.5 秒內沒有任何訊息（Botpress 沒自動打招呼），就代替使用者先打招呼 */
  useEffect(() => {
    const j = job.current;
    if (!j || !j.active || !connected) return;
    if (j.waitNew && (!conversationId || conversationId === j.prevConv)) return;
    const inConv = conversationId
      ? messages.filter((m) => !m.conversationId || m.conversationId === conversationId)
      : messages;
    if (inConv.length > 0) return;
    const t = setTimeout(() => {
      if (job.current === j && j.active && !j.greeted) {
        j.greeted = true;
        client.sendMessage({ type: "text", text: "hi" }).catch(() => {});
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [messages, connected, conversationId, tick]); // eslint-disable-line

  const stopJob = useCallback(() => {
    clearTimeout(timer.current);
    if (job.current) job.current.active = false;
  }, []);

  const fail = useCallback(
    (text) => {
      if (job.current && job.current.registered) {
        // 帳號其實已建立成功，只是自動登入沒完成：引導改按「登入」
        stopJob();
        setMode("login");
        setStatus({ kind: "info", text: "註冊成功！請按下面的「登入」進入。" });
        return;
      }
      stopJob();
      // 逾時多半是對話還停在主選單，下一輪改開乾淨對話再登入
      if (/連線太慢/.test(text)) {
        kicked.current = false;
        try {
          newConversation();
        } catch (_) {}
      }
      setStatus({ kind: "error", text });
    },
    [stopJob, newConversation]
  );

  const armTimer = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const j = job.current;
      if (!j || !j.active) return;
      // 第一次卡住：自動換一個乾淨的對話，從頭再登入一次（註冊階段不重試，避免重複建立）
      if (!j.retried && j.phase === "login") {
        j.retried = true;
        j.waitNew = true;
        j.prevConv = convRef.current || null;
        j.stage = "prompts";
        j.handled = new Set();
        j.greeted = false;
        kicked.current = false;
        setStatus({ kind: "working", text: "連線有點慢，正在重試…" });
        try {
          newConversation();
        } catch (_) {}
        armTimer();
        setTick((t) => t + 1);
        return;
      }
      fail("連線太慢，請再按一次。");
    }, TIMEOUT_MS);
  }, [fail, newConversation]);

  const say = useCallback(
    async (text) => {
      busy.current = true;
      try {
        await client.sendMessage({ type: "text", text });
      } catch (e) {
        fail("傳送失敗，請檢查網路後再試。");
      } finally {
        busy.current = false;
      }
      armTimer();
    },
    [client, fail, armTimer]
  );

  /* 自動登入控制器：依 Botpress 實際問的問題逐步回答 */
  useEffect(() => {
    const j = job.current;
    if (!j || !j.active || !connected || busy.current) return;
    if (j.waitNew) {
      if (!conversationId || conversationId === j.prevConv) return;
      j.waitNew = false;
      j.handled = new Set();
    }

    const scoped =
      conversationId && messages.some((m) => m.conversationId)
        ? messages.filter((m) => m.conversationId === conversationId)
        : messages;

    let lastUser = -1;
    scoped.forEach((m, i) => {
      if (isOut(m)) lastUser = i;
    });
    const after = scoped.slice(lastUser + 1).filter((m) => !isOut(m));
    const afterText = after.map(textOf).join("\n");

    if (j.phase === "forgot") {
      const ff = /忘記密碼失敗：([^\n]*)/.exec(afterText);
      if (ff) {
        fail("忘記密碼失敗：" + ff[1]);
        return;
      }
      if (/密碼已重設/.test(afterText)) {
        // 舊對話裡的用戶資料仍是重設前的密碼。接回去的話，更改密碼會拿舊密碼來核對。
        localStorage.removeItem(convKey(j.username));
        localStorage.removeItem(historyKey(j.username));
        localStorage.removeItem(tsKey(j.username));
        j.phase = "login";
        j.mode = "login";
        j.stage = "prompts";
        j.registered = true;
        setStatus({ kind: "working", text: "密碼已重設，正在登入…" });
      }
    }

    if (j.stage === "result") {
      if (j.phase === "register") {
        const rm = after.find((m) => !j.handled.has(m.id) && /找回密碼答案/.test(textOf(m)));
        if (rm) {
          j.handled.add(rm.id);
          say(j.recovery || "");
          return;
        }
        if (/已存在/.test(afterText)) {
          fail("這個賬號已有人使用，請換一個賬號。");
          return;
        }
        if (/注冊成功|註冊成功/.test(afterText)) {
          localStorage.removeItem(convKey(j.username));
          localStorage.removeItem(historyKey(j.username));
          localStorage.removeItem(tsKey(j.username));
          j.phase = "login";
          j.registered = true;
          j.mode = "login";
          j.stage = "prompts";
          setStatus({ kind: "working", text: "註冊成功，正在登入…" });
        } else return;
      } else {
        const menu = after.find((m) => optionsOf(m).some((o) => /健康資訊/.test(o.label + o.value)));
        if (menu) {
          const greet = after.find((m) => /歡迎/.test(textOf(m)) && !isMenuChoice(m));
          const nm = (greet ? textOf(greet) : "")
            .replace(/初次見面[，,]?/, "")
            .replace(/歡迎回來|歡迎/, "")
            .replace(/[!！]/g, "")
            .trim();
          stopJob();
          const name = nm || j.username;
          saveCred(j.username, j.password);
          localStorage.setItem(LAST_USER_KEY, j.username);
          const savedConv = localStorage.getItem(convKey(j.username));
          // 已有真正的舊對話（含主選單）才接回去；否則這次登入的對話就是紀錄
          const savedTs = Number(localStorage.getItem(tsKey(j.username)) || 0);
          const stillFresh = Date.now() - savedTs < 25 * 60 * 1000; // Botpress 30 分鐘沒動作就重置
          if (savedConv && stillFresh && conversationId && savedConv !== conversationId) {
            saveActive({
              username: j.username,
              displayName: name,
              conversationId: savedConv,
              chatFromId: null,
            });
            setDisplayName(name);
            setChatFromId(null);
            setPassword("");
            setStatus({ kind: "idle", text: "" });
            setHello(true);
            setScreen("chat");
            newConversation(savedConv);
            return;
          }
          if (conversationId) localStorage.setItem(convKey(j.username), conversationId);
          localStorage.setItem(tsKey(j.username), String(Date.now()));
          const fromId = (greet || menu).id;
          localStorage.setItem(historyKey(j.username), fromId);
          saveActive({
            username: j.username,
            displayName: name,
            conversationId: conversationId || null,
            chatFromId: fromId,
          });
          setDisplayName(name);
          setChatFromId(fromId);
          setPassword("");
          setStatus({ kind: "idle", text: "" });
          setHello(true);
          setScreen("chat");
          return;
        }
        if (/還沒有註冊|沒有這個賬號|不存在/.test(afterText)) {
          fail("這個賬號還沒有註冊。請按上面的「註冊」。");
          return;
        }
        if (/密碼不正確|不正確|錯誤/.test(afterText)) {
          fail("找不到這個賬號，或密碼不正確。如果還沒有註冊，請按上面的「註冊」。");
          return;
        }
        return;
      }
    }

    // stage === 'prompts'
    for (let i = after.length - 1; i >= 0; i--) {
      const m = after[i];
      if (j.handled.has(m.id)) continue;
      const t = textOf(m);
      if (isMenuChoice(m)) {
        const want = j.mode === "register" ? /注冊|註冊/ : j.mode === "forgot" ? /忘記密碼/ : /登入/;
        const opt = optionsOf(m).find((o) => want.test(o.label + o.value));
        if (opt) {
          j.handled.add(m.id);
          setStatus({
            kind: "working",
            text: j.phase === "register" ? "正在註冊…" : j.phase === "forgot" ? "正在重設密碼…" : "正在登入…",
          });
          say(opt.value || opt.label);
          return;
        }
      }
      if (t.includes("請輸入賬號") || t.includes("請輸入帳號") || t.includes("請輸入你的賬號")) {
        j.handled.add(m.id);
        say(j.username);
        return;
      }
      if (j.phase === "forgot" && t.includes("找回密碼答案")) {
        j.handled.add(m.id);
        say(j.recovery || "");
        return;
      }
      if (j.phase === "forgot" && t.includes("請輸入新密碼")) {
        j.handled.add(m.id);
        say(j.password);
        return;
      }
      if (t.includes("請輸入密碼")) {
        j.handled.add(m.id);
        j.stage = "result";
        say(j.password);
        return;
      }
    }
  }, [messages, connected, isOut, say, fail, stopJob, tick, conversationId, mode]);

  /* 聊天畫面若出現登入／註冊選單，代表已登出或狀態錯亂 → 回登入頁 */
  useEffect(() => {
    if (screen !== "chat" || !messages.length) return;
    const hasWelcome = messages.some((m) => !isOut(m) && isMenuChoice(m));
    const hasService = messages.some((m) => !isOut(m) && isServiceMenu(m));
    const lastBot = [...messages].reverse().find((m) => !isOut(m));
    const backAtLogin = !!lastBot && isMenuChoice(lastBot);
    if (((hasWelcome && !hasService) || backAtLogin) && !job.current?.active) {
      if (username) {
        localStorage.removeItem(convKey(username));
        localStorage.removeItem(tsKey(username));
      }
      kicked.current = false;
      newConversation();
      backToLogin(
        backAtLogin && hasService
          ? "你已登出。請再登入。"
          : "上次對話無法接回，請再登入一次。"
      );
    }
  }, [messages, screen]); // eslint-disable-line

  function backToLogin(text = "") {
    stopJob();
    job.current = null;
    clearActive();
    clearCred();
    setScreen("login");
    setMode("login");
    setPassword("");
    setStatus(text ? { kind: "info", text } : { kind: "idle", text: "" });
    kicked.current = false;
  }

  useEffect(() => {
    speakIdle = () => setSpeakingKey("");
    return () => {
      speakIdle = () => {};
    };
  }, []);

  useEffect(() => {
    if (!speechSupported()) return;
    window.speechSynthesis.getVoices();
    const warm = () => window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener("voiceschanged", warm);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", warm);
  }, []);

  function playText(key, text) {
    if (!speechSupported()) {
      setSpeakHint("這個瀏覽器不能播音，請改用 Chrome 或 Safari。");
      return;
    }
    setSpeakHint("");
    const ok = sayAloud(
      text,
      () => setSpeakingKey(""),
      () => {
        setSpeakingKey("");
        setSpeakHint("沒有聽到的話，請關掉手機側面的靜音掣，再按一次讀出。");
      }
    );
    if (ok) setSpeakingKey(key);
  }

  /* 開新對話：回到主選單。換一個全新的對話，並用剛才登入的賬號自動再登入 */
  function newChat() {
    stopAloud();
    setSpeakingKey("");
    const cred = loadCred();
    const u = (cred && cred.u) || username;
    if (u) localStorage.removeItem(convKey(u));
    kicked.current = false;
    if (!cred || !connected) {
      newConversation();
      backToLogin("請再登入一次，會開啟新的對話。");
      return;
    }
    clearActive();
    newConversation();
    job.current = {
      active: true,
      mode: "login",
      phase: "login",
      stage: "prompts",
      username: cred.u,
      password: cred.p,
      handled: new Set(),
      waitNew: true,
      prevConv: conversationId || null,
    };
    setUsername(cred.u);
    setPassword(cred.p);
    setMode("login");
    setChatFromId(null);
    setStatus({ kind: "working", text: "正在開新對話，回到主選單…" });
    setScreen("login");
    armTimer();
    setTick((t) => t + 1);
  }

  function onSubmit(e) {
    e.preventDefault();
    const u = username.trim();
    if (!u || !password) {
      setStatus({ kind: "error", text: "請輸入賬號和密碼。" });
      return;
    }
    const rec = recovery.trim();
    if (mode === "register" || mode === "forgot") {
      if (mode === "register" && !/^[A-Za-z0-9]{2,20}$/.test(u)) {
        setStatus({ kind: "error", text: "賬號請用 2 到 20 個英文或數字。" });
        return;
      }
      if (password.length < 4 || password.length > 20) {
        setStatus({
          kind: "error",
          text: mode === "forgot" ? "新密碼請用 4 到 20 個字。" : "密碼請用 4 到 20 個字，不必加符號。",
        });
        return;
      }
      if (rec.length < 2 || rec.length > 20) {
        setStatus({ kind: "error", text: "找回密碼答案請用 2 到 20 個字。" });
        return;
      }
    }
    if (!connected) {
      setStatus({ kind: "error", text: "還在連線，請稍等幾秒再按。" });
      return;
    }
    const last = localStorage.getItem(LAST_USER_KEY) || "";
    const prev = job.current;
    if (last && last !== u) {
      localStorage.removeItem(historyKey(u));
    }
    const atWelcome =
      messages.some((m) => !isOut(m) && isMenuChoice(m)) &&
      !messages.some((m) => !isOut(m) && isServiceMenu(m));
    const needFresh = !atWelcome && (!(prev && prev.active) || (prev.mode === "register" && mode === "login"));
    if (needFresh) {
      kicked.current = false;
      newConversation();
    }
    job.current = {
      active: true,
      mode,
      phase: mode,
      stage: "prompts",
      username: u,
      password,
      recovery: rec,
      handled: new Set(),
      waitNew: needFresh,
      prevConv: conversationId || null,
    };
    setStatus({
      kind: "working",
      text:
        mode === "register"
          ? "正在註冊，請稍候…"
          : mode === "forgot"
          ? "正在重設密碼，請稍候…"
          : "正在登入，請稍候…",
    });
    armTimer();
    setTick((t) => t + 1);
  }

  useEffect(() => {
    if (screen === "chat" && username && conversationId && messages.length) {
      localStorage.setItem(tsKey(username), String(Date.now()));
    }
  }, [messages.length, screen]); // eslint-disable-line

  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last && !isOut(last) && /密碼已成功更改/.test(textOf(last)) && pendingPw.current) {
      const c = loadCred();
      if (c) saveCred(c.u, pendingPw.current);
      pendingPw.current = null;
    }
  }, [messages]); // eslint-disable-line

  function sendText(t) {
    const lastBot = [...messages].reverse().find((m) => !isOut(m));
    if (lastBot && /請再輸入一次新密碼/.test(textOf(lastBot))) pendingPw.current = String(t).trim();
    return client && client.sendMessage({ type: "text", text: t });
  }

  const shown = useMemo(() => {
    // 從「歡迎回來／初次見面」開始，不顯示登入過程；最前面固定加上學生開發歡迎句
    const greetIdx = messages.findIndex(
      (m) => !isOut(m) && /^(歡迎回來|初次見面)/.test(textOf(m).trim())
    );
    const fromId = chatFromId ? messages.findIndex((m) => m.id === chatFromId) : -1;
    const start = fromId >= 0 ? fromId : greetIdx;
    const rest = start < 0 ? messages : messages.slice(start);
    const already = rest.some((m) => /學生開發|PolyU SPEED/.test(textOf(m)));
    if (already) return rest;
    const intro = {
      id: "hb-intro",
      authorId: "bot",
      timestamp: rest[0]?.timestamp || "",
      block: { type: "text", text: INTRO_TEXT },
    };
    return [intro, ...rest];
  }, [messages, chatFromId, isOut]);

  /* ---------- 畫面 ---------- */
  return (
    <div className="shell">
      <Header
        screen={screen}
        name={displayName}
        fontLevel={fontLevel}
        setFontLevel={setFontLevel}
        onLogout={() => {
          stopAloud();
          setSpeakingKey("");
          const hasService = messages.some((m) => !isOut(m) && isServiceMenu(m));
          if (hasService && conversationId && username) {
            localStorage.setItem(convKey(username), conversationId);
          }
          kicked.current = false;
          newConversation();
          backToLogin("已登出，對話已保存。再用同一賬號登入可繼續看。");
        }}
      />
      {screen === "login" ? (
        <LoginCard
          mode={mode}
          setMode={(m) => {
            setMode(m);
            setStatus({ kind: "idle", text: "" });
          }}
          username={username}
          setUsername={setUsername}
          password={password}
          setPassword={setPassword}
          recovery={recovery}
          setRecovery={setRecovery}
          showPw={showPw}
          setShowPw={setShowPw}
          status={status}
          connected={connected}
          onSubmit={onSubmit}
          onRead={() => playText("login", loginLine(mode, status.text))}
          speakHint={speakHint}
          reading={speakingKey === "login"}
          onStopRead={() => {
            stopAloud();
            setSpeakingKey("");
          }}
          onForgot={() => {
            setMode("forgot");
            setPassword("");
            setStatus({ kind: "idle", text: "" });
          }}
        />
      ) : (
        <ChatScreen
          messages={shown}
          isOut={isOut}
          isTyping={!!isTyping}
          onNewChat={newChat}
          hello={hello}
          onHelloDone={() => setHello(false)}
          send={sendText}
          speakingKey={speakingKey}
          onSpeak={playText}
          speakHint={speakHint}
          onStopSpeak={() => {
            stopAloud();
            setSpeakingKey("");
          }}
        />
      )}
    </div>
  );
}

/* ---------- 標題列 ---------- */

function Header({ screen, name, fontLevel, setFontLevel, onLogout }) {
  return (
    <header className={"top" + (screen === "chat" ? " inchat" : "")}>
      <div className="brand">
        <HeartIcon />
        <span>長者健康助手</span>
      </div>
      <div className="tools">
        {screen === "chat" && name && (
          <div className="who" title="目前登入的使用者">
            <span aria-hidden="true">👤</span>
            <span className="who-name">{name}</span>
          </div>
        )}
        <button
          type="button"
          className="tool"
          aria-label="調整字體大小"
          onClick={() => setFontLevel((fontLevel + 1) % 3)}
        >
          <span className="tool-a">
            <small>A</small>
            <big>A</big>
          </span>
          <span>{["標準", "大", "特大"][fontLevel]}</span>
        </button>
        {screen === "chat" && (
          <button type="button" className="tool danger" onClick={onLogout}>
            <span aria-hidden="true">🚪</span>
            <span>登出</span>
          </button>
        )}
      </div>
    </header>
  );
}

function HeartIcon() {
  return (
    <svg className="logo" width="44" height="44" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#fff"
        d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 2.8 4.5 6.4 4.5c2 0 3.7 1.1 4.6 2.7h2c.9-1.6 2.6-2.7 4.6-2.7 3.6 0 5.5 3.7 4 7.2C19.5 16.4 12 21 12 21z"
      />
      <path d="M11 9h2v2.5h2.5v2H13V16h-2v-2.5H8.5v-2H11z" fill="#1b5e4a" />
    </svg>
  );
}

/* ---------- 登入卡片 ---------- */

function LoginCard(p) {
  const working = p.status.kind === "working";
  return (
    <main className="login">
      <h1>{p.mode === "login" ? "歡迎回來" : p.mode === "register" ? "建立新賬號" : "忘記密碼"}</h1>
      <button type="button" className={"readout login-read" + (p.reading ? " on" : "")} onClick={p.reading ? p.onStopRead : p.onRead}>
        <span aria-hidden="true">{p.reading ? "⏹" : "🔊"}</span>
        <span>{p.reading ? "停止" : "讀出這頁"}</span>
      </button>
      {p.speakHint && <p className="speakhint">{p.speakHint}</p>}

      <div className="seg" role="tablist" hidden={p.mode === "forgot"}>
        <button
          type="button"
          role="tab"
          aria-selected={p.mode === "login"}
          className={p.mode === "login" ? "on" : ""}
          onClick={() => p.setMode("login")}
          disabled={working}
        >
          <span aria-hidden="true">🔓</span> 登入
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={p.mode === "register"}
          className={p.mode === "register" ? "on" : ""}
          onClick={() => p.setMode("register")}
          disabled={working}
        >
          <span aria-hidden="true">📝</span> 註冊
        </button>
      </div>

      <form onSubmit={p.onSubmit} autoComplete="off">
        <label htmlFor="u">賬號</label>
        <input
          id="u"
          placeholder={p.mode === "register" ? "2-20字（數字或者英文都可以）" : "輸入你的賬號"}
          value={p.username}
          onChange={(e) => p.setUsername(e.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck="false"
          disabled={working}
        />

        <label htmlFor="pw">{p.mode === "forgot" ? "新密碼" : "密碼"}</label>
        <div className="pw">
          <input
            id="pw"
            placeholder={
              p.mode === "register" ? "4–20 個字，不必加符號" : p.mode === "forgot" ? "想用的新密碼，4–20 個字" : "輸入密碼"
            }
            type={p.showPw ? "text" : "password"}
            value={p.password}
            onChange={(e) => p.setPassword(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck="false"
            disabled={working}
          />
          <button type="button" className="eye" onClick={() => p.setShowPw(!p.showPw)}>
            <span aria-hidden="true">{p.showPw ? "🙈" : "👁️"}</span>
            <span>{p.showPw ? "隱藏" : "顯示"}</span>
          </button>
        </div>

        {p.mode !== "login" && (
          <>
            <label htmlFor="rec">{p.mode === "forgot" ? "找回密碼答案" : "找回密碼答案（以後忘記密碼時用）"}</label>
            <input
              id="rec"
              placeholder={p.mode === "forgot" ? "註冊時設定的答案" : "例如：你最喜歡的食物"}
              value={p.recovery}
              onChange={(e) => p.setRecovery(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck="false"
              disabled={working}
            />
          </>
        )}

        {p.status.text && (
          <div className={"msg " + p.status.kind} role="status" aria-live="polite">
            {p.status.kind === "working" && <span className="spin" aria-hidden="true" />}
            {p.status.text}
          </div>
        )}

        {p.mode === "login" && (
          <button type="button" className="forgot" onClick={() => p.onForgot && p.onForgot()}>
            忘記密碼？
          </button>
        )}
        {p.mode === "forgot" && (
          <button type="button" className="forgot" onClick={() => p.setMode("login")}>
            返回登入
          </button>
        )}

        <button className="go" type="submit" disabled={working || !p.connected}>
          {!p.connected
            ? "連線中…"
            : working
            ? "請稍候…"
            : p.mode === "login"
            ? "登入"
            : p.mode === "forgot"
            ? "重設密碼並登入"
            : "註冊並登入"}
        </button>
      </form>
    </main>
  );
}

/* ---------- 聊天畫面 ---------- */

function ChatScreen({ messages: all, isOut, isTyping, send, onNewChat, hello, onHelloDone, speakingKey, onSpeak, onStopSpeak, speakHint }) {
  const [text, setText] = useState("");
  const [hearing, setHearing] = useState(false);
  const [voiceNote, setVoiceNote] = useState("");
  const recRef = useRef(null);
  const inputRef = useRef(null);
  const [stalled, setStalled] = useState(false);
  const endRef = useRef(null);
  const nudged = useRef(new Set());
  const messages = useMemo(
    () =>
      all.filter((m) => {
        if (!isOut(m)) return true;
        const t = textOf(m).trim();
        return t !== NUDGE_TEXT && t !== ANSWER_NUDGE;
      }),
    [all, isOut]
  );
  const rawLast = all[all.length - 1];
  const [waiting, setWaiting] = useState(false);

  /* 使用者問完後，點點點一直留到答案出現。
     「我想提問」有時機器人收了字卻不回答，8 秒後再催它答上一則。 */
  useEffect(() => {
    if (!rawLast) return;
    const txt = textOf(rawLast);
    if (isOut(rawLast) || /正在為你找健康資訊/.test(txt)) setWaiting(true);
    else setWaiting(false);
  }, [rawLast && rawLast.id, isOut]); // eslint-disable-line

  useEffect(() => {
    setStalled(false);
    if (!rawLast || !waiting || isTyping) return;
    const txt = textOf(rawLast);
    const prevBot = [...all].reverse().find((m) => m !== rawLast && !isOut(m));
    const prev = prevBot ? textOf(prevBot) : "";
    let nudge = "";
    if (/請輸入你想查的健康問題/.test(prev)) nudge = ANSWER_NUDGE;
    else if (/正在為你找健康資訊|繼續查健康資訊|^健康資訊$/.test(txt)) nudge = NUDGE_TEXT;
    const timers = [setTimeout(() => setStalled(true), 130000)];
    if (nudge && !nudged.current.has(rawLast.id)) {
      timers.push(
        setTimeout(() => {
          if (nudged.current.has(rawLast.id)) return;
          nudged.current.add(rawLast.id);
          send(nudge);
        }, 55000)
      );
    }
    return () => timers.forEach(clearTimeout);
  }, [rawLast && rawLast.id, waiting, isTyping]); // eslint-disable-line

  const showDots = !stalled && (isTyping || waiting);

  useEffect(() => {
    if (!hello) return;
    const t = setTimeout(() => onHelloDone && onHelloDone(), 4000);
    return () => clearTimeout(t);
  }, [hello]); // eslint-disable-line

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, showDots, stalled]);

  function hear() {
    stopAloud();
    onStopSpeak && onStopSpeak();
    if (hearing) {
      try {
        recRef.current && recRef.current.stop();
      } catch (_) {}
      return;
    }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      inputRef.current && inputRef.current.focus();
      setVoiceNote("這個瀏覽器不能直接聽寫。請按手機鍵盤上的 🎤 掣，再講嘢。");
      return;
    }
    const langs = ["zh-HK", "yue-Hant-HK", "zh-TW"];
    let idx = 0;
    const begin = () => {
      const rec = new SR();
      recRef.current = rec;
      rec.lang = langs[idx];
      rec.interimResults = true;
      rec.continuous = false;
      let heard = "";
      rec.onstart = () => {
        setHearing(true);
        setVoiceNote("請講嘢，講完會自動停。");
      };
      rec.onresult = (e) => {
        let t = "";
        for (let i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
        heard = t;
        setText(t);
      };
      rec.onerror = (e) => {
        const err = e && e.error;
        if (err === "language-not-supported" && idx < langs.length - 1) {
          idx += 1;
          setTimeout(begin, 0);
          return;
        }
        setHearing(false);
        if (err === "not-allowed" || err === "service-not-allowed") {
          setVoiceNote("請允許這個網站用麥克風，並在手機設定開啟「聽寫」。或按鍵盤上的 🎤 掣。");
        } else if (err === "no-speech") {
          setVoiceNote("沒有聽到聲音，請靠近手機再按「講嘢」。");
        } else if (err === "network") {
          setVoiceNote("網絡不穩，語音暫時不能用，請用鍵盤輸入。");
        } else if (err !== "aborted") {
          setVoiceNote("語音暫時不能用，請按鍵盤上的 🎤 掣或打字。");
        }
      };
      rec.onend = () => {
        setHearing(false);
        if (heard) setVoiceNote("聽到了。看看對不對，再按「傳送」。");
      };
      try {
        rec.start();
      } catch (_) {
        setHearing(false);
        setVoiceNote("語音暫時不能用，請打字。");
      }
    };
    begin();
  }

  const lastIdx = messages.length - 1;
  const outAfter = (i) => messages.slice(i + 1).some((m) => isOut(m));

  function submit(e) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText("");
    setVoiceNote("");
    send(t);
  }

  return (
    <main className="chat">
      <div className="list">
        {hello && <div className="hello">已登入成功。</div>}
        {messages.map((m, i) =>
          /泰國皇室|Thai_Royal/.test(textOf(m) + (m.block?.url || "")) ? (
            <div key={m.id} className="row bot">
              <div className="bubble bot">
                <p>這首不是香港舊歌，已略過。請再按一次「懷舊歌曲和照片」。</p>
              </div>
              <ReadButton
                active={speakingKey === m.id}
                onRead={() => onSpeak(m.id, "這首不是香港舊歌，已略過。請再按一次懷舊歌曲和照片。")}
                onStop={onStopSpeak}
              />
            </div>
          ) : (
            <Bubble
              key={m.id}
              m={m}
              mine={isOut(m)}
              active={i === lastIdx || !outAfter(i)}
              send={send}
              speaking={speakingKey === m.id}
              onSpeak={(text) => onSpeak(m.id, text)}
              onStopSpeak={onStopSpeak}
            />
          )
        )}
        {showDots && (
          <div className="waitrow">
            <div className="bubble bot typing" aria-label="對方正在輸入">
              <i />
              <i />
              <i />
            </div>
            <p className="waithint">正在找資料，大約需要一分鐘，請稍候。</p>
          </div>
        )}
        {stalled && (
          <div className="bubble bot">
            <p>暫時未能取得資料。</p>
            <button
              type="button"
              className="choice retry"
              onClick={() => {
                const lastMine = [...messages].reverse().find((m) => isOut(m));
                setStalled(false);
                if (lastMine) send(textOf(lastMine));
              }}
            >
              <span aria-hidden="true">🔁</span>
              <span>再試一次</span>
            </button>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="dock">
        <div className="dockrow">
          <button type="button" className="newchat" onClick={onNewChat}>
            <span aria-hidden="true">🏠</span>
            <span>開新對話</span>
          </button>
          <p className="disclaimer">內容只供參考，不能代替醫生。</p>
        </div>
        {voiceNote && <p className="voicenote">{voiceNote}</p>}
        {speakHint && <p className="voicenote">{speakHint}</p>}
      </div>
      <form className="composer" onSubmit={submit}>
        <button type="button" className="mic" onClick={hear} aria-label="語音輸入">
          <span aria-hidden="true">{hearing ? "…" : "🎤"}</span>
          <span>{hearing ? "聽緊" : "講嘢"}</span>
        </button>
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="在這裡輸入…"
          aria-label="輸入訊息"
          autoComplete="off"
          enterKeyHint="send"
        />
        <button type="submit" aria-label="傳送" disabled={!text.trim()}>
          <svg width="34" height="34" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="currentColor" d="M2 21l21-9L2 3v7l15 2-15 2z" />
          </svg>
          <span>傳送</span>
        </button>
      </form>
    </main>
  );
}

function BigAudio({ url }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [cur, setCur] = useState(0);
  const [dur, setDur] = useState(0);

  function fmt(s) {
    if (!Number.isFinite(s) || s < 0) return "0:00";
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return m + ":" + String(sec).padStart(2, "0");
  }

  function toggle() {
    const a = ref.current;
    if (!a) return;
    if (a.paused) {
      stopAloud();
      setFailed(false);
      const started = a.play();
      if (started && started.catch) {
        started.catch(() => setFailed(true));
      }
    } else {
      a.pause();
    }
  }

  return (
    <div className="audiobox">
      <audio
        ref={ref}
        preload="auto"
        playsInline
        src={url}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCur(0);
        }}
        onTimeUpdate={() => setCur(ref.current?.currentTime || 0)}
        onLoadedMetadata={() => setDur(ref.current?.duration || 0)}
      />
      <button type="button" className="playbig" onClick={toggle} aria-label={playing ? "暫停" : "播放"}>
        <span className="playbig-ic" aria-hidden="true">
          {playing ? "❚❚" : "▶"}
        </span>
        <span>{playing ? "暫停" : "播放"}</span>
      </button>
      <div className="audiometa">
        <span>
          {fmt(cur)} / {fmt(dur)}
        </span>
        <input
          className="seek"
          type="range"
          min={0}
          max={dur || 0}
          step={0.1}
          value={Math.min(cur, dur || 0)}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (ref.current) ref.current.currentTime = v;
            setCur(v);
          }}
          aria-label="進度"
        />
      </div>
      {failed && <p className="speakhint">這部手機未能直接播放，請按下面開啟。</p>}
      <a className="filelink" href={url} target="_blank" rel="noreferrer">
        ▶ 聽不到？點這裡開啟
      </a>
    </div>
  );
}

function ReadButton({ active, onRead, onStop, label }) {
  return (
    <button type="button" className={"readout" + (active ? " on" : "")} onClick={active ? onStop : onRead}>
      <span aria-hidden="true">{active ? "⏹" : "🔊"}</span>
      <span>{active ? "停止" : label || "讀出"}</span>
    </button>
  );
}

function Bubble({ m, mine, active, send, speaking, onSpeak, onStopSpeak }) {
  const b = m.block || {};
  const t = cleanText(textOf(m));
  const opts = optionsOf(m);
  const cards = b.type === "carousel" ? b.cards || [] : b.type === "card" ? [b] : [];
  const leafs = b.type === "bloc" ? b.items || [] : [];

  const media = (x, k) => {
    if (x.type === "image") return <img key={k} className="media" src={x.url} alt="" />;
    if (x.type === "audio") return <BigAudio key={k} url={x.url} />;
    if (x.type === "video") return <video key={k} className="media" controls src={x.url} />;
    if (x.type === "file")
      return (
        <a key={k} className="filelink" href={x.url} target="_blank" rel="noreferrer">
          📎 {x.title || "開啟檔案"}
        </a>
      );
    return null;
  };

  const hasBody =
    t || ["image", "audio", "video", "file"].includes(b.type) || cards.length || leafs.length;
  if (!hasBody && opts.length === 0) return null;

  return (
    <div className={"row " + (mine ? "mine" : "bot")}>
      {(t || ["image", "audio", "video", "file"].includes(b.type) || cards.length > 0 || leafs.length > 0) && (
        <div className={"bubble " + (mine ? "mine" : "bot")}>
          {leafs.length > 0
            ? leafs.map((x, k) =>
                x.type === "text" ? (
                  <Paragraphs key={k} text={x.text} />
                ) : (
                  media(x, k)
                )
              )
            : t && b.type !== "card" && b.type !== "carousel" && <Paragraphs text={t} />}
          {media(b, "m")}
          {cards.map((c, k) => (
            <div className="card" key={k}>
              {c.imageUrl && <img className="media" src={c.imageUrl} alt="" />}
              {c.title && <strong>{cleanText(c.title)}</strong>}
              {c.subtitle && <Paragraphs text={c.subtitle} />}
              {active &&
                (c.actions || []).map((a, j) =>
                  a.variant === "link" ? (
                    <a key={j} className="choice" href={a.value} target="_blank" rel="noreferrer">
                      {a.label}
                    </a>
                  ) : (
                    <button key={j} className="choice" onClick={() => send(a.value)}>
                      <span aria-hidden="true">{emojiFor(a.label)}</span>
                      <span>{showLabel(a.label)}</span>
                    </button>
                  )
                )}
            </div>
          ))}
        </div>
      )}
      {active && opts.length > 0 && !mine && (
        <div className="choices">
          {opts.map((o, k) => (
            <button key={k} className="choice" onClick={() => send(o.value || o.label)}>
              <span className="ic" aria-hidden="true">
                {emojiFor(o.label)}
              </span>
              <span>{showLabel(o.label)}</span>
            </button>
          ))}
        </div>
      )}
      {!mine && speechForMessage(m) && (
        <ReadButton
          active={speaking}
          label="讀出"
          onRead={() => onSpeak && onSpeak(speechForMessage(m))}
          onStop={onStopSpeak}
        />
      )}
    </div>
  );
}
