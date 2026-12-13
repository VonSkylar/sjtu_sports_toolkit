import { chinaDate, chinaTime, addDays, defaultDateText, parseDates, validateConfig } from "./rules.js";
const $ = (id) => document.getElementById(id);
const unique = (items) => [...new Set(items)];
const storage = chrome.storage.local;
let venues = [],
  store = {},
  mode = "monitor",
  profile = null,
  fields = [],
  times = [],
  groups = [],
  active = false,
  busy = false,
  cooling = false;
let configKey = "",
  logText = "",
  syncing = false,
  useDefaultDates = true;
async function rpc(type, params = {}) {
  const reply = await chrome.runtime.sendMessage({ type, ...params });
  if (!reply?.ok) throw Error(reply?.error || "请重新打开助手");
  return reply.data;
}
function error(msg = "") {
  $("error").hidden = !msg;
  $("error").textContent = msg;
  if (msg) $("error").scrollIntoView({ block: "nearest" });
}
function on(id, fn, event = "click") {
  $(id).addEventListener(event, async () => {
    error();
    try {
      await fn();
    } catch (e) {
      error(e.message);
    }
  });
}
function options(id, items, want) {
  const select = $(id);
  select.replaceChildren(
    ...items.map((item) => (Array.isArray(item) ? new Option(item[1], item[0]) : new Option(item, item))),
  );
  if ([...select.options].some((o) => o.value === want)) select.value = want;
}
const current = () => venues.find((v) => v.id === $("venue").value);
function selection() {
  const v = current(),
    motion = v?.motions.find((m) => m.name === $("sport").value);
  if (!motion) throw Error("该场馆暂未提供可预约项目");
  return { id: v.id, name: v.name, motion };
}
function catalog(want = {}) {
  options("campus", unique(venues.map((v) => v.campus)), want.campus || $("campus").value);
  const local = venues.filter((v) => v.campus === $("campus").value);
  const sports = unique(local.flatMap((v) => v.motions.map((m) => m.name)));
  options("sport", sports.length ? sports : [["", "暂无项目"]], want.sport || $("sport").value || "网球");
  const matches = local.filter((v) => !sports.length || v.motions.some((m) => m.name === $("sport").value));
  options(
    "venue",
    matches.map((v) => [v.id, v.name]),
    want.venue || $("venue").value,
  );
  load();
}
function draft() {
  return {
    campus: $("campus").value,
    sport: $("sport").value,
    venue: $("venue").value,
    mode,
    fields,
    times,
    useDefaultDates,
    dateText: useDefaultDates ? defaultDateText() : $("dates").value,
    interval: Number($("interval").value),
    ahead: Number($("ahead").value),
    releaseTime: $("release").value.length === 5 ? $("release").value + ":00" : $("release").value,
    autoOrder: $("auto").checked,
  };
}
function persist() {
  if (!configKey) return;
  const value = draft();
  if (profile) {
    store.defaults[configKey] = value;
    delete store.defaults[configKey + "/monitor"];
    delete store.defaults[configKey + "/rush"];
  }
  store.last = value;
  storage.set({ sportsPrefs: store }).catch((e) => error(e.message));
}
function load(plan) {
  const v = current(),
    motion = v?.motions.find((m) => m.name === $("sport").value);
  const key = motion ? [v.id, motion.id].join("/") : "";
  configKey = key;
  profile = store.grids[key] || null;
  let prefs = plan || store.defaults[configKey];
  if (!prefs && key) {
    const m = store.defaults[key + "/monitor"],
      r = store.defaults[key + "/rush"];
    if (m || r) {
      const cur = mode === "rush" ? r : m,
        other = mode === "rush" ? m : r;
      const picked = cur?.times?.length ? cur : other?.times?.length ? other : cur || other || {};
      prefs = {
        ...r,
        ...m,
        autoOrder: m?.autoOrder ?? false,
        ahead: r?.ahead ?? m?.ahead,
        releaseTime: r?.releaseTime || m?.releaseTime,
        fields: picked.fields,
        times: picked.times,
      };
    }
  }
  prefs = prefs || {};
  const ids = profile?.fields.map((f) => f.id) || [];
  fields = (prefs.fields || ids).filter((id) => ids.includes(id));
  times = (prefs.times || []).filter((t) => profile?.periods.includes(t));
  groups = store.groups[key] || [];
  if (profile && v.name === "胡晓明网球场" && !store.groups[key]) {
    const indoor = (f) => /^场地[67]$/.test(f.name);
    groups = ["室内场", "室外场"].map((name, i) => ({
      name,
      ids: profile.fields.filter((f) => indoor(f) === (i === 0)).map((f) => f.id),
    }));
  }
  useDefaultDates =
    prefs.useDefaultDates ?? (prefs.today === true || !prefs.dateText || prefs.dateText === chinaDate());
  $("dates").value = useDefaultDates ? defaultDateText() : prefs.dateText;
  $("interval").value = prefs.interval ?? 20;
  $("ahead").value = prefs.ahead ?? 7;
  $("release").value = prefs.releaseTime || "12:00:00";
  $("auto").checked = Boolean(prefs.autoOrder && profile?.direct);
  $("hours").textContent = v?.hours ? "场馆开放 " + v.hours : "开放时间未公布";
  $("info").textContent = !motion
    ? "此校区暂无可选项目，可刷新目录或查看学校页面。"
    : profile
      ? "上次读取 " + profile.sample + " 的排期，运行时重新查询余量。"
      : "首次使用请点击「读取场地与排期」，按学校页面提示登录。";
  $("plans").value = "";
  $("plan").value = "";
  $("group").value = "";
  $("grid").hidden = !profile;
  $("monitorBox").hidden = mode !== "monitor";
  $("rushBox").hidden = mode !== "rush";
  for (const item of ["monitor", "rush"]) $(item).setAttribute("aria-pressed", String(mode === item));
  $("start").textContent = mode === "rush" ? "开始抢场" : "开始监控";
  const gym = motion?.name === "健身房";
  const oldGym = gym && profile && !profile.sampleAt;
  $("strategy").textContent = oldGym
    ? "请重新读取健身房排期，更新名额并检查单人预约支持。"
    : profile && !profile.direct
      ? mode === "rush"
        ? "该排期含特殊名额或字段，不支持直连下单，请改用空场监控提醒并在学校页面预约。"
        : "该排期含特殊名额或字段，仅提醒，请在学校页面下单。"
      : mode === "rush"
        ? "按优先级自动直连提交订单。启动前请核对场馆须知及收费标准，成功后请自行付款。"
        : "默认只提醒。启用提交前请核对场馆须知及收费标准，成功后请自行付款。";
  if (gym && profile?.direct) $("strategy").textContent = "每次只预约 1 人。" + $("strategy").textContent;
  renderGroups();
  renderChoices();
  lock();
  tick();
}
function renderGroups() {
  options("groups", [["", "分组"], ...groups.map((g) => g.name)], "");
}
function listButtons(id, entries, selected) {
  $(id).replaceChildren(
    ...entries.map(([key, label, detail]) => {
      const btn = document.createElement("button"),
        rank = selected.indexOf(key);
      btn.setAttribute("aria-pressed", String(rank >= 0));
      btn.textContent = label;
      if (detail) {
        const note = document.createElement("span");
        note.className = "remaining";
        note.textContent = detail;
        btn.append(note);
      }
      const b = document.createElement("b");
      b.textContent = rank < 0 ? "未选" : "优先 " + (rank + 1);
      btn.append(b);
      btn.onclick = () => {
        if (rank < 0) selected.push(key);
        else selected.splice(rank, 1);
        if (id === "fields") $("groups").value = "";
        renderChoices();
        persist();
      };
      return btn;
    }),
  );
}
function gymLabel(selected, index) {
  if (!selected.length) return "";
  const counts = selected.map((f) => f.remaining?.[index]);
  if (counts.some((n) => !Number.isSafeInteger(n))) return "余量待核对";
  const total = counts.reduce((a, b) => a + b, 0);
  return total ? (counts.length > 1 ? "合计余 " : "余 ") + total + " 人" : "暂无可约";
}
function renderChoices() {
  $("summary").hidden = !profile;
  if (!profile) return;
  const picked = fields.map((id) => profile.fields.find((f) => f.id === id)?.name).filter(Boolean);
  $("summary").textContent = [
    current().name + " · " + $("sport").value,
    times.length ? "时段  " + times.join(" → ") : "请选择时段",
    picked.length
      ? "场地  " + picked.slice(0, 4).join(" → ") + (picked.length > 4 ? " 等 " + picked.length + " 个" : "")
      : "请选择场地",
  ].join("\n");
  $("fieldCount").textContent = fields.length + " / " + profile.fields.length + " 已选";
  listButtons(
    "fields",
    profile.fields.map((f) => [f.id, f.name]),
    fields,
  );
  const gym = profile.motion.name === "健身房" && profile.sampleAt;
  const selected = gym ? profile.fields.filter((f) => fields.includes(f.id)) : [];
  listButtons(
    "times",
    profile.periods.map((t, i) => [t, t, gym && gymLabel(selected, i)]),
    times,
  );
  $("capacity").hidden = !gym;
  const readAt =
    gym &&
    (chinaDate(profile.sampleAt) === profile.sample ? "" : chinaDate(profile.sampleAt) + " ") +
      chinaTime(profile.sampleAt);
  $("capacity").textContent = gym
    ? profile.sample +
      " 排期 · " +
      readAt +
      " 读取。" +
      (selected.length > 1 ? "下方为所选场地的合计余量。" : "") +
      "运行时会重新查询。"
    : "";
  $("sample").textContent =
    "已选 " +
    times.length +
    " 个时段 · 学校日期栏 " +
    profile.dates[0] +
    " 至 " +
    profile.dates.at(-1) +
    "。灰白按钮可点击，不代表实时余量。";
}
function lock() {
  const frozen = active || busy;
  for (const el of document.querySelectorAll("main input,main select,main button")) {
    if (!["stop", "quiet", "resume", "copy", "open", "cancelWait"].includes(el.id)) el.disabled = frozen;
  }
  $("refresh").disabled = frozen || cooling;
  $("stop").disabled = !active;
  $("sync").disabled = frozen || !configKey || cooling;
  $("start").disabled = frozen || !profile || cooling || (mode === "rush" && !profile.direct);
  $("auto").disabled = frozen || !profile?.direct;
  $("open").disabled = !configKey || busy;
}
async function work(fn) {
  if (busy || active) return;
  busy = true;
  lock();
  try {
    await fn();
  } finally {
    busy = false;
    lock();
  }
}
const tab = (venue) => rpc("SPORTS_TAB", { venue });
const read = (tabId, operation, extra = {}) => rpc("SPORTS_READ", { tabId, operation, ...extra });
let cancelWait = false;
async function waitForSchool(venue) {
  const target = venue ? venue.name + " · " + venue.motion.name : "场馆目录";
  const started = Date.now();
  let returnedAt = 0,
    wrongProjectAt = 0;
  cancelWait = false;
  $("info").textContent = "正在打开" + target + "…";
  try {
    const tabId = await tab(venue);
    while (Date.now() - started < 180000) {
      if (cancelWait) break;
      const status = await rpc("SPORTS_PAGE", { tabId, venue, returned: Boolean(returnedAt) });
      if (cancelWait) break;
      if (status === "ready") {
        $("info").textContent = "已打开" + target;
        return tabId;
      }
      if (status === "redirected") returnedAt = Date.now();
      if (status === "returning" && Date.now() - returnedAt > 5000)
        throw Error("学校再次返回首页，请检查登录状态后重试");
      if (status === "project") {
        wrongProjectAt ||= Date.now();
        if (Date.now() - wrongProjectAt > 5000)
          throw Error("请在学校页面切换到「" + venue.motion.name + "」后重试");
      } else wrongProjectAt = 0;
      if (status === "login" || Date.now() - started > 1200) {
        $("cancelWait").hidden = false;
        $("info").textContent =
          status === "login" ? "请在学校页面完成登录，登录后会自动继续。" : "正在等待" + target + "加载…";
      }
      await new Promise((resolve) => setTimeout(resolve, status === "login" ? 700 : 350));
    }
    if (!cancelWait) throw Error("等待登录超时，请重新打开预约页");
    $("info").textContent = "已取消等待。";
    return null;
  } catch (e) {
    $("info").textContent = "未能打开" + target + "。";
    throw e;
  } finally {
    $("cancelWait").hidden = true;
  }
}
async function sync() {
  const venue = selection(),
    before = draft(),
    hadProfile = Boolean(profile);
  const selectedDate = mode === "monitor" ? parseDates($("dates").value)[0] : null;
  const tabId = await waitForSchool(venue);
  if (tabId === null) return;
  $("info").textContent = "正在读取学校排期…";
  try {
    const today = chinaDate();
    const date = selectedDate || addDays(today, before.ahead);
    const p = await read(tabId, "schedule", { ...venue, today, date });
    store.grids[p.id + "/" + p.motion.id] = p;
    if (!hadProfile) before.fields = p.fields.map((f) => f.id);
    store.defaults[configKey] = before;
    await storage.set({ sportsPrefs: store });
    load();
    persist();
  } catch (e) {
    $("info").textContent = "读取失败，未覆盖本地缓存。";
    throw e;
  }
}
async function refresh() {
  const tabId = await waitForSchool();
  if (tabId === null) return;
  try {
    const all = await read(tabId, "directory"),
      next = [];
    for (const v of all) {
      $("info").textContent = "正在同步 " + (next.length + 1) + " / " + all.length + " · " + v.name;
      const detail = await read(tabId, "detail", { id: v.id });
      next.push({ ...v, motions: detail.motions.map(({ id, name }) => ({ id, name })) });
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    await storage.set({ sportsCatalog: next });
    venues = next;
    catalog();
    persist();
    $("info").textContent =
      "已更新 " +
      next.length +
      " 个场馆、" +
      next.reduce((n, v) => n + v.motions.length, 0) +
      " 个场馆项目组合";
  } catch (e) {
    $("info").textContent = "目录未更新，保留上次结果。";
    throw e;
  }
}
function saveGroups() {
  store.groups[profile.id + "/" + profile.motion.id] = groups;
  renderGroups();
  persist();
}
function plans() {
  options("plans", [["", "选择已保存方案"], ...store.plans.map((p) => p.name)], "");
}
function tick() {
  $("clock").textContent = "北京 " + chinaTime();
  if (useDefaultDates && !active && document.activeElement !== $("dates"))
    $("dates").value = defaultDateText();
  const n = Number($("ahead").value);
  $("target").textContent =
    Number.isInteger(n) && n >= 0 && n <= 365
      ? "目标日期 " + addDays(chinaDate(), n) + " · 开始后尝试 60 秒"
      : "请填写有效天数";
}
function render(state) {
  const t = state.task;
  active = Boolean(t?.active);
  cooling = state.cooldown > Date.now();
  const status = {
    waiting: "等待放场",
    login: "等待登录",
    manual: "需要人工操作",
    success: "已核实订单",
    unknown: "请核对订单",
    expired: "已结束",
    failed: "已停止",
    stopped: "已停止",
    found: "发现空位",
    running: "运行中",
    preparing: "准备中",
  };
  $("badge").textContent = cooling ? "冷却中" : status[t?.status] || "准备就绪";
  $("message").textContent = cooling
    ? "请在 " + chinaDate(state.cooldown) + " " + chinaTime(state.cooldown) + " 后重试"
    : t
      ? (t.config.sports ? t.config.sports.name + " · " + t.config.sports.motion.name : "预约任务") +
        " ｜ " +
        t.message
      : "选择项目并读取场地，即可设置预约条件。";
  $("resume").hidden = !active || t.status !== "manual";
  $("quiet").hidden = !t?.alarming;
  $("last").textContent = t?.lastCheck ? chinaTime(t.lastCheck) : "尚未检查";
  $("slots").textContent =
    t?.slots
      ?.map((s) =>
        [
          s.date,
          s.period || s.hour,
          s.court,
          Number.isSafeInteger(s.remaining) ? "查询时余 " + s.remaining + " 人" : "",
          s.price != null ? "¥" + s.price : "",
        ]
          .filter(Boolean)
          .join(" "),
      )
      .join("\n") || "暂无匹配场次";
  const records = t?.logs || state.lastRush?.logs || [];
  const nextLogText = records.map((l) => l.time + "  " + l.text).join("\n");
  const logsEl = $("logs");
  if (nextLogText !== logText || !logsEl.textContent) {
    const follow = !logsEl.textContent || logsEl.scrollHeight - logsEl.scrollTop - logsEl.clientHeight < 40;
    logText = nextLogText;
    logsEl.textContent = logText || "等待开始";
    if (follow) logsEl.scrollTop = logsEl.scrollHeight;
  }
  lock();
}
async function state() {
  if (syncing) return;
  syncing = true;
  try {
    render(await rpc("GET_STATE"));
  } catch (e) {
    error(e.message);
  } finally {
    syncing = false;
  }
}
async function init() {
  const saved = await storage.get(["sportsPrefs", "sportsCatalog"]);
  venues = saved.sportsCatalog || (await (await fetch("catalog.json")).json()).venues;
  store = { grids: {}, groups: {}, defaults: {}, plans: [], ...saved.sportsPrefs };
  mode = store.last?.mode || "monitor";
  plans();
  catalog(store.last);
  await state();
  for (const id of ["campus", "sport", "venue"])
    on(
      id,
      () => {
        catalog();
        persist();
      },
      "change",
    );
  for (const id of ["monitor", "rush"])
    on(id, () => {
      mode = id;
      load();
      persist();
    });
  for (const id of ["interval", "ahead", "release", "auto"])
    on(
      id,
      () => {
        persist();
        tick();
      },
      "change",
    );
  on(
    "dates",
    () => {
      useDefaultDates = false;
      persist();
    },
    "input",
  );
  on(
    "dates",
    () => {
      if (!$("dates").value.trim()) {
        useDefaultDates = true;
        $("dates").value = defaultDateText();
      } else useDefaultDates = false;
      persist();
      tick();
    },
    "change",
  );
  on("clearTimes", () => {
    times = [];
    renderChoices();
    persist();
  });
  on("cancelWait", () => {
    cancelWait = true;
  });
  on("open", () => (active ? tab(selection()) : work(() => waitForSchool(selection()))));
  on("sync", () => work(sync));
  on("refresh", () => work(refresh));
  for (const id of ["all", "clear", "inverse"])
    on(id, () => {
      fields = profile.fields
        .map((f) => f.id)
        .filter((k) => id === "all" || (id === "inverse" && !fields.includes(k)));
      $("groups").value = "";
      renderChoices();
      persist();
    });
  on(
    "groups",
    () => {
      const group = groups.find((g) => g.name === $("groups").value);
      if (group) {
        fields = group.ids.filter((id) => profile.fields.some((f) => f.id === id));
        renderChoices();
        persist();
      }
    },
    "change",
  );
  on("addGroup", () => {
    const name = $("group").value.trim();
    if (!fields.length || !name) throw Error("请选择场地并填写分组名称");
    groups = groups.filter((g) => g.name !== name).concat({ name, ids: [...fields] });
    saveGroups();
    $("groups").value = name;
    $("group").value = "";
  });
  on("delGroup", () => {
    groups = groups.filter((g) => g.name !== $("groups").value);
    saveGroups();
  });
  on(
    "plans",
    () => {
      const p = store.plans.find((p) => p.name === $("plans").value);
      if (!p) return;
      if (
        !venues
          .find((v) => v.id === p.venue && v.campus === p.campus)
          ?.motions.some((m) => m.name === p.sport && (!p.motionId || m.id === p.motionId))
      )
        throw Error("此方案对应的项目已变化，请重新选择");
      mode = p.mode;
      catalog(p);
      load(p);
      $("plans").value = p.name;
      $("plan").value = p.name;
      persist();
    },
    "change",
  );
  on("save", () => {
    const name = $("plan").value.trim();
    if (!name || !profile) throw Error("请先读取排期并填写方案名称");
    validateConfig(mode, { ...draft(), sports: profile });
    store.plans = store.plans
      .filter((p) => p.name !== name)
      .concat({ name, ...draft(), motionId: profile.motion.id, fields: [...fields], times: [...times] });
    plans();
    $("plans").value = name;
    persist();
  });
  on("remove", () => {
    store.plans = store.plans.filter((p) => p.name !== $("plans").value);
    plans();
    $("plan").value = "";
    persist();
  });
  on("start", () =>
    work(async () => {
      const config = { ...draft(), sports: profile };
      const checked = validateConfig(mode, config);
      if (mode === "monitor" && checked.dates.every((d) => d < chinaDate()))
        throw Error("监控日期已过，请选择今天或之后的日期");
      persist();
      render(await rpc("START", { mode, config }));
    }),
  );
  for (const [id, cmd] of [
    ["stop", "STOP"],
    ["resume", "RESUME"],
    ["quiet", "STOP_ALARM"],
  ])
    on(id, async () => render(await rpc(cmd)));
  on("copy", async () => {
    await navigator.clipboard.writeText(logText);
    $("copy").textContent = "已复制";
    setTimeout(() => ($("copy").textContent = "复制日志"), 1400);
  });
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type === "STATE_CHANGED") state();
  });
  setInterval(tick, 1000);
  setInterval(state, 4000);
  document.body.dataset.ready = "true";
}
init().catch((e) => error(e.message));
