import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { environment } from "./fake-browser.js";
import { VENUES, validateConfig, slotKey, monitorDefaults } from "../rules.js";
import "../api.js";
import "../sports.js";

const S = globalThis.SJTU_SPORTS;
const periods = ["09:00-09:30", "09:30-10:15"];
const fields = ["场地1-1", "场地1-2", "琴房甲"].map((fieldName, i) => ({
  fieldName,
  fieldId: "f" + i,
  fieldDetailStatus: "3",
  priceList: periods.map(() => ({ status: "0", price: "8", count: 1, sign: "fixture" })),
}));
const sports = {
  id: "sample",
  name: "模拟体育馆",
  motion: { id: "basketball", name: "篮球" },
  fields: fields.map((f) => ({ id: f.fieldId, name: f.fieldName })),
  periods,
  direct: true,
};
const raw = {
  sports,
  fields: ["f1", "f2", "f0"],
  times: [...periods].reverse(),
  releaseTime: "12:00:00",
  ahead: 2,
  autoOrder: true,
};
const candidates = S.match(fields, periods, raw);
test("首次登录只恢复同一标签页的目标项目，回跳最多一次", async () => {
  const e = environment(),
    sender = { url: "chrome-extension://test/sidepanel.html" };
  const tabId = await e.controller.handle({ type: "SPORTS_TAB", venue: sports }, sender);
  const tab = e.tabs.get(tabId),
    target = tab.url;
  let signedIn = false,
    motion = "",
    checks = 0;
  e.api.tabs.sendMessage = async (id, m) => {
    assert.equal(id, tabId);
    assert.equal(m.type, "SPORTS_PAGE");
    checks++;
    return { url: tab.url, health: { kind: signedIn ? "ready" : "login" }, signedIn, motion };
  };
  const check = (returned = false) =>
    e.controller.handle({ type: "SPORTS_PAGE", tabId, venue: sports, returned }, sender);
  assert.equal(await check(), "login");
  tab.url = "https://jaccount.sjtu.edu.cn/";
  assert.equal(await check(), "login");
  assert.equal(checks, 1);
  const home = "https://sports.sjtu.edu.cn/pc/#/";
  tab.url = home;
  signedIn = true;
  assert.equal(await check(), "redirected");
  assert.equal(tab.url, target);
  assert.equal(await check(true), "loading");
  motion = "排球";
  assert.equal(await check(true), "project");
  motion = "篮球";
  assert.equal(await check(true), "ready");
  tab.url = home;
  assert.equal(await check(true), "returning");
  assert.equal(tab.url, home);
  assert.equal(e.tabs.size, 1);
  tab.url = home + "order/123";
  await assert.rejects(check(), /离开目标/);
  assert.equal(tab.url, home + "order/123");
  e.tabs.delete(tabId);
  await assert.rejects(check(), /关闭/);
});
test("目录只有场馆项目字段且无重号", () => {
  const { venues } = JSON.parse(readFileSync(new URL("../catalog.json", import.meta.url), "utf8"));
  assert.equal(new Set(venues.map((v) => v.id)).size, venues.length);
  assert.ok(venues.length >= 26);
  for (const v of venues) {
    assert.deepEqual(Object.keys(v).sort(), ["campus", "hours", "id", "motions", "name"]);
    for (const m of v.motions) assert.deepEqual(Object.keys(m).sort(), ["id", "name"]);
  }
});
test("精确项目匹配，禁止默认网球及首项", () => {
  const v = { motions: [{ name: "网球", id: "tennis" }, sports.motion] };
  assert.equal(S.selected(v, sports.motion).name, "篮球");
  assert.throws(() => S.selected(v, { ...sports.motion, id: "old" }));
});
test("按时段再按场地优先级，复合编号和无数字名称独立", () => {
  assert.deepEqual(
    candidates.map((c) => c.court),
    ["场地1-2", "琴房甲", "场地1-1", "场地1-2", "琴房甲", "场地1-1"],
  );
  assert.equal(candidates[0].period, "09:30-10:15");
  assert.notEqual(slotKey(candidates[0]), slotKey({ ...candidates[0], fieldId: "x" }));
});
test("直连订单保留原名、原始 ID、价格及非整点时段", () => {
  const spaces = S.spaces(fields[1], periods, candidates[0]);
  const payload = globalThis.SJTU_API.buildOrderPayload("v", sports.motion, "2026-12-14", spaces);
  assert.equal(payload.fieldType, "篮球");
  assert.deepEqual(spaces, [
    {
      scheduleTime: periods[1],
      subSiteId: "f1",
      subSitename: "场地1-2",
      venuePrice: "8",
      status: 1,
      sign: "fixture",
      count: 1,
      tensity: "3",
      venueNum: 1,
    },
  ]);
  assert.equal(fields[1].priceList[1].status, "0");
});
test("缺场地、场地变更、时间轴变化、重复标识都停止", () => {
  assert.throws(() => S.match(fields.slice(0, 2), periods, raw));
  assert.throws(() => S.match([{ ...fields[0], fieldName: "变更" }, ...fields.slice(1)], periods, raw));
  assert.throws(() => S.match(fields, [...periods].reverse(), raw));
  assert.throws(() => S.match([...fields, fields[0]], periods, raw));
  assert.throws(() => S.match(fields, [periods[0]], raw));
});
test("额外名额字段、价格变化、签名缺失不能自动下单", () => {
  for (const patch of [{ flag: 1 }, { count: 2 }, { price: "10" }, { sign: null }, { status: -3 }]) {
    const f = structuredClone(fields[1]);
    Object.assign(f.priceList[1], patch);
    assert.throws(() => S.spaces(f, periods, candidates[0]));
  }
  assert.throws(() => validateConfig("rush", { ...raw, sports: { ...sports, direct: false } }));
});
const gymMotion = { id: "gym", name: "健身房" };
function gymSample(patch = {}, motion = gymMotion, withFlag = true) {
  const field = structuredClone(fields[1]);
  Object.assign(field.priceList[1], { count: 10, flag: "0", price: "5" }, patch);
  if (!withFlag) delete field.priceList[1].flag;
  const config = { sports: { ...sports, motion }, fields: [field.fieldId], times: [periods[1]] };
  return { field, slots: S.match([field], periods, config) };
}
test("健身房余量按名额展示，保留学校原始数量，订单永远一人", () => {
  for (const count of [1, 3, "10", 25]) {
    const { field, slots } = gymSample({ count }, gymMotion, count !== 25);
    assert.equal(slots.length, 1);
    assert.equal(slots[0].remaining, Number(count));
    assert.equal(slots[0].direct, true);
    const spaces = S.spaces(field, periods, slots[0], gymMotion);
    const body = globalThis.SJTU_API.buildOrderPayload("v", gymMotion, "2026-12-13", spaces);
    assert.equal(body.fieldType, "健身房");
    assert.equal(body.spaces.length, 1);
    assert.equal(body.spaces[0].count, count);
    assert.equal(body.spaces[0].venueNum, 1);
    assert.equal(body.spaces[0].venuePrice, "5");
    assert.equal(body.spaces[0].flag, field.priceList[1].flag);
    assert.equal(field.priceList[1].status, "0");
    assert.throws(() => S.spaces(field, periods, slots[0], sports.motion));
    field.priceList[1].count = 2;
    assert.throws(() => S.spaces(field, periods, slots[0], gymMotion));
  }
});
test("健身房售罄不匹配，异常标记、字段或余量不下单", () => {
  for (const patch of [{ count: 0 }, { count: "0" }, { status: "-3" }])
    assert.deepEqual(gymSample(patch).slots, []);
  for (const patch of [
    { flag: 1 },
    { flag: null },
    { count: null },
    { count: 1.5 },
    { count: true },
    { price: "" },
    { price: -1 },
    { sign: null },
    { groupSize: 5 },
  ]) {
    const { field, slots } = gymSample(patch);
    assert.equal(slots[0].direct, false);
    assert.throws(() => S.spaces(field, periods, slots[0], gymMotion));
  }
  for (const name of ["篮球", "健身房培训", "创新实践", "游泳"]) {
    const motion = { id: "other", name };
    const { field, slots } = gymSample({}, motion);
    assert.equal(slots[0].direct, false);
    assert.throws(() => S.spaces(field, periods, slots[0], motion));
  }
});
test("单个健身房时段即使余量大于一也只提交一次，多个时段仍仅提醒", async () => {
  for (const mode of ["monitor", "rush"]) {
    const e = environment();
    e.apiCandidates = gymSample().slots;
    await e.controller.start(mode, {
      ...raw,
      sports: { ...sports, motion: gymMotion },
      interval: 20,
      dateText: "2026-11-01",
    });
    await e.until(() => !e.controller.task.active);
    assert.equal(e.apiSubmits, 1);
    assert.equal(e.controller.task.slots[0].remaining, 10);
    assert.equal(e.controller.task.status, "success");
  }
  const multi = environment();
  const slot = gymSample().slots[0];
  multi.apiCandidates = [slot, { ...slot, period: periods[0] }];
  await multi.controller.start("monitor", {
    ...raw,
    sports: { ...sports, motion: gymMotion },
    interval: 20,
    dateText: "2026-11-01",
  });
  await multi.until(() => multi.controller.task.slots.length === 2);
  assert.equal(multi.apiSubmits, 0);
});
test("通用预约独立于网球默认值，恢复后台后不会切到网球", async () => {
  const e = environment();
  e.apiCandidates = candidates;
  await e.controller.start("rush", raw);
  assert.equal(e.controller.task.config.targetDate, "2026-11-02");
  const key = e.controller.task.config.venue;
  delete VENUES[key];
  await e.newController().init();
  assert.ok(VENUES[key].url.includes(sports.id));
  assert.deepEqual(monitorDefaults().venues, ["east", "huxiaoming"]);
  await e.until(() => !e.controller.task.active);
  assert.equal(e.apiSubmits, 1);
  assert.equal(e.trace.find((x) => x.action === "api_submit").slot.court, "场地1-2");
});
test("仅提醒与特殊场次不发送下单请求，定时抢场始终直连下单", async () => {
  const rushAuto = environment();
  rushAuto.apiCandidates = candidates;
  await rushAuto.controller.start("rush", { ...raw, autoOrder: false });
  await rushAuto.until(() => !rushAuto.controller.task.active);
  assert.equal(rushAuto.controller.task.status, "success");
  assert.equal(rushAuto.apiSubmits, 1);

  const special = environment();
  special.apiCandidates = [{ ...candidates[0], direct: false }];
  await special.controller.start("rush", raw);
  await special.until(() => !special.controller.task.active);
  assert.equal(special.controller.task.status, "found");
  assert.equal(special.apiSubmits, 0);

  const mon = environment();
  mon.apiCandidates = [candidates[0]];
  await mon.controller.start("monitor", { ...raw, interval: 20, dateText: "2026-11-01", autoOrder: false });
  await mon.until(() => mon.controller.task.slots.length);
  assert.equal(mon.apiSubmits, 0);
});
test("验证码或服务器结果不明确时不允许按网球页面点击", async () => {
  for (const responseKind of ["captcha", "unknown", "taken_or_other"]) {
    const e = environment();
    e.apiCandidates = candidates;
    e.apiOutcomes = [{ responseKind, msg: "请核对订单", serverError: true, code: 500 }];
    await e.controller.start("rush", raw);
    await e.until(() => !e.controller.task.active);
    assert.equal(e.apiSubmits, 1);
    assert.equal(e.submits, 0);
    assert.ok(!e.trace.some((x) => x.action === "select"));
  }
});
test("多日监控按间隔轮换，多个空位只报警", async () => {
  const e = environment();
  e.apiCandidates = candidates;
  await e.controller.start("monitor", { ...raw, interval: 20, dateText: "2026-11-01~2026-11-02" });
  await e.until(() => e.controller.task.slots.length);
  assert.equal(e.controller.task.slots[0].date, "2026-11-01");
  await e.step();
  assert.equal(e.controller.task.slots[0].date, "2026-11-02");
  assert.equal(e.apiSubmits, 0);
});
