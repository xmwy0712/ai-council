/* AI Council web UI.
 *
 * All model/attachment text is inserted with textContent — never innerHTML —
 * so a hostile answer or file can not run script in the browser either.
 */

"use strict";

/* ------------------------------------------------------------------ utils */

const $ = (id) => document.getElementById(id);
const h = (tag, cls) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  return node;
};
const text = (node, value) => { node.textContent = value == null ? "" : String(value); };

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!response.ok) {
    let detail = `${response.status}`;
    try { detail = (await response.json()).detail || detail; } catch (_) { /* keep */ }
    const err = new Error(detail);
    err.status = response.status;
    throw err;
  }
  return response.json();
}

/* --------------------------------------------------------------- i18n data */

const DYNAMIC = {
  zh: {
    status: { starting: "启动中", running: "运行中", paused: "已暂停", awaiting_user: "等人", stalled: "停滞", completed: "已完成", stopped: "已终止", error: "出错", cancelled: "已取消" },
    phase: { P0: "上下文", P1: "提案", P2: "选定", P3: "评审", P4: "辩论", P5: "裁定", P6: "修订", P7: "终稿" },
    kind: { network: "网络", rate_limit: "限流", timeout: "超时", auth: "鉴权", contract: "契约", content_refusal: "拒答" },
    themeMode: { light: "浅色", dark: "深色" },
  },
  en: {
    status: { starting: "starting", running: "running", paused: "paused", awaiting_user: "awaiting you", stalled: "stalled", completed: "completed", stopped: "stopped", error: "error", cancelled: "cancelled" },
    phase: { P0: "context", P1: "proposals", P2: "selection", P3: "review", P4: "debate", P5: "verdict", P6: "revision", P7: "final" },
    kind: { network: "network", rate_limit: "rate limit", timeout: "timeout", auth: "auth", contract: "contract", content_refusal: "refusal" },
    themeMode: { light: "light", dark: "dark" },
  },
};

let I18N = {};
let LANG = localStorage.getItem("council:lang") || "zh";

function pick(map, key) {
  const table = map || {};
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key;
}
function t(key) { return pick(I18N, key); }
function dStatus(value) { return pick(DYNAMIC[LANG].status, value); }
function dPhase(value) { return pick(DYNAMIC[LANG].phase, value); }
function dKind(value) { return pick(DYNAMIC[LANG].kind, value); }

function localize() {
  document.querySelectorAll("[data-i18n]").forEach((node) => {
    text(node, t(node.dataset.i18n));
  });
  document.querySelectorAll("[data-i18n-ph]").forEach((node) => {
    node.placeholder = t(node.dataset.i18nPh);
  });
  document.querySelectorAll("[data-i18n-tip]").forEach((node) => {
    node.dataset.tip = t(node.dataset.i18nTip);
  });
  document.title = t("app.title");
}

async function loadLocale(lang) {
  const response = await fetch(`/i18n/${lang}.json`);
  I18N = await response.json();
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  localize();
}

/* ---------------------------------------------------------------- themes */

const BUILTIN_THEMES = ["light", "dark", "high-contrast"];
let currentTheme = null; // {id, label, mode, colors}
let builtinThemes = [];

async function fetchThemes() {
  builtinThemes = [];
  for (const id of BUILTIN_THEMES) {
    try {
      const theme = await (await fetch(`/themes/${id}.json`)).json();
      builtinThemes.push(theme);
    } catch (_) { /* ignore one broken builtin */ }
  }
  // 主题下拉框已删除：明暗切换直接用 builtinThemes，高对比/自定义主题暂不可达
}

function applyTheme(theme) {
  currentTheme = theme;
  const root = document.documentElement;
  root.dataset.themeMode = theme.mode || "light";
  const style = root.style;
  Object.keys(theme.colors || {}).forEach((key) => {
    if (key.startsWith("--")) style.setProperty(key, theme.colors[key]);
  });
  try { localStorage.setItem("council:theme", JSON.stringify(theme)); } catch (_) { /* private mode */ }
  if (theme.mode) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = theme.mode;
  }
}

async function applyBuiltin(id) {
  const theme = builtinThemes.find((item) => item.id === id) || currentTheme;
  if (theme) applyTheme(theme);
}

function initSavedTheme() {
  const meta = document.createElement("meta");
  meta.name = "color-scheme";
  document.head.appendChild(meta);
  try {
    const saved = JSON.parse(localStorage.getItem("council:theme") || "null");
    if (saved && saved.colors) applyTheme(saved);
  } catch (_) { /* fall through to CSS default */ }
}

/* ------------------------------------------------------- meta / roster */

let META = null;   // /api/meta 缓存
let MODELS = null; // /api/models 注册表目录

const OVERRIDES_KEY = "council:roster";

function loadOverrides() {
  try {
    const raw = JSON.parse(localStorage.getItem(OVERRIDES_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch (_) { return {}; }
}
let OVERRIDES = loadOverrides();

const TUNING_KEY = "council:tuning";
const RAW_KEY = "council:export-raw";

function loadTuning() {
  try {
    const raw = JSON.parse(localStorage.getItem(TUNING_KEY) || "{}");
    return raw && typeof raw === "object" ? raw : {};
  } catch (_) { return {}; }
}
let TUNING = loadTuning();

function saveTuning() {
  try { localStorage.setItem(TUNING_KEY, JSON.stringify(TUNING)); } catch (_) { /* private mode */ }
}

/** 导出格式（是否导出 raw）——设置项，非会话参数。 */
function loadExportRaw() {
  try { return localStorage.getItem(RAW_KEY) === "true"; } catch (_) { return false; }
}
let EXPORT_RAW = loadExportRaw();

function saveExportRaw() {
  try { localStorage.setItem(RAW_KEY, EXPORT_RAW ? "true" : "false"); } catch (_) { /* private mode */ }
}

function collectTuning() {
  const out = {};
  if (TUNING.idle_s > 0) out.idle_s = TUNING.idle_s;
  // 单次调用的总时长上限：超大型会话（长上下文 + max 档）需要放宽
  if (TUNING.total_s > 0) out.total_s = TUNING.total_s;
  if (TUNING.max_retries >= 0) out.max_retries = TUNING.max_retries;
  // 策略只影响新建会话；已开的会话沿用创建时的值
  if (TUNING.policy) out.policy = TUNING.policy;
  return Object.keys(out).length ? out : null;
}

function saveOverrides() {
  try { localStorage.setItem(OVERRIDES_KEY, JSON.stringify(OVERRIDES)); } catch (_) { /* private mode */ }
}

// 配置里写死的档位优先如实显示，不误导用户
function nodeLabel(node) {
  const base = node.display || node.id;
  if (node.thinking) return `${base} · ${t("meta.thinking").replace("{level}", node.thinking)}`;
  return base;
}

function renderRoster(digest = {}) {
  const host = $("roster");
  if (!host || !META) return;
  // Session overrides can reduce the roster. The judge has its own label.
  const ids = digest.participants ?? META.participants.map(n => n.id);
  const names = ids.map(id => META.participants.find(n => n.id === id)?.display || id);
  const judgeId = "judge" in digest ? digest.judge : META.judge;
  const judgeName = judgeId === META.judge_node?.id ? META.judge_node?.display : judgeId;
  const judge = judgeId ? " · " + t("meta.judge").replace("{name}", judgeName || judgeId) : "";
  text(host, t("meta.roster").replace("{n}", String(ids.length))
    .replace("{names}", names.join(LANG === "zh" ? "、" : ", ")) + judge);
}

function closePanels() {
  document.querySelectorAll(".mp-panel").forEach((node) => node.classList.add("hidden"));
}

function renderRosterEditor() {
  const host = $("roster-editor");
  if (!host || !META) return;
  host.replaceChildren();
  const nodes = META.judge_node
    ? [...META.participants, Object.assign({}, META.judge_node, { is_judge: true })]
    : META.participants;
  const demoHint = h("p", "demo-hint hidden");
  text(demoHint, t("roster.demo"));
  host.appendChild(demoHint);
  const defaults = new Set();
  nodes.forEach((node) => {
    const saved = OVERRIDES[node.id] || {};
    const row = h("div", "roster-row");

    const name = h("span", "r-name" + (node.is_judge ? " r-judge" : ""));
    text(name, nodeLabel(node));
    row.appendChild(name);
    if (node.is_judge) {
      // Judge 行旁的「?」：解释独立裁定，以及未配置/失败时转人工审核
      const tip = h("span", "help-tip");
      tip.tabIndex = 0;
      tip.dataset.i18nTip = "roster.judge.help";
      tip.dataset.tip = t("roster.judge.help");
      text(tip, "?");
      row.appendChild(tip);
    }

    const modelWrap = h("label", "select-wrap r-model-wrap");
    const modelSel = h("select", "r-model");
    modelSel.dataset.node = node.id;
    modelSel.setAttribute("aria-label", t("roster.model"));
    // 空 title：压制 Chromium 对 select 的自动截断文字提示（移出残留的框）
    modelSel.setAttribute("title", "");
    const keep = h("option");
    keep.value = "";
    text(keep, t("roster.keep").replace("{model}", node.model_display || node.model));
    modelSel.appendChild(keep);
    // 只推荐此刻真的能用的模型：厂商有密钥（或免密端点），且模型通过离线扫描
    const usableIds = new Set();
    (MODELS ? MODELS.providers : []).forEach((provider) => {
      if (provider.available === false) return;
      provider.models.forEach((m) => { if (m.usable !== false) usableIds.add(m.id); });
    });
    const hint = h("span", "r-hint");
    hint.dataset.i18nTip = "roster.need_key";
    hint.dataset.tip = t("roster.need_key");
    text(hint, t("roster.need_key"));
    row.appendChild(hint);
    (MODELS ? MODELS.providers : []).forEach((provider) => {
      // 未注入密钥的厂商整组隐藏——选中它只会让会议中途失败
      if (provider.available === false) return;
      // 同一家就是一组：策展在前、自动发现在后，不再拆成两组
      const offered = provider.models.filter((m) => m.usable !== false);
      const ordered = [
        ...offered.filter((m) => !m.discovered),
        ...offered.filter((m) => m.discovered),
      ];
      if (!ordered.length) return;
      const group = h("optgroup");
      group.label = provider.display;
      ordered.forEach((m) => {
        const opt = h("option");
        opt.value = m.id;
        text(opt, m.display);
        group.appendChild(opt);
      });
      modelSel.appendChild(group);
    });
    modelSel.value = saved.model || "";
    modelWrap.appendChild(modelSel);

    // 原生 select 折叠不了分组，换自建面板：每家先露出 3 个，其余收进「展开其余」；
    // 每次打开都重建面板——折叠状态复位，当前选中的模型置顶。
    modelWrap.classList.add("mp-wrap");
    modelSel.hidden = true;
    const trigger = h("button", "mp-trigger");
    trigger.type = "button";
    const panel = h("div", "mp-panel hidden");
    const displayFor = (id) => {
      for (const provider of MODELS ? MODELS.providers : []) {
        const m = provider.models.find((x) => x.id === id);
        if (m) return m.display || m.id;
      }
      return id;
    };
    const refreshTrigger = () => {
      const id = modelSel.value;
      if (!id) {
        text(trigger, t("roster.keep").replace("{model}", node.model_display || node.model));
      } else {
        text(trigger, displayFor(id));
      }
      panel.querySelectorAll(".mp-opt").forEach((opt) => {
        opt.classList.toggle("selected", opt.dataset.value === id);
      });
    };
    const pickable = (MODELS ? MODELS.providers : [])
      .filter((provider) => provider.available !== false)
      .map((provider) => ({
        display: provider.display,
        // 策展在前、自动发现在后：新模型排前面，但同属一组
        models: [
          ...provider.models.filter((m) => m.usable !== false && !m.discovered),
          ...provider.models.filter((m) => m.usable !== false && m.discovered),
        ],
      }))
      .filter((group) => group.models.length);
    const choose = (id) => {
      modelSel.value = id;
      modelSel.dispatchEvent(new Event("change"));
      refreshTrigger();
      closePanels();
    };
    const rebuildPanel = () => {
      panel.replaceChildren();
      const id = modelSel.value;
      // 「不选择」常驻最上方：选了模型之后也要能退回不覆盖（沿用配置里的默认模型）。
      // 它对应原生 select 里 value="" 的那一项，选它就是清空覆盖。
      const none = h("button", "mp-opt mp-none");
      none.type = "button";
      none.dataset.value = "";
      text(none, t("picker.none").replace("{model}", node.model_display || node.model));
      none.addEventListener("click", () => choose(""));
      panel.appendChild(none);
      // 当前选中的模型置顶：不管它属于哪家、排在多后，打开就能看到/改回
      if (id) {
        const pinned = h("button", "mp-opt mp-pinned selected");
        pinned.type = "button";
        pinned.dataset.value = id;
        const pname = h("span", "mp-name");
        text(pname, displayFor(id));
        pinned.appendChild(pname);
        const pinInfo = findModelInfo(id);
        if (pinInfo) pinned.appendChild(thinkingBadge(pinInfo));
        pinned.addEventListener("click", () => choose(id));
        panel.appendChild(pinned);
      }
      const VISIBLE = 3; // 每家超过 3 个就折叠，避免一屏塞满
      pickable.forEach((group) => {
        const head = h("div", "mp-group-h");
        text(head, group.display);
        panel.appendChild(head);
        const rest = h("div", "mp-fold");
        rest.hidden = true;
        group.models.forEach((m, index) => {
          const opt = h("button", "mp-opt");
          opt.type = "button";
          opt.dataset.value = m.id;
          // 模型名 + 思考档位徽标：一眼看清这个模型能调多深的思考
          const name = h("span", "mp-name");
          text(name, m.display || m.id);
          opt.appendChild(name);
          opt.appendChild(thinkingBadge(m));
          opt.addEventListener("click", () => choose(m.id));
          if (index < VISIBLE) panel.appendChild(opt);
          else rest.appendChild(opt);
        });
        if (rest.childElementCount) {
          const more = h("button", "mp-more");
          more.type = "button";
          text(more, t("picker.more").replace("{n}", String(rest.childElementCount)));
          more.addEventListener("click", (event) => {
            // 只隐藏不 remove：在事件派发途中把节点摘出 DOM 会打断冒泡，
            // 让 document 层的关闭处理器拿到游离节点而误判
            event.stopPropagation();
            rest.hidden = false;
            more.classList.add("hidden");
          });
          panel.appendChild(more);
          panel.appendChild(rest);
        }
      });
      refreshTrigger();
    };
    // 面板内的点击（触发/选项/展开）不冒泡到 document——那里的关闭处理器
    // 只该管真正的"面板外"点击，且不能受游离节点影响
    modelWrap.addEventListener("click", (event) => event.stopPropagation());
    trigger.addEventListener("click", () => {
      const opening = panel.classList.contains("hidden");
      closePanels();
      if (opening) {
        rebuildPanel(); // 重开即复位：折叠收起、选中置顶
        panel.classList.remove("hidden");
      }
    });
    modelWrap.appendChild(trigger);
    modelWrap.appendChild(panel);
    refreshTrigger();
    // The built-in demo works without a provider. Show one explanation for all fake rows.
    const updateHint = () => {
      const demo = !modelSel.value && node.adapter === "fake";
      if (demo) defaults.add(node.id);
      else defaults.delete(node.id);
      demoHint.classList.toggle("hidden", defaults.size === 0);
      hint.classList.toggle("hidden", demo || usableIds.has(modelSel.value || node.model));
    };
    updateHint();
    modelSel.addEventListener("change", () => {
      updateHint();
      refreshTrigger();
    });

    const thinkWrap = h("label", "select-wrap r-think-wrap");
    const thinkSel = h("select", "r-thinking");
    thinkSel.dataset.node = node.id;
    thinkSel.setAttribute("aria-label", t("roster.thinking"));
    thinkSel.setAttribute("title", "");
    // 档位由注册表决定：各厂商数量与命名都不同（GPT-6 五档、GLM-5.3 三档…）
    const levelsFor = (modelOverride) => {
      if (!MODELS) return node.thinking_levels || [];
      if (!modelOverride) return node.thinking_levels || [];
      for (const provider of MODELS.providers) {
        const info = provider.models.find((m) => m.id === modelOverride);
        if (info) return info.thinking ? info.thinking_levels || [] : [];
      }
      return [];
    };
    const levelLabel = (level) => {
      const key = "roster.level." + level;
      const label = t(key);
      return label === key ? level : label; // 未收录的档位直接显示原名
    };
    const buildThinkingOptions = () => {
      thinkSel.replaceChildren();
      const unset = h("option");
      unset.value = "";
      text(unset, t("roster.thinking.none"));
      thinkSel.appendChild(unset);
      levelsFor(modelSel.value || node.model).forEach((level) => {
        const opt = h("option");
        opt.value = level;
        text(opt, levelLabel(level));
        thinkSel.appendChild(opt);
      });
    };
    thinkWrap.appendChild(thinkSel);

    const syncThinking = () => {
      buildThinkingOptions();
      const levels = levelsFor(modelSel.value);
      if (!levels.length) {
        // 不可调档：只读显示当前配置（可能是某档位或空）。
        thinkSel.disabled = true;
        const current = node.thinking || "";
        // 当前值不在选项里时补一个只读选项，否则 select 显示空白
        if (current && ![...thinkSel.options].some((o) => o.value === current)) {
          const opt = h("option");
          opt.value = current;
          text(opt, levelLabel(current));
          thinkSel.appendChild(opt);
        }
        thinkSel.value = current;
      } else {
        thinkSel.disabled = false;
        const current = saved.thinking !== undefined ? saved.thinking : node.thinking || "";
        thinkSel.value = levels.includes(current) ? current : "";
      }
    };
    syncThinking();

    const persist = () => {
      const entry = {
        model: modelSel.value,
        thinking: thinkSel.disabled ? "" : thinkSel.value,
      };
      if (entry.model || entry.thinking) OVERRIDES[node.id] = entry;
      else delete OVERRIDES[node.id];
      saveOverrides();
    };
    modelSel.addEventListener("change", () => { syncThinking(); persist(); });
    thinkSel.addEventListener("change", persist);

    row.appendChild(modelWrap);
    row.appendChild(thinkWrap);
    host.appendChild(row);
  });
}

function collectOverrides() {
  const out = [];
  document.querySelectorAll("#roster-editor .roster-row").forEach((row) => {
    const modelSel = row.querySelector("select.r-model");
    const thinkSel = row.querySelector("select.r-thinking");
    if (!modelSel) return;
    const item = {
      node_id: modelSel.dataset.node,
      model: modelSel.value || null,
      thinking: thinkSel && !thinkSel.disabled ? thinkSel.value : null,
    };
    if (item.model || item.thinking !== null) out.push(item);
  });
  return out;
}

function renderConfigWarnings() {
  const host = $("config-warnings");
  if (!host || !META) return;
  const warnings = Array.isArray(META.warnings) ? META.warnings : [];
  if (!warnings.length) { host.classList.add("hidden"); text(host, ""); return; }
  // CLI `council config-check` 的网页等价物：启动配置的软警告逐条列出。
  text(host, warnings.map((line) => "⚠ " + line).join("\n"));
  host.classList.remove("hidden");
}

/* ------------------------------------------------------- cursor trail */

let fx = null; // 光效句柄：null 表示关闭

function applyFxSetting() {
  const enabled = localStorage.getItem("council:fx") !== "off";
  const toggle = $("fx-toggle");
  if (toggle) toggle.checked = enabled;
  if (enabled && !fx) fx = initCursorTrail();
  else if (!enabled && fx) { fx.stop(); fx = null; }
}

function initCursorTrail() {
  const canvas = $("fx-canvas");
  if (!canvas) return null;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (reduced.matches) return null;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  let raf = 0;
  const trail = [];            // 连续光拖尾（记录恒星轨迹点）
  const TRAIL_MS = 500;        // 拖尾渐隐时长
  let accent = "#4f7cff";
  let accentRGB = [79, 124, 255];
  let cx = null;
  let cy = null;               // 光标位置
  let sx = null;
  let sy = null;               // 恒星平滑跟随位置
  let frame = 0;

  const hexToRgb = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return [79, 124, 255];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };

  const readAccent = () => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    if (raw) { accent = raw; accentRGB = hexToRgb(raw); }
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    // 尺寸未变就不重设：赋值 canvas.width 会清空画布并重置变换，
    // 也会再次触发下面的 ResizeObserver，形成自我循环。
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  // 滚动条出现/消失会改变 clientWidth，却不触发 window resize。
  // 光靠 resize 事件，缓冲会停在旧尺寸，而每帧只清到「此刻」的 clientWidth，
  // 于是右缘留下一条永不擦除、越画越花的像素带——鼠标经过就留痕。
  // 盯住元素自身尺寸，并让清屏覆盖整个缓冲（见 step / stop）。
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  // 清屏必须盖住整个缓冲，而不是「此刻的 clientWidth」：
  // 缓冲尺寸与 CSS 尺寸不一致的那一瞬间，用后者清屏会把右缘一条留在画布上。
  // 临时置回单位变换，按设备像素尺寸清到底。
  const clearWholeCanvas = () => {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  };

  // 行星：淡色、适中大小、各自轨道（轨道本身不画出）
  const planets = [
    { color: "#e8a6a6", r: 4.2, orbitR: 26, theta: 0.4, omega: 0.75 },
    { color: "#e0cfa4", r: 2.6, orbitR: 36, theta: 3.3, omega: 0.9 },
    { color: "#a6bfe8", r: 5.0, orbitR: 48, theta: 2.4, omega: -0.55 },
    { color: "#a8d8b4", r: 3.4, orbitR: 64, theta: 4.2, omega: 0.45 },
    { color: "#c2c2cc", r: 3.0, orbitR: 82, theta: 5.5, omega: -0.35 },
  ].map((p) => ({ ...p, x: null, y: null, vx: 0, vy: 0 }));

  // 恒星与行星始终跟随光标
  window.addEventListener("pointermove", (event) => {
    const x = event.clientX;
    const y = event.clientY;
    if (cx === null) {
      cx = x;
      cy = y;
      sx = x;
      sy = y;
      for (const p of planets) {
        p.x = sx + Math.cos(p.theta) * p.orbitR;
        p.y = sy + Math.sin(p.theta) * p.orbitR;
      }
      return;
    }
    cx = x;
    cy = y;
  }, { passive: true });

  window.addEventListener("pointerleave", () => { /* 恒星留在原地继续发光 */ });

    // 可交互卡片区域：行星绕行到这些框内会被「挡住」（每帧擦除其覆盖像素）。
    // 卡片矩形同时供行星绘制做「边缘淡出」：行星在卡片边缘外先变透明再被
    // 擦除，避免全 alpha 撞上擦除边界被硬切成半圆残片（鼠标移到卡片/视口
    // 右缘时，缝隙里露出被切开的彩色弧段 = 用户看到的「右侧色块错乱」）。
    const cardRects = [];
    const collectCards = () => {
      cardRects.length = 0;
      document.querySelectorAll(".card, .topbar").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) cardRects.push({ l: r.x, t: r.y, r: r.x + r.width, b: r.y + r.height });
      });
    };
    // 行星中心 (x,y) 到最近卡片矩形的距离；在卡片内为 0。
    const distToCards = (x, y) => {
      let best = Infinity;
      for (const c of cardRects) {
        const dx = Math.max(c.l - x, 0, x - c.r);
        const dy = Math.max(c.t - y, 0, y - c.b);
        const d = Math.hypot(dx, dy);
        if (d < best) best = d;
      }
      return best;
    };
    const drawOccluders = () => {
      for (const c of cardRects) ctx.clearRect(c.l, c.t, c.r - c.l, c.b - c.t);
    };

    const step = () => {
    frame += 1;
    collectCards();
    clearWholeCanvas();
    const [r, g, b] = accentRGB;

    if (cx !== null) {
      // 恒星平滑跟随光标
      sx += (cx - sx) * 0.35;
      sy += (cy - sy) * 0.35;

      // 连续光拖尾：每帧记录恒星位置，形成不断渐隐的一条光线
      const now = performance.now();
      trail.push({ x: sx, y: sy, t: now });
      while (trail.length && now - trail[0].t > TRAIL_MS) trail.shift();
      if (trail.length > 1) {
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let i = 1; i < trail.length; i += 1) {
          const a = trail[i - 1];
          const c = trail[i];
          const fade = 1 - (now - c.t) / TRAIL_MS;
          // 浅蓝外辉 + 亮芯，双层描边模拟发光线条
          ctx.strokeStyle = `rgba(158,196,255,${(fade * 0.14).toFixed(3)})`;
          ctx.lineWidth = 1 + 5 * fade;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(c.x, c.y);
          ctx.stroke();
          ctx.strokeStyle = `rgba(158,196,255,${(fade * 0.6).toFixed(3)})`;
          ctx.lineWidth = 0.5 + 2 * fade;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(c.x, c.y);
          ctx.stroke();
        }
      }

      // 行星：锚点沿轨道公转，弹簧引力把行星拉向锚点——
      // 引力随轨道半径衰减（近紧远松，更有真实感）；
      // 快速移动时行星被大幅甩在身后，骤停时冲过头再缓慢回摆
      // 轨道自适应收缩：恒星（鼠标）可以自由移动到任何位置包括贴边，
      // 但行星绕恒星的轨道半径在靠近画布边缘时自动收小——轨道锚点永远
      // 不越出画布，行星因此始终完整环绕恒星、不会被 canvas 硬裁成半圆
      // 残片，也不会被弹簧拉向画布外而堆在边界排成一列。
      // （实测：边缘反弹会把行星压死在边界成一竖条，轨道收缩才能让
      //   行星在边缘处自然聚成环绕的一小圈。）
      const edgeX = Math.min(sx, canvas.clientWidth - sx);
      const edgeY = Math.min(sy, canvas.clientHeight - sy);
      // 距最近边缘 <90px 开始收小；下限 0.32 → 贴边时最外圈 ~26px，
      // 行星依然围成清晰可辨的一小圈而不是挤成一个点。
      const orbitScale = Math.max(0.32, Math.min(1, Math.min(edgeX, edgeY) / 90));
      for (const p of planets) {
        p.theta += p.omega / 60;
        const effR = Math.max(p.r * 3.2, p.orbitR * orbitScale);
        const ax = sx + Math.cos(p.theta) * effR;
        const ay = sy + Math.sin(p.theta) * effR;
        if (p.x === null) { p.x = ax; p.y = ay; }
        const gpull = 0.009 * (36 / effR); // 更弱的吸引 + 距离衰减
        p.vx += (ax - p.x) * gpull;
        p.vy += (ay - p.y) * gpull;
        p.vx *= 0.96;               // 低阻尼：惯性滑行更远、回摆更久
        p.vy *= 0.96;
        p.x += p.vx;
        p.y += p.vy;
      }

      // 恒星：淡蓝色柔光，无实心星核（光标本体）
      const pulse = 1 + Math.sin(frame * 0.03) * 0.06;
      const haloR = 16 * pulse;
      const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, haloR);
      halo.addColorStop(0, `rgba(${r},${g},${b},0.45)`);
      halo.addColorStop(0.4, `rgba(${r},${g},${b},0.16)`);
      halo.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 行星：淡色柔光 + 实心圆。
      // 靠近卡片时平滑淡出（卡片边缘外 26px 缓冲带内 alpha 线性降到 0），
      // 与 occluder 的擦除配合：行星以低 alpha 抵达擦除边界，不会留下
      // 被硬切的高对比半圆残片。
      const FADE = 26;
      for (const p of planets) {
        // 行星中心到最近卡片边缘的距离；在卡片内 d=0 → 完全不画
        const d = distToCards(p.x, p.y);
        let fade = 1;
        if (d < FADE) {
          fade = Math.max(0, d / FADE);
          if (fade <= 0.01) continue;   // 中心在卡片内：跳过，留给 occluder 处理
        }
        ctx.fillStyle = p.color;
        ctx.globalAlpha = 0.22 * fade;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 2.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1 * fade;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.globalAlpha = 1;
    // 卡片遮挡：所有元素画完后，把可交互框范围内的像素擦除——
    // 行星/拖尾/恒星进入卡片即被「挡住」
    drawOccluders();
    raf = window.requestAnimationFrame(step);
  };

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) window.cancelAnimationFrame(raf);
    else if (!reduced.matches) raf = window.requestAnimationFrame(step);
  });
  window.addEventListener("resize", resize);
  // 主题切换会改 --accent，低成本周期性跟随
  window.setInterval(readAccent, 2000);

  readAccent();
  resize();
  raf = window.requestAnimationFrame(step);
  return {
    stop: () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
      clearWholeCanvas();
    },
  };
}

/* 问号气泡显隐：JS 委托控制——原生 select 弹出层会卡住 CSS :hover，
   只靠 hover 会在鼠标移出后残留一个框。此处保证移出/点击即隐藏。 */
function bindHelpTips() {
  const hideAll = () => {
    document.querySelectorAll(".help-tip.show").forEach((node) => node.classList.remove("show"));
  };
  document.addEventListener("mouseover", (event) => {
    const tip = event.target instanceof Element ? event.target.closest(".help-tip") : null;
    if (tip) tip.classList.add("show");
    else hideAll();
  });
  document.addEventListener("mouseout", (event) => {
    if (event.target instanceof Element && event.target.closest(".help-tip")) hideAll();
  });
  document.addEventListener("pointerdown", hideAll);
  document.addEventListener("focusin", (event) => {
    hideAll();
    const tip = event.target instanceof Element ? event.target.closest(".help-tip") : null;
    if (tip) tip.classList.add("show");
  });
  document.addEventListener("focusout", hideAll);
}

/* ---------------------------------------------------------------- session */

/* ---------------------------------------------------------------- session */

let SESSION_ID = null;
let WS = null;
let seenSeqs = new Set();
let digestTimer = null;
let lastStatus = "";

const VIEWS = ["home", "new", "history", "settings", "session"];

function showView(name) {
  VIEWS.forEach((v) => {
    const node = $("view-" + v);
    if (node) node.classList.toggle("hidden", v !== name);
  });
  $("btn-back").classList.toggle("hidden", name === "home");
  if (name === "history") refreshList();
  if (name === "settings") enterSettings();
}

function banner(el, message) {
  if (!message) { el.classList.add("hidden"); text(el, ""); return; }
  text(el, message);
  el.classList.remove("hidden");
}

async function refreshDigest() {
  if (!SESSION_ID) return;
  try {
    const digest = await api(`/api/sessions/${SESSION_ID}`);
    renderDigest(digest);
  } catch (_) { /* session may have just vanished; ignore */ }
}

function scheduleDigestRefresh() {
  clearTimeout(digestTimer);
  digestTimer = setTimeout(refreshDigest, 120);
}

function renderDigest(d) {
  renderRoster(d);
  text($("session-question"), d.question || "—");
  const status = d.status || "starting";
  const chip = $("status-chip");
  chip.className = "status " + status;
  text(chip, dStatus(status));
  if (status === "error" && d.error) banner($("session-banner"), d.error);

  text($("phase-chip"), d.phase ? `${d.phase} · ${dPhase(d.phase)}` : "");
  text($("room-chip"), t("session.phase") + " R" + (d.round || 1) + " · V" + (d.version || 1));

  const finalish = status === "completed";
  const proposalHost = $("digest-proposal");
  const body = d.proposal ? (d.proposal.proposal || d.proposal.text || JSON.stringify(d.proposal)) : "";
  if (body) {
    const pre = h("div");
    pre.className = finalish ? "proposal final" : "proposal";
    text(pre, body);
    proposalHost.replaceChildren(pre);
  } else {
    proposalHost.replaceChildren(h("p", "dim"));
    text(proposalHost.firstChild, t("session.waiting"));
  }

  const extra = $("digest-extra");
  extra.replaceChildren();
  const sections = [
    ["steps", d.proposal && d.proposal.steps, t("session.steps")],
    ["assumptions", d.proposal && d.proposal.assumptions, t("session.assumptions")],
    ["risks", d.proposal && d.proposal.risks, t("session.risks")],
    ["open_questions", d.proposal && d.proposal.open_questions, t("session.questions")],
  ];
  sections.forEach(([key, items, label]) => {
    if (!Array.isArray(items) || !items.length) return;
    const title = h("h4");
    text(title, label);
    extra.appendChild(title);
    const ul = h("ul");
    items.forEach((item) => {
      const li = h("li");
      text(li, item);
      ul.appendChild(li);
    });
    extra.appendChild(ul);
  });

  const meta = $("meta-row");
  meta.replaceChildren();
  [["id", d.session_id], [t("session.selected"), d.selected], [t("session.version"), "V" + (d.version || 1)],
   [t("session.rounds"), d.rounds], [t("session.calls"), d.calls_done],
   [t("session.usage"), `${d.usage ? d.usage.input : 0}↓ ${d.usage ? d.usage.output : 0}↑`]]
    .forEach(([label, value]) => {
      if (value == null || value === "") return;
      const span = h("span");
      const code = h("code");
      text(code, `${label}: ${value}`);
      span.appendChild(code);
      meta.appendChild(span);
    });
  if (d.degraded && d.degraded.length) {
    const span = h("span");
    text(span, "⚠ " + t("session.degraded") + ": " + d.degraded.join(", "));
    meta.appendChild(span);
  }

  setLiveControls(status);
}

function setLiveControls(status) {
  const running = status === "running" || status === "starting" || status === "awaiting_user" || status === "stalled";
  const paused = status === "paused";
  $("btn-pause").disabled = !running;
  $("btn-resume").disabled = !paused;
  $("btn-stop").disabled = !(running || paused);
  lastStatus = status;
}

/* -------------------------------------------------------------- timeline */

const kindClass = (kind) => {
  if (kind === "PhaseStarted" || kind === "PhaseCompleted") return "phase";
  if (kind === "CallCompleted") return "call-ok";
  if (kind === "CallFailed") return "call-fail";
  if (kind === "NodeStateChanged" || kind === "SessionStatusChanged") return "status";
  if (kind === "Convergence" || kind === "ConfigChanged" || kind === "SessionCreated") return "system";
  return "";
};

function describeEvent(event) {
  const p = event.payload;
  switch (event.type) {
    case "SessionCreated":
      return t("ev.created") + (p.question ? ` — ${p.question}` : "");
    case "PhaseStarted": return `→ ${p.phase} ${dPhase(p.phase)}` + (p.round ? ` (R${p.round})` : "");
    case "PhaseCompleted": return `✓ ${p.phase} ${dPhase(p.phase)}` + (p.round ? ` (R${p.round})` : "");
    case "CallIssued": return `${p.node_id} @ ${p.phase} 请求 ${p.model}`;
    case "CallCompleted": return `${p.node_id} @ ${p.phase} ${p.latency_ms}ms` + (p.repaired ? ` · 修复${p.repaired}` : "");
    case "CallFailed": return `${p.node_id} @ ${p.phase} ✗ ${dKind(p.kind)} ${p.message}`;
    case "NodeStateChanged": return `${p.node_id} ${p.state}: ${p.reason || ""}`;
    case "SessionStatusChanged": return `${dStatus(p.status)}: ${p.reason || ""}`;
    case "Convergence": return t("ev.convergence");
    case "ConfigChanged": return t("ev.config") + (p.diff && p.diff.length ? ` — ${p.diff.join("; ")}` : "");
    case "UserDecision": return `${t("ev.decision")}: ${p.decision || ""}`;
    default: return event.type;
  }
}

// 流式状态行：CallChunk 每秒可达数十条，逐条追加只会刷屏——
// 同一调用只保留一行实时状态，CallCompleted 时移除
const streamLines = new Map();
const streamCounts = new Map();

function updateStreamLine(event) {
  const key = event.payload.key || "stream";
  let li = streamLines.get(key);
  if (!li) {
    li = h("li");
    const seqNode = h("span", "t-seq");
    const kind = h("span", "t-kind streaming");
    const body = h("span", "t-body stream-text");
    li.appendChild(seqNode);
    li.appendChild(kind);
    kind.textContent = "⏳ 流式接收中";
    li.appendChild(body);
    const list = $("timeline");
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    list.appendChild(li);
    if (atBottom) list.scrollTop = list.scrollHeight;
    streamLines.set(key, li);
    streamCounts.set(key, 0);
  }
  streamCounts.set(key, (streamCounts.get(key) || 0) + 1);
  const n = streamCounts.get(key);
  if (n % 5 === 1) {
    const body = li.querySelector(".stream-text");
    if (body) text(body, `${key} · 已接收 ${n} 段`);
  }
}

function clearStreamLine(key) {
  const li = streamLines.get(key);
  if (li) { li.remove(); streamLines.delete(key); streamCounts.delete(key); }
}

function appendEvent(event) {
  const seq = Number(event.seq) || 0;
  if (seq > 0) {
    if (seenSeqs.has(seq)) return false; // replay vs live duplicate
    seenSeqs.add(seq);
  }
  if (event.type === "CallChunk") {
    updateStreamLine(event);
    return true;
  }
  if (event.type === "CallCompleted") clearStreamLine(event.payload.key);
  if (event.type === "CallFailed") clearStreamLine(event.payload.key);
  const list = $("timeline");
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
  const li = h("li");
  const seqNode = h("span", "t-seq");
  text(seqNode, seq ? `#${seq}` : "");
  const bodyNode = h("span", "t-body");
  const kindNode = h("span", "t-kind " + kindClass(event.type));
  text(kindNode, describeEvent(event));
  bodyNode.appendChild(kindNode);
  const raw = event.payload && (event.payload.raw_text || event.payload.text);
  if (event.type === "CallCompleted") {
    const detail = h("div", "raw");
    const parsed = event.payload.parsed;
    const snippet = parsed && parsed.proposal ? parsed.proposal : (raw || "");
    text(detail, typeof snippet === "string" ? snippet.slice(0, 1200) : JSON.stringify(snippet).slice(0, 1200));
    bodyNode.appendChild(detail);
  }
  li.appendChild(seqNode);
  li.appendChild(bodyNode);
  list.appendChild(li);
  while (list.childElementCount > 1500) list.removeChild(list.firstChild);
  if (atBottom) list.scrollTop = list.scrollHeight;
  return true;
}

/* -------------------------------------------------------------- websocket */

function connectWS(sessionId) {
  SESSION_ID = sessionId;
  seenSeqs = new Set();
  streamLines.clear();
  streamCounts.clear();
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  WS = new WebSocket(`${scheme}://${location.host}/api/sessions/${sessionId}/ws`);
  WS.onopen = () => WS.send(JSON.stringify({ kind: "hello", since: 0 }));
  WS.onmessage = (raw) => {
    let message;
    try { message = JSON.parse(raw.data); } catch (_) { return; }
    handleWS(message);
  };
  WS.onclose = () => {
    if (SESSION_ID !== sessionId) return;
    banner($("session-banner"), t("error.network"));
  };
  WS.onerror = () => { /* onclose will surface */ };
}

function handleWS(message) {
  switch (message.kind) {
    case "replay":
      (message.events || []).forEach(appendEvent);
      scheduleDigestRefresh();
      break;
    case "event": {
      const changed = appendEvent(message.event);
      const type = message.event.type;
      if (changed && (type === "PhaseCompleted" || type === "PhaseStarted" || type === "SessionStatusChanged" || type === "Convergence")) {
        scheduleDigestRefresh();
      }
      break;
    }
    case "session_done":
      scheduleDigestRefresh();
      refreshList();
      if (message.status === "stopped" || message.status === "error" || message.status === "cancelled") {
        banner($("session-banner"), message.reason || message.status);
      }
      break;
    case "drift":
      banner($("session-banner"), t("drift.note") + " " + (message.diff || []).join("; "));
      break;
    case "ask":
      showAsk(message);
      break;
    case "error":
      banner($("session-banner"), message.message || "");
      break;
    default:
      break;
  }
}

function wsAnswer(askId, payload) {
  if (!WS || WS.readyState !== WebSocket.OPEN) return;
  WS.send(JSON.stringify({ kind: "answer", ask_id: askId, payload }));
}

function wsAction(action, extra = {}) {
  if (!WS || WS.readyState !== WebSocket.OPEN) return;
  WS.send(JSON.stringify({ kind: "action", action, ...extra }));
}

/* ------------------------------------------------------------------- asks */

let activeAsk = null;

/** 「换适配器」下拉的候选：适配器名 + 说明。
 *
 * 数据源有两类，因为它们等价（工厂先按适配器名查，查不到再按厂商声明的协议查）：
 *   - 适配器本身：openai_api / anthropic_api / google_api / cli_session / generic_http / fake
 *   - 已声明协议的厂商（如 deepseek / zhipu / moonshot），它们自带 base_url 与密钥变量名
 */
function buildAdapterChoices() {
  const seen = new Map();
  const BUILTIN = ["openai_api", "anthropic_api", "google_api", "cli_session", "generic_http", "fake"];
  BUILTIN.forEach((name) => seen.set(name, { value: name, label: name, group: t("ask.adapters.builtin") }));
  (MODELS ? MODELS.providers : []).forEach((provider) => {
    const kind = provider.adapter || provider.id;
    if (kind && !seen.has(kind)) {
      seen.set(kind, { value: kind, label: kind, group: t("ask.adapters.protocol") });
    }
    // 厂商名本身也可作为值：工厂会解析到它声明的协议
    if (!seen.has(provider.id)) {
      seen.set(provider.id, {
        value: provider.id,
        label: `${provider.id} — ${provider.display}`,
        group: t("ask.adapters.vendor"),
        note: kind !== provider.id ? `${t("ask.adapters.uses")} ${kind}` : "",
      });
    }
  });
  return [...seen.values()];
}

/** 「换模型」下拉的候选：只给此刻真的能用的模型，按厂商分组。 */
function buildModelChoices() {
  const groups = [];
  (MODELS ? MODELS.providers : []).forEach((provider) => {
    if (provider.available === false) return;
    const models = provider.models.filter((m) => m.usable !== false);
    if (!models.length) return;
    groups.push({
      display: provider.display,
      items: models.map((m) => ({ value: m.id, label: m.display || m.id })),
    });
  });
  return groups;
}

/** 当前节点的适配器（用于在换适配器时提示模型是否匹配）。 */
function currentNodeAdapter(nodeId) {
  const el = document.querySelector(`select.r-model[data-node="${nodeId}"]`);
  if (!el) return "";
  const row = el.closest(".roster-row");
  return row ? (row.dataset.adapter || "") : "";
}

/** 渲染一个可搜索展开的分组下拉（复用 mp-* 样式），返回 {el, getValue}。 */
function buildChoicePicker(items, groups, onPick) {
  const wrap = h("div", "mp-wrap ask-picker");
  const trigger = h("button", "mp-trigger");
  trigger.type = "button";
  const panel = h("div", "mp-panel hidden");
  let current = "";

  const paint = () => {
    text(trigger, current || items.placeholder || "…");
    panel.querySelectorAll(".mp-opt").forEach((o) => {
      o.classList.toggle("selected", o.dataset.value === current);
    });
  };

  const rebuild = () => {
    panel.replaceChildren();
    (groups || []).forEach((group) => {
      const head = h("div", "mp-group-h");
      text(head, group.display);
      panel.appendChild(head);
      group.items.forEach((it) => {
        const btn = h("button", "mp-opt");
        btn.type = "button";
        btn.dataset.value = it.value;
        text(btn, it.note ? `${it.label}  ·  ${it.note}` : it.label);
        btn.addEventListener("click", () => {
          current = it.value;
          paint();
          onPick(it.value);
          panel.classList.add("hidden");
        });
        panel.appendChild(btn);
      });
    });
    paint();
  };

  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    const opening = panel.classList.contains("hidden");
    closePanels();
    if (opening) {
      rebuild();
      panel.classList.remove("hidden");
    }
  });
  wrap.addEventListener("click", (event) => event.stopPropagation());
  wrap.appendChild(trigger);
  wrap.appendChild(panel);
  return { el: wrap, getValue: () => current, setValue: (v) => { current = v; paint(); } };
}

/** 模型条目右侧的思考档位徽标。
 *
 * 数据来自 /api/models：thinking（该模型是否支持思考）+ thinking_levels（档位表）。
 * 不支持思考的也显式标出来——"没有档位"本身是用户要判断的信息，
 * 留空白会让人以为是界面没加载出来。
 */
/** 按 model id 在 /api/models 里查它的目录信息（含 thinking_levels）。 */
function findModelInfo(modelId) {
  if (!modelId || !MODELS) return null;
  for (const provider of MODELS.providers) {
    const hit = (provider.models || []).find((m) => m.id === modelId);
    if (hit) return hit;
  }
  return null;
}

function thinkingBadge(model) {
  const wrap = h("span", "mp-badge");
  const levels = Array.isArray(model.thinking_levels) ? model.thinking_levels : [];
  if (!model.thinking || !levels.length) {
    wrap.classList.add("mp-badge-none");
    text(wrap, t("picker.no_thinking"));
    return wrap;
  }
  // 三档以内全列；更多则列前两个 + 「+N」，避免长到撑破一行
  const shown = levels.length <= 3 ? levels : levels.slice(0, 2);
  text(wrap, shown.map((lv) => t("roster.level." + lv) === "roster.level." + lv ? lv : lv).join(" / "));
  if (levels.length > 3) {
    const more = h("span", "mp-badge-more");
    text(more, `+${levels.length - shown.length}`);
    wrap.appendChild(more);
  }
  wrap.title = levels.join(" / ");
  return wrap;
}

const ACTION_LABELS = ["retry", "wait", "switch_model", "switch_adapter", "drop_node", "abort"];

/** 在 ask 面板里挂出「换模型 / 换适配器」的选择器。 */
function mountChoicePicker(kind, ask) {
  const box = $("ask-body");
  const sendBtn = document.querySelector("#ask-body .primary");
  const old = document.getElementById("__ask-picker");
  if (old) old.remove();

  const holder = h("div", "ask-picker-holder");
  holder.id = "__ask-picker";

  let picker;
  if (kind === "switch_adapter") {
    const items = buildAdapterChoices();
    const groups = [];
    const byGroup = new Map();
    items.forEach((it) => {
      if (!byGroup.has(it.group)) {
        byGroup.set(it.group, { display: it.group, items: [] });
        groups.push(byGroup.get(it.group));
      }
      byGroup.get(it.group).items.push(it);
    });
    picker = buildChoicePicker({ placeholder: t("ask.switch_adapter.ph") }, groups, (value) => {
      holder.dataset.value = value;
      const kindOf = (MODELS ? MODELS.providers : []).find((p) => p.id === value);
      const protocol = kindOf ? (kindOf.adapter || kindOf.id) : value;
      const noteEl = holder.querySelector(".ask-note");
      if (noteEl) {
        text(noteEl, t("ask.adapter.note").replace("{adapter}", value).replace("{protocol}", protocol));
      }
    });
  } else {
    const groups = buildModelChoices();
    picker = buildChoicePicker({ placeholder: t("ask.switch_model.ph") }, groups, (value) => {
      holder.dataset.value = value;
    });
  }

  holder.appendChild(picker.el);
  const noteEl = h("p", "hint ask-note");
  text(noteEl, kind === "switch_adapter" ? t("ask.adapter.hint") : t("ask.model.hint"));
  holder.appendChild(noteEl);
  box.appendChild(holder);

  if (sendBtn) sendBtn.classList.remove("hidden");
  const cancelBtn = document.querySelector("#ask-body .chip");
  if (cancelBtn) cancelBtn.classList.remove("hidden");
}

function renderAskButtons(ask) {
  const box = $("ask-body");
  box.replaceChildren();
  const options = h("div", "ask-options");
  const inputs = h("div", "ask-actions");
  const input = h("input");
  input.type = "text";
  input.className = "hidden";
  const send = h("button", "primary");
  text(send, t("ask.send"));
  const cancel = h("button", "chip");
  text(cancel, t("act.cancel"));

  function enableInput() {
    input.classList.remove("hidden");
    send.classList.remove("hidden");
    cancel.classList.add("hidden");
    input.focus();
  }

  if (ask.type === "failure") {
    // 暂停/恢复按钮已覆盖「等待」语义；这里不再提供以免与会话级暂停混淆
    const map = { retry: "act.retry", switch_model: "act.switch_model", switch_adapter: "act.switch_adapter", drop_node: "act.drop_node", abort: "act.abort" };
    (ask.ask.available || []).forEach((value) => {
      const button = h("button");
      text(button, t(map[value] || value));
      button.addEventListener("click", () => {
        // 换模型 / 换适配器：给可选项而不是让人凭空敲名字
        if (value === "switch_model" || value === "switch_adapter") {
          activeAsk.pendingValue = value;
          mountChoicePicker(value, ask);
          return;
        }
        wsAnswer(activeAsk.ask_id, { action: value });
        closeAsk();
      });
      options.appendChild(button);
    });
  } else if (ask.type === "select") {
    (ask.ask.candidates || []).forEach((nodeId) => {
      const button = h("button");
      text(button, nodeId);
      button.addEventListener("click", () => { wsAnswer(ask.ask_id, { node_id: nodeId }); closeAsk(); });
      options.appendChild(button);
    });
  } else if (ask.type === "decision") {
    input.classList.remove("hidden");
    input.placeholder = t("ask.decision.title") + "…";
    send.classList.remove("hidden");
  }

  send.addEventListener("click", () => {
    // 换模型 / 换适配器走选择器，其余仍用文本框
    const pickerEl = document.querySelector("#__ask-picker .mp-trigger");
    if (pickerEl && activeAsk.pendingValue) {
      const holder = document.getElementById("__ask-picker");
      const chosen = holder && holder.dataset.value ? holder.dataset.value : "";
      if (!chosen) { banner($("ask-error"), t("ask.error.missing")); return; }
      const payload = { action: activeAsk.pendingValue };
      if (activeAsk.pendingValue === "switch_model") payload.model = chosen;
      else payload.adapter = chosen;
      wsAnswer(activeAsk.ask_id, payload);
      closeAsk();
      return;
    }
    const value = input.value.trim();
    if (!value) { banner($("ask-error"), t("ask.error.missing")); return; }
    if (activeAsk.pendingValue) {
      const payload = { action: activeAsk.pendingValue };
      if (activeAsk.pendingValue === "switch_model") payload.model = value;
      else payload.adapter = value;
      wsAnswer(activeAsk.ask_id, payload);
    } else {
      wsAnswer(activeAsk.ask_id, { text: value });
    }
    closeAsk();
  });
  cancel.addEventListener("click", closeAsk);
  // 选主案：必须选一个候选——30 分钟后自动兜底取首个；不再提供「保持等待」按钮
  // 失败弹窗：动作按钮里已有「终止会议」，取消按钮冗余——一并隐藏
  if (ask.type === "select" || ask.type === "failure") {
    cancel.classList.add("hidden");
    // 选主案需要阅读各候选方案：弹窗浮动左下角、去掉全屏遮罩
    if (ask.type === "select") {
      const overlay = $("ask-overlay");
      overlay.classList.add("ask-select-mode");
    }
  }

  box.appendChild(options);
  if (ask.type !== "select") box.appendChild(inputs);
  inputs.appendChild(input);
  inputs.appendChild(send);
  if (ask.type !== "decision") inputs.appendChild(cancel);
  banner($("ask-error"), "");
}

function showAsk(ask) {
  activeAsk = ask;
  $("ask-overlay").classList.remove("hidden");
  const title = ask.type === "failure" ? t("ask.failure.title") : ask.type === "select" ? t("ask.select.title") : t("ask.decision.title");
  text($("ask-title"), title);
  const detail = ask.ask || {};
  const line = ask.type === "failure"
    ? `${detail.node_id} @ ${detail.phase}：${dKind(detail.kind)} — ${detail.message}`
    : ask.type === "decision" ? detail.question || "" : detail.reason || "";
  text($("ask-detail"), line);
  renderAskButtons(ask);
}

function closeAsk() {
  $("ask-overlay").classList.remove("ask-select-mode");
  activeAsk = null;
  $("ask-overlay").classList.add("hidden");
}

/* ----------------------------------------------------------------- actions */

async function postAction(action, body = {}) {
  try {
    await api(`/api/sessions/${SESSION_ID}/actions`, { method: "POST", body: JSON.stringify({ action, ...body }) });
  } catch (err) {
    banner($("session-banner"), err.message);
  }
}

function bindActions() {
  $("btn-pause").addEventListener("click", () => postAction("pause"));
  $("btn-resume").addEventListener("click", () => postAction("resume"));
  $("btn-stop").addEventListener("click", () => { if (confirm(t("act.stop") + "?")) postAction("stop"); });
  // 失败策略与导出格式已移到设置；这里只把当前设置反映到导出链接与提示气泡
  $("btn-export").addEventListener("click", () => {
    $("btn-export").href = `/api/sessions/${SESSION_ID}/export?raw=${EXPORT_RAW ? "true" : "false"}`;
  });
}

/* ------------------------------------------------------------------- lists */

// 最近一次拉到的会话列表；检索在客户端过滤它，不再请求服务端。
let SESSION_ROWS = [];

/** 会话检索：按会议主题（问题原文）与会议时间（更新日期）过滤。
 *  两个条件可单用也可合用；日期按「天」包含边界，与本地时区一致。 */
function filterSessions(rows) {
  const topic = ($("search-topic").value || "").trim().toLowerCase();
  const from = $("search-from").value;
  const to = $("search-to").value;
  return rows.filter((row) => {
    if (topic && !(row.question || "").toLowerCase().includes(topic)) return false;
    const day = (row.updated_at || "").slice(0, 10);
    if (from && (!day || day < from)) return false;
    if (to && (!day || day > to)) return false;
    return true;
  });
}

function renderSessionList() {
  const list = $("session-list");
  const rows = filterSessions(SESSION_ROWS);
  list.replaceChildren();
  if (!rows.length) {
    const empty = h("p", "dim");
    // 区分「本来就没有会话」与「检索没命中」——两者的下一步不一样
    text(empty, SESSION_ROWS.length ? t("search.empty") : t("list.empty"));
    list.appendChild(empty);
  }
  rows.forEach((row) => {
      const div = h("div", "session-row");
      const q = h("span", "q");
      // 历史列表严格限长：超长问题截到 ~32 字符并以 … 代替，
      // 完整原文放进 title 悬停可见（配合 CSS ellipsis 双保险）。
      const rawQ = row.question || row.session_id;
      q.title = rawQ;
      text(q, rawQ.length > 32 ? rawQ.slice(0, 32) + "…" : rawQ);
      const chip = h("span", "status " + (row.status || ""));
      text(chip, dStatus(row.status || "running"));
      const when = h("span", "when");
      text(when, (row.updated_at || "").replace("T", " ").slice(0, 16));
      const actions = h("span", "row gap");
      const openBtn = h("button", "chip");
      text(openBtn, t("list.open"));
      openBtn.addEventListener("click", () => openSession(row.session_id));
      actions.appendChild(openBtn);
      if (row.status === "paused" || row.status === "stopped" || row.status === "error") {
        const resumeBtn = h("button", "chip");
        text(resumeBtn, t("list.resume"));
        resumeBtn.addEventListener("click", async () => {
          try {
            await api(`/api/sessions/${row.session_id}/resume`, { method: "POST", body: JSON.stringify({ question: "" }) });
            openSession(row.session_id);
          } catch (err) {
            banner($("session-banner"), err.message);
            showView("session");
          }
        });
        actions.appendChild(resumeBtn);
      }
      const deleteBtn = h("button", "chip danger");
      text(deleteBtn, t("list.delete"));
      deleteBtn.addEventListener("click", async () => {
        if (!confirm(t("list.delete.confirm"))) return;
        try {
          await api(`/api/sessions/${row.session_id}`, { method: "DELETE" });
          if (SESSION_ID === row.session_id) {
            SESSION_ID = null;
            if (WS) { WS.close(); WS = null; }
            showView("history");
          }
          refreshList();
        } catch (err) {
          banner($("session-banner"), err.message);
        }
      });
      actions.appendChild(deleteBtn);
      div.appendChild(q);
      div.appendChild(chip);
      div.appendChild(when);
      div.appendChild(actions);
      list.appendChild(div);
  });
}

async function refreshList() {
  try {
    const data = await api("/api/sessions");
    SESSION_ROWS = data.sessions || [];
    renderSessionList();
    updateSearchSummary();
  } catch (_) { /* backend may be starting */ }
}

/** 检索结果计数；无筛选条件时不说话，避免日常多一行噪声。 */
function updateSearchSummary() {
  const el = $("search-summary");
  const active = $("search-topic").value.trim() || $("search-from").value || $("search-to").value;
  if (!active) { text(el, ""); return; }
  text(el, t("search.summary").replace("{n}", filterSessions(SESSION_ROWS).length));
}

function bindSearch() {
  const inputs = ["search-topic", "search-from", "search-to"];
  inputs.forEach((id) => {
    $(id).addEventListener("input", () => { renderSessionList(); updateSearchSummary(); });
  });
  $("search-clear").addEventListener("click", () => {
    inputs.forEach((id) => { $(id).value = ""; });
    renderSessionList();
    updateSearchSummary();
  });
}

function openSession(sessionId) {
  showView("session");
  banner($("session-banner"), "");
  $("timeline").replaceChildren();
  renderDigest({ status: "starting", question: "…", session_id: sessionId, rounds: 0, calls_done: 0, usage: { input: 0, output: 0 } });
  connectWS(sessionId);
}

/* ------------------------------------------------------------------- start */

async function submitNewSession(event) {
  event.preventDefault();
  const question = $("question").value.trim();
  const files = [...$("files").files].map((file) => ({ name: file.name, content: "" }));
  $("btn-start").disabled = true;
  text($("btn-start"), t("new.running"));
  banner($("new-error"), "");
  try {
    // Read file contents with the text reader; binary/encoding failures are
    // rejected by the server-side gate anyway.
    for (let i = 0; i < files.length; i += 1) {
      files[i].content = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error(files[i].name));
        reader.readAsText($("files").files[i]);
      });
    }
    const created = await api("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ question, files, overrides: collectOverrides(), tuning: collectTuning() }),
    });
    $("question").value = "";
    $("files").value = "";
    renderFileList([]);
    openSession(created.session_id);
  } catch (err) {
    banner($("new-error"), `${t("new.error.http")}: ${err.message}`);
    showView("new");
  } finally {
    $("btn-start").disabled = false;
    text($("btn-start"), t("new.start"));
  }
}

function renderFileList(files) {
  const list = $("file-list");
  list.replaceChildren();
  files.forEach((file) => {
    const li = h("li");
    text(li, `${file.name}（${(file.size / 1024).toFixed(1)} KiB）`);
    list.appendChild(li);
  });
}

/* ------------------------------------------------------------------- keys */

const CUSTOM_KEYS_KEY = "council:customkeys";

function customKeyNames() {
  try {
    const list = JSON.parse(localStorage.getItem(CUSTOM_KEYS_KEY) || "[]");
    return Array.isArray(list) ? list.filter((name) => typeof name === "string") : [];
  } catch (_) { return []; }
}

function storeCustomNames(names) {
  try { localStorage.setItem(CUSTOM_KEYS_KEY, JSON.stringify(names)); } catch (_) { /* private mode */ }
}

function sourceLabel(source) { return t("keys.source." + source); }

async function keyStatus(name) {
  try {
    const status = await api(`/api/keys/${encodeURIComponent(name)}`);
    return status.source || "unset";
  } catch (_) { return "unset"; }
}

async function enterSettings() {
  banner($("keys-error"), "");
  loadUpdates();
  const rows = [];
  try {
    const overview = await api("/api/keys");
    (overview.presets || []).forEach((preset) => {
      rows.push({
        name: preset.name,
        label: t(preset.label || "keys.vendor.custom"),
        status: (overview.statuses || {})[preset.name] || "unset",
      });
    });
  } catch (err) {
    banner($("keys-error"), `${t("keys.error.save")}: ${err.message}`);
  }
  for (const name of customKeyNames()) {
    if (rows.some((row) => row.name === name)) continue;
    rows.push({ name, status: await keyStatus(name) });
  }
  renderKeyRows(rows);
}

function renderKeyRows(rows) {
  const host = $("keys-list");
  host.replaceChildren();
  rows.forEach((row) => {
    const div = h("div", "key-row");
    const nameBox = h("div", "k-name");
    text(nameBox, row.name);
    if (row.label) {
      const small = h("small");
      text(small, row.label);
      nameBox.appendChild(small);
    }
    const input = h("input");
    input.type = "password";
    input.autocomplete = "new-password";
    input.placeholder = "sk-…";
    const source = h("span", "source " + row.status);
    text(source, sourceLabel(row.status));
    const save = h("button", "chip");
    text(save, t("keys.save"));
    // 垃圾桶图标按钮：与输入框同行，不再独占一行把列表撑高
    const del = h("button", "icon-btn");
    del.type = "button";
    del.title = t("keys.delete");
    del.setAttribute("aria-label", t("keys.delete"));
    del.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M3 6h18"/><path d="M8 6V4h8v2"/>' +
      '<path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
    const shadow = h("div", "shadow-note hidden");
    text(shadow, t("keys.shadowed"));
    save.addEventListener("click", async () => {
      const value = input.value.trim();
      if (!value) return;
      save.disabled = true;
      try {
        const result = await api("/api/keys", {
          method: "POST",
          body: JSON.stringify({ name: row.name, value }),
        });
        const status = result.source || "keyring";
        source.className = "source " + status;
        text(source, sourceLabel(status));
        shadow.classList.toggle("hidden", !result.shadowed);
        banner($("keys-error"), "");
        input.value = "";
      } catch (err) {
        banner($("keys-error"), `${t("keys.error.save")}: ${err.message}`);
      } finally {
        save.disabled = false;
      }
    });
    del.addEventListener("click", async () => {
      if (!confirm(t("keys.delete.confirm"))) return;
      try {
        await api(`/api/keys/${encodeURIComponent(row.name)}`, { method: "DELETE" });
        storeCustomNames(customKeyNames().filter((name) => name !== row.name));
        await enterSettings();
      } catch (err) {
        banner($("keys-error"), `${t("keys.error.save")}: ${err.message}`);
      }
    });
    div.appendChild(nameBox);
    div.appendChild(source);
    div.appendChild(input);
    div.appendChild(save);
    div.appendChild(del);
    div.appendChild(shadow);
    host.appendChild(div);
  });
}

async function addCustomKey() {
  const name = $("keys-custom-name").value.trim();
  const value = $("keys-custom-value").value.trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    banner($("keys-error"), t("keys.error.badname"));
    return;
  }
  if (!value) return;
  try {
    await api("/api/keys", { method: "POST", body: JSON.stringify({ name, value }) });
    const names = customKeyNames();
    if (!names.includes(name)) {
      names.push(name);
      storeCustomNames(names);
    }
    $("keys-custom-name").value = "";
    $("keys-custom-value").value = "";
    banner($("keys-error"), "");
    await enterSettings();
  } catch (err) {
    banner($("keys-error"), `${t("keys.error.save")}: ${err.message}`);
  }
}

/* ------------------------------------------------------------ CLI diagnostics */

function renderDiagnostics(items) {
  const host = $("diag-list");
  if (!host) return;
  if (!items || !items.length) {
    text(host, "");
    return;
  }
  host.replaceChildren();
  for (const it of items) {
    const row = h("div", "diag-row");
    const name = h("span", "diag-name");
    text(name, it.name);
    row.appendChild(name);
    if (!it.installed) {
      const tag = h("span", "diag-tag bad");
      text(tag, t("diag.missing"));
      row.appendChild(tag);
    } else {
      const tag = h("span", "diag-tag good");
      text(tag, `${t("diag.installed")}${it.version ? " · " + it.version : ""}`);
      row.appendChild(tag);
      if (it.authenticated === true) {
        const a = h("span", "diag-tag good");
        text(a, t("diag.authed"));
        row.appendChild(a);
      } else if (it.authenticated === false) {
        const a = h("span", "diag-tag bad");
        text(a, t("diag.unauth") + (it.auth_detail ? " · " + it.auth_detail : ""));
        row.appendChild(a);
      } else if (it.authenticated === null && it.auth_detail) {
        const a = h("span", "diag-tag warn");
        text(a, t("diag.auth_unknown") + " · " + it.auth_detail);
        row.appendChild(a);
      }
      if (it.error) {
        const e = h("div", "diag-error");
        text(e, it.error);
        row.appendChild(e);
      }
    }
    host.appendChild(row);
  }
}

async function runDiagnostics() {
  const btn = $("btn-diagnostics");
  btn.disabled = true;
  try {
    const data = await api("/api/diagnostics");
    renderDiagnostics(data.clis || []);
  } catch (err) {
    const host = $("diag-list");
    text(host, err.message);
  } finally {
    btn.disabled = false;
  }
}

/* ------------------------------------------------------ model list updates */

function renderUpdates(payload) {
  const statusHost = $("updates-status");
  const listHost = $("updates-list");
  if (!statusHost || !listHost) return;
  listHost.replaceChildren();

  if (payload.last_error) {
    text(statusHost, t("updates.error").replace("{error}", payload.last_error));
  } else if (payload.last_check_at) {
    const report = payload.report || {};
    text(
      statusHost,
      t("updates.last")
        .replace("{when}", payload.last_check_at)
        .replace("{n}", String(report.new_total || 0))
    );
  } else {
    text(statusHost, t("updates.never"));
  }

  const report = payload.report;
  if (!report || !Array.isArray(report.providers)) return;
  report.providers.forEach((p) => {
    // 无事发生的厂商不必占位，否则列表里全是「无新模型」的噪声
    if (!p.new.length && p.status === "ok") return;
    const row = h("div", "diag-row");
    const name = h("span", "diag-name");
    text(name, p.display || p.provider);
    row.appendChild(name);

    const cls = p.status === "ok" ? "good" : p.status === "error" ? "bad" : "warn";
    const tag = h("span", "diag-tag " + cls);
    text(tag, t("updates.status." + p.status));
    row.appendChild(tag);

    if (p.new.length) {
      const count = h("span", "diag-tag good");
      text(count, t("updates.new").replace("{n}", String(p.new.length)));
      row.appendChild(count);
    }
    if (p.status !== "ok" && p.detail) {
      const detail = h("div", "diag-error");
      text(detail, p.detail);
      row.appendChild(detail);
    }
    listHost.appendChild(row);
  });
}

async function loadUpdates() {
  try {
    const data = await api("/api/updates");
    const toggle = $("updates-toggle");
    if (toggle) toggle.checked = !!data.enabled;
    const btn = $("btn-updates-refresh");
    if (btn) btn.disabled = !data.enabled;
    renderUpdates(data);
  } catch (_) {
    /* 设置面板取不到状态时保持沉默，不影响开会 */
  }
}

async function toggleUpdates(enabled) {
  const btn = $("btn-updates-refresh");
  try {
    const data = await api("/api/updates/enabled", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
    if (btn) btn.disabled = !data.enabled;
    renderUpdates(data);
  } catch (err) {
    const host = $("updates-status");
    if (host) text(host, err.message);
  }
}

async function refreshUpdates() {
  const btn = $("btn-updates-refresh");
  const host = $("updates-status");
  if (!btn) return;
  btn.disabled = true;
  if (host) text(host, t("updates.running"));
  try {
    const data = await api("/api/updates/refresh", { method: "POST" });
    renderUpdates(data);
    // 新模型必须立刻出现在阵容编辑器的下拉里：重取注册表目录并重建编辑器，
    // 否则用户要点「刷新」之后重启服务才看得到——那正是这个功能要消掉的摩擦。
    try {
      MODELS = await api("/api/models");
      renderRosterEditor();
    } catch (_) {
      /* 目录重取失败不影响已写入的覆盖层，下次开面板会自然看到 */
    }
  } catch (err) {
    if (host) text(host, err.message);
  } finally {
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------------- boot */

function syncLangSeg() {
  document.querySelectorAll("#lang-seg .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.lang === LANG);
  });
}

function switchLang(lang) {
  LANG = lang === "en" ? "en" : "zh";
  localStorage.setItem("council:lang", LANG);
  loadLocale(LANG).then(() => {
    // 明暗切换已改到顶栏的太阳/月亮按钮，主题下拉框不再存在
    fetchThemes();
    refreshList();
    if (SESSION_ID) refreshDigest();
    else renderRoster();
    renderRosterEditor();
    renderConfigWarnings();
    renderPolicyOptions();
    applyExportRaw();
    syncLangSeg();
  });
}

const POLICY_VALUES = ["continue", "pause", "ask_user"];
/** 把导出格式设置同步到「设置页复选框」与「会议页只读提示」两处。 */
function applyExportRaw() {
  const cb = $("raw-toggle");
  if (cb) cb.checked = EXPORT_RAW;
  const chip = $("raw-chip");
  if (chip) text(chip, t(EXPORT_RAW ? "settings.raw.on" : "settings.raw.off"));
}

/** 失败策略下拉：设置页的（新建会话默认值）与弹窗里的（临时选择）共用同一批选项。 */
function renderPolicyOptions() {
  const select = $("tune-policy");
  if (!select) return;
  select.replaceChildren();
  POLICY_VALUES.forEach((value) => {
    const option = h("option");
    option.value = value;
    text(option, t("ask.policy." + value));
    select.appendChild(option);
  });
  select.value = TUNING.policy || "ask_user";
}

function renderTuningInputs() {
  const idle = $("tune-idle");
  const total = $("tune-total");
  const retries = $("tune-retries");
  const policy = $("tune-policy");
  if (!idle || !retries) return;
  idle.value = TUNING.idle_s > 0 ? TUNING.idle_s : 90;
  if (total) total.value = TUNING.total_s > 0 ? TUNING.total_s : 900;
  retries.value = TUNING.max_retries >= 0 ? TUNING.max_retries : 3;
  if (policy) policy.value = TUNING.policy || "ask_user";
}

function bindTuningInputs() {
  const idle = $("tune-idle");
  const total = $("tune-total");
  const retries = $("tune-retries");
  const policy = $("tune-policy");
  if (idle) idle.addEventListener("change", () => {
    TUNING.idle_s = Math.max(10, Math.min(3600, Number(idle.value) || 90));
    idle.value = TUNING.idle_s;
    saveTuning();
  });
  if (total) total.addEventListener("change", () => {
    TUNING.total_s = Math.max(60, Math.min(7200, Number(total.value) || 900));
    total.value = TUNING.total_s;
    saveTuning();
  });
  if (policy) policy.addEventListener("change", () => {
    TUNING.policy = policy.value;
    saveTuning();
  });
  if (retries) retries.addEventListener("change", () => {
    TUNING.max_retries = Math.max(0, Math.min(10, Number(retries.value) || 3));
    retries.value = TUNING.max_retries;
    saveTuning();
  });
}

function bindBoot() {
  // 入口页是家：「返回」回那里（品牌名已从导航栏去掉）。入口三张卡片由同一份
  // 委托接管（点击 + 回车/空格）。
  $("btn-back").addEventListener("click", () => { closeAsk(); showView("home"); });
  document.querySelectorAll(".nav-card[data-goto]").forEach((card) => {
    const go = () => { closeAsk(); showView(card.dataset.goto); };
    card.addEventListener("click", go);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); go(); }
    });
  });
  // 点面板以外就收起；但要点开的那个（或正在用的那个）面板保留
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const keep = event.target.closest(".mp-wrap");
    document.querySelectorAll(".mp-panel").forEach((node) => {
      if (!keep || !keep.contains(node)) node.classList.add("hidden");
    });
  });
  // 明暗：右上角太阳/月亮分段开关；高对比仍走设置页
  $("theme-light").addEventListener("click", () => applyBuiltin("light"));
  $("theme-dark").addEventListener("click", () => applyBuiltin("dark"));
  // 语言：右上角 中文/EN 分段开关
  syncLangSeg();
  document.querySelectorAll("#lang-seg .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchLang(btn.dataset.lang));
  });
  // 明暗切换在顶栏的太阳/月亮按钮；主题下拉与导入导出已随外观分组移除
  $("files").addEventListener("change", () => renderFileList([...$("files").files]));
  $("new-form").addEventListener("submit", submitNewSession);
  $("btn-start").disabled = false;

  // Settings is now a page of its own (entered from the hub), not an overlay.
  $("fx-toggle").addEventListener("change", () => {
    localStorage.setItem("council:fx", $("fx-toggle").checked ? "on" : "off");
    applyFxSetting();
  });

  // 导出格式：设置里的偏好，会议页只读反映（不再在会话页切换）
  $("raw-toggle").addEventListener("change", () => {
    EXPORT_RAW = $("raw-toggle").checked;
    saveExportRaw();
    applyExportRaw();
  });

  // Keys section (lives inside settings)
  $("btn-keys-custom").addEventListener("click", addCustomKey);
  $("keys-custom-value").addEventListener("keydown", (event) => {
    if (event.key === "Enter") addCustomKey();
  });

  $("btn-diagnostics").addEventListener("click", runDiagnostics);
  $("updates-toggle").addEventListener("change", (event) => toggleUpdates(event.target.checked));
  $("btn-updates-refresh").addEventListener("click", refreshUpdates);

  bindSearch();
  bindActions();
}

async function boot() {
  initSavedTheme();
  bindBoot();
  bindHelpTips();
  applyFxSetting();
  bindTuningInputs();
  renderTuningInputs();
  await loadLocale(LANG);
  await fetchThemes();
  // 必须在 loadLocale 之后：它要给会话页的只读提示写文案，
  // 早于译文加载会把 i18n 键名直接写到界面上（settings.raw.off）
  applyExportRaw();
  try {
    META = await api("/api/meta");
    try { MODELS = await api("/api/models"); } catch (_) { MODELS = null; }
    renderRoster();
    renderRosterEditor();
    renderConfigWarnings();
    renderPolicyOptions();
  } catch (_) { /* meta unavailable */ }
  // No refreshList() here: showView("history") already refreshes it, and both
  // calling it issued the same GET twice on every page load.
  showView("home");
}

document.addEventListener("DOMContentLoaded", boot);
