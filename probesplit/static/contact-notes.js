/* File-bound offline notes. Only replay recommendations derived from a
   newly parsed reference. Never accept coordinates or conclusions as inputs. */
const ContactNotes = (() => {
  "use strict";
  const P = typeof module === "undefined" ? ContactPlan : require("./contact-plan.js");
  const R = typeof module === "undefined" ? TouchReview : require("./contact-review.js");
  const schema = "probesplit.contact.notes/2";
  const limit = 512 * 1024;
  const check = (ok, msg) => {
    if (!ok) throw Error(msg);
  };
  async function origin(bytes, sample = null, capture = null) {
    const api = globalThis.crypto?.subtle;
    let sha = null;
    if (api) {
      const digest = new Uint8Array(await api.digest("SHA-256", bytes));
      sha = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    }
    const data = { sample, reference_sha256: sha };
    if (capture) {
      const { project, route, archive, packet, editor, isolated } = capture;
      data.capture = {
        editor,
        project_sha256: project,
        route_sha256: route,
        archive_sha256: archive,
        packet_sha256: packet,
        isolated,
      };
    }
    return data;
  }
  function pointRows(rows, plan, pads, offset) {
    const table = new Map(pads.map((p) => [p.name, p.faces]));
    return rows.map((row) => {
      const edge = plan.edges.find((e) => e.pair.every((k, i) => k === row.pair[i]));
      const sides = row.faces ?? edge.poses[0].faces;
      return {
        value: row.value,
        diameter_um: row.diameter,
        required_radius_um: P.radius(row.diameter, offset) / 1000,
        points: edge.pair.map((terminal, i) => {
          const f = table.get(terminal).find((v) => v.face === sides[i]);
          return { terminal, face: f.face, xy_mm: f.point, radius_floor_nm: f.low };
        }),
      };
    });
  }
  function make(reference, version, net, pads, plan, config, route, review) {
    const status = P.status(plan, P.radius(config.diameter, config.offset));
    return {
      schema,
      ...reference,
      version,
      net,
      source: config.fault === null ? "manual" : "simulation",
      assumption: config.fault,
      diameter_um: config.diameter,
      offset_um: config.offset,
      mode: config.mode,
      calculation_reserve_um: 5,
      required_radius_um: status.required / 1000,
      coordinates: "mm, top-view artwork; not machine instructions",
      nominal_classes: plan.groups.length,
      visible_classes: status.count,
      readings: pointRows(route.rows, plan, pads, config.offset),
      rechecks: pointRows(review?.controls ?? [], plan, pads, config.offset),
      primary_remaining: route.remaining,
      conflicts: route.conflict,
      remaining: review?.board ?? route.remaining,
      alternative_contacts: review?.contacts ?? [],
      contact_policy:
        "intact copper with a single persistent miss at one terminal or one terminal face; distinct from board faults",
      review: !review
        ? null
        : {
            pending: review.pending,
            skipped_pairs: review.skipped,
            usable_pairs: review.pairs,
            usable_poses: review.poses,
            classes: review.groups,
            minimum_worst_case: review.pending ? null : review.depth,
          },
    };
  }
  // Recursion follows the bounded, locally regenerated object, not the input.
  function same(expected, actual) {
    if (expected === actual) return true;
    if (!expected || !actual || typeof expected !== "object" || typeof actual !== "object")
      return false;
    if (Array.isArray(expected) !== Array.isArray(actual)) return false;
    const names = Object.keys(expected);
    return (
      names.length === Object.keys(actual).length &&
      names.every((k) => Object.hasOwn(actual, k) && same(expected[k], actual[k]))
    );
  }
  function read(text, reference) {
    check(
      typeof text === "string" && text.length > 0 && text.length <= limit,
      "记录文件为空或过大。",
    );
    let doc;
    try {
      doc = JSON.parse(text);
    } catch {
      throw Error("无法读取 JSON 记录。");
    }
    check(doc?.schema === schema, "请使用新版落针记录。旧记录缺少制版包校验值，只能查阅。");
    check(
      reference.reference_sha256 && doc.reference_sha256 === reference.reference_sha256,
      "记录与当前制版包不匹配。请先打开同一份原始文件。",
    );
    check(
      doc.sample === reference.sample && same(reference.capture, doc.capture),
      "记录与当前工程或样板不符。",
    );
    check(
      Array.isArray(doc.readings) &&
        Array.isArray(doc.rechecks) &&
        doc.readings.length + doc.rechecks.length <= 100,
      "记录格式异常或超过 100 笔。",
    );
    const config = {
      diameter: doc.diameter_um,
      offset: doc.offset_um,
      mode: doc.mode,
      fault: doc.assumption,
    };
    P.radius(config.diameter, config.offset);
    check(P.modes.includes(config.mode) && typeof doc.net === "string", "记录的板面或网络不符。");
    check(
      config.fault === null
        ? doc.source === "manual"
        : typeof config.fault === "string" && doc.source === "simulation",
      "记录中的读数来源与设置不符。",
    );
    return { doc, config };
  }
  function replay(saved, reference, version, model, pads, plan) {
    const { doc, config: c } = saved;
    const rows = [],
      controls = [];
    // A smaller final diameter can persist after undoing a supplement. Each
    // row must still have been the recommendation under its own diameter.
    let previous = 3000;
    const from = (row, pair) => {
      check(
        row &&
          (row.value === "open" ||
            row.value === "closed" ||
            (row.value === "skip" && c.fault === null)),
        "记录中有不支持的读数或模拟跳过。",
      );
      return { pair, value: row.value, diameter: row.diameter_um };
    };
    for (const s of doc.readings) {
      const r = P.radius(s?.diameter_um, c.offset);
      check(s.diameter_um <= previous && s.diameter_um >= c.diameter, "补测直径与原记录不符。");
      previous = s.diameter_um;
      const now = P.route(model, plan, r, rows, c.fault);
      check(now.next, "记录超出了可量的步骤。");
      const row = from(s, now.next.pair);
      check(
        same(pointRows([row], plan, pads, c.offset)[0], s),
        "原记录的测量对、板面或尺寸未能复算。",
      );
      rows.push(row);
    }
    const route = P.route(model, plan, P.radius(c.diameter, c.offset), rows, c.fault);
    for (const s of doc.rechecks) {
      const next = R.analyze(model, pads, plan, c, route, controls)?.next;
      check(next, "复测超出了当前可分范围。");
      const row = { ...from(s, next.pair), index: next.index, faces: next.faces };
      check(same(pointRows([row], plan, pads, c.offset)[0], s), "复测位置或尺寸未能复算。");
      controls.push(row);
    }
    const review = R.analyze(model, pads, plan, c, route, controls);
    const fresh = make(reference, version, model.net, pads, plan, c, route, review);
    check(same(fresh, doc), "重算结果与记录不一致，请核实制版包和记录版本。");
    return { rows, controls };
  }
  return { schema, limit, origin, make, read, replay };
})();
if (typeof module !== "undefined" && module.exports) module.exports = ContactNotes;
