// Common read-only directory and schedule adapters. Raw cells stay in this tab.
(() => {
  const API = globalThis.SJTU_API,
    paths = globalThis.SJTU_BOOKING_RULES.api.endpoints;
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const need = (condition, message) => {
    if (!condition) throw Error(message);
  };
  async function request(path, data, json = false) {
    const res = await API.fetchJson(path, {
      method: "POST",
      headers: {
        "Content-Type": json
          ? "application/json;charset=utf-8"
          : "application/x-www-form-urlencoded;charset=UTF-8",
      },
      body: json ? JSON.stringify(data) : new URLSearchParams(data).toString(),
    });
    if (res.kind !== "ready")
      throw Object.assign(Error(res.message || "请先登录学校预约系统"), { kind: res.kind });
    const j = res.payload;
    need(j.code === 0 || j.code === "0", j.msg || "学校未能返回预约数据");
    return j;
  }
  async function detail(id) {
    const { data: v } = await request(paths.venueInfo, { id });
    need(v?.venueId && v.venueName && Array.isArray(v.motionTypes), "场馆信息不完整，请登录后重试");
    return {
      id,
      apiId: String(v.venueId),
      name: v.venueName,
      campus: v.campusName,
      hours: v.openTime,
      motions: v.motionTypes
        .filter((m) => m.id && m.name)
        .map((m) => ({ id: String(m.id), name: m.name, tension: m.tension })),
    };
  }
  async function directory() {
    const venues = new Map();
    for (let pageNum = 1; pageNum <= 100; pageNum++) {
      const j = await request("/manage/venue/list", { venueName: "", pageNum, pageSize: 12, flag: 0 });
      need(j.rows?.length && j.rows.every((v) => v.venueId), "请先在学校页面登录，再刷新目录");
      for (const v of j.rows)
        venues.set(v.venueId, {
          name: v.venueName,
          id: String(v.venueId),
          campus: v.campusName,
          hours: v.openTime,
        });
      if (pageNum * 12 >= j.total) {
        need(venues.size === Number(j.total), "场馆列表有变化，请稍后再试");
        return [...venues.values()];
      }
      await delay(450);
    }
    throw Error("目录分页异常，保留原目录");
  }
  function selected(v, m) {
    const actual = v.motions.find((x) => x.id === m.id && x.name === m.name);
    need(actual, "学校的项目列表已变更，请刷新目录");
    return actual;
  }
  function axis(motion) {
    const tab = document.querySelector(".el-tabs__item.is-active");
    if (!tab || tab.innerText.trim() !== motion.name) return [];
    const labels = Array.from(document.querySelectorAll(".leftUl li"), (e) => e.innerText.trim())
      .filter((t) => /^(?:[01]?\d|2[0-3]):[0-5]\d$|^24:00$/.test(t))
      .map((t) => t.padStart(5, "0"));
    if (labels.length < 2 || labels.some((t, i) => i && t <= labels[i - 1])) return [];
    return labels.slice(1).map((t, i) => labels[i] + "-" + t);
  }
  function normalize(fields, periods) {
    need(periods.length && fields.length, "当前项目没有可用排期，请到学校页面查看");
    const result = new Map();
    for (const f of fields) {
      const id = String(f.fieldId ?? "");
      need(id && f.fieldName && !result.has(id), "场地标识缺失或重复，已停止自动匹配");
      need(
        Array.isArray(f.priceList) && f.priceList.length === periods.length,
        "排期与页面时间轴不一致，请重新读取",
      );
      result.set(id, f);
    }
    return result;
  }
  function standard(c) {
    return (
      c && Object.hasOwn(c, "price") && Boolean(c.sign) && Number(c.count) === 1 && !Object.hasOwn(c, "flag")
    );
  }
  const available = (c) => c?.status === 0 || c?.status === "0";
  const isGym = (motion) => motion?.name === "健身房";
  const manualOnly = (motion) => ["游泳", "创新实践"].includes(motion?.name);
  function remaining(c) {
    if (!available(c)) return 0;
    const n = typeof c.count === "string" && /^\d+$/.test(c.count) ? Number(c.count) : c.count;
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  function canSubmit(c, motion) {
    if (!available(c) || manualOnly(motion)) return false;
    if (!isGym(motion)) return standard(c);
    // A gym cell holds the remaining capacity. The order quantity is always one.
    return (
      remaining(c) > 0 &&
      (!Object.hasOwn(c, "flag") || [0, "0"].includes(c.flag)) &&
      typeof c.sign === "string" &&
      c.sign.trim().length > 0 &&
      /^\d+(?:\.\d{1,2})?$/.test(String(c.price)) &&
      ["string", "number"].includes(typeof c.price) &&
      Object.keys(c).every((k) => ["price", "count", "flag", "sign", "status"].includes(k))
    );
  }
  function match(fields, periods, config) {
    const { sports, fields: order, times } = config;
    const byId = normalize(fields, periods);
    need(JSON.stringify(periods) === JSON.stringify(sports.periods), "时间轴变化，请重新读取排期");
    const allowed = new Map(sports.fields.map((f) => [f.id, f.name]));
    const candidates = [];
    for (const id of order)
      need(
        byId.has(id) && allowed.get(id) === byId.get(id).fieldName,
        "场地编号或名称已变化，请重新读取排期",
      );
    for (const period of times) {
      const index = periods.indexOf(period);
      need(index >= 0, "时段不存在");
      for (const fieldId of order) {
        const f = byId.get(fieldId),
          c = f.priceList[index];
        if (!available(c)) continue;
        const slot = {
          fieldId,
          court: f.fieldName,
          hour: period.slice(0, 5),
          period,
          price: c.price,
          direct: canSubmit(c, sports.motion),
        };
        if (isGym(sports.motion)) {
          slot.remaining = remaining(c);
          if (slot.remaining === 0) continue;
        }
        candidates.push(slot);
      }
    }
    return candidates;
  }
  async function grid(venueId, motionId, d) {
    need(Boolean(d.dateId) && d.date, "无有效日期标识");
    const j = await request(
      paths.fieldSituation,
      { venueId, fieldType: motionId, date: d.date, dateId: d.dateId },
      true,
    );
    need(Array.isArray(j.data), "学校未返回场次列表");
    return j.data;
  }
  async function schedule({ id, motion, today, date }) {
    const v = await detail(id),
      actual = selected(v, motion);
    const j = await request(paths.dateList, { id, feildType: actual.id, date: today }, true);
    const dates = (j.data || []).filter((d) => d.dateId && d.date >= today);
    need(dates.length, "此项目暂无开放日期，请到学校预约页查看");
    const d = dates.find((d) => d.date === date) || dates.find((d) => d.date > today) || dates[0];
    const fields = await grid(v.apiId, actual.id, d);
    let periods = [];
    for (let i = 0; i < 30; i++) {
      periods = axis(actual);
      if (periods.length && fields[0]?.priceList?.length === periods.length) break;
      await delay(200);
    }
    need(periods.length, "页面项目或时间轴尚未就绪，请在学校页检查项目后重读");
    normalize(fields, periods);
    const cells = fields.flatMap((f) => f.priceList).filter(Boolean);
    const direct =
      !manualOnly(actual) &&
      cells.some((c) => c.sign) &&
      cells.every((c) => !available(c) || canSubmit(c, actual));
    const profile = {
      id,
      name: v.name,
      apiId: v.apiId,
      motion: actual,
      periods,
      direct,
      fields: fields.map((f) => ({ id: String(f.fieldId), name: f.fieldName })),
      dates: dates.map((d) => d.date),
      sample: d.date,
    };
    if (isGym(actual)) {
      profile.sampleAt = Date.now();
      profile.fields.forEach((f, i) => {
        f.remaining = fields[i].priceList.map(remaining);
      });
    }
    return profile;
  }
  async function read(m) {
    if (m.operation === "directory") return directory();
    if (m.operation === "detail") return detail(m.id);
    if (m.operation === "schedule" && globalThis.SJTU_ROUTE.matches(location.href, m.id)) return schedule(m);
    throw Error("预约页已切换，请重新读取");
  }
  function spaces(field, periods, slot, motion) {
    const c = field?.priceList?.[periods.indexOf(slot.period)];
    need(
      field &&
        String(field.fieldId) === slot.fieldId &&
        field.fieldName === slot.court &&
        canSubmit(c, motion) &&
        String(c.price) === String(slot.price),
      "场次信息变化，请重新查询",
    );
    if (isGym(motion)) need(slot.remaining === remaining(c), "剩余名额已变化，请重新查询");
    else need(!Object.hasOwn(slot, "remaining"), "预约类型变化，请重新查询");
    const { price, ...cell } = c;
    return [
      {
        ...cell,
        venuePrice: price,
        scheduleTime: slot.period,
        subSitename: field.fieldName,
        subSiteId: field.fieldId,
        tensity: field.fieldDetailStatus,
        venueNum: 1,
        status: 1,
      },
    ];
  }
  globalThis.SJTU_SPORTS = Object.freeze({ detail, read, selected, axis, match, grid, spaces });
})();
