var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// finpin.js
var IDLE = 3 * 6e4;
var DEFAULT_PIN = "3001";
var WEAK = /* @__PURE__ */ new Set(["0000", "1111", "2222", "3333", "4444", "5555", "6666", "7777", "8888", "9999", "1234", "4321", "123456", "111111", "000000", "654321"]);
var KEY = "sec_fin_pin";
var FIN_GATED = /^\/api\/admin\/(expense|recurring|cash|history|export|payout|summary|backup|restore)/;
var FIN_FIELDS = ["daily", "sales", "cash", "caja", "recurring", "month", "fin", "expenses"];
var tokOf = /* @__PURE__ */ __name((req) => (req.headers.get("cookie") || "").match(/bp_s=([\w-]+)/)?.[1] || "", "tokOf");
async function finState(db, req) {
  const [s, p] = await db.batch([db.prepare("SELECT fin_until u FROM bp_sessions WHERE token=?").bind(tokOf(req)), db.prepare("SELECT v FROM bp_settings WHERE k=?").bind(KEY)]);
  const set = true, until = s.results[0]?.u || 0, left = Math.max(0, until - Date.now());
  return { set, ok: set && left > 0, left };
}
__name(finState, "finState");
var extend = /* @__PURE__ */ __name((db, req) => db.prepare("UPDATE bp_sessions SET fin_until=? WHERE token=?").bind(Date.now() + IDLE, tokOf(req)).run(), "extend");
async function finGuard(H, db, req) {
  const st = await finState(db, req);
  if (!st.ok) throw Object.assign(H.err(403, st.set ? "Finanzas est\xE1 bloqueada. Ingres\xE1 el PIN de Finanzas." : "Primero cre\xE1 el PIN de Finanzas."), { locked: true, setup: !st.set });
  await extend(db, req);
}
__name(finGuard, "finGuard");
function finStrip(d, st) {
  if (!st.ok) for (const k of FIN_FIELDS) delete d[k];
  d.finLocked = !st.ok;
  d.finSet = st.set;
  return d;
}
__name(finStrip, "finStrip");
async function check(H, ok) {
  if (!ok) throw H.err(401, "El PIN no es correcto.");
}
__name(check, "check");
async function finRoute(H, req, db, p, B, me) {
  const { J: J2, err: err2 } = H;
  if (me.role !== "owner") throw err2(403, "Solo el due\xF1o puede hacer esto.");
  const hf = /* @__PURE__ */ __name(async (pin) => H.hash("fin|" + pin), "hf");
  const custom = /* @__PURE__ */ __name(async () => (await db.prepare("SELECT v FROM bp_settings WHERE k=?").bind(KEY).first())?.v || null, "custom");
  const current = /* @__PURE__ */ __name(async () => await custom() || await hf(DEFAULT_PIN), "current");
  if (p === "/api/fin/status") {
    const st = await finState(db, req);
    if (st.ok && new URL(req.url).searchParams.get("touch") === "1") await extend(db, req);
    return J2(200, { set: st.set, unlocked: st.ok, left: st.left });
  }
  if (p === "/api/fin/unlock" && req.method === "POST") {
    await check(H, await current() === await hf(String(B.pin || "")));
    await extend(db, req);
    return J2(200, { ok: true });
  }
  if (p === "/api/fin/lock" && req.method === "POST") {
    await db.prepare("UPDATE bp_sessions SET fin_until=0 WHERE token=?").bind(tokOf(req)).run();
    return J2(200, { ok: true });
  }
  if (p === "/api/fin/set" && req.method === "POST") {
    const pin = String(B.pin || ""), had = await custom(), staff = await db.prepare("SELECT pin_hash FROM bp_staff WHERE id=?").bind(me.id).first();
    if (!/^\d{4,6}$/.test(pin)) throw err2(400, "El PIN de Finanzas tiene que tener entre 4 y 6 n\xFAmeros.");
    if (WEAK.has(pin) || pin === DEFAULT_PIN) throw err2(400, "Ese PIN es muy f\xE1cil de adivinar. Eleg\xED otro.");
    if (staff && staff.pin_hash === await H.hash(pin)) throw err2(400, "Tiene que ser distinto del PIN con el que entr\xE1s a Gesti\xF3n.");
    if (B.current) await check(H, await current() === await hf(String(B.current)));
    else {
      if (!B.login_pin) throw err2(400, "Escrib\xED tu PIN actual de Finanzas o tu PIN de ingreso.");
      await check(H, !!staff && staff.pin_hash === await H.hash(String(B.login_pin)));
    }
    await db.batch([
      db.prepare("INSERT INTO bp_settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(KEY, await hf(pin)),
      db.prepare("UPDATE bp_sessions SET fin_until=0 WHERE token!=?").bind(tokOf(req))
      // cualquier otra sesión abierta vuelve a pedir el PIN nuevo
    ]);
    await extend(db, req);
    await H.audit(db, me, had ? "Cambi\xF3 el PIN de Finanzas" : "Cambi\xF3 el PIN temporal de Finanzas", "");
    return J2(200, { ok: true });
  }
  throw err2(404, "No encontrado");
}
__name(finRoute, "finRoute");

// loyalty.js
var LOY_SCHEMA = [
  // Registro de consumos acreditados (turno hecho o venta de mostrador con cliente). appt_id es PRIMARY KEY: un mismo consumo nunca acredita dos veces.
  // Los puntos no se guardan: se calculan del monto real del turno, así si se corrige o se borra, la tarjeta se ajusta sola.
  `CREATE TABLE IF NOT EXISTS bp_loy_pts (appt_id TEXT PRIMARY KEY,client_id TEXT NOT NULL,date TEXT NOT NULL,at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE INDEX IF NOT EXISTS bp_loy_pts_c ON bp_loy_pts(client_id)`,
  `CREATE TABLE IF NOT EXISTS bp_loy_redeem (id TEXT PRIMARY KEY,client_id TEXT NOT NULL,staff_name TEXT,reward TEXT,cost INTEGER NOT NULL DEFAULT 0,at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE INDEX IF NOT EXISTS bp_loy_redeem_c ON bp_loy_redeem(client_id)`,
  // Teléfonos vinculados a un cliente (se vincula con el WhatsApp). Solo se guarda el hash del token (el token vive en una cookie HttpOnly).
  `CREATE TABLE IF NOT EXISTS bp_loy_dev (token_hash TEXT PRIMARY KEY,client_id TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE INDEX IF NOT EXISTS bp_loy_dev_c ON bp_loy_dev(client_id)`,
  `CREATE TABLE IF NOT EXISTS bp_loy_tpl (id TEXT PRIMARY KEY,pos INTEGER NOT NULL,name TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bp_loy_log (id TEXT PRIMARY KEY,at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,staff_name TEXT,tpl TEXT,title TEXT NOT NULL,body TEXT NOT NULL,total INTEGER NOT NULL DEFAULT 0,sent INTEGER NOT NULL DEFAULT 0,failed INTEGER NOT NULL DEFAULT 0,removed INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL DEFAULT 'enviando')`,
  // Bandeja de envíos masivos: st 0 pendiente · 2 enviándose · 1 enviado · 3 suscripción vencida (se borra) · 4 falló
  `CREATE TABLE IF NOT EXISTS bp_loy_out (id TEXT PRIMARY KEY,log_id TEXT NOT NULL,sub_id TEXT NOT NULL,st INTEGER NOT NULL DEFAULT 0,t INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS bp_loy_out_st ON bp_loy_out(st)`,
  // Las 5 plantillas iniciales. Textos neutros: no inventan precios, descuentos ni cantidades. Santi los edita desde Gestión.
  `INSERT OR IGNORE INTO bp_loy_tpl(id,pos,name,title,body) VALUES('t1',1,'Promoci\xF3n especial','Promoci\xF3n especial','Tenemos una promoci\xF3n para vos. Reserv\xE1 tu turno y aprovechala.')`,
  `INSERT OR IGNORE INTO bp_loy_tpl(id,pos,name,title,body) VALUES('t2',2,'Volv\xE9 a visitarnos','\xA1Te esperamos!','Hace un tiempo que no nos visit\xE1s. Reserv\xE1 tu pr\xF3ximo turno cuando quieras.')`,
  `INSERT OR IGNORE INTO bp_loy_tpl(id,pos,name,title,body) VALUES('t3',3,'Beneficio disponible','Ten\xE9s un beneficio disponible','Ya pod\xE9s usar tu beneficio de fidelidad. Mostr\xE1 tu tarjeta en tu pr\xF3xima visita.')`,
  `INSERT OR IGNORE INTO bp_loy_tpl(id,pos,name,title,body) VALUES('t4',4,'Recordatorio de fidelidad','Tu tarjeta de fidelidad','Segu\xED sumando visitas: mir\xE1 tu progreso en tu tarjeta.')`,
  `INSERT OR IGNORE INTO bp_loy_tpl(id,pos,name,title,body) VALUES('t5',5,'Mensaje personalizado','Novedades','Escrib\xED ac\xE1 tu mensaje.')`
];
var COOKIE = "bp_l";
var IP_MAX = 60;
var IP_WIN = 10 * 6e4;
var DRAIN = 40;
var digits10 = /* @__PURE__ */ __name((v) => String(v || "").replace(/\D/g, "").slice(-10), "digits10");
var clip = /* @__PURE__ */ __name((s, n) => String(s || "").replace(/\s+\n/g, "\n").trim().slice(0, n), "clip");
var LOY_PROXIMAMENTE = false;
async function cfgOf(db) {
  const cf = Object.fromEntries((await db.prepare("SELECT k,v FROM bp_settings WHERE k LIKE 'loy\\_%' ESCAPE '\\'").all()).results.map((r) => [r.k, r.v]));
  if (LOY_PROXIMAMENTE) cf.loy_on = "0";
  return cf;
}
__name(cfgOf, "cfgOf");
var DEF_TIERS = [{ pts: 50, name: "20% de descuento", pct: 20 }, { pts: 100, name: "Corte gratis", pct: 100 }];
var pctOf = /* @__PURE__ */ __name((x) => {
  const v = parseInt(x?.pct, 10);
  if (v >= 0 && v <= 100) return v;
  const n = String(x?.name || ""), m = n.match(/(\d{1,3})\s*%/);
  if (m && +m[1] <= 100) return +m[1];
  return /gratis/i.test(n) ? 100 : 0;
}, "pctOf");
var perOf = /* @__PURE__ */ __name((cf) => {
  const v = parseInt(cf.loy_per, 10);
  return v >= 100 ? v : 1e3;
}, "perOf");
function tiersOf(cf) {
  let t;
  try {
    t = JSON.parse(cf.loy_tiers);
  } catch {
    t = null;
  }
  if (!Array.isArray(t)) return DEF_TIERS;
  return t.map((x) => ({ pts: parseInt(x?.pts, 10), name: clip(x?.name, 60), pct: pctOf(x) })).filter((x) => x.pts >= 1 && x.pts <= 1e5 && x.name).sort((a, b) => a.pts - b.pts).slice(0, 6);
}
__name(tiersOf, "tiersOf");
async function cardOf(db, clientId, cf) {
  cf = cf || await cfgOf(db);
  const per = perOf(cf), tiers = tiersOf(cf);
  const [pt, rd, cl] = await db.batch([
    db.prepare("SELECT a.date,a.kind,a.service_name,CAST((a.amount+a.prod_total)/? AS INTEGER) pts FROM bp_loy_pts v JOIN bp_appts a ON a.id=v.appt_id WHERE a.status='done' AND ((a.kind!='venta' AND a.client_id=?) OR (a.kind='venta' AND v.client_id=?)) ORDER BY a.date DESC,a.rowid DESC").bind(per, clientId, clientId),
    db.prepare("SELECT COALESCE(SUM(cost),0) c FROM bp_loy_redeem WHERE client_id=?").bind(clientId),
    db.prepare("SELECT name FROM bp_clients WHERE id=?").bind(clientId)
  ]);
  const earned = pt.results.reduce((s, r) => s + r.pts, 0), spent = rd.results[0].c, balance = Math.max(0, earned - spent);
  const lv = tiers.map((t) => ({ ...t, ok: balance >= t.pts, left: Math.max(0, t.pts - balance) }));
  const next = lv.find((t) => !t.ok) || null;
  return {
    name: cl.results[0]?.name || "",
    per,
    earned,
    spent,
    balance,
    tiers: lv,
    next,
    avail: lv.filter((t) => t.ok).length,
    recent: pt.results.slice(0, 8).map((r) => ({ date: r.date, pts: r.pts, what: r.kind === "venta" ? "Productos" : r.service_name }))
  };
}
__name(cardOf, "cardOf");
async function loyCredit(H, env, db, ctx, apptId, saleClient) {
  try {
    const cf = await cfgOf(db);
    if (cf.loy_on !== "1") return;
    const a = await db.prepare("SELECT id,client_id,date,kind,amount,prod_total FROM bp_appts WHERE id=? AND status='done'").bind(apptId).first();
    if (!a || a.date < (cf.loy_start || "9999")) return;
    const cid = a.kind === "venta" ? saleClient : a.client_id;
    if (!cid || cid === "c_mostrador") return;
    const r = await db.prepare("INSERT OR IGNORE INTO bp_loy_pts(appt_id,client_id,date) VALUES(?,?,?)").bind(a.id, cid, a.date).run();
    if (!r.meta.changes || cf.loy_push === "0" || !H.pushReady(env)) return;
    const pts = Math.floor(((a.amount || 0) + (a.prod_total || 0)) / perOf(cf));
    if (pts < 1) return;
    const c = await cardOf(db, cid, cf), before = c.balance - pts, nw = c.tiers.filter((t) => t.pts > before && t.pts <= c.balance);
    const body = `\xA1Sumaste ${pts} punto${pts === 1 ? "" : "s"}! Ten\xE9s ${c.balance} en total.` + (nw.length ? ` Ya pod\xE9s canjear: ${nw[nw.length - 1].name}.` : c.next ? ` Te faltan ${c.next.left} para: ${c.next.name}.` : "");
    ctx.waitUntil(H.pushToRef(env, db, "loy", cid, { title: "Tu tarjeta de fidelidad", body, url: "/tarjeta/", tag: "loy_" + a.id }, 86400).catch((e) => console.error("LOY_PUSH", String(e?.message || e))));
  } catch (e) {
    console.error("LOY_CREDIT_ERROR", String(e?.message || e));
  }
}
__name(loyCredit, "loyCredit");
async function loyReconcile(db) {
  const cf = await cfgOf(db);
  if (cf.loy_on === "1" && cf.loy_start) {
    await db.prepare("INSERT OR IGNORE INTO bp_loy_pts(appt_id,client_id,date) SELECT id,client_id,date FROM bp_appts WHERE status='done' AND kind IN ('turno','fila') AND client_id!='c_mostrador' AND date>=?").bind(cf.loy_start).run();
  }
  await db.batch([
    db.prepare("DELETE FROM bp_loy_pts WHERE appt_id NOT IN (SELECT id FROM bp_appts)"),
    db.prepare("DELETE FROM bp_loy_out WHERE st IN (1,3,4) AND t<?").bind(Date.now() - 7 * 864e5)
  ]);
}
__name(loyReconcile, "loyReconcile");
async function loyDrain(H, env, db, max = DRAIN) {
  if (!H.pushReady(env)) return 0;
  const ms = Date.now();
  await db.prepare("UPDATE bp_loy_out SET st=0 WHERE st=2 AND t<?").bind(ms - 10 * 6e4).run();
  const list = (await db.prepare("SELECT o.id,o.log_id,o.sub_id,l.title,l.body FROM bp_loy_out o JOIN bp_loy_log l ON l.id=o.log_id WHERE o.st=0 ORDER BY o.rowid LIMIT ?").bind(max).all()).results || [];
  const logs = /* @__PURE__ */ new Set();
  let sent = 0;
  for (const o of list) {
    const claim = await db.prepare("UPDATE bp_loy_out SET st=2,t=? WHERE id=? AND st=0").bind(Date.now(), o.id).run();
    if (Number(claim?.meta?.changes || 0) !== 1) continue;
    logs.add(o.log_id);
    let st = 4;
    try {
      const sub = await db.prepare("SELECT id,endpoint,p256dh,auth FROM bp_subs WHERE id=? AND role='loy'").bind(o.sub_id).first();
      if (!sub) st = 3;
      else {
        const code = await H.sendWebPush(env, sub, { title: o.title, body: o.body, url: "/tarjeta/", tag: "loy_" + o.log_id }, 86400);
        if (code >= 200 && code < 300) {
          st = 1;
          sent++;
        } else if (code === 404 || code === 410) {
          st = 3;
          await db.prepare("DELETE FROM bp_subs WHERE id=?").bind(sub.id).run();
        }
      }
    } catch (e) {
      console.error("LOY_SEND_ERROR", String(e?.message || e));
    }
    await db.prepare("UPDATE bp_loy_out SET st=?,t=? WHERE id=?").bind(st, Date.now(), o.id).run();
  }
  for (const id of logs) {
    await db.prepare("UPDATE bp_loy_log SET sent=(SELECT COUNT(*) FROM bp_loy_out WHERE log_id=? AND st=1),failed=(SELECT COUNT(*) FROM bp_loy_out WHERE log_id=? AND st=4),removed=(SELECT COUNT(*) FROM bp_loy_out WHERE log_id=? AND st=3),state=CASE WHEN EXISTS(SELECT 1 FROM bp_loy_out WHERE log_id=? AND st IN (0,2)) THEN 'enviando' ELSE 'listo' END WHERE id=?").bind(id, id, id, id, id).run();
  }
  return sent;
}
__name(loyDrain, "loyDrain");
var randHex = /* @__PURE__ */ __name((n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join(""), "randHex");
async function deviceClient(H, req, db) {
  const t = (req.headers.get("cookie") || "").match(/bp_l=([a-f0-9]{64})/)?.[1];
  if (!t) return null;
  return db.prepare("SELECT c.id,c.name FROM bp_loy_dev d JOIN bp_clients c ON c.id=d.client_id WHERE d.token_hash=?").bind(await H.hash("loy|" + t)).first();
}
__name(deviceClient, "deviceClient");
async function ipGuard(H, req, db) {
  const k = "loy_" + (req.headers.get("cf-connecting-ip") || "x"), ms = Date.now();
  const r = await db.prepare("SELECT n,t FROM bp_limits WHERE k=?").bind(k).first();
  if (r && ms - r.t < IP_WIN) {
    if (r.n >= IP_MAX) throw H.err(429, "Demasiados intentos. Prob\xE1 de nuevo en unos minutos.");
    await db.prepare("UPDATE bp_limits SET n=n+1 WHERE k=?").bind(k).run();
  } else await db.prepare("INSERT INTO bp_limits(k,n,t) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=1,t=excluded.t").bind(k, ms).run();
}
__name(ipGuard, "ipGuard");
async function loyRoute(H, req, db, env, ctx, p, B, n) {
  const { J: J2, err: err2 } = H, M = req.method;
  if (p === "/api/loy/card") {
    const cf = await cfgOf(db), me2 = await deviceClient(H, req, db);
    if (cf.loy_on !== "1") return J2(200, { active: false, linked: !!me2 });
    if (!me2) return J2(200, { active: true, linked: false });
    return J2(200, { active: true, linked: true, card: await cardOf(db, me2.id, cf) });
  }
  if (p === "/api/loy/link" && M === "POST") {
    const cf = await cfgOf(db);
    if (cf.loy_on !== "1") throw err2(400, "La tarjeta todav\xEDa no est\xE1 activa.");
    await ipGuard(H, req, db);
    const w = digits10(B.wa);
    if (w.length < 8) throw err2(400, "Escrib\xED tu n\xFAmero de WhatsApp completo, con el c\xF3digo de \xE1rea.");
    const cands = (await db.prepare("SELECT id,name FROM bp_clients WHERE id!='c_mostrador' AND substr(whatsapp,-10)=? ORDER BY name").bind(w).all()).results;
    if (!cands.length) throw err2(404, "No encontramos ese n\xFAmero. Prob\xE1 con el WhatsApp que us\xE1s para reservar, o pedile a Santi que te cargue.");
    let hit = cands.length === 1 ? cands[0] : cands.find((c) => c.id === B.client);
    if (!hit) return J2(200, { choose: cands.map((c) => ({ id: c.id, name: c.name })) });
    const tok = randHex(32);
    await db.prepare("INSERT INTO bp_loy_dev(token_hash,client_id) VALUES(?,?)").bind(await H.hash("loy|" + tok), hit.id).run();
    return J2(200, { ok: true }, { "set-cookie": `${COOKIE}=${tok}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax` });
  }
  if (p === "/api/loy/logout" && M === "POST") {
    const t = (req.headers.get("cookie") || "").match(/bp_l=([a-f0-9]{64})/)?.[1];
    if (t) await db.prepare("DELETE FROM bp_loy_dev WHERE token_hash=?").bind(await H.hash("loy|" + t)).run();
    if (B.endpoint) await db.prepare("DELETE FROM bp_subs WHERE role='loy' AND endpoint=?").bind(String(B.endpoint)).run();
    return J2(200, { ok: true }, { "set-cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }
  if (p === "/api/loy/push-sub" && M === "POST") {
    const me2 = await deviceClient(H, req, db);
    if (!me2) throw err2(401, "Primero vincul\xE1 tu tarjeta.");
    if (!H.pushReady(env)) throw err2(503, "Los avisos todav\xEDa no est\xE1n configurados.");
    const sub = H.cleanSub(B.sub);
    if (!sub) throw err2(400, "Suscripci\xF3n inv\xE1lida");
    await db.batch([
      db.prepare("DELETE FROM bp_subs WHERE endpoint=? AND role='loy' AND ref!=?").bind(sub.endpoint, me2.id),
      // un teléfono = un cliente
      db.prepare("INSERT INTO bp_subs(id,role,ref,endpoint,p256dh,auth) VALUES(?,'loy',?,?,?,?) ON CONFLICT(endpoint,role,ref) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth").bind(H.uid("ps"), me2.id, sub.endpoint, sub.p256dh, sub.auth)
    ]);
    return J2(200, { ok: true });
  }
  if (p === "/api/loy/push-unsub" && M === "POST") {
    const me2 = await deviceClient(H, req, db);
    if (!me2) throw err2(401, "Primero vincul\xE1 tu tarjeta.");
    await db.prepare("DELETE FROM bp_subs WHERE role='loy' AND ref=? AND endpoint=?").bind(me2.id, String(B.endpoint || "")).run();
    return J2(200, { ok: true });
  }
  const me = await H.who(req, db);
  if (!me) throw err2(401, "Sesi\xF3n vencida");
  const owner = /* @__PURE__ */ __name(() => {
    if (me.role !== "owner") throw err2(403, "Solo el due\xF1o puede hacer esto.");
  }, "owner");
  if (LOY_PROXIMAMENTE && p !== "/api/loy/status") {
    if (p === "/api/loy/admin") return J2(200, { proximamente: true });
    throw err2(403, "Fidelidad llega muy pronto.");
  }
  if (p === "/api/loy/status") return J2(200, { on: (await cfgOf(db)).loy_on === "1" });
  if (p === "/api/loy/admin") {
    owner();
    const cf = await cfgOf(db);
    const [tp, lg, sb, cn] = await db.batch([
      db.prepare("SELECT id,name,title,body FROM bp_loy_tpl ORDER BY pos"),
      db.prepare("SELECT id,at,staff_name,title,body,total,sent,failed,removed,state FROM bp_loy_log ORDER BY at DESC,rowid DESC LIMIT 30"),
      db.prepare("SELECT COUNT(DISTINCT ref) n FROM bp_subs WHERE role='loy'"),
      db.prepare("SELECT COUNT(DISTINCT client_id) n FROM bp_loy_dev")
    ]);
    return J2(200, { cfg: { on: cf.loy_on === "1", per: perOf(cf), tiers: tiersOf(cf), push: cf.loy_push !== "0", start: cf.loy_start || "" }, tpls: tp.results, log: lg.results, subs: sb.results[0].n, linked: cn.results[0].n, pushReady: H.pushReady(env) });
  }
  if (p === "/api/loy/config" && M === "POST") {
    owner();
    const cf = await cfgOf(db), on = !!B.on, per = parseInt(B.per, 10);
    if (!(per >= 100 && per <= 1e6)) throw err2(400, "El valor de cada punto tiene que estar entre $100 y $1.000.000.");
    const tiers = tiersOf({ loy_tiers: JSON.stringify(Array.isArray(B.tiers) ? B.tiers : []) });
    if (!tiers.length) throw err2(400, "Carg\xE1 al menos un nivel de canje (puntos y premio).");
    const set = /* @__PURE__ */ __name((k, v) => db.prepare("INSERT INTO bp_settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, String(v)), "set");
    const q = [set("loy_on", on ? "1" : "0"), set("loy_per", per), set("loy_tiers", JSON.stringify(tiers)), set("loy_push", B.push === false ? "0" : "1")];
    if (on && !cf.loy_start) q.push(set("loy_start", n.date));
    await db.batch(q);
    await H.audit(db, me, "Ajust\xF3 la tarjeta de fidelizaci\xF3n", on ? `Activa \xB7 1 punto cada $${per} \xB7 ` + tiers.map((t) => `${t.pts} pts = ${t.name} (${t.pct}%)`).join(" \xB7 ") : "Desactivada");
    return J2(200, { ok: true });
  }
  if (p === "/api/loy/tpl" && M === "POST") {
    owner();
    const title = clip(B.title, 60), body = clip(B.body, 180);
    if (!title || !body) throw err2(400, "El t\xEDtulo y el mensaje no pueden quedar vac\xEDos.");
    const r = await db.prepare("UPDATE bp_loy_tpl SET title=?,body=? WHERE id=?").bind(title, body, String(B.id || "")).run();
    if (!r.meta.changes) throw err2(404, "Plantilla no encontrada");
    return J2(200, { ok: true });
  }
  if (p === "/api/loy/send" && M === "POST") {
    owner();
    if (B.confirm !== true) throw err2(400, "Falta confirmar el env\xEDo.");
    if (!H.pushReady(env)) throw err2(503, "Los avisos todav\xEDa no est\xE1n configurados (faltan las claves VAPID en Cloudflare).");
    const title = clip(B.title, 60), body = clip(B.body, 180);
    if (!title || !body) throw err2(400, "El t\xEDtulo y el mensaje no pueden quedar vac\xEDos.");
    const id = H.uid("lg"), total = (await db.prepare("SELECT COUNT(*) n FROM bp_subs WHERE role='loy'").first()).n;
    if (!total) throw err2(400, "Todav\xEDa no hay clientes con avisos activos.");
    await db.batch([
      db.prepare("INSERT INTO bp_loy_log(id,staff_name,tpl,title,body,total) VALUES(?,?,?,?,?,?)").bind(id, me.name, String(B.tpl || "") || null, title, body, total),
      db.prepare("INSERT INTO bp_loy_out(id,log_id,sub_id,st,t) SELECT lower(hex(randomblob(8))),?,id,0,0 FROM bp_subs WHERE role='loy'").bind(id)
    ]);
    await H.audit(db, me, "Envi\xF3 una notificaci\xF3n a clientes", `${title} \xB7 ${total} suscripciones`);
    ctx.waitUntil(loyDrain(H, env, db).catch((e) => console.error("LOY_DRAIN", String(e?.message || e))));
    return J2(200, { ok: true, total });
  }
  if (p === "/api/loy/lookup" && M === "POST") {
    owner();
    const c = await db.prepare("SELECT id,name,whatsapp FROM bp_clients WHERE id=? AND id!='c_mostrador'").bind(String(B.client || "")).first();
    if (!c) throw err2(404, "Cliente no encontrado");
    const [dv, sb] = await db.batch([db.prepare("SELECT COUNT(*) n FROM bp_loy_dev WHERE client_id=?").bind(c.id), db.prepare("SELECT COUNT(*) n FROM bp_subs WHERE role='loy' AND ref=?").bind(c.id)]);
    return J2(200, { client: c, card: await cardOf(db, c.id), devices: dv.results[0].n, push: sb.results[0].n });
  }
  if (p === "/api/loy/turnos" && M === "POST") {
    owner();
    const r = await db.prepare("SELECT a.id,a.time,a.service_name,a.price,COALESCE(s.name,'') staff_name FROM bp_appts a LEFT JOIN bp_staff s ON s.id=a.staff_id WHERE a.client_id=? AND a.kind='turno' AND a.status='pending' AND a.date=? ORDER BY a.time").bind(String(B.client || ""), n.date).all();
    return J2(200, { turnos: r.results });
  }
  if (p === "/api/loy/redeem" && M === "POST") {
    owner();
    const cf = await cfgOf(db), cid = String(B.client || ""), c = await cardOf(db, cid, cf), t = c.tiers[parseInt(B.tier, 10)];
    if (!t) throw err2(400, "Eleg\xED qu\xE9 beneficio canjear.");
    if (!t.ok) throw err2(409, `Todav\xEDa faltan ${t.left} puntos para este beneficio.`);
    let ap = null;
    if (B.appt) {
      ap = await db.prepare("SELECT id,price,time,service_name FROM bp_appts WHERE id=? AND client_id=? AND kind='turno' AND status='pending' AND date=?").bind(String(B.appt), cid, n.date).first();
      if (!ap) throw err2(409, "Ese turno ya no est\xE1 pendiente para hoy. Revis\xE1 Mi d\xEDa e intent\xE1 de nuevo.");
    }
    const r = await db.prepare("INSERT INTO bp_loy_redeem(id,client_id,staff_name,reward,cost) SELECT ?,?,?,?,? WHERE (SELECT COALESCE(SUM(CAST((a.amount+a.prod_total)/? AS INTEGER)),0) FROM bp_loy_pts v JOIN bp_appts a ON a.id=v.appt_id WHERE a.status='done' AND ((a.kind!='venta' AND a.client_id=?) OR (a.kind='venta' AND v.client_id=?))) - (SELECT COALESCE(SUM(cost),0) FROM bp_loy_redeem WHERE client_id=?) >= ?").bind(H.uid("rd"), cid, me.name, t.name, t.pts, perOf(cf), cid, cid, cid, t.pts).run();
    if (!r.meta.changes) throw err2(409, "El saldo de puntos cambi\xF3. Revis\xE1 la tarjeta e intent\xE1 de nuevo.");
    let applied = null;
    if (ap) {
      const np = Math.round(ap.price * (100 - t.pct) / 100), u = await db.prepare("UPDATE bp_appts SET price=? WHERE id=? AND status='pending'").bind(np, ap.id).run();
      if (u.meta.changes) applied = { id: ap.id, from: ap.price, to: np, time: ap.time, service: ap.service_name };
    }
    await H.audit(db, me, "Canje\xF3 un beneficio de fidelidad", `${c.name} \xB7 ${t.name} (-${t.pts} pts)` + (applied ? ` \xB7 aplicado al turno de las ${applied.time}: $${applied.from} \u2192 $${applied.to}` : ""));
    return J2(200, { ok: true, applied, card: await cardOf(db, cid, cf) });
  }
  throw err2(404, "No encontrado");
}
__name(loyRoute, "loyRoute");

// worker.js
var TZ = "America/Argentina/Buenos_Aires";
var J = /* @__PURE__ */ __name((s, d, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...h } }), "J");
var err = /* @__PURE__ */ __name((s, m) => Object.assign(new Error(m), { status: s }), "err");
var uid = /* @__PURE__ */ __name((p) => p + "_" + crypto.randomUUID().slice(0, 8), "uid");
var hm = /* @__PURE__ */ __name((m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"), "hm");
var tm = /* @__PURE__ */ __name((t) => +t.slice(0, 2) * 60 + +t.slice(3, 5), "tm");
var now = /* @__PURE__ */ __name(() => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(/* @__PURE__ */ new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute };
}, "now");
var rng = /* @__PURE__ */ __name((d) => {
  const x = /* @__PURE__ */ new Date(d + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7);
  return { w: x.toISOString().slice(0, 10), m: d.slice(0, 8) + "01" };
}, "rng");
async function hash(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("bp|" + s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
__name(hash, "hash");
var SCHEMA = [
  `CREATE TABLE IF NOT EXISTS bp_fees (id TEXT PRIMARY KEY,client_id TEXT NOT NULL,appt_id TEXT,amount INTEGER NOT NULL,date TEXT NOT NULL,paid INTEGER NOT NULL DEFAULT 0,paid_date TEXT)`,
  `CREATE TABLE IF NOT EXISTS bp_products (id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT,price INTEGER NOT NULL,stock INTEGER NOT NULL DEFAULT 0,track INTEGER NOT NULL DEFAULT 1,low INTEGER NOT NULL DEFAULT 3,comm_pct INTEGER NOT NULL DEFAULT 0,photo TEXT,active INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS bp_items (id TEXT PRIMARY KEY,appt_id TEXT NOT NULL,product_id TEXT NOT NULL,name TEXT NOT NULL,qty INTEGER NOT NULL,price INTEGER NOT NULL,comm_pct INTEGER NOT NULL DEFAULT 0,held INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS bp_items_a ON bp_items(appt_id)`,
  `CREATE TABLE IF NOT EXISTS bp_images (id TEXT PRIMARY KEY,mime TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS bp_notif (id TEXT PRIMARY KEY,staff_id TEXT NOT NULL,kind TEXT NOT NULL DEFAULT 'turno',body TEXT NOT NULL,seen INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,pushed INTEGER NOT NULL DEFAULT 0,title TEXT)`,
  `CREATE INDEX IF NOT EXISTS bp_notif_s ON bp_notif(staff_id,seen)`,
  `CREATE TABLE IF NOT EXISTS bp_blocks (id TEXT PRIMARY KEY,staff_id TEXT,d1 TEXT NOT NULL,d2 TEXT NOT NULL,t1 TEXT,t2 TEXT,note TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS bp_limits (k TEXT PRIMARY KEY,n INTEGER NOT NULL DEFAULT 0,t INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bp_settings (k TEXT PRIMARY KEY,v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bp_staff (id TEXT PRIMARY KEY,name TEXT NOT NULL,role TEXT NOT NULL,pin_hash TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS bp_services (id TEXT PRIMARY KEY,name TEXT NOT NULL,price INTEGER NOT NULL,duration INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bp_clients (id TEXT PRIMARY KEY,name TEXT NOT NULL,whatsapp TEXT NOT NULL,birthday TEXT,visits INTEGER NOT NULL DEFAULT 0,no_shows INTEGER NOT NULL DEFAULT 0,total_spent INTEGER NOT NULL DEFAULT 0,last_visit TEXT)`,
  `CREATE TABLE IF NOT EXISTS bp_appts (id TEXT PRIMARY KEY,client_id TEXT NOT NULL,staff_id TEXT NOT NULL,service_id TEXT NOT NULL,service_name TEXT NOT NULL,price INTEGER NOT NULL,duration INTEGER NOT NULL,date TEXT NOT NULL,time TEXT NOT NULL DEFAULT '',kind TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',pay TEXT,amount INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS bp_expenses (id TEXT PRIMARY KEY,date TEXT NOT NULL,concept TEXT NOT NULL,amount INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bp_payouts (id TEXT PRIMARY KEY,staff_id TEXT NOT NULL,date TEXT NOT NULL,amount INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS bp_promos (id TEXT PRIMARY KEY,title TEXT NOT NULL,pct INTEGER NOT NULL,service_id TEXT,start TEXT NOT NULL,end TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,kind TEXT NOT NULL DEFAULT 'pct')`,
  `CREATE TABLE IF NOT EXISTS bp_subs (id TEXT PRIMARY KEY,role TEXT NOT NULL,ref TEXT NOT NULL,endpoint TEXT NOT NULL,p256dh TEXT NOT NULL,auth TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(endpoint,role,ref))`,
  `CREATE INDEX IF NOT EXISTS bp_subs_r ON bp_subs(role,ref)`,
  `CREATE TABLE IF NOT EXISTS bp_recurring (id TEXT PRIMARY KEY,concept TEXT NOT NULL,category TEXT,amount INTEGER NOT NULL,day INTEGER NOT NULL,pay TEXT,active INTEGER NOT NULL DEFAULT 1,last_month TEXT)`,
  `CREATE TABLE IF NOT EXISTS bp_audit (id TEXT PRIMARY KEY,at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,staff_id TEXT,staff_name TEXT,action TEXT NOT NULL,detail TEXT)`,
  `CREATE TABLE IF NOT EXISTS bp_cash (date TEXT PRIMARY KEY,expected INTEGER NOT NULL,counted INTEGER NOT NULL,diff INTEGER NOT NULL,staff_id TEXT,staff_name TEXT,at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE TABLE IF NOT EXISTS bp_sessions (token TEXT PRIMARY KEY,staff_id TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
  `CREATE INDEX IF NOT EXISTS bp_appts_ds ON bp_appts(date,status)`,
  `CREATE INDEX IF NOT EXISTS bp_appts_sd ON bp_appts(staff_id,date)`,
  `CREATE INDEX IF NOT EXISTS bp_appts_c ON bp_appts(client_id)`,
  `CREATE INDEX IF NOT EXISTS bp_appts_pend ON bp_appts(date) WHERE status='pending'`,
  `CREATE INDEX IF NOT EXISTS bp_items_held ON bp_items(appt_id) WHERE held=1`,
  `CREATE INDEX IF NOT EXISTS bp_items_p ON bp_items(product_id)`,
  `CREATE INDEX IF NOT EXISTS bp_fees_c ON bp_fees(client_id,paid)`,
  `CREATE INDEX IF NOT EXISTS bp_fees_pd ON bp_fees(paid_date)`,
  `CREATE INDEX IF NOT EXISTS bp_exp_d ON bp_expenses(date)`,
  `CREATE INDEX IF NOT EXISTS bp_pay_d ON bp_payouts(date)`
];
SCHEMA.push(...LOY_SCHEMA);
var NEW_SERVICES = [["s1", "Corte", 14e3, 25, "Corte a tu estilo", "corte", 0], ["s2", "Corte + barba", 17e3, 30, "Corte + arreglo de barba", "cortebarba", 0], ["s4", "Mechas", 6e4, 120, "Mechas a tu estilo", "mechas", 0], ["s5", "Global", 8e4, 150, "Color global", "global", 0]];
var sha256 = /* @__PURE__ */ __name(async (v) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(v))))].map((x) => x.toString(16).padStart(2, "0")).join(""), "sha256");
async function migrateV1(db, had) {
  const has = /* @__PURE__ */ __name((t) => had.has(t), "has"), q = [];
  q.push(db.prepare("INSERT INTO bp_staff(id,name,role,pin_hash) SELECT 't_owner','Santi','owner','bf|'||pin_hash FROM bf_settings WHERE id=1"));
  for (const [k, v] of [["name", "BarberFlowBR"], ["commission", "50"], ["book_days", "3"], ["instagram", ""], ["late_mode", "fee"], ["late_hours", "1"], ["late_pct", "50"]])
    q.push(db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) VALUES(?,?)").bind(k, v));
  q.push(db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) SELECT 'address',COALESCE(address,'') FROM bf_settings WHERE id=1"));
  q.push(db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) SELECT 'phone',COALESCE(phone,'') FROM bf_settings WHERE id=1"));
  q.push(db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) SELECT 'sec_q',recovery_q FROM bf_settings WHERE id=1 AND COALESCE(recovery_q,'')<>''"));
  q.push(db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) SELECT 'sec_a','bf|'||recovery_a_hash FROM bf_settings WHERE id=1 AND COALESCE(recovery_a_hash,'')<>''"));
  q.push(db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) SELECT 'schedule',COALESCE(NULLIF(schedule_json,''),?) FROM bf_settings WHERE id=1").bind(JSON.stringify({ 2: [["15:00", "20:00"]], 3: [["15:00", "20:00"]], 4: [["10:00", "12:00"], ["15:00", "20:00"]], 5: [["10:00", "20:00"]], 6: [["10:00", "20:00"]] })));
  if (has("bf_services")) q.push(db.prepare("INSERT OR IGNORE INTO bp_services(id,name,price,duration,online,addon,description,photo) SELECT id,name,price,duration,COALESCE(online,1),0,CASE id WHEN 's1' THEN 'Corte a tu estilo' WHEN 's2' THEN 'Corte + arreglo de barba' WHEN 's4' THEN 'Mechas a tu estilo' WHEN 's5' THEN 'Color global' END,CASE id WHEN 's1' THEN 'static-corte' WHEN 's2' THEN 'static-cortebarba' WHEN 's4' THEN 'static-mechas' WHEN 's5' THEN 'static-global' END FROM bf_services"));
  if (has("bf_clients")) q.push(db.prepare("INSERT OR IGNORE INTO bp_clients(id,name,whatsapp,visits,no_shows,total_spent,last_visit) SELECT id,name,whatsapp,COALESCE(visits,0),COALESCE(no_shows,0),COALESCE(total_spent,0),last_visit FROM bf_clients"));
  if (has("bf_appointments")) q.push(db.prepare("INSERT OR IGNORE INTO bp_appts(id,client_id,staff_id,service_id,service_name,price,duration,date,time,kind,status,pay,amount,created_at) SELECT id,client_id,'t_owner',service_id,service_name,price,duration,date,substr(time,1,5),'turno',status,CASE WHEN status='done' THEN 'efectivo' END,CASE WHEN status='done' THEN price ELSE 0 END,COALESCE(created_at,CURRENT_TIMESTAMP) FROM bf_appointments WHERE status IN ('pending','done','cancelled','no_show') AND client_id IN (SELECT id FROM bp_clients)"));
  if (has("bf_blocks")) q.push(db.prepare("INSERT OR IGNORE INTO bp_blocks(id,staff_id,d1,d2,t1,t2,note) SELECT id,NULL,date,date,CASE WHEN COALESCE(whole_day,0)=1 THEN NULL ELSE substr(start_time,1,5) END,CASE WHEN COALESCE(whole_day,0)=1 THEN NULL ELSE substr(end_time,1,5) END,reason FROM bf_blocks"));
  if (has("bf_promotions")) q.push(db.prepare(`INSERT OR IGNORE INTO bp_promos(id,title,pct,service_id,start,end,active,kind,message) SELECT id,name,discount_percent,NULLIF(REPLACE(REPLACE(REPLACE(REPLACE(service_ids,'[',''),']',''),'"',''),' ',''),''),substr(starts_at,1,10),substr(ends_at,1,10),COALESCE(enabled,1),'pct',message FROM bf_promotions WHERE type='percent'`));
  if (has("bf_push_subs")) {
    q.push(db.prepare("INSERT OR IGNORE INTO bp_subs(id,role,ref,endpoint,p256dh,auth,created_at) SELECT id,'staff','t_owner',endpoint,p256dh,auth,created_at FROM bf_push_subs WHERE role<>'client'"));
    if (has("bf_clients")) q.push(db.prepare("INSERT OR IGNORE INTO bp_subs(id,role,ref,endpoint,p256dh,auth,created_at) SELECT s.id,'client',substr(c.whatsapp,-10),s.endpoint,s.p256dh,s.auth,s.created_at FROM bf_push_subs s JOIN bf_clients c ON c.id=s.client_id WHERE s.role='client'"));
  }
  if (has("bf_notifications")) q.push(db.prepare("INSERT OR IGNORE INTO bp_notif(id,staff_id,kind,body,seen,created_at,pushed,title) SELECT id,'t_owner',CASE WHEN kind LIKE '%cancel%' THEN 'cancel' ELSE 'turno' END,body,seen,created_at,1,title FROM (SELECT * FROM bf_notifications ORDER BY created_at DESC LIMIT 60)"));
  for (const [k, v] of [["svc_v3", "1"], ["svc_v4", "1"], ["seed_media", "1"], ["migrado_v1", (/* @__PURE__ */ new Date()).toISOString()]])
    q.push(db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) VALUES(?,?)").bind(k, v));
  await db.batch(q);
  await db.prepare("UPDATE bp_appts SET reminded=1 WHERE id IN (SELECT id FROM bf_appointments)").run().catch(() => {
  });
}
__name(migrateV1, "migrateV1");
var SCHEMA_V = "v12-bf3";
var ready = false;
async function init(db) {
  if (ready) return;
  if (await db.prepare("SELECT v FROM bp_settings WHERE k='schema_v'").first().then((r) => !!r && r.v === SCHEMA_V, () => false)) {
    ready = true;
    return;
  }
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  const cdef = await db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='bp_clients'").first();
  if (cdef && /whatsapp\s+TEXT\s+UNIQUE/i.test(cdef.sql)) {
    const ddl = cdef.sql.replace(/whatsapp\s+TEXT\s+UNIQUE\s+NOT\s+NULL/i, "whatsapp TEXT NOT NULL").replace(/CREATE TABLE\s+"?bp_clients"?/i, "CREATE TABLE bp_clients_n");
    await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS bk_20261028_clients AS SELECT * FROM bp_clients"), db.prepare("DROP TABLE IF EXISTS bp_clients_n"), db.prepare(ddl), db.prepare("INSERT INTO bp_clients_n SELECT * FROM bp_clients"), db.prepare("DROP TABLE bp_clients"), db.prepare("ALTER TABLE bp_clients_n RENAME TO bp_clients")]);
  }
  await db.prepare("CREATE INDEX IF NOT EXISTS bp_clients_w ON bp_clients(substr(whatsapp,-10))").run().catch(() => {
  });
  await db.prepare("INSERT OR IGNORE INTO bp_clients(id,name,whatsapp) VALUES('c_mostrador','Venta en mostrador','mostrador')").run();
  await db.prepare("ALTER TABLE bp_appts ADD COLUMN reminded INTEGER NOT NULL DEFAULT 0").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_sessions ADD COLUMN fin_until INTEGER NOT NULL DEFAULT 0").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_appts ADD COLUMN ext_src TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_appts ADD COLUMN ext_id TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_appts ADD COLUMN ext_rev INTEGER").run().catch(() => {
  });
  await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS bp_appts_ext ON bp_appts(ext_src,ext_id) WHERE ext_src IS NOT NULL").run().catch(() => {
  });
  await db.prepare("CREATE TABLE IF NOT EXISTS bp_tomb (ext_id TEXT PRIMARY KEY,t INTEGER NOT NULL)").run().catch(() => {
  });
  await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS bp_appts_uq ON bp_appts(client_id,staff_id,date,time) WHERE kind='turno' AND status IN ('pending','done') AND ext_src IS NULL").run().catch(() => {
  });
  await db.prepare("CREATE TABLE IF NOT EXISTS bp_sync_out (appt_id TEXT PRIMARY KEY,estado TEXT NOT NULL DEFAULT 'pendiente',intentos INTEGER NOT NULL DEFAULT 0,proximo INTEGER NOT NULL DEFAULT 0,ultimo_error TEXT,t INTEGER NOT NULL DEFAULT 0)").run();
  await db.prepare("CREATE TRIGGER IF NOT EXISTS bp_sync_ai AFTER INSERT ON bp_appts WHEN NEW.kind='turno' AND NEW.ext_src IS NULL AND NEW.staff_id<>'' BEGIN INSERT INTO bp_sync_out(appt_id,t) VALUES(NEW.id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)) ON CONFLICT(appt_id) DO UPDATE SET estado='pendiente',intentos=0,proximo=0,ultimo_error=NULL,t=excluded.t; END").run().catch(() => {
  });
  await db.prepare("CREATE TRIGGER IF NOT EXISTS bp_sync_au AFTER UPDATE OF staff_id ON bp_appts WHEN NEW.kind='turno' AND NEW.ext_src IS NULL AND NEW.staff_id<>'' AND NEW.staff_id IS NOT OLD.staff_id BEGIN INSERT INTO bp_sync_out(appt_id,t) VALUES(NEW.id,CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)) ON CONFLICT(appt_id) DO UPDATE SET estado='pendiente',intentos=0,proximo=0,ultimo_error=NULL,t=excluded.t; END").run().catch(() => {
  });
  if (await db.prepare("ALTER TABLE bp_notif ADD COLUMN pushed INTEGER NOT NULL DEFAULT 0").run().then(() => true, () => false)) await db.prepare("UPDATE bp_notif SET pushed=1").run();
  await db.prepare("ALTER TABLE bp_notif ADD COLUMN title TEXT").run().catch(() => {
  });
  await db.prepare("DROP TABLE IF EXISTS bp_push").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_promos ADD COLUMN message TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_clients ADD COLUMN notes TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_services ADD COLUMN description TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_services ADD COLUMN photo TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_services ADD COLUMN online INTEGER NOT NULL DEFAULT 1").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_services ADD COLUMN addon INTEGER NOT NULL DEFAULT 0").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_services ADD COLUMN addon_to TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_appts ADD COLUMN extras TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_appts ADD COLUMN prod_total INTEGER NOT NULL DEFAULT 0").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_appts ADD COLUMN prod_comm INTEGER NOT NULL DEFAULT 0").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_expenses ADD COLUMN category TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_staff ADD COLUMN comm INTEGER").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_fees ADD COLUMN pay TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_expenses ADD COLUMN pay TEXT").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_products ADD COLUMN cost INTEGER NOT NULL DEFAULT 0").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_items ADD COLUMN cost INTEGER NOT NULL DEFAULT 0").run().catch(() => {
  });
  await db.prepare("ALTER TABLE bp_promos ADD COLUMN kind TEXT NOT NULL DEFAULT 'pct'").run().catch(() => {
  });
  const n = await db.prepare("SELECT COUNT(*) n FROM bp_staff").first();
  if (!n.n) {
    const had = new Set((await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'bf\\_%' ESCAPE '\\'").all()).results.map((x) => x.name));
    if (had.has("bf_settings") && (await db.prepare("SELECT COUNT(*) n FROM bf_settings").first()).n) await migrateV1(db, had);
    else {
      const q = [db.prepare("INSERT INTO bp_staff(id,name,role,pin_hash) VALUES(?,?,?,?)").bind("t_owner", "Santi", "owner", await hash("1234"))];
      for (const [id, name, price, dur, desc, ph, add] of NEW_SERVICES)
        q.push(db.prepare("INSERT INTO bp_services(id,name,price,duration,description,photo,addon) VALUES(?,?,?,?,?,?,?)").bind(id, name, price, dur, desc, "static-" + ph, add));
      const sched = JSON.stringify({ 2: [["15:00", "20:00"]], 3: [["15:00", "20:00"]], 4: [["10:00", "12:00"], ["15:00", "20:00"]], 5: [["10:00", "20:00"]], 6: [["10:00", "20:00"]] });
      for (const [k, v] of [["name", "BarberFlowBR"], ["commission", "50"], ["schedule", sched], ["address", ""], ["instagram", ""], ["phone", ""], ["book_days", "3"], ["late_mode", "fee"], ["late_hours", "1"], ["late_pct", "50"]])
        q.push(db.prepare("INSERT INTO bp_settings(k,v) VALUES(?,?)").bind(k, v));
      await db.batch(q);
    }
  }
  await db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) VALUES('schema_v',?)").bind(SCHEMA_V).run();
  ready = true;
}
__name(init, "init");
var cfg = /* @__PURE__ */ __name(async (db) => Object.fromEntries((await db.prepare("SELECT k,v FROM bp_settings").all()).results.map((r) => [r.k, r.v])), "cfg");
var who = /* @__PURE__ */ __name(async (req, db) => {
  const t = (req.headers.get("cookie") || "").match(/bp_s=([\w-]+)/)?.[1];
  return t ? db.prepare("SELECT s.id,s.name,s.role FROM bp_sessions x JOIN bp_staff s ON s.id=x.staff_id WHERE x.token=? AND s.active=1").bind(t).first() : null;
}, "who");
var MIN = 6e4;
var DN = ["domingo", "lunes", "martes", "mi\xE9rcoles", "jueves", "viernes", "s\xE1bado"];
var ipOf = /* @__PURE__ */ __name((req) => req.headers.get("cf-connecting-ip") || "x", "ipOf");
var norm = /* @__PURE__ */ __name((s) => String(s || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " "), "norm");
var pinRule = /* @__PURE__ */ __name((p) => {
  if (!/^\d{4}$/.test(p)) throw err(400, "El PIN tiene que ser de 4 n\xFAmeros");
}, "pinRule");
var delApptRow = /* @__PURE__ */ __name(async (db, me, a) => {
  const its = (await db.prepare("SELECT product_id,qty,held FROM bp_items WHERE appt_id=?").bind(a.id).all()).results, done = a.status === "done";
  await db.batch([
    ...its.filter((i) => i.held).map((i) => db.prepare("UPDATE bp_products SET stock=stock+? WHERE id=?").bind(i.qty, i.product_id)),
    db.prepare("DELETE FROM bp_items WHERE appt_id=?").bind(a.id),
    db.prepare("DELETE FROM bp_sync_out WHERE appt_id=?").bind(a.id),
    db.prepare("DELETE FROM bp_appts WHERE id=?").bind(a.id),
    ...done ? [db.prepare("UPDATE bp_clients SET visits=MAX(visits-1,0),total_spent=MAX(total_spent-?,0),last_visit=(SELECT MAX(date) FROM bp_appts WHERE client_id=? AND status='done' AND kind IN('turno','fila')) WHERE id=?").bind((a.amount || 0) + (a.prod_total || 0), a.client_id, a.client_id)] : [],
    ...a.status === "no_show" ? [db.prepare("UPDATE bp_clients SET no_shows=MAX(no_shows-1,0) WHERE id=?").bind(a.client_id)] : []
  ]);
  await audit(db, me, "Borr\xF3 un turno", `${a.cname} \xB7 ${fd(a.date)} ${a.time || ""} \xB7 ${a.service_name} \xB7 ${a.status}`);
}, "delApptRow");
var LIMITS = false;
async function lockCheck(db, k, max, win) {
  if (!LIMITS) return;
  const r = await db.prepare("SELECT n,t FROM bp_limits WHERE k=?").bind(k).first(), left = r ? r.t + win - Date.now() : 0;
  if (r && left > 0 && r.n >= max) throw err(429, `Demasiados intentos. Prob\xE1 de nuevo en ${Math.ceil(left / MIN)} min.`);
}
__name(lockCheck, "lockCheck");
async function lockHit(db, k, win) {
  if (!LIMITS) return;
  const r = await db.prepare("SELECT n,t FROM bp_limits WHERE k=?").bind(k).first();
  if (!r || Date.now() - r.t >= win) await db.prepare("INSERT OR REPLACE INTO bp_limits(k,n,t) VALUES(?,1,?)").bind(k, Date.now()).run();
  else await db.prepare("UPDATE bp_limits SET n=n+1 WHERE k=?").bind(k).run();
}
__name(lockHit, "lockHit");
var lockClear = /* @__PURE__ */ __name((db, k) => db.prepare("DELETE FROM bp_limits WHERE k=?").bind(k).run(), "lockClear");
async function spamCheck(req, db, B, kind) {
  const hpv = String(B.website || "").trim();
  if (hpv && (/https?:\/\/|www\./i.test(hpv) || !hpv.includes("@") && /\.[a-z]{2,}(\/|\?|$)/i.test(hpv))) throw err(400, "Solicitud inv\xE1lida");
  const k = "book|" + await hash(ipOf(req));
  await lockCheck(db, k, 15, 10 * MIN);
  await lockHit(db, k, 10 * MIN);
  const w = String(B.whatsapp || "").replace(/\D/g, "").slice(-10);
  if (kind === "turno" && w.length >= 8) {
    const pend = (await db.prepare("SELECT c.name n FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id WHERE substr(c.whatsapp,-10)=? AND a.kind='turno' AND a.status='pending' AND a.date>=?").bind(w, now().date).all()).results;
    if (pend.filter((r) => sameName(r.n, B.name)).length >= 3) throw err(429, "Ya ten\xE9s 3 turnos reservados. Cancel\xE1 uno para sacar otro.");
  }
}
__name(spamCheck, "spamCheck");
async function dateOk(db, d) {
  const n = now(), days = +(await cfg(db)).book_days || 3, max = /* @__PURE__ */ new Date(n.date + "T12:00:00Z");
  max.setUTCDate(max.getUTCDate() + days - 1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || "") || d < n.date || d > max.toISOString().slice(0, 10)) throw err(400, "Fecha inv\xE1lida");
}
__name(dateOk, "dateOk");
var isDate = /* @__PURE__ */ __name((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || ""), "isDate");
var dateAdd = /* @__PURE__ */ __name((d, k) => {
  const x = /* @__PURE__ */ new Date(d + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
}, "dateAdd");
var cashDay = /* @__PURE__ */ __name(async (db, date) => {
  const [a, f, o, c] = await db.batch([
    db.prepare("SELECT COALESCE(SUM(amount+prod_total),0) t FROM bp_appts WHERE status='done' AND pay='efectivo' AND date=?").bind(date),
    db.prepare("SELECT COALESCE(SUM(amount),0) t FROM bp_fees WHERE paid=1 AND COALESCE(pay,'efectivo')='efectivo' AND paid_date=?").bind(date),
    db.prepare("SELECT COALESCE(SUM(amount),0) t FROM bp_expenses WHERE date=? AND pay='efectivo'").bind(date),
    db.prepare("SELECT * FROM bp_cash WHERE date=?").bind(date)
  ]);
  const inn = a.results[0].t + f.results[0].t, out = o.results[0].t;
  return { date, in: inn, out, expected: inn - out, closed: c.results[0] || null };
}, "cashDay");
var cashDate = /* @__PURE__ */ __name((B, n) => {
  const d = B.date ? String(B.date) : n.date;
  if (!isDate(d)) throw err(400, "Eleg\xED un d\xEDa v\xE1lido");
  if (d > n.date) throw err(400, "No se puede cerrar la caja de un d\xEDa que todav\xEDa no lleg\xF3");
  if (d < dateAdd(n.date, -90)) throw err(400, "Solo se puede cerrar la caja de los \xFAltimos 90 d\xEDas");
  return d;
}, "cashDate");
var isTime = /* @__PURE__ */ __name((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || ""), "isTime");
var addD = /* @__PURE__ */ __name((d, k) => {
  const x = /* @__PURE__ */ new Date(d + "T12:00:00Z");
  x.setUTCDate(x.getUTCDate() + k);
  return x.toISOString().slice(0, 10);
}, "addD");
var fd = /* @__PURE__ */ __name((d) => d.slice(8) + "/" + d.slice(5, 7), "fd");
var blocksFor = /* @__PURE__ */ __name(async (db, date, staff) => (await db.prepare("SELECT * FROM bp_blocks WHERE d1<=? AND d2>=? AND (staff_id IS NULL OR staff_id=?)").bind(date, date, staff).all()).results, "blocksFor");
var hits = /* @__PURE__ */ __name((b, m, dur) => !b.t1 || m < tm(b.t2) && tm(b.t1) < m + dur, "hits");
var notifyClient = /* @__PURE__ */ __name(async (env, db, wa, title, body) => {
  const w = String(wa || "").replace(/\D/g, "").slice(-10);
  if (w.length < 8) return;
  return pushToRef(env, db, "client", w, { title, body, url: "/reservar/mis-turnos.html", tag: "c" + Date.now() });
}, "notifyClient");
var money = /* @__PURE__ */ __name((n) => "$" + new Intl.NumberFormat("es-AR").format(Math.round(n || 0)), "money");
async function summaryData(db, date) {
  const one = /* @__PURE__ */ __name((sql, ...a) => db.prepare(sql).bind(...a).first(), "one");
  const d = await one("SELECT COUNT(CASE WHEN kind!='venta' THEN 1 END) n,COALESCE(SUM(amount+prod_total),0) t,COALESCE(SUM(CASE WHEN pay='efectivo' THEN amount+prod_total ELSE 0 END),0) ef,COALESCE(SUM(CASE WHEN pay='transferencia' THEN amount+prod_total ELSE 0 END),0) tr FROM bp_appts WHERE status='done' AND date=?", date);
  const cnt = /* @__PURE__ */ __name(async (st) => (await one("SELECT COUNT(*) n FROM bp_appts WHERE status=? AND date=?", st, date)).n, "cnt");
  const open = (await one("SELECT COUNT(*) n FROM bp_appts WHERE status='pending' AND date=?", date)).n, tom = (await one("SELECT COUNT(*) n FROM bp_appts WHERE status='pending' AND kind='turno' AND date=?", addD(date, 1))).n;
  const by = (await db.prepare("SELECT s.name,COUNT(CASE WHEN a.kind!='venta' THEN 1 END) n,SUM(a.amount+a.prod_total) t FROM bp_appts a JOIN bp_staff s ON s.id=a.staff_id WHERE a.status='done' AND a.date=? GROUP BY s.id ORDER BY t DESC").bind(date).all()).results;
  const pu = await one("SELECT COALESCE(SUM(i.qty),0) u,COALESCE(SUM(i.qty*i.price),0) t FROM bp_items i JOIN bp_appts a ON a.id=i.appt_id WHERE a.status='done' AND a.date=?", date);
  return { date, n: d.n, total: d.t, ef: d.ef, tr: d.tr, by, products: { u: pu.u, t: pu.t }, cancelled: await cnt("cancelled"), noShow: await cnt("no_show"), open, tomorrow: tom };
}
__name(summaryData, "summaryData");
function summaryText(s) {
  const L = [`Resumen del ${fd(s.date)}`, s.n ? `${s.n} servicio${s.n === 1 ? "" : "s"} \xB7 ${money(s.total)}` : "Hoy no se registraron servicios"];
  if (s.n) L.push(`Efectivo ${money(s.ef)} \xB7 Transferencia ${money(s.tr)}`);
  if (s.by.length) L.push(s.by.map((x) => `${x.name} ${x.n} (${money(x.t)})`).join(" \xB7 "));
  if (s.products.u) L.push(`Productos: ${s.products.u} unidad${s.products.u === 1 ? "" : "es"} \xB7 ${money(s.products.t)}`);
  L.push(`Cancelados ${s.cancelled} \xB7 No asisti\xF3 ${s.noShow} \xB7 Sin cerrar ${s.open}`);
  L.push(`Ma\xF1ana: ${s.tomorrow} turno${s.tomorrow === 1 ? "" : "s"}`);
  return L.join("\n");
}
__name(summaryText, "summaryText");
async function withExtras(db, s, ids, mainId, staff) {
  ids = [...new Set(Array.isArray(ids) ? ids.filter((x) => typeof x === "string" && /^\w+$/.test(x)) : [])].slice(0, 5);
  if (!ids.length) return { ...s, extras: [] };
  const rows = (await db.prepare(`SELECT * FROM bp_services WHERE addon=1 ${staff ? "" : "AND online=1"} AND id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()).results;
  if (rows.length !== ids.length) throw err(400, "Adicional inv\xE1lido");
  for (const r of rows) if (r.addon_to && !r.addon_to.split(",").includes(mainId)) throw err(400, `${r.name} no se puede sumar a ese servicio`);
  return { ...s, name: s.name + " + " + rows.map((r) => r.name).join(" + "), price: s.price + rows.reduce((t, r) => t + r.price, 0), duration: s.duration + rows.reduce((t, r) => t + r.duration, 0), extras: rows.map((r) => ({ id: r.id, name: r.name, price: r.price, duration: r.duration })) };
}
__name(withExtras, "withExtras");
var exJson = /* @__PURE__ */ __name((s) => s.extras && s.extras.length ? JSON.stringify(s.extras) : null, "exJson");
async function pubSvc(db, id, guest, extras) {
  const s0 = await svcOf(db, id);
  return withExtras(db, two(s0, { guest }), extras, s0.id);
}
__name(pubSvc, "pubSvc");
var DEAD = "('cancelled','no_show','unrecorded')";
var releaseDeadStmts = /* @__PURE__ */ __name((db) => [
  db.prepare(`UPDATE bp_products SET stock=stock+COALESCE((SELECT SUM(i.qty) FROM bp_items i JOIN bp_appts a ON a.id=i.appt_id WHERE i.product_id=bp_products.id AND i.held=1 AND a.status IN ${DEAD}),0) WHERE id IN (SELECT i.product_id FROM bp_items i JOIN bp_appts a ON a.id=i.appt_id WHERE i.held=1 AND a.status IN ${DEAD})`),
  db.prepare(`UPDATE bp_items SET held=0 WHERE held=1 AND appt_id IN (SELECT id FROM bp_appts WHERE status IN ${DEAD})`)
], "releaseDeadStmts");
var releaseDead = /* @__PURE__ */ __name((db) => db.batch(releaseDeadStmts(db)), "releaseDead");
var closeOldStmts = /* @__PURE__ */ __name((db) => [db.prepare("UPDATE bp_appts SET status='unrecorded' WHERE status='pending' AND date<?").bind(now().date), ...releaseDeadStmts(db)], "closeOldStmts");
var closeOld = /* @__PURE__ */ __name((db) => db.batch(closeOldStmts(db)), "closeOld");
var lastClose = 0;
var closeOldRead = /* @__PURE__ */ __name((db) => {
  const t = Date.now();
  if (t - lastClose < 6e5) return [db.prepare("SELECT 1"), db.prepare("SELECT 1"), db.prepare("SELECT 1")];
  lastClose = t;
  return closeOldStmts(db);
}, "closeOldRead");
async function holdBack(db, apptId) {
  const its = (await db.prepare("SELECT i.id,i.product_id,i.qty,p.track FROM bp_items i JOIN bp_products p ON p.id=i.product_id WHERE i.appt_id=? AND i.held=0").bind(apptId).all()).results;
  for (const i of its) if (i.track) {
    await db.prepare("UPDATE bp_products SET stock=MAX(stock-?,0) WHERE id=?").bind(i.qty, i.product_id).run();
    await db.prepare("UPDATE bp_items SET held=1 WHERE id=?").bind(i.id).run();
  }
}
__name(holdBack, "holdBack");
var prodSum = /* @__PURE__ */ __name((rows) => rows.reduce((t, r) => t + r.qty * r.price, 0), "prodSum");
var itemsText = /* @__PURE__ */ __name((rows) => rows.map((r) => `${r.qty} \xD7 ${r.name}`).join(", "), "itemsText");
var itemStmts = /* @__PURE__ */ __name((db, apptId, rows) => rows.map((r) => db.prepare("INSERT INTO bp_items(id,appt_id,product_id,name,qty,price,comm_pct,held,cost) VALUES(?,?,?,?,?,?,?,?,?)").bind(uid("i"), apptId, r.product_id, r.name, r.qty, r.price, r.comm_pct, r.held, r.cost || 0)), "itemStmts");
var dupAppt = /* @__PURE__ */ __name(async (db, wa, where, binds, secs, sts = "'pending'") => {
  const nm = wa && typeof wa === "object" ? wa.name : null, w = wa && typeof wa === "object" ? wa.wa : wa;
  const rows = (await db.prepare(`SELECT a.id,a.status,c.name cname FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id WHERE substr(c.whatsapp,-10)=? AND a.status IN (${sts}) ${secs ? "AND a.created_at >= datetime('now', ?)" : ""} AND ${where} LIMIT 20`).bind(String(w || "").replace(/\D/g, "").slice(-10), ...secs ? [`-${secs} seconds`] : [], ...binds).all()).results;
  return (nm == null ? rows[0] : rows.find((r) => sameName(r.cname, nm))) || null;
}, "dupAppt");
var giveBack = /* @__PURE__ */ __name(async (db, rows) => {
  for (const r of rows) if (r.held) await db.prepare("UPDATE bp_products SET stock=stock+? WHERE id=?").bind(r.qty, r.product_id).run();
}, "giveBack");
var lowNotify = /* @__PURE__ */ __name((ctx, env, db, low) => {
  for (const l of low) ctx.waitUntil(notifyStaff(env, db, null, `Quedan ${l.left} de ${l.name}`, "stock"));
}, "lowNotify");
async function planItems(db, wanted, old, counter = false) {
  const list = [], seen = /* @__PURE__ */ new Set();
  for (const x of Array.isArray(wanted) ? wanted : []) {
    const id = String(x && x.id || ""), q = Math.round(+(x && x.qty) || 0);
    if (!id || q <= 0 || seen.has(id)) continue;
    if (q > 10) throw err(400, "M\xE1ximo 10 unidades por producto");
    seen.add(id);
    list.push({ id, q });
  }
  if (list.length > 6) throw err(400, "Demasiados productos distintos");
  if (!list.length && !old.length) return { rows: [], low: [] };
  const ids = [.../* @__PURE__ */ new Set([...list.map((x) => x.id), ...old.map((o) => o.product_id)])];
  const prods = Object.fromEntries((await db.prepare(`SELECT * FROM bp_products WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()).results.map((p) => [p.id, p]));
  const oldBy = Object.fromEntries(old.map((o) => [o.product_id, o])), applied = [], give = [], rows = [], low = [];
  try {
    for (const { id, q } of list) {
      const p = prods[id], o = oldBy[id];
      if (!p || !p.active && !o && !counter) throw err(400, "Producto inv\xE1lido");
      if (counter && !o && !(p.price > 0)) throw err(400, `${p.name}: todav\xEDa no tiene precio. Cargalo en Ajustes \u2192 Productos`);
      const held = o && o.held ? o.qty : 0, need = p.track ? q - held : 0;
      if (need > 0) {
        const r = await db.prepare("UPDATE bp_products SET stock=stock-? WHERE id=? AND stock>=?").bind(need, id, need).run();
        if (!r.meta.changes) throw err(409, p.stock + held > 0 ? `Quedan solo ${p.stock + held} de ${p.name}` : `${p.name}: sin stock`);
        applied.push([id, need]);
        if (p.stock - need <= p.low && p.stock > p.low) low.push({ name: p.name, left: p.stock - need });
      } else if (need < 0) give.push([id, -need]);
      rows.push({ product_id: id, name: o ? o.name : p.name, qty: q, price: o ? o.price : p.price, comm_pct: o ? o.comm_pct : p.comm_pct, cost: o ? o.cost || 0 : p.cost || 0, held: p.track ? 1 : 0 });
    }
    for (const o of old) if (!seen.has(o.product_id) && o.held) give.push([o.product_id, o.qty]);
    for (const [pid, d] of give) await db.prepare("UPDATE bp_products SET stock=stock+? WHERE id=?").bind(d, pid).run();
  } catch (e) {
    for (const [pid, d] of applied) await db.prepare("UPDATE bp_products SET stock=stock+? WHERE id=?").bind(d, pid).run();
    throw e;
  }
  return { rows, low };
}
__name(planItems, "planItems");
async function attachItems(db, appts) {
  appts.forEach((a) => {
    a.items = [];
  });
  if (!appts.length) return;
  const by = Object.fromEntries(appts.map((a) => [a.id, a]));
  for (const r of (await db.prepare(`SELECT appt_id,product_id,name,qty,price FROM bp_items WHERE appt_id IN (${appts.map(() => "?").join(",")})`).bind(...appts.map((a) => a.id)).all()).results) by[r.appt_id].items.push({ product_id: r.product_id, name: r.name, qty: r.qty, price: r.price });
}
__name(attachItems, "attachItems");
async function slots(db, date, svc, staff, extra = []) {
  const cf0 = await cfg(db), sch = JSON.parse(cf0.schedule), step = [5, 10, 15, 20, 30, 60].includes(+cf0.slot_step) ? +cf0.slot_step : 15, n = now(), dow = (/* @__PURE__ */ new Date(date + "T12:00:00Z")).getUTCDay();
  const busy = (await db.prepare("SELECT time,duration FROM bp_appts WHERE staff_id=? AND date=? AND kind='turno' AND status IN('pending','done')").bind(staff, date).all()).results;
  const out = [], bl = await blocksFor(db, date, staff);
  for (const [a, b] of sch[dow] || []) for (let m = tm(a); m < tm(b); m += step) {
    if (date === n.date && m <= n.min) continue;
    if (busy.some((x) => m < tm(x.time) + x.duration && tm(x.time) < m + svc.duration)) continue;
    if (bl.some((b2) => hits(b2, m, svc.duration))) continue;
    if (extra.some((c) => c < m + svc.duration && c + 15 > m)) continue;
    out.push(hm(m));
  }
  return out;
}
__name(slots, "slots");
var nrm = /* @__PURE__ */ __name((s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim(), "nrm");
var sameName = /* @__PURE__ */ __name((a, b) => {
  a = nrm(a);
  b = nrm(b);
  return !a || !b || a === b;
}, "sameName");
var canonWa = /* @__PURE__ */ __name((d) => {
  d = String(d || "").replace(/\D/g, "").replace(/^00/, "");
  if (d.length === 11 && d[0] === "0") d = d.slice(1);
  if (d.length === 10) return "549" + d;
  if (d.length === 12 && d.startsWith("54") && d[2] !== "9") return "549" + d.slice(2);
  if (d.length === 11 && d[0] === "9") return "54" + d;
  return d;
}, "canonWa");
async function client(db, name, wa, bd, opts = {}) {
  wa = canonWa(wa);
  name = String(name || "").trim().slice(0, 80);
  if (!name) throw err(400, "Ingres\xE1 tu nombre");
  if (wa.length < 8) throw err(400, "Ingres\xE1 un WhatsApp v\xE1lido");
  bd = /^\d{4}-\d{2}-\d{2}$/.test(bd || "") ? bd : null;
  const rows = (await db.prepare("SELECT id,name FROM bp_clients WHERE substr(whatsapp,-10)=? ORDER BY visits DESC,rowid").bind(wa.slice(-10)).all()).results;
  const c = opts.id && rows.find((r) => r.id === String(opts.id)) || (opts.fresh ? null : rows.find((r) => sameName(r.name, name)));
  if (c) {
    if (bd) await db.prepare("UPDATE bp_clients SET birthday=? WHERE id=?").bind(bd, c.id).run();
    return c.id;
  }
  const id = uid("c");
  await db.prepare("INSERT INTO bp_clients(id,name,whatsapp,birthday) VALUES(?,?,?,?)").bind(id, name, wa, bd).run();
  return id;
}
__name(client, "client");
var promosNow = /* @__PURE__ */ __name(async (db) => {
  const n = now(), t = n.date + "T" + hm(n.min);
  return (await db.prepare("SELECT * FROM bp_promos WHERE active=1 AND start<=? AND end>?").bind(t, t).all()).results;
}, "promosNow");
var withPromo = /* @__PURE__ */ __name((pr, s) => {
  const f = pr.filter((x) => !x.service_id || x.service_id.split(",").includes(s.id)), m = Math.max(0, ...f.filter((x) => x.kind !== "2x1").map((x) => x.pct));
  return { ...s, ...m ? { orig: s.price, price: Math.round(s.price * (100 - m) / 100) } : {}, twofor: f.some((x) => x.kind === "2x1") };
}, "withPromo");
var two = /* @__PURE__ */ __name((s, B) => B.guest && s.twofor ? { ...s, name: s.name + " (2x1 \xB7 2 personas)", duration: s.duration * 2 } : s, "two");
var svcOf = /* @__PURE__ */ __name(async (db, id, promo = true) => {
  const s = await db.prepare("SELECT * FROM bp_services WHERE id=?").bind(id).first();
  if (!s) throw err(400, "Servicio inv\xE1lido");
  if (promo && (!s.online || s.addon)) throw err(400, "Ese servicio no se puede reservar online");
  return promo ? withPromo(await promosNow(db), s) : s;
}, "svcOf");
var staffOk = /* @__PURE__ */ __name(async (db, id) => {
  const s = await db.prepare("SELECT id,name FROM bp_staff WHERE id=? AND active=1").bind(id).first();
  if (!s) throw err(400, "Barbero inv\xE1lido");
  return s;
}, "staffOk");
async function queueInfo(db) {
  const ahead = (await db.prepare("SELECT COUNT(*) n FROM bp_appts WHERE date=? AND kind='fila' AND status='pending'").bind(now().date).first()).n;
  return { ahead, position: ahead + 1 };
}
__name(queueInfo, "queueInfo");
var pack = /* @__PURE__ */ __name((role, pct, rows, id) => Object.fromEntries(["today", "week", "month"].map((k, i) => {
  const x = rows[i][id] || { n: 0, sv: 0, p: 0, pc: 0 };
  return [k, { n: x.n, t: x.sv + x.p, s: x.sv, p: x.p, c: role === "owner" ? 0 : Math.round(x.sv * pct / 100) + x.pc }];
})), "pack");
var PER_SQL = "SELECT staff_id s,COUNT(CASE WHEN kind!='venta' THEN 1 END) n,COALESCE(SUM(amount),0) sv,COALESCE(SUM(prod_total),0) p,COALESCE(SUM(prod_comm),0) pc FROM bp_appts WHERE status='done' AND date BETWEEN ? AND ? GROUP BY staff_id";
var periodStmts = /* @__PURE__ */ __name((db) => {
  const d = now().date, r = rng(d);
  return [[d, d], [r.w, d], [r.m, d]].map((x) => db.prepare(PER_SQL).bind(...x));
}, "periodStmts");
var perMap = /* @__PURE__ */ __name((r) => Object.fromEntries(r.results.map((x) => [x.s, x])), "perMap");
var WEAK_PINS = ["1234", "1111", "2222", "3333", "4444"];
var weakH = null;
var weakHashes = /* @__PURE__ */ __name(() => weakH || (weakH = Promise.all(WEAK_PINS.map(hash))), "weakHashes");
var ITEM_COLS = "i.appt_id,i.product_id,i.name,i.qty,i.price";
function attachRows(appts, rows) {
  appts.forEach((a) => {
    a.items = [];
  });
  const by = Object.fromEntries(appts.map((a) => [a.id, a]));
  for (const r of rows) if (by[r.appt_id]) by[r.appt_id].items.push({ product_id: r.product_id, name: r.name, qty: r.qty, price: r.price });
}
__name(attachRows, "attachRows");
async function whoCfg(req, db) {
  const t = (req.headers.get("cookie") || "").match(/bp_s=([\w-]+)/)?.[1];
  if (!t) return [null, null];
  const [a, b] = await db.batch([db.prepare("SELECT s.id,s.name,s.role FROM bp_sessions x JOIN bp_staff s ON s.id=x.staff_id WHERE x.token=? AND s.active=1").bind(t), db.prepare("SELECT k,v FROM bp_settings")]);
  return [a.results[0] || null, Object.fromEntries(b.results.map((r) => [r.k, r.v]))];
}
__name(whoCfg, "whoCfg");
async function meData(db, me, st, n) {
  const owner = me.role === "owner", dayQ = "FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id WHERE (a.staff_id=? OR (a.kind='fila' AND a.staff_id='')) AND a.date=? AND a.status!='cancelled'";
  const r = await db.batch([
    ...closeOldRead(db),
    db.prepare("SELECT COUNT(*) n,MAX(date) d FROM bp_appts WHERE status='unrecorded' AND date>=?" + (owner ? "" : " AND staff_id=?")).bind(...owner ? [addD(n.date, -14)] : [addD(n.date, -14), me.id]),
    db.prepare("SELECT a.id,a.kind,a.staff_id,a.time,a.service_id,a.service_name,a.price,a.amount,a.status,a.created_at,a.extras,a.pay,c.id client_id,c.notes,(SELECT COALESCE(SUM(f.amount),0) FROM bp_fees f WHERE f.client_id=c.id AND f.paid=0) debt,c.name cname,c.whatsapp,c.birthday,c.last_visit,c.visits,(SELECT p.service_name FROM bp_appts p WHERE p.client_id=a.client_id AND p.status='done' ORDER BY p.date DESC,p.rowid DESC LIMIT 1) last_service " + dayQ + " ORDER BY a.created_at").bind(me.id, n.date),
    db.prepare(`SELECT ${ITEM_COLS} FROM bp_items i WHERE i.appt_id IN (SELECT a.id ${dayQ}) ORDER BY i.rowid`).bind(me.id, n.date),
    db.prepare("SELECT id,name,description,price,stock,track,active" + (owner ? ",low,comm_pct,photo,cost" : "") + " FROM bp_products ORDER BY active DESC,name"),
    db.prepare("SELECT COUNT(*) n FROM bp_notif WHERE staff_id=? AND seen=0").bind(me.id),
    db.prepare("SELECT pin_hash,comm FROM bp_staff WHERE id=?").bind(me.id),
    db.prepare("SELECT * FROM bp_services ORDER BY price"),
    ...periodStmts(db)
  ]);
  const day = r[4].results;
  day.forEach((a) => {
    a.cumple = !!a.birthday && a.birthday.slice(5) === n.date.slice(5);
  });
  attachRows(day, r[5].results);
  const sr = r[8].results[0], weak = !!sr && (await weakHashes()).includes(sr.pin_hash);
  return { me, products: r[6].results, notif: r[7].results[0].n, unrec: r[3].results[0], weak, today: n.date, day, earn: pack(me.role, (sr && sr.comm) ?? +st.commission, [perMap(r[10]), perMap(r[11]), perMap(r[12])], me.id), logo: st.logo || null, services: r[9].results };
}
__name(meData, "meData");
async function mine(db, me, id) {
  const a = await db.prepare("SELECT * FROM bp_appts WHERE id=?").bind(id).first();
  if (!a || me.role !== "owner" && a.staff_id !== me.id && !(a.kind === "fila" && !a.staff_id)) throw err(404, "Turno no encontrado");
  if (!["pending", "unrecorded"].includes(a.status)) throw err(409, "Ese turno ya fue cerrado");
  return a;
}
__name(mine, "mine");
var PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|updates-autopush\.(prod|stage)\.mozaws\.net|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/i;
var pushEnc = /* @__PURE__ */ __name((s) => new TextEncoder().encode(s), "pushEnc");
var b64u = {
  enc(buf) {
    const b = new Uint8Array(buf);
    let s = "";
    for (const x of b) s += String.fromCharCode(x);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  dec(str) {
    let s = String(str).replace(/-/g, "+").replace(/_/g, "/");
    s += "=".repeat((4 - s.length % 4) % 4);
    const bin = atob(s), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
};
var concatBytes = /* @__PURE__ */ __name((...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}, "concatBytes");
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}
__name(hkdf, "hkdf");
async function pushEncrypt(sub, payloadBytes) {
  const uaPublic = b64u.dec(sub.p256dh), authSecret = b64u.dec(sub.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concatBytes(pushEnc("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, pushEnc("Content-Encoding: aes128gcm\0"), 16), nonce = await hkdf(salt, ikm, pushEnc("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concatBytes(payloadBytes, new Uint8Array([2]))));
  return concatBytes(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPublic.length]), asPublic, cipher);
}
__name(pushEncrypt, "pushEncrypt");
var vapidCache = { keyFor: null, key: null, jwt: /* @__PURE__ */ new Map() };
async function vapidPrivateKey(env) {
  if (vapidCache.key && vapidCache.keyFor === env.VAPID_PRIVATE) return vapidCache.key;
  const raw = String(env.VAPID_PRIVATE).trim(), pub = b64u.dec(env.VAPID_PUBLIC);
  const jwk = raw.startsWith("{") ? JSON.parse(raw) : { kty: "EC", crv: "P-256", d: raw, x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)), ext: true };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  vapidCache.key = key;
  vapidCache.keyFor = env.VAPID_PRIVATE;
  vapidCache.jwt.clear();
  return key;
}
__name(vapidPrivateKey, "vapidPrivateKey");
async function vapidJWT(env, audience) {
  const t = Math.floor(Date.now() / 1e3), hit = vapidCache.jwt.get(audience);
  if (hit && hit.exp - t > 3600) return hit.jwt;
  const exp = t + 12 * 3600, head = b64u.enc(pushEnc(JSON.stringify({ typ: "JWT", alg: "ES256" }))), claims = b64u.enc(pushEnc(JSON.stringify({ aud: audience, exp, sub: env.VAPID_SUBJECT || "mailto:admin@example.com" })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await vapidPrivateKey(env), pushEnc(`${head}.${claims}`)));
  const jwt = `${head}.${claims}.${b64u.enc(sig)}`;
  vapidCache.jwt.set(audience, { jwt, exp });
  return jwt;
}
__name(vapidJWT, "vapidJWT");
var pushReady = /* @__PURE__ */ __name((env) => !!(env && env.DB && env.VAPID_PUBLIC && env.VAPID_PRIVATE), "pushReady");
async function sendWebPush(env, sub, payload, ttl = 86400) {
  const body = await pushEncrypt(sub, pushEnc(JSON.stringify(payload)));
  const res = await fetch(sub.endpoint, { method: "POST", headers: { Authorization: `vapid t=${await vapidJWT(env, new URL(sub.endpoint).origin)}, k=${env.VAPID_PUBLIC}`, "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(ttl), Urgency: "high" }, body });
  return res.status;
}
__name(sendWebPush, "sendWebPush");
function cleanSub(s) {
  const endpoint = String(s?.endpoint || ""), p256dh = String(s?.keys?.p256dh || ""), auth = String(s?.keys?.auth || "");
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !PUSH_HOSTS.test(u.hostname) || endpoint.length > 700) return null;
  try {
    if (b64u.dec(p256dh).length !== 65 || b64u.dec(auth).length < 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}
__name(cleanSub, "cleanSub");
async function saveSub(db, role, ref, sub) {
  const q = [];
  if (role === "staff") q.push(db.prepare("DELETE FROM bp_subs WHERE endpoint=? AND role='staff' AND ref!=?").bind(sub.endpoint, ref));
  else q.push(db.prepare("DELETE FROM bp_subs WHERE endpoint=? AND role='client' AND ref!=?").bind(sub.endpoint, ref));
  q.push(db.prepare("INSERT INTO bp_subs(id,role,ref,endpoint,p256dh,auth) VALUES(?,?,?,?,?,?) ON CONFLICT(endpoint,role,ref) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth").bind(uid("ps"), role, ref, sub.endpoint, sub.p256dh, sub.auth));
  await db.batch(q);
}
__name(saveSub, "saveSub");
async function pushToRef(env, db, role, ref, payload, ttl = 86400) {
  if (!pushReady(env) || !ref) return 0;
  const subs = (await db.prepare("SELECT id,endpoint,p256dh,auth FROM bp_subs WHERE role=? AND ref=?").bind(role, ref).all()).results || [];
  let ok = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const st = await sendWebPush(env, s, payload, ttl);
      if (st >= 200 && st < 300) ok++;
      else if (st === 404 || st === 410) await db.prepare("DELETE FROM bp_subs WHERE id=?").bind(s.id).run();
      else console.error("PUSH_STATUS", st, new URL(s.endpoint).hostname);
    } catch (e) {
      console.error("PUSH_SEND_ERROR", String(e?.message || e));
    }
  }));
  return ok;
}
__name(pushToRef, "pushToRef");
var PUSH_TITLE = { turno: "Turno nuevo", cancel: "Turno cancelado", stock: "Poco stock", resumen: "Resumen del d\xEDa" };
async function flushPush(env) {
  if (!pushReady(env)) return 0;
  const db = env.DB;
  let sent = 0;
  await db.batch([
    db.prepare("UPDATE bp_notif SET pushed=1 WHERE pushed=0 AND created_at<datetime('now','-2 hours')"),
    db.prepare("UPDATE bp_notif SET pushed=0 WHERE pushed=2 AND created_at<datetime('now','-5 minutes') AND created_at>=datetime('now','-2 hours')")
  ]);
  const list = (await db.prepare("SELECT id,staff_id,kind,body,title FROM bp_notif WHERE pushed=0 ORDER BY created_at LIMIT 20").all()).results || [];
  for (const n of list) {
    const claim = await db.prepare("UPDATE bp_notif SET pushed=2 WHERE id=? AND pushed=0").bind(n.id).run();
    if (Number(claim?.meta?.changes || 0) !== 1) continue;
    try {
      const body = n.kind === "resumen" ? n.body.replace(/\n/g, " \xB7 ").slice(0, 140) : n.body;
      sent += await pushToRef(env, db, "staff", n.staff_id, { title: n.title || PUSH_TITLE[n.kind] || "BarberFlowBR", body, url: "/gestion/", tag: n.id }, n.kind === "reminder" ? 1800 : 86400);
    } catch (e) {
      console.error("PUSH_STAFF_ERROR", String(e?.message || e));
    }
    await db.prepare("UPDATE bp_notif SET pushed=1 WHERE id=?").bind(n.id).run();
  }
  return sent;
}
__name(flushPush, "flushPush");
var notifyStaff = /* @__PURE__ */ __name(async (env, db, staffId, body, kind = "turno") => {
  const owners = (await db.prepare("SELECT id FROM bp_staff WHERE role='owner' AND active=1").all()).results.map((x) => x.id);
  await db.batch([...new Set([staffId, ...owners].filter(Boolean))].map((id) => db.prepare("INSERT INTO bp_notif(id,staff_id,kind,body) VALUES(?,?,?,?)").bind(uid("n"), id, kind, body)));
  return flushPush(env);
}, "notifyStaff");
var notifyAll = /* @__PURE__ */ __name(async (env, db, body, kind = "turno") => {
  const ids = (await db.prepare("SELECT id FROM bp_staff WHERE active=1").all()).results.map((x) => x.id);
  if (ids.length) await db.batch(ids.map((id) => db.prepare("INSERT INTO bp_notif(id,staff_id,kind,body) VALUES(?,?,?,?)").bind(uid("n"), id, kind, body)));
  return flushPush(env);
}, "notifyAll");
var ymAdd = /* @__PURE__ */ __name((ym, k) => {
  let y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + k;
  y += Math.floor(m / 12);
  m = (m % 12 + 12) % 12;
  return y + "-" + String(m + 1).padStart(2, "0");
}, "ymAdd");
var audit = /* @__PURE__ */ __name((db, me, action, detail) => db.prepare("INSERT INTO bp_audit(id,staff_id,staff_name,action,detail) VALUES(?,?,?,?,?)").bind(uid("au"), me ? me.id : null, me ? me.name : "Sistema", action, String(detail || "").slice(0, 300)).run(), "audit");
async function runRecurring(db, n) {
  const ym = n.date.slice(0, 7), dd = +n.date.slice(8);
  const rows = (await db.prepare("SELECT * FROM bp_recurring WHERE active=1 AND day<=? AND (last_month IS NULL OR last_month<?)").bind(dd, ym).all()).results;
  for (const r of rows) {
    const c = await db.prepare("UPDATE bp_recurring SET last_month=? WHERE id=? AND (last_month IS NULL OR last_month<?)").bind(ym, r.id, ym).run();
    if (!c.meta.changes) continue;
    await db.batch([
      db.prepare("INSERT INTO bp_expenses(id,date,concept,amount,category,pay) VALUES(?,?,?,?,?,?)").bind(uid("e"), ym + "-" + String(r.day).padStart(2, "0"), r.concept, r.amount, r.category || "Otros", r.pay || null),
      db.prepare("INSERT INTO bp_audit(id,staff_name,action,detail) VALUES(?,?,?,?)").bind(uid("au"), "Sistema", "Gasto fijo cargado", `${r.concept} \xB7 ${money(r.amount)}`)
    ]);
  }
}
__name(runRecurring, "runRecurring");
var dupGroups = /* @__PURE__ */ __name(async (db) => {
  const rows = (await db.prepare("SELECT id,name,whatsapp,visits,total_spent,last_visit FROM bp_clients WHERE length(whatsapp)>=8 AND substr(whatsapp,-10) IN (SELECT substr(whatsapp,-10) FROM bp_clients WHERE length(whatsapp)>=8 GROUP BY substr(whatsapp,-10) HAVING COUNT(*)>1) ORDER BY substr(whatsapp,-10)").all()).results, g = {};
  for (const r of rows) (g[r.whatsapp.slice(-10)] ||= []).push(r);
  return Object.entries(g).map(([key, all]) => ({ key, items: all.filter((x, i) => all.some((y, j) => j !== i && sameName(x.name, y.name))).sort((x, y) => y.visits - x.visits || (y.whatsapp.startsWith("549") ? 1 : 0) - (x.whatsapp.startsWith("549") ? 1 : 0) || y.whatsapp.length - x.whatsapp.length) })).filter((g2) => g2.items.length > 1);
}, "dupGroups");
var dupC = { t: 0, n: 0 };
var dupCount = /* @__PURE__ */ __name(async (db) => {
  if (Date.now() - dupC.t < 6e5) return dupC.n;
  const n = (await dupGroups(db)).length;
  dupC = { t: Date.now(), n };
  return n;
}, "dupCount");
async function maintInfo(db) {
  const sync = (await db.prepare("SELECT o.appt_id id,o.intentos,o.ultimo_error err,a.date,a.time,a.status,a.service_name service,c.name cname FROM bp_sync_out o LEFT JOIN bp_appts a ON a.id=o.appt_id LEFT JOIN bp_clients c ON c.id=a.client_id WHERE o.estado='error' ORDER BY o.t DESC LIMIT 20").all()).results.map((r) => ({ ...r, retry: r.status === "pending" }));
  const bk = await db.prepare("SELECT v FROM bp_settings WHERE k='last_backup'").first(), days = bk ? Math.floor((Date.now() - Date.parse(bk.v)) / 864e5) : null;
  return { sync, dups: await dupCount(db), backupDays: Number.isFinite(days) ? days : null };
}
__name(maintInfo, "maintInfo");
async function adminData(db, st, n) {
  await runRecurring(db, n);
  const R0 = rng(n.date), pct = +st.commission, m = R0.m, wk = R0.w, Q = [], ix = {};
  const add = /* @__PURE__ */ __name((k, sql, ...a) => {
    ix[k] = Q.length;
    Q.push(db.prepare(sql).bind(...a));
  }, "add");
  const PAY = "SELECT pay,COALESCE(SUM(amount+prod_total),0) t FROM bp_appts WHERE status='done' AND date BETWEEN ? AND ? GROUP BY pay";
  periodStmts(db).forEach((s, k) => {
    ix["per" + k] = Q.length;
    Q.push(s);
  });
  add("staff", "SELECT id,name,role,active,comm FROM bp_staff WHERE active=1 OR id IN (SELECT staff_id FROM bp_appts WHERE status='done' AND date>=?) OR id IN (SELECT staff_id FROM bp_payouts WHERE date>=?) ORDER BY role DESC,active DESC,name", m, m);
  add("paid", "SELECT staff_id s,SUM(amount) t FROM bp_payouts WHERE date>=? GROUP BY staff_id", m);
  add("cashIn", "SELECT COALESCE(SUM(amount+prod_total),0) t FROM bp_appts WHERE status='done' AND pay='efectivo' AND date=?", n.date);
  add("cashFees", "SELECT COALESCE(SUM(amount),0) t FROM bp_fees WHERE paid=1 AND COALESCE(pay,'efectivo')='efectivo' AND paid_date=?", n.date);
  add("cashOut", "SELECT COALESCE(SUM(amount),0) t FROM bp_expenses WHERE date=? AND pay='efectivo'", n.date);
  add("cashClosed", "SELECT * FROM bp_cash WHERE date=?", n.date);
  add("cashHist", "SELECT * FROM bp_cash ORDER BY date DESC LIMIT 10");
  add("feesM", "SELECT COALESCE(SUM(amount),0) t FROM bp_fees WHERE paid=1 AND paid_date>=?", m);
  add("expList", "SELECT * FROM bp_expenses WHERE date>=? ORDER BY date DESC,rowid DESC", wk < m ? wk : m);
  add("byPayM", "SELECT pay,COALESCE(SUM(amount+prod_total),0) t FROM bp_appts WHERE status='done' AND date>=? GROUP BY pay", m);
  add("dm14", "SELECT date d,COALESCE(SUM(amount+prod_total),0) t FROM bp_appts WHERE status='done' AND date>=? GROUP BY date", addD(n.date, -13));
  add("sAll", "SELECT id,role,comm FROM bp_staff");
  const RG = { day: [n.date, n.date, "today"], week: [wk, n.date, "week"], month: [m, n.date, "month"] };
  for (const [k, [a, b]] of Object.entries(RG)) {
    add("fFees" + k, "SELECT COALESCE(SUM(amount),0) t FROM bp_fees WHERE paid=1 AND paid_date BETWEEN ? AND ?", a, b);
    add("fExp" + k, "SELECT category,amount FROM bp_expenses WHERE date BETWEEN ? AND ?", a, b);
    add("fPay" + k, PAY, a, b);
    add("fPayF" + k, "SELECT COALESCE(pay,'efectivo') pay,COALESCE(SUM(amount),0) t FROM bp_fees WHERE paid=1 AND paid_date BETWEEN ? AND ? GROUP BY 1", a, b);
    add("fPaid" + k, "SELECT COALESCE(SUM(amount),0) t FROM bp_payouts WHERE date BETWEEN ? AND ?", a, b);
    add("fCogs" + k, "SELECT COALESCE(SUM(i.qty*i.cost),0) t FROM bp_items i JOIN bp_appts a ON a.id=i.appt_id WHERE a.status='done' AND a.date BETWEEN ? AND ?", a, b);
    add("fSales" + k, "SELECT i.name,SUM(i.qty) u,SUM(i.qty*i.price) t FROM bp_items i JOIN bp_appts a ON a.id=i.appt_id WHERE a.status='done' AND a.date BETWEEN ? AND ? GROUP BY i.product_id,i.name ORDER BY t DESC", a, b);
  }
  add("clients", "SELECT * FROM bp_clients WHERE id!='c_mostrador' ORDER BY last_visit IS NULL,last_visit DESC LIMIT 300");
  add("debts", "SELECT client_id c,SUM(amount) t FROM bp_fees WHERE paid=0 GROUP BY client_id");
  add("promos", "SELECT * FROM bp_promos ORDER BY start DESC LIMIT 50");
  add("sales", "SELECT i.name,SUM(i.qty) u,SUM(i.qty*i.price) t FROM bp_items i JOIN bp_appts a ON a.id=i.appt_id WHERE a.status='done' AND a.date>=? GROUP BY i.product_id,i.name ORDER BY t DESC", m);
  add("staffAll", "SELECT id,name,role,active,comm FROM bp_staff ORDER BY role DESC,active DESC,name");
  add("recurring", "SELECT * FROM bp_recurring ORDER BY day,concept");
  const res = await db.batch(Q), rw = /* @__PURE__ */ __name((k) => res[ix[k]].results, "rw"), one = /* @__PURE__ */ __name((k) => rw(k)[0], "one");
  const rows = [perMap(res[ix.per0]), perMap(res[ix.per1]), perMap(res[ix.per2])], staff = rw("staff");
  const paid = Object.fromEntries(rw("paid").map((r) => [r.s, r.t]));
  const cashIn = one("cashIn").t + one("cashFees").t, cashOut = one("cashOut").t, cash = cashIn;
  const caja = { in: cashIn, out: cashOut, expected: cashIn - cashOut, closed: one("cashClosed") || null, history: rw("cashHist") };
  const team = staff.map((s) => ({ id: s.id, name: s.name, role: s.role, active: !!s.active, paid: paid[s.id] || 0, comm: s.comm, ...pack(s.role, s.comm ?? pct, rows, s.id) }));
  const fees = one("feesM").t;
  const month = { income: team.reduce((t, x) => t + x.month.t, 0) + fees, fees, products: team.reduce((t, x) => t + x.month.p, 0), commissions: team.reduce((t, x) => t + x.month.c, 0) };
  const expList = rw("expList"), exp = expList.filter((e) => e.date >= m);
  month.byCat = {};
  for (const e of exp) {
    const k = e.category || "Otros";
    month.byCat[k] = (month.byCat[k] || 0) + e.amount;
  }
  month.byPay = { efectivo: 0, transferencia: 0 };
  for (const r of rw("byPayM")) month.byPay[r.pay === "transferencia" ? "transferencia" : "efectivo"] += r.t;
  const dm14 = Object.fromEntries(rw("dm14").map((r) => [r.d, r.t]));
  const daily = Array.from({ length: 14 }, (_, i) => {
    const d = addD(n.date, i - 13);
    return { d, t: dm14[d] || 0 };
  });
  month.expenses = exp.reduce((t, x) => t + x.amount, 0);
  month.net = month.income - month.commissions - month.expenses;
  const sAll = rw("sAll"), fin = {};
  for (const [k, [a, b, pk]] of Object.entries(RG)) {
    const pc = sAll.map((s) => pack(s.role, s.comm ?? pct, rows, s.id)[pk]);
    const f = { from: a, to: b, products: pc.reduce((t, x) => t + x.p, 0), commissions: pc.reduce((t, x) => t + x.c, 0) };
    f.fees = one("fFees" + k).t;
    f.income = pc.reduce((t, x) => t + x.t, 0) + f.fees;
    const ex = rw("fExp" + k);
    f.byCat = {};
    for (const e of ex) {
      const c = e.category || "Otros";
      f.byCat[c] = (f.byCat[c] || 0) + e.amount;
    }
    f.expenses = ex.reduce((t, x) => t + x.amount, 0);
    f.net = f.income - f.commissions - f.expenses;
    f.byPay = { efectivo: 0, transferencia: 0 };
    for (const r of rw("fPay" + k)) f.byPay[r.pay === "transferencia" ? "transferencia" : "efectivo"] += r.t;
    for (const r of rw("fPayF" + k)) f.byPay[r.pay === "transferencia" ? "transferencia" : "efectivo"] += r.t;
    f.paid = one("fPaid" + k).t;
    f.cogs = one("fCogs" + k).t;
    f.sales = rw("fSales" + k);
    fin[k] = f;
  }
  const clients = rw("clients"), debts = Object.fromEntries(rw("debts").map((r) => [r.c, r.t]));
  clients.forEach((c) => {
    c.debt = debts[c.id] || 0;
  });
  const staff_all = rw("staffAll").map((s) => ({ ...s, active: !!s.active }));
  return { maint: await maintInfo(db), daily, sales: rw("sales"), staff_all, promos: rw("promos"), cash, caja, recurring: rw("recurring"), team, month, fin, expenses: expList, clients, settings: { name: st.name, commission: +st.commission, address: st.address || "", phone: st.phone || "", instagram: st.instagram || "", schedule: JSON.parse(st.schedule || "{}"), book_days: +st.book_days || 3, slot_step: +st.slot_step || 15, logo: st.logo || null, late_mode: ["off", "fee"].includes(st.late_mode) ? st.late_mode : "warn", late_hours: +st.late_hours || 1, late_pct: +st.late_pct || 50, pin_max: +st.pin_max || 5, pin_lock: +st.pin_lock || 15, security: { question: st.sec_q || "", set: !!st.sec_a } }, today: n.date, now: n.date + "T" + hm(n.min) };
}
__name(adminData, "adminData");
var SYNC_SRC = "santi";
var syncOn = /* @__PURE__ */ __name((env) => !!(env && env.SYNC_KEY && String(env.SYNC_KEY).length >= 16 && String(env.SYNC_ACTIVO ?? "1") !== "0"), "syncOn");
async function syncAuth(req, env) {
  if (!syncOn(env)) return false;
  const k = req.headers.get("x-sync-key") || "";
  return await hash(k) === await hash(String(env.SYNC_KEY));
}
__name(syncAuth, "syncAuth");
var slug = /* @__PURE__ */ __name((s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim(), "slug");
async function syncStaff(db, env) {
  const s = env.SYNC_STAFF_ID ? await db.prepare("SELECT id,name FROM bp_staff WHERE id=?").bind(env.SYNC_STAFF_ID).first() : null;
  if (!s) throw err(503, "Falta SYNC_STAFF_ID o no existe ese barbero");
  return s;
}
__name(syncStaff, "syncStaff");
async function syncClient(db, name, wa) {
  wa = String(wa || "").replace(/\D/g, "");
  name = String(name || "").trim().slice(0, 80);
  if (!name || wa.length < 8) throw err(400, "Cliente inv\xE1lido");
  const c = (await db.prepare("SELECT id,name FROM bp_clients WHERE substr(whatsapp,-10)=? ORDER BY visits DESC,rowid").bind(wa.slice(-10)).all()).results.find((r) => sameName(r.name, name));
  if (c) return c.id;
  const id = uid("c");
  await db.prepare("INSERT INTO bp_clients(id,name,whatsapp) VALUES(?,?,?)").bind(id, name, wa).run();
  return id;
}
__name(syncClient, "syncClient");
async function syncService(db, t) {
  const nm = slug(t.service_name), all = (await db.prepare("SELECT id,name FROM bp_services").all()).results;
  const hit = all.find((x) => slug(x.name) === nm);
  if (hit) return hit.id;
  const id = "sync_" + String(t.service_id || nm).replace(/[^\w-]/g, "").slice(0, 30);
  await db.prepare("INSERT OR IGNORE INTO bp_services(id,name,price,duration,online,addon) VALUES(?,?,?,?,0,0)").bind(id, String(t.service_name).slice(0, 80), t.price, t.duration).run();
  return id;
}
__name(syncService, "syncService");
async function syncUpsert(db, env, ctx, B) {
  const t = B.turno || {}, c = B.cliente || {}, eid = String(B.external_id || ""), rev = Math.floor(+B.rev);
  if (!/^[\w-]{1,64}$/.test(eid) || !Number.isFinite(rev)) throw err(400, "external_id o rev inv\xE1lido");
  if (!isDate(t.date) || !isTime(t.time)) throw err(400, "Fecha u hora inv\xE1lida");
  const dur = Math.round(+t.duration), price = Math.round(+t.price);
  if (!(dur >= 5 && dur <= 600) || !(price >= 0) || !String(t.service_name || "").trim()) throw err(400, "Servicio inv\xE1lido");
  if (!["pending", "cancelled", "no_show", "done"].includes(t.status)) throw err(400, "Estado inv\xE1lido");
  t.duration = dur;
  t.price = price;
  if (await db.prepare("SELECT 1 x FROM bp_tomb WHERE ext_id=?").bind(eid).first()) return { ok: true, id: eid, ignored: true };
  const staff = await syncStaff(db, env);
  let ex = await db.prepare("SELECT * FROM bp_appts WHERE ext_src=? AND ext_id=?").bind(SYNC_SRC, eid).first();
  if (!ex && B.fausto_id) {
    ex = await db.prepare("SELECT * FROM bp_appts WHERE id=? AND ext_src IS NULL AND staff_id=?").bind(String(B.fausto_id), staff.id).first();
    if (ex) await db.prepare("UPDATE bp_appts SET ext_src=?,ext_id=?,ext_rev=NULL WHERE id=?").bind(SYNC_SRC, eid, ex.id).run();
  }
  const open = /* @__PURE__ */ __name((x) => ["pending", "unrecorded"].includes(x), "open");
  const cname = String(c.name || "").slice(0, 30), fd2 = `${t.date.slice(8)}/${t.date.slice(5, 7)} ${t.time}`;
  if (!ex) {
    const cid = await syncClient(db, c.name, c.whatsapp), sid = await syncService(db, t), id = uid("a");
    const done = t.status === "done", amt2 = done && (env.SYNC_CONTAR_INGRESOS === "1" || t.source === "barberia") ? price : 0;
    await db.batch([
      db.prepare("INSERT INTO bp_appts(id,client_id,staff_id,service_id,service_name,price,duration,date,time,kind,status,pay,amount,ext_src,ext_id,ext_rev) VALUES(?,?,?,?,?,?,?,?,?,'turno',?,?,?,?,?,?)").bind(id, cid, staff.id, sid, String(t.service_name).slice(0, 80), price, dur, t.date, t.time, t.status, done && amt2 ? "efectivo" : null, amt2, SYNC_SRC, eid, rev),
      ...done ? [db.prepare("UPDATE bp_clients SET visits=visits+1,total_spent=total_spent+?,last_visit=? WHERE id=?").bind(amt2, t.date, cid)] : [],
      ...t.status === "no_show" ? [db.prepare("UPDATE bp_clients SET no_shows=no_shows+1 WHERE id=?").bind(cid)] : []
    ]);
    if (t.status === "pending") ctx.waitUntil(notifyStaff(env, db, staff.id, `Turno nuevo (web de Santi): ${cname} \xB7 ${fd2}`));
    return { ok: true, id, created: true };
  }
  if (ex.ext_rev != null && ex.ext_rev >= rev) return { ok: true, skipped: "version vieja" };
  const bump = /* @__PURE__ */ __name(() => db.prepare("UPDATE bp_appts SET ext_rev=? WHERE id=?").bind(rev, ex.id), "bump");
  if (!open(ex.status)) {
    await bump().run();
    return { ok: true, skipped: "turno ya cerrado" };
  }
  if (t.status === "pending") {
    const changed = ex.date !== t.date || ex.time !== t.time || ex.duration !== dur;
    await db.prepare("UPDATE bp_appts SET date=?,time=?,duration=?,price=?,service_name=?,status='pending',reminded=CASE WHEN ?=1 THEN 0 ELSE reminded END,ext_rev=? WHERE id=?").bind(t.date, t.time, dur, price, String(t.service_name).slice(0, 80), changed ? 1 : 0, rev, ex.id).run();
    if (changed) ctx.waitUntil(notifyStaff(env, db, ex.staff_id, `Turno de Santi reprogramado: ${cname} \xB7 ${fd2}`));
    return { ok: true, updated: true };
  }
  if (t.status === "cancelled") {
    await db.batch([db.prepare("UPDATE bp_appts SET status='cancelled',ext_rev=? WHERE id=?").bind(rev, ex.id), ...releaseDeadStmts(db)]);
    ctx.waitUntil(notifyStaff(env, db, ex.staff_id, `Turno de Santi cancelado: ${cname} \xB7 ${fd2}`, "cancel"));
    return { ok: true, cancelled: true };
  }
  if (t.status === "no_show") {
    await db.batch([db.prepare("UPDATE bp_appts SET status='no_show',ext_rev=? WHERE id=?").bind(rev, ex.id), db.prepare("UPDATE bp_clients SET no_shows=no_shows+1 WHERE id=?").bind(ex.client_id), ...releaseDeadStmts(db)]);
    return { ok: true, no_show: true };
  }
  const amt = env.SYNC_CONTAR_INGRESOS === "1" || t.source === "barberia" ? price : 0;
  await db.batch([
    db.prepare("UPDATE bp_appts SET status='done',pay=?,amount=?,price=?,ext_rev=? WHERE id=?").bind(amt ? "efectivo" : null, amt, price, rev, ex.id),
    db.prepare("UPDATE bp_clients SET visits=visits+1,total_spent=total_spent+?,last_visit=? WHERE id=?").bind(amt, ex.date, ex.client_id)
  ]);
  return { ok: true, done: true };
}
__name(syncUpsert, "syncUpsert");
async function syncBusy(db, env, u, n) {
  const staff = await syncStaff(db, env), from = isDate(u.searchParams.get("from")) ? u.searchParams.get("from") : n.date;
  const lim = /* @__PURE__ */ new Date(from + "T12:00:00Z");
  lim.setUTCDate(lim.getUTCDate() + 31);
  let to = isDate(u.searchParams.get("to")) ? u.searchParams.get("to") : from;
  if (to > lim.toISOString().slice(0, 10)) to = lim.toISOString().slice(0, 10);
  const busy = [];
  for (const r of (await db.prepare("SELECT date,time,duration FROM bp_appts WHERE staff_id=? AND kind='turno' AND status IN('pending','done') AND date BETWEEN ? AND ? AND (ext_src IS NULL OR ext_src!=?)").bind(staff.id, from, to, SYNC_SRC).all()).results)
    busy.push({ date: r.date, start: r.time, end: hm(Math.min(1440, tm(r.time) + r.duration)), kind: "turno" });
  for (const b of (await db.prepare("SELECT d1,d2,t1,t2 FROM bp_blocks WHERE d2>=? AND d1<=? AND (staff_id IS NULL OR staff_id=?)").bind(from, to, staff.id).all()).results)
    for (let d = /* @__PURE__ */ new Date((b.d1 > from ? b.d1 : from) + "T12:00:00Z"), e = b.d2 < to ? b.d2 : to; d.toISOString().slice(0, 10) <= e; d.setUTCDate(d.getUTCDate() + 1))
      busy.push({ date: d.toISOString().slice(0, 10), start: b.t1 || "00:00", end: b.t1 ? b.t2 : "24:00", kind: "bloqueo" });
  return { ok: true, busy };
}
__name(syncBusy, "syncBusy");
async function syncRoute(req, db, env, ctx, u, p, B, n) {
  if (!await syncAuth(req, env)) throw err(401, "Clave de sincronizaci\xF3n inv\xE1lida o sync apagado");
  if (p === "/api/sync/ping") {
    const s = await syncStaff(db, env);
    return J(200, { ok: true, staff: s });
  }
  if (p === "/api/sync/ocupado" && req.method === "GET") return J(200, await syncBusy(db, env, u, n));
  if (p === "/api/sync/turno" && req.method === "POST") return J(200, await syncUpsert(db, env, ctx, B));
  throw err(404, "No encontrado");
}
__name(syncRoute, "syncRoute");
async function syncSendOut(env, db, r) {
  const ok = /* @__PURE__ */ __name(() => db.prepare("UPDATE bp_sync_out SET estado='ok',ultimo_error=NULL WHERE appt_id=?").bind(r.appt_id).run(), "ok");
  const a = await db.prepare("SELECT a.*,c.name cname,c.whatsapp cwa FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id WHERE a.id=?").bind(r.appt_id).first();
  if (!a || a.kind !== "turno" || a.ext_src || a.staff_id !== env.SYNC_STAFF_ID || a.status !== "pending") return ok();
  const items = (await db.prepare("SELECT name,qty FROM bp_items WHERE appt_id=?").bind(a.id).all()).results;
  const body = {
    op: "create",
    fausto_id: a.id,
    cliente: { name: a.cname, whatsapp: a.cwa },
    turno: { date: a.date, time: a.time, duration: a.duration, service_id: a.service_id, service_name: a.service_name, price: a.price, notes: items.length ? "Productos: " + items.map((i) => `${i.name} x${i.qty}`).join(", ") : "", created_at: a.created_at }
  };
  const fail = /* @__PURE__ */ __name(async (status, msg, retry) => {
    const n = (r.intentos || 0) + 1, wait = Math.min(30 * 6e4, 6e4 * 2 ** Math.min(n, 5));
    await db.prepare("UPDATE bp_sync_out SET estado=?,intentos=?,proximo=?,ultimo_error=? WHERE appt_id=?").bind(retry ? "pendiente" : "error", n, Date.now() + wait, String(msg).slice(0, 200), r.appt_id).run();
    if (!retry || n === 5) await notifyStaff(env, db, a.staff_id, `No se pudo cargar en el sistema de Santi el turno de ${String(a.cname).slice(0, 30)} (${a.date.slice(8)}/${a.date.slice(5, 7)} ${a.time}): ${String(msg).slice(0, 120)}`, "cancel");
  }, "fail");
  let res, j = {};
  try {
    res = await fetch(String(env.SYNC_URL).replace(/\/+$/, "") + "/api/sync/inbound", { method: "POST", headers: { "content-type": "application/json", "x-sync-key": String(env.SYNC_KEY) }, body: JSON.stringify(body), signal: AbortSignal.timeout(4e3) });
    j = await res.json().catch(() => ({}));
  } catch (e) {
    return fail(0, "Sin conexi\xF3n con el sistema de Santi", true);
  }
  if (res.ok && j.id) {
    await db.batch([db.prepare("UPDATE bp_appts SET ext_src=?,ext_id=?,ext_rev=0 WHERE id=? AND ext_src IS NULL").bind(SYNC_SRC, String(j.id), a.id), db.prepare("UPDATE bp_sync_out SET estado='ok',ultimo_error=NULL WHERE appt_id=?").bind(r.appt_id)]);
    return;
  }
  return fail(res.status, j.error || "Error " + res.status, res.status >= 500 || [401, 403, 408, 429].includes(res.status));
}
__name(syncSendOut, "syncSendOut");
async function syncFlushOut(env, db, limit = 6) {
  if (!syncOn(env) || !env.SYNC_URL || !env.SYNC_STAFF_ID) return 0;
  const rows = (await db.prepare("SELECT * FROM bp_sync_out WHERE estado='pendiente' AND proximo<=? ORDER BY t LIMIT ?").bind(Date.now(), limit).all()).results;
  for (const r of rows) await syncSendOut(env, db, r).catch((e) => console.error("SYNC_OUT_ERROR", String(e?.message || e)));
  await db.prepare("DELETE FROM bp_sync_out WHERE estado='ok' AND t<?").bind(Date.now() - 30 * 864e5).run();
  return rows.length;
}
__name(syncFlushOut, "syncFlushOut");
var sbCache = /* @__PURE__ */ new Map();
async function santiExtra(env, date, staffId) {
  if (!syncOn(env) || !env.SYNC_URL || !staffId || staffId !== env.SYNC_STAFF_ID) return [];
  const hit = sbCache.get(date);
  if (hit && Date.now() - hit.t < 15e3) return hit.v;
  try {
    const r = await fetch(`${String(env.SYNC_URL).replace(/\/+$/, "")}/api/sync/ocupado?from=${date}&to=${date}`, { headers: { "x-sync-key": String(env.SYNC_KEY) }, signal: AbortSignal.timeout(2500) });
    if (!r.ok) return [];
    const v = ((await r.json()).cells || []).filter((c) => c.date === date).map((c) => tm(c.time));
    sbCache.set(date, { t: Date.now(), v });
    return v;
  } catch (e) {
    return [];
  }
}
__name(santiExtra, "santiExtra");
async function guardSanti(env, a, op, data = {}) {
  if (!a || a.ext_src !== SYNC_SRC || !syncOn(env) || !env.SYNC_URL) return;
  let r, j = {};
  try {
    r = await fetch(String(env.SYNC_URL).replace(/\/+$/, "") + "/api/sync/inbound", { method: "POST", headers: { "content-type": "application/json", "x-sync-key": String(env.SYNC_KEY) }, body: JSON.stringify({ op, external_id: a.ext_id, ...data }), signal: AbortSignal.timeout(4e3) });
    j = await r.json().catch(() => ({}));
  } catch (e) {
    throw err(502, "No se pudo avisar al sistema de Santi. Prob\xE1 de nuevo en un momento.");
  }
  if (r.ok || r.status === 404) return;
  throw err(r.status === 409 ? 409 : 502, r.status === 409 ? j.error || "Ese cambio choca con la agenda de Santi" : "No se pudo avisar al sistema de Santi. Prob\xE1 de nuevo en un momento.");
}
__name(guardSanti, "guardSanti");
async function route(req, db, u, p, env, ctx) {
  const B = req.method === "POST" ? await req.json().catch(() => ({})) : {}, n = now();
  if (p.startsWith("/api/sync/")) return syncRoute(req, db, env, ctx, u, p, B, n);
  if (p === "/api/public") {
    const t = n.date + "T" + hm(n.min);
    if (u.searchParams.get("lite")) {
      const [a2, b2] = await db.batch([db.prepare("SELECT k,v FROM bp_settings"), db.prepare("SELECT id,name,role FROM bp_staff WHERE active=1 ORDER BY role DESC,name")]);
      const c2 = Object.fromEntries(a2.results.map((r) => [r.k, r.v]));
      return J(200, { name: c2.name, logo: c2.logo || null, staff: b2.results });
    }
    const [a, b, c, d, e] = await db.batch([db.prepare("SELECT k,v FROM bp_settings"), db.prepare("SELECT * FROM bp_services ORDER BY price"), db.prepare("SELECT id,name,role FROM bp_staff WHERE active=1 ORDER BY role DESC,name"), db.prepare("SELECT * FROM bp_promos WHERE active=1 AND start<=? AND end>?").bind(t, t), db.prepare("SELECT id,name,description,price,stock,track,photo FROM bp_products WHERE active=1 ORDER BY name")]);
    const st2 = Object.fromEntries(a.results.map((r) => [r.k, r.v])), sv = b, ss = c, pr = d.results;
    const prods = e.results.map((p2) => ({ id: p2.id, name: p2.name, description: p2.description || "", price: p2.price, photo: p2.photo, left: p2.track ? Math.max(0, p2.stock) : null, soldout: !!p2.track && p2.stock <= 0 }));
    return J(200, { name: st2.name, address: st2.address || "", phone: st2.phone || "", instagram: st2.instagram || "", logo: st2.logo || null, late: { mode: ["off", "fee"].includes(st2.late_mode) ? st2.late_mode : "warn", hours: +st2.late_hours || 1, pct: +st2.late_pct || 50 }, days: +st2.book_days || 3, promos: pr, services: sv.results.filter((s) => s.online && !s.addon).map((s) => withPromo(pr, s)), addons: sv.results.filter((s) => s.online && s.addon), products: prods, staff: ss.results, today: n.date });
  }
  if (p.startsWith("/api/img/")) {
    if (/^static-[a-z]+$/.test(p.slice(9))) return Response.redirect(u.origin + "/img/" + p.slice(16) + ".webp", 302);
    const r = await db.prepare("SELECT mime,data FROM bp_images WHERE id=?").bind(p.slice(9)).first();
    if (!r) return new Response("No encontrada", { status: 404 });
    return new Response(Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)), { headers: { "content-type": r.mime, "cache-control": "public, max-age=31536000, immutable" } });
  }
  if (p === "/api/availability") {
    const d = u.searchParams.get("date") || "";
    await dateOk(db, d);
    return J(200, { times: await slots(db, d, await pubSvc(db, u.searchParams.get("service"), u.searchParams.get("guest") === "1", (u.searchParams.get("extras") || "").split(",").filter(Boolean)), u.searchParams.get("staff"), await santiExtra(env, d, u.searchParams.get("staff"))) });
  }
  if (p === "/api/queue-info") return J(200, await queueInfo(db));
  if (p === "/api/book" && req.method === "POST") {
    await spamCheck(req, db, B, "turno");
    await dateOk(db, B.date);
    const s = await pubSvc(db, B.service, !!B.guest, B.extras), st2 = await staffOk(db, B.staff);
    if (await dupAppt(db, { wa: B.whatsapp, name: B.name }, "a.kind='turno' AND a.staff_id=? AND a.date=? AND a.time=?", [st2.id, B.date, B.time], 0, "'pending','done'")) return J(200, { ok: true, dup: true, service: s.name, staff: st2.name, date: B.date, time: B.time, price: s.price, products: [], total: s.price });
    if (!(await slots(db, B.date, s, st2.id, await santiExtra(env, B.date, st2.id))).includes(B.time)) throw err(409, "Ese horario ya no est\xE1 disponible");
    const cid = await client(db, B.name, B.whatsapp, B.birthday), id = uid("a");
    const pl = await planItems(db, B.products, []);
    try {
      await db.batch([db.prepare("INSERT INTO bp_appts(id,client_id,staff_id,service_id,service_name,price,duration,date,time,kind,extras) VALUES(?,?,?,?,?,?,?,?,?,'turno',?)").bind(id, cid, st2.id, s.id, s.name, s.price, s.duration, B.date, B.time, exJson(s)), ...itemStmts(db, id, pl.rows)]);
    } catch (e) {
      await giveBack(db, pl.rows);
      throw e;
    }
    ctx.waitUntil(notifyStaff(env, db, st2.id, `Turno nuevo: ${String(B.name || "").slice(0, 30)} \xB7 ${B.date.slice(8)}/${B.date.slice(5, 7)} ${B.time}${pl.rows.length ? " \xB7 Productos: " + itemsText(pl.rows) : ""}`));
    lowNotify(ctx, env, db, pl.low);
    return J(200, { ok: true, service: s.name, staff: st2.name, date: B.date, time: B.time, price: s.price, products: pl.rows.map((r) => ({ name: r.name, qty: r.qty, price: r.price })), total: s.price + prodSum(pl.rows) });
  }
  if (p === "/api/queue" && req.method === "POST") {
    await spamCheck(req, db, B, "fila");
    const s = await pubSvc(db, B.service, !!B.guest, B.extras);
    if (await dupAppt(db, { wa: B.whatsapp, name: B.name }, "a.kind='fila' AND a.service_id=? AND a.date=?", [s.id, n.date], 0) || await dupAppt(db, { wa: B.whatsapp, name: B.name }, "a.kind='fila' AND a.service_id=? AND a.date=?", [s.id, n.date], 900, "'done'")) return J(200, { ok: true, dup: true, service: s.name, position: (await queueInfo(db)).position, products: [], total: s.price });
    const cid = await client(db, B.name, B.whatsapp, B.birthday), info = await queueInfo(db);
    const qid = uid("a"), pl = await planItems(db, B.products, []);
    try {
      await db.batch([db.prepare("INSERT INTO bp_appts(id,client_id,staff_id,service_id,service_name,price,duration,date,kind,extras) VALUES(?,?,'',?,?,?,?,?,'fila',?)").bind(qid, cid, s.id, s.name, s.price, s.duration, n.date, exJson(s)), ...itemStmts(db, qid, pl.rows)]);
    } catch (e) {
      await giveBack(db, pl.rows);
      throw e;
    }
    ctx.waitUntil(notifyAll(env, db, `Nuevo en la fila: ${String(B.name || "").slice(0, 30)}${pl.rows.length ? " \xB7 Productos: " + itemsText(pl.rows) : ""}`));
    lowNotify(ctx, env, db, pl.low);
    return J(200, { ok: true, service: s.name, position: info.position, products: pl.rows.map((r) => ({ name: r.name, qty: r.qty, price: r.price })), total: s.price + prodSum(pl.rows) });
  }
  if (p === "/api/login" && req.method === "POST") {
    const cf = await cfg(db), mx = +cf.pin_max || 5, win = (+cf.pin_lock || 15) * MIN, kS = "login|" + String(B.staff || "").slice(0, 40), kI = "loginip|" + await hash(ipOf(req));
    await lockCheck(db, kS, mx, win);
    await lockCheck(db, kI, mx * 4, win);
    const s = await db.prepare("SELECT id,pin_hash FROM bp_staff WHERE id=? AND active=1").bind(B.staff).first();
    const legacy = !!s && s.pin_hash.startsWith("bf|"), okPin = !!s && (legacy ? s.pin_hash.slice(3) === await sha256(String(B.pin || "")) : s.pin_hash === await hash(String(B.pin || "")));
    if (!okPin) {
      await lockHit(db, kS, win);
      await lockHit(db, kI, win);
      throw err(401, "PIN incorrecto");
    }
    if (legacy) await db.prepare("UPDATE bp_staff SET pin_hash=? WHERE id=?").bind(await hash(String(B.pin)), s.id).run();
    await lockClear(db, kS);
    const t = crypto.randomUUID();
    await db.prepare("INSERT INTO bp_sessions(token,staff_id) VALUES(?,?)").bind(t, s.id).run();
    return J(200, { ok: true }, { "set-cookie": `bp_s=${t}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000` });
  }
  if (p === "/api/recover-info") return J(200, { question: (await cfg(db)).sec_q || null });
  if (p === "/api/recover" && req.method === "POST") {
    const cf = await cfg(db), k = "recover", np = String(B.pin || "");
    if (!cf.sec_a) throw err(400, "Todav\xEDa no hay una pregunta de seguridad configurada.");
    await lockCheck(db, k, 5, 60 * MIN);
    pinRule(np);
    const okAns = cf.sec_a.startsWith("bf|") ? cf.sec_a.slice(3) === await sha256(String(B.answer || "").trim().toLowerCase()) : await hash("ans|" + norm(B.answer)) === cf.sec_a;
    if (!okAns) {
      await lockHit(db, k, 60 * MIN);
      throw err(401, "La respuesta no coincide");
    }
    if (cf.sec_a.startsWith("bf|")) await db.prepare("UPDATE bp_settings SET v=? WHERE k='sec_a'").bind(await hash("ans|" + norm(B.answer))).run();
    const o = await db.prepare("SELECT id FROM bp_staff WHERE role='owner' AND active=1").first();
    await db.batch([db.prepare("UPDATE bp_staff SET pin_hash=? WHERE id=?").bind(await hash(np), o.id), db.prepare("DELETE FROM bp_sessions WHERE staff_id=?").bind(o.id)]);
    await lockClear(db, k);
    await lockClear(db, "login|" + o.id);
    return J(200, { ok: true });
  }
  if (p === "/api/logout") return J(200, { ok: true }, { "set-cookie": "bp_s=; Path=/; Max-Age=0" });
  if (p === "/api/push-key") return J(200, { key: pushReady(env) ? env.VAPID_PUBLIC : null });
  if (p === "/api/push-sub" && req.method === "POST") {
    if (!pushReady(env)) throw err(503, "Los avisos todav\xEDa no est\xE1n configurados.");
    const sub = cleanSub(B.sub), m = await who(req, db), w = String(B.wa || "").replace(/\D/g, "").slice(-10);
    if (!sub || !m && w.length < 8) throw err(400, "Suscripci\xF3n inv\xE1lida");
    await saveSub(db, m ? "staff" : "client", m ? m.id : w, sub);
    return J(200, { ok: true });
  }
  if (p === "/api/push-unsub" && req.method === "POST") {
    const m = await who(req, db), e = String(B.endpoint || "");
    if (m) await db.prepare("DELETE FROM bp_subs WHERE endpoint=? AND role='staff' AND ref=?").bind(e, m.id).run();
    else await db.prepare("DELETE FROM bp_subs WHERE endpoint=? AND role='client'").bind(e).run();
    return J(200, { ok: true });
  }
  if (p === "/api/push-test" && req.method === "POST") {
    const m = await who(req, db);
    if (!m) throw err(401, "Ten\xE9s que iniciar sesi\xF3n.");
    if (!pushReady(env)) throw err(503, "Los avisos todav\xEDa no est\xE1n configurados.");
    return J(200, { ok: true, sent: await pushToRef(env, db, "staff", m.id, { title: "Prueba de avisos", body: "Si ves este aviso, las notificaciones funcionan \u2705", url: "/gestion/", tag: "test-" + Date.now() }, 300) });
  }
  if (p === "/api/my-turns") {
    const w = (u.searchParams.get("wa") || "").replace(/\D/g, "").slice(-10);
    if (w.length < 8) throw err(400, "WhatsApp inv\xE1lido");
    const r = (await db.prepare("SELECT a.id,a.date,a.time,a.service_name,a.price,s.name staff,c.name cname FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id JOIN bp_staff s ON s.id=a.staff_id WHERE substr(c.whatsapp,-10)=? AND a.kind='turno' AND a.status='pending' AND a.date>=? ORDER BY a.date,a.time").bind(w, n.date).all()).results;
    await attachItems(db, r);
    r.forEach((t) => {
      t.total = t.price + prodSum(t.items);
    });
    return J(200, { turns: r });
  }
  if (p === "/api/my-cancel" && req.method === "POST") {
    const w = String(B.wa || "").replace(/\D/g, "").slice(-10);
    const a = await db.prepare("SELECT a.id,a.staff_id,a.client_id,a.price,a.date,a.time,a.ext_src,a.ext_id FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id WHERE a.id=? AND substr(c.whatsapp,-10)=? AND a.kind='turno' AND a.status='pending'").bind(B.id, w).first();
    if (!a) throw err(404, "Turno no encontrado");
    const cf = await cfg(db), mode = ["off", "fee"].includes(cf.late_mode) ? cf.late_mode : "warn", hrs = +cf.late_hours || 1, pct = +cf.late_pct || 50;
    const mins = (Date.parse(a.date + "T00:00:00Z") - Date.parse(n.date + "T00:00:00Z")) / 6e4 + tm(a.time) - n.min, late = mode !== "off" && mins < hrs * 60, fee = late && mode === "fee" ? Math.round(a.price * pct / 100) : 0;
    if (late && !B.confirm) throw Object.assign(err(409, `${hrs === 1 ? "Falta menos de 1 hora" : `Faltan menos de ${hrs} horas`} para tu turno. ` + (fee ? `Si lo cancel\xE1s ahora se registra una cancelaci\xF3n tard\xEDa de ${money(fee)} (${pct}% del servicio), que se cobra en tu pr\xF3xima visita.` : "Avisanos con m\xE1s tiempo la pr\xF3xima vez.")), { late: true, fee });
    await guardSanti(env, a, "cancel", { late: late ? 1 : 0 });
    await db.prepare("UPDATE bp_appts SET status='cancelled' WHERE id=?").bind(a.id).run();
    await releaseDead(db);
    if (fee) await db.prepare("INSERT INTO bp_fees(id,client_id,appt_id,amount,date) VALUES(?,?,?,?,?)").bind(uid("f"), a.client_id, a.id, fee, n.date).run();
    ctx.waitUntil(notifyStaff(env, db, a.staff_id, `Turno cancelado${late ? " a \xFAltimo momento" : ""}: ${a.date.slice(8)}/${a.date.slice(5, 7)} ${a.time}${fee ? " \xB7 Cobrar " + money(fee) : ""}`, "cancel"));
    return J(200, { ok: true, late, fee });
  }
  if (p === "/api/pulse") {
    const m0 = await who(req, db);
    if (!m0) throw err(401, "Sesi\xF3n vencida");
    const [pa, pb] = await db.batch([db.prepare("SELECT COUNT(*) n,COALESCE(SUM(rowid),0) r,COALESCE(SUM(CASE status WHEN 'done' THEN 1 WHEN 'pending' THEN 2 WHEN 'cancelled' THEN 3 ELSE 4 END),0) s FROM bp_appts WHERE date=?").bind(n.date), db.prepare("SELECT COUNT(*) n FROM bp_notif WHERE staff_id=? AND seen=0").bind(m0.id)]);
    const x = pa.results[0];
    return J(200, { sig: x.n + "." + x.r + "." + x.s, unread: pb.results[0].n });
  }
  if (p.startsWith("/api/loy/")) return loyRoute(LOYH, req, db, env, ctx, p, B, n);
  const [me, st] = await whoCfg(req, db);
  if (!me) throw err(401, "Sesi\xF3n vencida");
  if (p.startsWith("/api/fin/")) return finRoute(LOYH, req, db, p, B, me);
  if (me.role === "owner" && FIN_GATED.test(p)) await finGuard(LOYH, db, req);
  if (p === "/api/me") return J(200, await meData(db, me, st, n));
  if (p === "/api/boot") {
    const [m, a] = await Promise.all([meData(db, me, st, n), me.role === "owner" ? adminSafe(req, db, st, n) : null]);
    return J(200, { ...m, admin: a });
  }
  if (p === "/api/appt/done" && req.method === "POST") {
    const a = await mine(db, me, B.id);
    let { service_id: sid, service_name: sn, price: pr, duration: du } = a;
    let exs = a.extras, who2 = a.staff_id;
    if (a.kind === "fila") {
      if (me.role === "owner") {
        if (B.staff) who2 = (await staffOk(db, B.staff)).id;
      } else if (!who2) who2 = me.id;
      if (!who2) throw err(400, "Eleg\xED de qui\xE9n fue el corte");
    }
    if (B.serviceId && B.serviceId !== sid) {
      const s = await svcOf(db, B.serviceId, false);
      sid = s.id;
      sn = s.name;
      pr = s.price;
      du = s.duration;
      exs = null;
    }
    const amt = Number.isFinite(+B.amount) && B.amount !== "" && +B.amount >= 0 ? Math.round(+B.amount) : pr;
    await guardSanti(env, a, "done", { amount: amt });
    const pt = await db.prepare("SELECT COALESCE(SUM(qty*price),0) t,COALESCE(SUM(ROUND(qty*price*comm_pct/100.0)),0) c FROM bp_items WHERE appt_id=?").bind(a.id).first();
    const up = await db.prepare("UPDATE bp_appts SET status='done',staff_id=?,service_id=?,service_name=?,price=?,duration=?,pay=?,amount=?,extras=?,prod_total=?,prod_comm=? WHERE id=? AND status IN ('pending','unrecorded')").bind(who2, sid, sn, pr, du, B.pay === "transferencia" ? "transferencia" : "efectivo", amt, exs, pt.t, Math.round(pt.c), a.id).run();
    if (!up.meta.changes) throw err(409, "Ese turno ya fue cerrado");
    if (a.status === "unrecorded") await holdBack(db, a.id);
    await db.prepare("UPDATE bp_clients SET visits=visits+1,total_spent=total_spent+?,last_visit=? WHERE id=?").bind(amt + pt.t, a.date, a.client_id).run();
    await loyCredit(LOYH, env, db, ctx, a.id);
    return J(200, { ok: true });
  }
  if (p === "/api/appt/status" && req.method === "POST") {
    const a = await mine(db, me, B.id), s = B.status === "no_show" ? "no_show" : "cancelled";
    await guardSanti(env, a, s === "no_show" ? "no_show" : "cancel");
    const up = await db.prepare("UPDATE bp_appts SET status=? WHERE id=? AND status IN ('pending','unrecorded')").bind(s, a.id).run();
    if (!up.meta.changes) throw err(409, "Ese turno ya fue cerrado");
    if (s === "no_show") await db.prepare("UPDATE bp_clients SET no_shows=no_shows+1 WHERE id=?").bind(a.client_id).run();
    if (s === "cancelled" || s === "no_show") await releaseDead(db);
    if (s === "cancelled" && a.kind === "turno") ctx.waitUntil((async () => notifyClient(env, db, (await db.prepare("SELECT whatsapp FROM bp_clients WHERE id=?").bind(a.client_id).first())?.whatsapp, "Turno cancelado", `Se cancel\xF3 tu turno del ${fd(a.date)} a las ${a.time}. Escribinos para reprogramarlo.`))());
    return J(200, { ok: true });
  }
  if (p === "/api/appt/fix" && req.method === "POST") {
    if (me.role !== "owner") throw err(403, "Solo el due\xF1o puede corregir un turno hecho");
    const a = await db.prepare("SELECT * FROM bp_appts WHERE id=? AND status='done' AND kind IN('turno','fila')").bind(String(B.id || "")).first();
    if (!a) throw err(404, "Turno hecho no encontrado");
    const cur = await db.prepare("SELECT * FROM bp_clients WHERE id=?").bind(a.client_id).first(), ch = [];
    let sid = a.staff_id, sv = { id: a.service_id, name: a.service_name, price: a.price, duration: a.duration }, exs = a.extras, amt = a.amount;
    const hasAmt = B.amount !== "" && B.amount != null && Number.isFinite(+B.amount) && +B.amount >= 0;
    if (B.staff && B.staff !== a.staff_id) {
      if (a.ext_src === SYNC_SRC) throw err(409, "Este turno viene de la agenda de Santi: no se puede pasar a otro barbero.");
      const s = await staffOk(db, B.staff);
      sid = s.id;
      ch.push("barbero \u2192 " + s.name);
    }
    if (B.service && B.service !== a.service_id) {
      const s = await svcOf(db, B.service, false);
      sv = { id: s.id, name: s.name, price: s.price, duration: s.duration };
      exs = null;
      amt = hasAmt ? Math.round(+B.amount) : s.price;
      ch.push("servicio \u2192 " + s.name);
    } else if (hasAmt && Math.round(+B.amount) !== a.amount) amt = Math.round(+B.amount);
    if (amt !== a.amount) ch.push("monto " + money(a.amount) + " \u2192 " + money(amt));
    const nm = String(B.name ?? cur.name).trim().slice(0, 80), wa = String(B.whatsapp ?? cur.whatsapp).replace(/\D/g, ""), bd = B.birthday || null;
    const mostr = cur.id === "c_mostrador", touch = !mostr || nm && wa.length >= 8;
    if (bd && !isDate(bd)) throw err(400, "El cumplea\xF1os no es una fecha v\xE1lida");
    const pt = a.prod_total || 0, st2 = [];
    let cid = cur.id;
    if (touch) {
      if (!nm) throw err(400, "Ingres\xE1 el nombre");
      if (wa.length < 8) throw err(400, "Ingres\xE1 un WhatsApp v\xE1lido");
      const other = (await db.prepare("SELECT id,name FROM bp_clients WHERE substr(whatsapp,-10)=? AND id!=? ORDER BY visits DESC,rowid").bind(wa.slice(-10), cur.id).all()).results.find((o) => sameName(o.name, nm));
      if (other || mostr) {
        cid = other ? other.id : await client(db, nm, wa, bd);
        if (!mostr) st2.push(db.prepare("UPDATE bp_clients SET visits=MAX(visits-1,0),total_spent=MAX(total_spent-?,0) WHERE id=?").bind(a.amount + pt, cur.id));
        st2.push(db.prepare("UPDATE bp_clients SET visits=visits+1,total_spent=total_spent+?,last_visit=CASE WHEN last_visit IS NULL OR last_visit<? THEN ? ELSE last_visit END WHERE id=?").bind(amt + pt, a.date, a.date, cid));
        ch.push("cliente \u2192 " + (other ? other.name : nm));
      } else {
        if (nm !== cur.name || wa !== cur.whatsapp || bd && bd !== cur.birthday) {
          st2.push(db.prepare("UPDATE bp_clients SET name=?,whatsapp=?,birthday=COALESCE(?,birthday) WHERE id=?").bind(nm, wa, bd, cur.id));
          ch.push("datos del cliente");
        }
        if (amt !== a.amount) st2.push(db.prepare("UPDATE bp_clients SET total_spent=MAX(total_spent+?,0) WHERE id=?").bind(amt - a.amount, cur.id));
      }
    } else if (amt !== a.amount) st2.push(db.prepare("UPDATE bp_clients SET total_spent=MAX(total_spent+?,0) WHERE id=?").bind(amt - a.amount, cur.id));
    if (!ch.length) return J(200, { ok: true, changed: false });
    await db.batch([db.prepare("UPDATE bp_appts SET staff_id=?,service_id=?,service_name=?,price=?,duration=?,amount=?,extras=?,client_id=? WHERE id=?").bind(sid, sv.id, sv.name, sv.price, sv.duration, amt, exs, cid, a.id), ...st2]);
    await audit(db, me, "Corrigi\xF3 un turno hecho", `${cur.name} \xB7 ${fd(a.date)} ${a.time || ""}: ${ch.join(" \xB7 ")}`);
    return J(200, { ok: true, changed: true });
  }
  if (p === "/api/appt/del-done" && req.method === "POST") {
    if (me.role !== "owner") throw err(403, "Solo el due\xF1o puede eliminar un turno hecho");
    const a = await db.prepare("SELECT a.*,c.name cname FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id WHERE a.id=? AND a.status='done' AND a.kind IN('turno','fila')").bind(String(B.id || "")).first();
    if (!a) throw err(404, "Turno hecho no encontrado (puede que ya lo hayan eliminado)");
    if (a.ext_src === SYNC_SRC) throw err(409, "Este turno viene de la agenda de Santi: no se puede eliminar desde ac\xE1.");
    await delApptRow(db, me, a);
    return J(200, { ok: true });
  }
  if (p === "/api/sale" && req.method === "POST") {
    const sf = me.role === "owner" && B.staff ? await staffOk(db, B.staff) : { id: me.id, name: me.name }, pay = B.pay === "transferencia" ? "transferencia" : "efectivo";
    if (!B.force && await db.prepare("SELECT id FROM bp_appts WHERE kind='venta' AND status='done' AND staff_id=? AND created_at>=datetime('now','-10 seconds')").bind(sf.id).first()) throw Object.assign(err(409, "Acab\xE1s de registrar otra venta hace unos segundos."), { soft: true });
    const pl = await planItems(db, B.products, [], true);
    if (!pl.rows.length) throw err(400, "Eleg\xED al menos un producto");
    const id = uid("a"), tot = prodSum(pl.rows), comm = pl.rows.reduce((t, r) => t + Math.round(r.qty * r.price * r.comm_pct / 100), 0);
    try {
      await db.batch([db.prepare("INSERT INTO bp_appts(id,client_id,staff_id,service_id,service_name,price,duration,date,time,kind,status,pay,amount,prod_total,prod_comm) VALUES(?,?,?,?,?,0,0,?,?,'venta','done',?,0,?,?)").bind(id, "c_mostrador", sf.id, "venta", "Venta de productos", n.date, hm(n.min), pay, tot, comm), ...itemStmts(db, id, pl.rows)]);
    } catch (e) {
      await giveBack(db, pl.rows);
      throw e;
    }
    lowNotify(ctx, env, db, pl.low);
    const lc = B.client ? await db.prepare("SELECT id FROM bp_clients WHERE id=? AND id!='c_mostrador'").bind(String(B.client)).first() : null;
    if (lc) await loyCredit(LOYH, env, db, ctx, id, lc.id);
    return J(200, { ok: true, id, total: tot });
  }
  if (p === "/api/sale/void" && req.method === "POST") {
    const a = await db.prepare("SELECT id,staff_id,date,prod_total FROM bp_appts WHERE id=? AND kind='venta' AND status='done'").bind(String(B.id || "")).first();
    if (!a || me.role !== "owner" && a.staff_id !== me.id) throw err(404, "Venta no encontrada");
    if (me.role !== "owner" && a.date !== n.date) throw err(403, "Solo se puede anular una venta del d\xEDa");
    await db.prepare("UPDATE bp_appts SET status='cancelled' WHERE id=?").bind(a.id).run();
    await releaseDead(db);
    await audit(db, me, "Venta anulada", money(a.prod_total));
    return J(200, { ok: true });
  }
  if (p === "/api/pin/change" && req.method === "POST") {
    const cf = await cfg(db), mx = +cf.pin_max || 5, win = (+cf.pin_lock || 15) * MIN, k = "login|" + me.id, np = String(B.pin || "");
    await lockCheck(db, k, mx, win);
    const s = await db.prepare("SELECT pin_hash FROM bp_staff WHERE id=?").bind(me.id).first();
    if (s.pin_hash !== await hash(String(B.current || ""))) {
      await lockHit(db, k, win);
      throw err(401, "El PIN actual no es correcto");
    }
    pinRule(np);
    const tk = (req.headers.get("cookie") || "").match(/bp_s=([\w-]+)/)?.[1];
    await db.batch([db.prepare("UPDATE bp_staff SET pin_hash=? WHERE id=?").bind(await hash(np), me.id), db.prepare("DELETE FROM bp_sessions WHERE staff_id=? AND token!=?").bind(me.id, tk)]);
    await lockClear(db, k);
    return J(200, { ok: true });
  }
  if (p === "/api/agenda") {
    const d = u.searchParams.get("date") || n.date;
    if (!isDate(d)) throw err(400, "Fecha inv\xE1lida");
    const sid = me.role === "owner" ? u.searchParams.get("staff") || "all" : me.id, one = sid !== "all";
    const W = `FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id JOIN bp_staff s ON s.id=a.staff_id WHERE a.kind='turno' AND a.date=? AND a.status!='cancelled' ${one ? "AND a.staff_id=?" : ""}`, WF = `FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id LEFT JOIN bp_staff s ON s.id=a.staff_id WHERE a.kind='fila' AND a.date=? AND a.status!='cancelled' ${one ? "AND (a.staff_id=? OR a.staff_id='')" : ""}`, wa = one ? [d, sid] : [d];
    const r = await db.batch([
      ...closeOldRead(db),
      db.prepare(`SELECT a.id,a.kind,a.date,a.time,a.duration,a.staff_id,a.service_id,a.service_name,a.price,a.amount,a.status,a.created_at,a.extras,c.id client_id,c.notes,(SELECT COALESCE(SUM(f.amount),0) FROM bp_fees f WHERE f.client_id=c.id AND f.paid=0) debt,c.name cname,c.whatsapp,c.birthday,c.visits,s.name sname ${W} ORDER BY a.time,a.created_at`).bind(...wa),
      db.prepare(`SELECT ${ITEM_COLS} FROM bp_items i WHERE i.appt_id IN (SELECT a.id ${W}) ORDER BY i.rowid`).bind(...wa),
      db.prepare(`SELECT b.*,s.name sname FROM bp_blocks b LEFT JOIN bp_staff s ON s.id=b.staff_id WHERE b.d2>=? ${one ? "AND (b.staff_id IS NULL OR b.staff_id=?)" : ""} ORDER BY b.d1,b.t1`).bind(...one ? [n.date, sid] : [n.date]),
      db.prepare(`SELECT a.id,a.kind,a.date,a.time,a.duration,a.staff_id,a.service_id,a.service_name,a.price,a.amount,a.status,a.created_at,a.extras,c.id client_id,c.notes,(SELECT COALESCE(SUM(f.amount),0) FROM bp_fees f WHERE f.client_id=c.id AND f.paid=0) debt,c.name cname,c.whatsapp,c.birthday,c.visits,s.name sname ${WF} ORDER BY a.created_at`).bind(...wa),
      db.prepare(`SELECT ${ITEM_COLS} FROM bp_items i WHERE i.appt_id IN (SELECT a.id ${WF}) ORDER BY i.rowid`).bind(...wa)
    ]);
    const appts = r[3].results;
    appts.forEach((a) => {
      a.cumple = !!a.birthday && a.birthday.slice(5) === d.slice(5);
    });
    attachRows(appts, r[4].results);
    const fila = r[6].results;
    fila.forEach((a) => {
      a.cumple = !!a.birthday && a.birthday.slice(5) === d.slice(5);
    });
    attachRows(fila, r[7].results);
    return J(200, { date: d, today: n.date, appts, fila, blocks: r[5].results });
  }
  if (p === "/api/appt/create" && req.method === "POST") {
    const sf = me.role === "owner" ? await staffOk(db, B.staff) : { id: me.id, name: me.name }, s0 = await svcOf(db, B.service, false), s = await withExtras(db, s0, B.extras, s0.id, true);
    if (!isDate(B.date) || !isTime(B.time)) throw err(400, "Eleg\xED una fecha y una hora v\xE1lidas");
    const dup = B.fresh ? null : await dupAppt(db, { wa: B.whatsapp, name: B.name }, "a.kind='turno' AND a.staff_id=? AND a.date=? AND a.time=?", [sf.id, B.date, B.time], 0, "'pending','done'");
    if (dup) {
      await audit(db, me, "Turno repetido (no se duplic\xF3)", `${String(B.name || "").slice(0, 40)} \xB7 ${fd(B.date)} ${B.time} \xB7 ${sf.name}`).catch(() => {
      });
      return J(200, { ok: true, id: dup.id, dup: true });
    }
    const cid = await client(db, B.name, B.whatsapp, null, { id: B.client_id, fresh: !!B.fresh }), id = uid("a"), pr = B.price !== "" && B.price != null && Number.isFinite(+B.price) && +B.price >= 0 ? Math.round(+B.price) : s.price;
    const pl = await planItems(db, B.products, []);
    try {
      await db.batch([db.prepare("INSERT INTO bp_appts(id,client_id,staff_id,service_id,service_name,price,duration,date,time,kind,extras) VALUES(?,?,?,?,?,?,?,?,?,'turno',?)").bind(id, cid, sf.id, s.id, s.name, pr, s.duration, B.date, B.time, exJson(s)), ...itemStmts(db, id, pl.rows)]);
    } catch (e) {
      await giveBack(db, pl.rows);
      throw e;
    }
    await audit(db, me, "Turno cargado", `${String(B.name || "").slice(0, 40)} \xB7 ${fd(B.date)} ${B.time} \xB7 ${s.name} \xB7 ${sf.name}${B.date < n.date ? " \xB7 \u26A0 fecha pasada" : ""}`).catch(() => {
    });
    lowNotify(ctx, env, db, pl.low);
    if (sf.id !== me.id) ctx.waitUntil(notifyStaff(env, db, sf.id, `Te cargaron un turno: ${String(B.name || "").slice(0, 30)} \xB7 ${fd(B.date)} ${B.time}`));
    return J(200, { ok: true, id });
  }
  if (p === "/api/queue/add" && req.method === "POST") {
    const s0 = await svcOf(db, B.service, false), s = await withExtras(db, s0, B.extras, s0.id, true);
    const dup = B.fresh ? null : await dupAppt(db, { wa: B.whatsapp, name: B.name }, "a.kind='fila' AND a.service_id=? AND a.date=?", [s0.id, n.date], 0) || await dupAppt(db, { wa: B.whatsapp, name: B.name }, "a.kind='fila' AND a.service_id=? AND a.date=?", [s0.id, n.date], 900, "'done'");
    if (dup) return J(200, { ok: true, id: dup.id, dup: true, position: (await queueInfo(db)).position });
    const cid = await client(db, B.name, B.whatsapp, null, { id: B.client_id, fresh: !!B.fresh }), id = uid("a"), pr = B.price !== "" && B.price != null && Number.isFinite(+B.price) && +B.price >= 0 ? Math.round(+B.price) : s.price;
    const pos = (await queueInfo(db)).position, pl = await planItems(db, B.products, []);
    try {
      await db.batch([db.prepare("INSERT INTO bp_appts(id,client_id,staff_id,service_id,service_name,price,duration,date,kind,extras) VALUES(?,?,'',?,?,?,?,?,'fila',?)").bind(id, cid, s.id, s.name, pr, s.duration, n.date, exJson(s)), ...itemStmts(db, id, pl.rows)]);
    } catch (e) {
      await giveBack(db, pl.rows);
      throw e;
    }
    lowNotify(ctx, env, db, pl.low);
    return J(200, { ok: true, id, position: pos });
  }
  if (p === "/api/appt/move" && req.method === "POST") {
    const a = await mine(db, me, B.id);
    if (a.status !== "pending") throw err(409, "Solo se pueden mover o editar turnos pendientes");
    let sid = a.staff_id, date = a.date, time = a.time, sv = { id: a.service_id, name: a.service_name, price: a.price, duration: a.duration };
    let exs = a.extras;
    if (B.service && B.service !== a.service_id || Array.isArray(B.extras)) {
      const s = await svcOf(db, B.service || a.service_id, false), x = await withExtras(db, { id: s.id, name: s.name, price: s.price, duration: s.duration }, Array.isArray(B.extras) ? B.extras : [], s.id, true);
      sv = { id: x.id, name: x.name, price: x.price, duration: x.duration };
      exs = exJson(x);
    }
    if (B.price !== "" && B.price != null && Number.isFinite(+B.price) && +B.price >= 0) sv.price = Math.round(+B.price);
    if (a.kind === "turno") {
      if (B.date) date = B.date;
      if (B.time) time = B.time;
      if (me.role === "owner" && B.staff) sid = (await staffOk(db, B.staff)).id;
      if (!isDate(date) || !isTime(time)) throw err(400, "Eleg\xED una fecha y una hora v\xE1lidas");
    }
    const moved = a.kind === "turno" && (date !== a.date || time !== a.time || sid !== a.staff_id);
    if (moved && a.ext_src === SYNC_SRC) {
      if (sid !== a.staff_id) throw err(409, "Este turno viene de la agenda de Santi: no se puede pasar a otro barbero.");
      await guardSanti(env, a, "move", { date, time, duration: sv.duration });
    }
    let pl = null;
    if (Array.isArray(B.products)) pl = await planItems(db, B.products, (await db.prepare("SELECT * FROM bp_items WHERE appt_id=?").bind(a.id).all()).results);
    await db.prepare("UPDATE bp_appts SET staff_id=?,service_id=?,service_name=?,price=?,duration=?,date=?,time=?,extras=?,reminded=0 WHERE id=?").bind(sid, sv.id, sv.name, sv.price, sv.duration, date, time, exs, a.id).run();
    if (pl) {
      await db.batch([db.prepare("DELETE FROM bp_items WHERE appt_id=?").bind(a.id), ...itemStmts(db, a.id, pl.rows)]);
      lowNotify(ctx, env, db, pl.low);
    }
    if (moved) {
      const c = await db.prepare("SELECT whatsapp FROM bp_clients WHERE id=?").bind(a.client_id).first();
      ctx.waitUntil(notifyClient(env, db, c?.whatsapp, "Tu turno cambi\xF3", `Tu turno pas\xF3 al ${fd(date)} a las ${time}.`));
      if (sid !== a.staff_id) ctx.waitUntil(notifyStaff(env, db, sid, `Te asignaron un turno: ${fd(date)} ${time}`));
    }
    return J(200, { ok: true, moved });
  }
  if (p === "/api/block" && req.method === "POST") {
    const d1 = B.from, d2 = B.to || B.from, t1 = B.t1 || null, t2 = B.t2 || null, all = me.role === "owner" && (!B.staff || B.staff === "all");
    const sid = all ? null : me.role === "owner" ? (await staffOk(db, B.staff)).id : me.id;
    if (!isDate(d1) || !isDate(d2) || d2 < d1 || d1 < n.date) throw err(400, 'Eleg\xED fechas desde hoy (el "hasta" no puede ser anterior al "desde")');
    if ((t1 || t2) && (!isTime(t1) || !isTime(t2) || t1 >= t2)) throw err(400, "Revis\xE1 las horas: la de fin tiene que ser posterior a la de inicio");
    await db.prepare("INSERT INTO bp_blocks(id,staff_id,d1,d2,t1,t2,note) VALUES(?,?,?,?,?,?,?)").bind(uid("b"), sid, d1, d2, t1, t2, String(B.note || "").trim().slice(0, 80)).run();
    const rows = (await db.prepare(`SELECT a.id,a.date,a.time,a.duration,a.staff_id,a.service_id,a.service_name,a.price,a.kind,a.status,c.name cname,c.whatsapp,s.name sname FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id JOIN bp_staff s ON s.id=a.staff_id WHERE a.kind='turno' AND a.status='pending' AND a.date BETWEEN ? AND ? ${sid ? "AND a.staff_id=?" : ""} ORDER BY a.date,a.time`).bind(...sid ? [d1, d2, sid] : [d1, d2]).all()).results;
    return J(200, { ok: true, affected: rows.filter((a) => !t1 || tm(a.time) < tm(t2) && tm(t1) < tm(a.time) + a.duration) });
  }
  if (p === "/api/block/del" && req.method === "POST") {
    const b = await db.prepare("SELECT staff_id FROM bp_blocks WHERE id=?").bind(B.id).first();
    if (!b || me.role !== "owner" && b.staff_id !== me.id) throw err(404, "Bloqueo no encontrado");
    await db.prepare("DELETE FROM bp_blocks WHERE id=?").bind(B.id).run();
    return J(200, { ok: true });
  }
  if (p === "/api/notifs") {
    const cnt = db.prepare("SELECT COUNT(*) n FROM bp_notif WHERE staff_id=? AND seen=0").bind(me.id);
    if (u.searchParams.get("count")) return J(200, { unread: (await cnt.first()).n });
    const [a, b] = await db.batch([db.prepare("SELECT id,kind,body,seen,created_at FROM bp_notif WHERE staff_id=? AND kind!=? ORDER BY rowid DESC LIMIT 50").bind(me.id, "reminder"), cnt]);
    return J(200, { items: a.results, unread: b.results[0].n });
  }
  if (p === "/api/notifs/read" && req.method === "POST") {
    if (B.all) await db.prepare("UPDATE bp_notif SET seen=1 WHERE staff_id=?").bind(me.id).run();
    else await db.prepare("UPDATE bp_notif SET seen=1 WHERE id=? AND staff_id=?").bind(String(B.id || ""), me.id).run();
    return J(200, { ok: true });
  }
  if (p === "/api/fees/paid" && req.method === "POST") {
    const pay = B.pay === "transferencia" ? "transferencia" : "efectivo", tot = (await db.prepare("SELECT COALESCE(SUM(amount),0) t FROM bp_fees WHERE client_id=? AND paid=0").bind(String(B.client || "")).first()).t;
    await db.prepare("UPDATE bp_fees SET paid=1,paid_date=?,pay=? WHERE client_id=? AND paid=0").bind(n.date, pay, String(B.client || "")).run();
    if (tot) await audit(db, me, "Cobro de cancelaci\xF3n", `${money(tot)} \xB7 ${pay}`);
    return J(200, { ok: true });
  }
  if (p === "/api/client/find" && req.method === "POST") {
    const q = String(B.q || "").trim().toLowerCase().replace(/[%_\\]/g, "").slice(0, 40), d = q.replace(/\D/g, "");
    if (q.length < 3) return J(200, { clients: [] });
    const rows = (await db.prepare("SELECT id,name,whatsapp FROM bp_clients WHERE id!='c_mostrador' AND (lower(name) LIKE ?1 OR (length(?2)>2 AND whatsapp LIKE ?3)) ORDER BY last_visit IS NULL,last_visit DESC LIMIT 4").bind("%" + q + "%", d, "%" + d + "%").all()).results;
    return J(200, { clients: rows });
  }
  if (p === "/api/client/note" && req.method === "POST") {
    if (!await db.prepare("SELECT id FROM bp_clients WHERE id=?").bind(B.id).first()) throw err(404, "Cliente no encontrado");
    await db.prepare("UPDATE bp_clients SET notes=? WHERE id=?").bind(String(B.notes || "").trim().slice(0, 300), B.id).run();
    return J(200, { ok: true });
  }
  if (me.role !== "owner") throw err(403, "Solo el due\xF1o puede ver esto");
  if (p === "/api/admin") return J(200, await adminSafe(req, db, st, n));
  if (p === "/api/admin/sync/retry" && req.method === "POST") {
    const r = await db.prepare("SELECT a.status FROM bp_sync_out o LEFT JOIN bp_appts a ON a.id=o.appt_id WHERE o.appt_id=? AND o.estado='error'").bind(String(B.id || "")).first();
    if (!r) throw err(404, "Ese aviso ya no existe");
    if (r.status !== "pending") throw err(409, "Ese turno ya no est\xE1 pendiente, no se puede reenviar. Descart\xE1 el aviso.");
    await db.prepare("UPDATE bp_sync_out SET estado='pendiente',intentos=0,proximo=0,ultimo_error=NULL WHERE appt_id=?").bind(String(B.id)).run();
    return J(200, { ok: true });
  }
  if (p === "/api/admin/sync/discard" && req.method === "POST") {
    await db.prepare("UPDATE bp_sync_out SET estado='descartado' WHERE appt_id=? AND estado='error'").bind(String(B.id || "")).run();
    await audit(db, me, "Descart\xF3 un aviso de env\xEDo a Santi", String(B.id || "").slice(0, 40));
    return J(200, { ok: true });
  }
  if (p === "/api/admin/clients/dups") return J(200, { groups: await dupGroups(db) });
  if (p === "/api/admin/client/merge" && req.method === "POST") {
    const keep = String(B.keep || ""), drop = String(B.drop || "");
    if (!keep || keep === drop) throw err(400, "Eleg\xED dos fichas distintas");
    const k = await db.prepare("SELECT * FROM bp_clients WHERE id=?").bind(keep).first(), d0 = await db.prepare("SELECT * FROM bp_clients WHERE id=?").bind(drop).first();
    if (!k || !d0) throw err(404, "No se encontr\xF3 la ficha (puede que ya la hayan unificado)");
    if (k.whatsapp.slice(-10) !== d0.whatsapp.slice(-10)) throw err(409, "Solo se pueden unificar fichas con el mismo WhatsApp.");
    const clash = (await db.prepare("SELECT a.*,c.name cname FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id WHERE a.client_id=? AND a.kind='turno' AND a.status IN('pending','done') AND a.ext_src IS NULL AND EXISTS (SELECT 1 FROM bp_appts b WHERE b.client_id=? AND b.kind='turno' AND b.status IN('pending','done') AND b.ext_src IS NULL AND b.staff_id=a.staff_id AND b.date=a.date AND b.time=a.time)").bind(d0.id, k.id).all()).results;
    for (const a of clash) await delApptRow(db, me, a);
    const d = await db.prepare("SELECT * FROM bp_clients WHERE id=?").bind(d0.id).first();
    await db.batch([
      db.prepare("UPDATE bp_appts SET client_id=? WHERE client_id=?").bind(k.id, d.id),
      db.prepare("UPDATE bp_fees SET client_id=? WHERE client_id=?").bind(k.id, d.id),
      db.prepare("UPDATE bp_clients SET visits=visits+?,no_shows=no_shows+?,total_spent=total_spent+?,last_visit=CASE WHEN ? IS NOT NULL AND (last_visit IS NULL OR ?>last_visit) THEN ? ELSE last_visit END,birthday=COALESCE(birthday,?),notes=COALESCE(notes,?) WHERE id=?").bind(d.visits || 0, d.no_shows || 0, d.total_spent || 0, d.last_visit, d.last_visit, d.last_visit, d.birthday, d.notes, k.id),
      db.prepare("DELETE FROM bp_clients WHERE id=?").bind(d.id)
    ]);
    await audit(db, me, "Unific\xF3 clientes", `${d.name} (${d.whatsapp}) \u2192 ${k.name} (${k.whatsapp})`);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/restore" && req.method === "POST") {
    const d = B.data, mode = B.mode === "replace" ? "replace" : "merge";
    if (!d || d.app !== "barberflowbr" || !d.tablas || typeof d.tablas !== "object") throw err(400, "Ese archivo no es una copia de esta app");
    const SKIP = /* @__PURE__ */ new Set(["bp_staff", "bp_sync_out", "bp_tomb", "bp_audit", "bp_sessions", "bp_limits", "bp_subs"]);
    const real = (await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND substr(name,1,3)='bp_'").all()).results.map((x) => x.name);
    const trg = (await db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND tbl_name='bp_appts'").all()).results;
    const stm = [], per = {};
    let rows = 0;
    for (const t of Object.keys(d.tablas)) {
      const list = d.tablas[t];
      if (SKIP.has(t) || !real.includes(t) || !Array.isArray(list) || t === "bp_images" && !d.completa) continue;
      const cols = (await db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all()).results.map((x) => x.name);
      if (mode === "replace") stm.push(db.prepare(t === "bp_settings" ? "DELETE FROM bp_settings WHERE substr(k,1,4)<>'sec_' AND k<>'last_backup'" : `DELETE FROM ${t}`));
      for (const r of list) {
        if (!r || typeof r !== "object") continue;
        if (t === "bp_settings" && (/^sec_/.test(r.k) || r.k === "last_backup")) continue;
        const ks = Object.keys(r).filter((k) => cols.includes(k));
        if (!ks.length) continue;
        stm.push(db.prepare(`INSERT OR ${mode === "replace" ? "REPLACE" : "IGNORE"} INTO ${t}(${ks.join(",")}) VALUES(${ks.map(() => "?").join(",")})`).bind(...ks.map((k) => r[k] !== null && typeof r[k] === "object" ? JSON.stringify(r[k]) : r[k])));
        rows++;
        per[t] = (per[t] || 0) + 1;
      }
    }
    if (!rows) throw err(400, "La copia no tiene datos para restaurar");
    if (stm.length > 6e3) throw err(413, 'La copia es demasiado grande para cargarla de una vez. Prob\xE1 con "Recuperar lo que falta".');
    await db.batch([...trg.map((x) => db.prepare(`DROP TRIGGER IF EXISTS ${x.name}`)), ...stm, ...trg.map((x) => db.prepare(x.sql))]);
    await audit(db, me, "Restaur\xF3 una copia de seguridad", `${mode === "replace" ? "Reemplazo total" : "Recuper\xF3 lo que faltaba"} \xB7 ${rows} filas \xB7 copia del ${String(d.fecha || "").slice(0, 10)}`);
    return J(200, { ok: true, rows, per });
  }
  if (p === "/api/admin/backup") {
    const full = u.searchParams.get("full") === "1", skip = ["bp_sessions", "bp_limits", "bp_subs", ...full ? [] : ["bp_images"]];
    const tables = (await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND substr(name,1,3)='bp_' ORDER BY name").all()).results.map((x) => x.name).filter((t) => !skip.includes(t)), out = { app: "barberflowbr", fecha: (/* @__PURE__ */ new Date()).toISOString(), completa: full, tablas: {} };
    for (const t of tables) {
      let rows = (await db.prepare(`SELECT * FROM ${t}`).all()).results;
      if (t === "bp_staff") rows = rows.map((r) => ({ ...r, pin_hash: "(reiniciar)" }));
      if (t === "bp_settings") rows = rows.filter((r) => !/^sec_/.test(r.k));
      out.tablas[t] = rows;
    }
    await db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) VALUES('last_backup',?)").bind(out.fecha).run();
    await audit(db, me, "Descarg\xF3 una copia de seguridad", `${tables.length} tablas`);
    return new Response(JSON.stringify(out), { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="copia-barberia-${n.date}.json"`, "cache-control": "no-store" } });
  }
  if (p === "/api/admin/client/appts") {
    const cid = String(u.searchParams.get("id") || "");
    if (!await db.prepare("SELECT id FROM bp_clients WHERE id=?").bind(cid).first()) throw err(404, "Cliente no encontrado");
    const rows = (await db.prepare("SELECT a.id,a.kind,a.date,a.time,a.service_name,a.status,a.amount,a.price,a.prod_total,a.ext_src,a.staff_id,s.name sname FROM bp_appts a LEFT JOIN bp_staff s ON s.id=a.staff_id WHERE a.client_id=? AND a.kind IN('turno','fila') ORDER BY a.date DESC,a.time DESC,a.created_at DESC LIMIT 200").bind(cid).all()).results;
    return J(200, { items: rows.map((r) => ({ id: r.id, kind: r.kind, date: r.date, time: r.time, service: r.service_name, status: r.status, staff: r.sname || "", amount: r.status === "done" ? (r.amount || 0) + (r.prod_total || 0) : r.price || 0, linked: r.ext_src === SYNC_SRC, locked: r.ext_src === SYNC_SRC && !["pending", "cancelled"].includes(r.status) })) });
  }
  if (p === "/api/admin/client/dedupe" && req.method === "POST") {
    const rows = (await db.prepare("SELECT a.*,c.name cname FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id WHERE a.client_id=? AND a.kind='turno' AND a.status IN('pending','done') AND a.ext_src IS NULL ORDER BY (a.status='done') DESC,a.created_at ASC,a.id ASC").bind(String(B.id || "")).all()).results, seen = /* @__PURE__ */ new Set();
    let removed = 0;
    for (const a of rows) {
      const k = a.staff_id + "|" + a.date + "|" + a.time;
      if (!seen.has(k)) {
        seen.add(k);
        continue;
      }
      if (await db.prepare("SELECT id FROM bp_fees WHERE appt_id=?").bind(a.id).first()) continue;
      await delApptRow(db, me, a);
      removed++;
    }
    return J(200, { ok: true, removed });
  }
  if (p === "/api/appt/del" && req.method === "POST") {
    const a = await db.prepare("SELECT a.*,c.name cname FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id WHERE a.id=? AND a.kind IN('turno','fila')").bind(String(B.id || "")).first();
    if (!a) throw err(404, "Ese turno no existe (puede que ya lo hayan borrado)");
    const linked = a.ext_src === SYNC_SRC;
    if (linked && !["pending", "cancelled"].includes(a.status)) throw err(409, "Este turno ya figura como " + (a.status === "done" ? "hecho" : "cerrado") + " en el sistema de Santi y no se puede deshacer desde ac\xE1. Borralo tambi\xE9n en su sistema si hace falta.");
    if (await db.prepare("SELECT id FROM bp_fees WHERE appt_id=?").bind(a.id).first()) throw err(409, "Tiene una cancelaci\xF3n con cobro asociado, no se puede borrar.");
    if (linked) {
      await db.prepare("INSERT OR REPLACE INTO bp_tomb(ext_id,t) VALUES(?,?)").bind(a.ext_id, Date.now()).run();
      if (a.status === "pending") {
        try {
          await guardSanti(env, a, "remove");
        } catch (e) {
          await db.prepare("DELETE FROM bp_tomb WHERE ext_id=?").bind(a.ext_id).run();
          throw e;
        }
      }
    }
    await delApptRow(db, me, a);
    return J(200, { ok: true, santi: linked });
  }
  if (p === "/api/admin/expense" && req.method === "POST") {
    const c = String(B.concept || "").trim().slice(0, 80), a = Math.round(+B.amount), d = B.date ? String(B.date) : n.date, pay = B.cash ? "efectivo" : null;
    const cat = ["Alquiler", "Insumos", "Servicios", "Publicidad", "Sueldos", "Otros"].includes(B.category) ? B.category : "Otros";
    if (!c || !(a > 0)) throw err(400, "Complet\xE1 concepto y monto");
    if (!isDate(d) || d > n.date || d < addD(n.date, -400)) throw err(400, "Eleg\xED una fecha v\xE1lida (hoy o anterior)");
    if (B.id) {
      const old = await db.prepare("SELECT * FROM bp_expenses WHERE id=?").bind(B.id).first();
      if (!old) throw err(404, "Gasto no encontrado");
      await db.prepare("UPDATE bp_expenses SET date=?,concept=?,amount=?,category=?,pay=? WHERE id=?").bind(d, c, a, cat, pay, B.id).run();
      await audit(db, me, "Gasto editado", `${old.concept} ${money(old.amount)} (${old.date}) \u2192 ${c} ${money(a)} (${d})`);
      return J(200, { ok: true });
    }
    const r = await db.prepare("INSERT INTO bp_expenses(id,date,concept,amount,category,pay) SELECT ?,?,?,?,?,? WHERE ?=1 OR NOT EXISTS (SELECT 1 FROM bp_expenses WHERE date=? AND LOWER(concept)=LOWER(?) AND amount=?)").bind(uid("e"), d, c, a, cat, pay, B.force ? 1 : 0, d, c, a).run();
    if (!r.meta.changes) throw Object.assign(err(409, "Ya hay un gasto igual cargado ese d\xEDa."), { soft: true });
    await audit(db, me, "Gasto cargado", `${c} ${money(a)} (${cat}, ${d})`);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/expense/del" && req.method === "POST") {
    const old = await db.prepare("SELECT * FROM bp_expenses WHERE id=?").bind(String(B.id || "")).first();
    if (!old) throw err(404, "Gasto no encontrado");
    await db.prepare("DELETE FROM bp_expenses WHERE id=?").bind(old.id).run();
    await audit(db, me, "Gasto borrado", `${old.concept} ${money(old.amount)} (${old.date})`);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/recurring" && req.method === "POST") {
    const c = String(B.concept || "").trim().slice(0, 80), a = Math.round(+B.amount), day = Math.round(+B.day), pay = B.cash ? "efectivo" : null, act = B.active === false ? 0 : 1;
    const cat = ["Alquiler", "Insumos", "Servicios", "Publicidad", "Sueldos", "Otros"].includes(B.category) ? B.category : "Otros";
    if (!c || !(a > 0)) throw err(400, "Complet\xE1 concepto y monto");
    if (!(day >= 1 && day <= 28)) throw err(400, "El d\xEDa va de 1 a 28");
    if (B.id) {
      if (!await db.prepare("SELECT id FROM bp_recurring WHERE id=?").bind(B.id).first()) throw err(404, "Gasto fijo no encontrado");
      await db.prepare("UPDATE bp_recurring SET concept=?,category=?,amount=?,day=?,pay=?,active=? WHERE id=?").bind(c, cat, a, day, pay, act, B.id).run();
      await audit(db, me, "Gasto fijo editado", `${c} ${money(a)} \xB7 d\xEDa ${day}${act ? "" : " (pausado)"}`);
    } else {
      const ym = n.date.slice(0, 7), last = day >= +n.date.slice(8) ? ymAdd(ym, -1) : ym;
      await db.prepare("INSERT INTO bp_recurring(id,concept,category,amount,day,pay,active,last_month) VALUES(?,?,?,?,?,?,?,?)").bind(uid("rc"), c, cat, a, day, pay, act, last).run();
      await audit(db, me, "Gasto fijo creado", `${c} ${money(a)} \xB7 d\xEDa ${day}`);
      await runRecurring(db, n);
    }
    return J(200, { ok: true });
  }
  if (p === "/api/admin/recurring/del" && req.method === "POST") {
    const old = await db.prepare("SELECT * FROM bp_recurring WHERE id=?").bind(String(B.id || "")).first();
    if (!old) throw err(404, "Gasto fijo no encontrado");
    await db.prepare("DELETE FROM bp_recurring WHERE id=?").bind(old.id).run();
    await audit(db, me, "Gasto fijo borrado", `${old.concept} ${money(old.amount)}`);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/cash/day" && req.method === "POST") return J(200, await cashDay(db, cashDate(B, n)));
  if (p === "/api/admin/cash" && req.method === "POST") {
    const counted = Math.round(+B.counted);
    if (!(counted >= 0) || B.counted === "" || B.counted == null) throw err(400, "Ingres\xE1 cu\xE1nto hay en la caja");
    const day = cashDate(B, n), exp = (await cashDay(db, day)).expected;
    await db.prepare("INSERT OR REPLACE INTO bp_cash(date,expected,counted,diff,staff_id,staff_name) VALUES(?,?,?,?,?,?)").bind(day, exp, counted, counted - exp, me.id, me.name).run();
    await audit(db, me, "Cierre de caja", `${day !== n.date ? fd(day) + " \xB7 " : ""}Esperado ${money(exp)} \xB7 contado ${money(counted)} \xB7 diferencia ${money(counted - exp)}`);
    return J(200, { ok: true, expected: exp, diff: counted - exp, date: day });
  }
  if (p === "/api/admin/history") {
    const cur = n.date.slice(0, 7), first = ymAdd(cur, -11) + "-01", pct = +st.commission;
    const sta = (await db.prepare("SELECT id,name,role,comm FROM bp_staff").all()).results, by = Object.fromEntries(sta.map((x) => [x.id, x]));
    const M = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ymAdd(cur, -i)).map((m) => [m, { m, income: 0, commissions: 0, expenses: 0, n: 0, staff: [] }]));
    for (const r of (await db.prepare("SELECT substr(date,1,7) m,staff_id,COALESCE(SUM(amount),0) sv,COALESCE(SUM(prod_total),0) p,COALESCE(SUM(prod_comm),0) pc,COUNT(CASE WHEN kind!='venta' THEN 1 END) n FROM bp_appts WHERE status='done' AND date>=? GROUP BY 1,2").bind(first).all()).results) {
      const x = M[r.m], s2 = by[r.staff_id];
      if (!x) continue;
      const cm = s2 && s2.role === "owner" ? 0 : Math.round(r.sv * ((s2 && s2.comm) ?? pct) / 100) + r.pc;
      x.income += r.sv + r.p;
      x.n += r.n;
      x.commissions += cm;
      x.staff.push({ id: r.staff_id, name: s2 ? s2.name : "Mostrador", role: s2 ? s2.role : "", n: r.n, t: r.sv + r.p, s: r.sv, p: r.p, c: cm });
    }
    for (const r of (await db.prepare("SELECT substr(paid_date,1,7) m,SUM(amount) t FROM bp_fees WHERE paid=1 AND paid_date>=? GROUP BY 1").bind(first).all()).results) if (M[r.m]) M[r.m].income += r.t;
    for (const r of (await db.prepare("SELECT substr(date,1,7) m,SUM(amount) t FROM bp_expenses WHERE date>=? GROUP BY 1").bind(first).all()).results) if (M[r.m]) M[r.m].expenses += r.t;
    return J(200, { months: Object.values(M).map((x) => ({ ...x, staff: x.staff.sort((p2, q) => q.t - p2.t), net: x.income - x.commissions - x.expenses })) });
  }
  if (p === "/api/admin/audit") return J(200, { items: (await db.prepare("SELECT at,staff_name,action,detail FROM bp_audit ORDER BY at DESC,rowid DESC LIMIT 100").all()).results });
  if (p === "/api/admin/export") {
    const a = u.searchParams.get("from"), b = u.searchParams.get("to");
    if (!isDate(a) || !isDate(b) || b < a || addD(a, 400) < b) throw err(400, "Rango de fechas inv\xE1lido");
    const q = /* @__PURE__ */ __name((v) => '"' + String(v ?? "").replace(/"/g, '""') + '"', "q"), L = [["Fecha", "Tipo", "Concepto", "Categor\xEDa", "Barbero", "Medio de pago", "Importe"].join(";")];
    const items = {};
    for (const r of (await db.prepare("SELECT i.appt_id,i.name,i.qty FROM bp_items i JOIN bp_appts a ON a.id=i.appt_id WHERE a.status='done' AND a.date BETWEEN ? AND ?").bind(a, b).all()).results) (items[r.appt_id] ||= []).push(r.qty + " x " + r.name);
    for (const r of (await db.prepare("SELECT a.id,a.date,a.service_name,a.kind,a.pay,a.amount,a.prod_total,s.name staff FROM bp_appts a JOIN bp_staff s ON s.id=a.staff_id WHERE a.status='done' AND a.date BETWEEN ? AND ? ORDER BY a.date,a.rowid").bind(a, b).all()).results) {
      if (r.amount > 0) L.push([r.date, "Ingreso", q(r.service_name), "Servicio", q(r.staff), r.pay || "", r.amount].join(";"));
      if (r.prod_total > 0) L.push([r.date, "Ingreso", q((items[r.id] || []).join(", ")), "Productos", q(r.staff), r.pay || "", r.prod_total].join(";"));
    }
    for (const r of (await db.prepare("SELECT f.paid_date d,f.amount,COALESCE(f.pay,'efectivo') pay,c.name FROM bp_fees f JOIN bp_clients c ON c.id=f.client_id WHERE f.paid=1 AND f.paid_date BETWEEN ? AND ? ORDER BY f.paid_date").bind(a, b).all()).results) L.push([r.d, "Ingreso", q("Cancelaci\xF3n de " + r.name), "Cancelaciones", "", r.pay, r.amount].join(";"));
    for (const r of (await db.prepare("SELECT date,concept,category,amount,pay FROM bp_expenses WHERE date BETWEEN ? AND ? ORDER BY date,rowid").bind(a, b).all()).results) L.push([r.date, "Gasto", q(r.concept), q(r.category || "Otros"), "", r.pay === "efectivo" ? "efectivo" : "", -r.amount].join(";"));
    return new Response("\uFEFF" + L.join("\r\n"), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="movimientos-${a}-${b}.csv"`, "cache-control": "no-store" } });
  }
  if (p === "/api/admin/payout" && req.method === "POST") {
    const a = Math.round(+B.amount), s = await staffOk(db, B.staff);
    if (!(a > 0)) throw err(400, "Ingres\xE1 un monto");
    await db.prepare("INSERT INTO bp_payouts(id,staff_id,date,amount) VALUES(?,?,?,?)").bind(uid("p"), s.id, n.date, a).run();
    await audit(db, me, "Pago a barbero", `${s.name} \xB7 ${money(a)}`);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/promo" && req.method === "POST") {
    const t = String(B.title || "").trim().slice(0, 60), k = B.kind === "2x1" ? "2x1" : "pct", c = k === "2x1" ? 0 : Math.round(+B.pct), d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, sv = (Array.isArray(B.services) ? B.services.filter((x) => /^\w+$/.test(x)) : []).join(","), msg = String(B.message || "").trim().slice(0, 140);
    if (!t || k === "pct" && !(c >= 1 && c <= 100) || !d.test(B.start) || !d.test(B.end) || B.end <= B.start) throw err(400, "Revis\xE1 el nombre, el porcentaje (1 a 100) y las fechas (el fin debe ser posterior al inicio)");
    if (!sv) throw err(400, "Eleg\xED al menos un servicio");
    if (B.id) await db.prepare("UPDATE bp_promos SET title=?,pct=?,service_id=?,start=?,end=?,kind=?,message=? WHERE id=?").bind(t, c, sv, B.start, B.end, k, msg, B.id).run();
    else await db.prepare("INSERT INTO bp_promos(id,title,pct,service_id,start,end,kind,message) VALUES(?,?,?,?,?,?,?,?)").bind(uid("pm"), t, c, sv, B.start, B.end, k, msg).run();
    return J(200, { ok: true });
  }
  if (p === "/api/admin/promo/toggle" && req.method === "POST") {
    await db.prepare("UPDATE bp_promos SET active=1-active WHERE id=?").bind(B.id).run();
    return J(200, { ok: true });
  }
  if (p === "/api/admin/image" && req.method === "POST") {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(B.data || ""));
    if (!m) throw err(400, "La foto tiene que ser JPG, PNG o WebP");
    if (m[2].length > 7e5) throw err(400, "La foto pesa demasiado (m\xE1ximo 500 KB)");
    const id = uid("im");
    await db.prepare("INSERT INTO bp_images(id,mime,data) VALUES(?,?,?)").bind(id, m[1], m[2]).run();
    return J(200, { id });
  }
  if (p === "/api/admin/product" && req.method === "POST") {
    const nm = String(B.name || "").trim().slice(0, 80), pr = Math.round(+B.price), low = Math.round(+B.low || 0), cp = Math.round(+B.comm_pct || 0), cost = Math.round(+B.cost || 0), desc = String(B.description || "").trim().slice(0, 200), track = B.track === false ? 0 : 1, active = B.active === false ? 0 : 1;
    if (!nm || !(pr >= 0)) throw err(400, "Complet\xE1 el nombre y el precio");
    if (!(low >= 0 && low <= 999)) throw err(400, "El aviso de pocas unidades va de 0 a 999");
    if (!(cp >= 0 && cp <= 100)) throw err(400, "La comisi\xF3n va de 0 a 100");
    if (!(cost >= 0)) throw err(400, "El costo no puede ser negativo");
    const cur = B.id ? await db.prepare("SELECT photo,price,cost FROM bp_products WHERE id=?").bind(B.id).first() : null;
    if (B.id && !cur) throw err(404, "Producto no encontrado");
    let photo = cur ? cur.photo : null;
    if (B.photo !== void 0) {
      photo = B.photo || null;
      if (photo && !await db.prepare("SELECT id FROM bp_images WHERE id=?").bind(photo).first()) throw err(400, "Foto inv\xE1lida");
    }
    let id = B.id;
    if (id) await db.prepare("UPDATE bp_products SET name=?,description=?,price=?,track=?,low=?,comm_pct=?,photo=?,active=?,cost=? WHERE id=?").bind(nm, desc, pr, track, low, cp, photo, active, cost, id).run();
    if (id && cur && (cur.price !== pr || cur.cost !== cost)) await audit(db, me, "Producto modificado", `${nm}: precio ${money(cur.price)} \u2192 ${money(pr)}, costo ${money(cur.cost)} \u2192 ${money(cost)}`);
    else {
      id = uid("pr");
      await db.prepare("INSERT INTO bp_products(id,name,description,price,stock,track,low,comm_pct,photo,active,cost) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(id, nm, desc, pr, Math.max(0, Math.round(+B.stock || 0)), track, low, cp, photo, active, cost).run();
    }
    if (cur && cur.photo && cur.photo !== photo) await db.prepare("DELETE FROM bp_images WHERE id=?").bind(cur.photo).run();
    return J(200, { ok: true, id });
  }
  if (p === "/api/admin/product/stock" && req.method === "POST") {
    const q = Math.round(+B.qty);
    if (!(q >= 0 && q <= 1e5) || !["add", "sub", "set"].includes(B.op)) throw err(400, "Ingres\xE1 una cantidad v\xE1lida");
    if (!await db.prepare("SELECT id FROM bp_products WHERE id=?").bind(B.id).first()) throw err(404, "Producto no encontrado");
    await db.prepare(B.op === "add" ? "UPDATE bp_products SET stock=stock+? WHERE id=?" : B.op === "sub" ? "UPDATE bp_products SET stock=MAX(stock-?,0) WHERE id=?" : "UPDATE bp_products SET stock=? WHERE id=?").bind(q, B.id).run();
    return J(200, { ok: true, stock: (await db.prepare("SELECT stock FROM bp_products WHERE id=?").bind(B.id).first()).stock });
  }
  if (p === "/api/admin/product/del" && req.method === "POST") {
    const cur = await db.prepare("SELECT photo FROM bp_products WHERE id=?").bind(B.id).first();
    if (!cur) throw err(404, "Producto no encontrado");
    await db.prepare("DELETE FROM bp_products WHERE id=?").bind(B.id).run();
    if (cur.photo) await db.prepare("DELETE FROM bp_images WHERE id=?").bind(cur.photo).run();
    return J(200, { ok: true });
  }
  if (p === "/api/admin/service" && req.method === "POST") {
    const nm = String(B.name || "").trim().slice(0, 80), pr = Math.round(+B.price), du = Math.round(+B.duration);
    if (!nm || !(pr >= 0) || !(du >= 5 && du <= 480)) throw err(400, "Complet\xE1 nombre, precio y duraci\xF3n (5 a 480 min)");
    const desc = String(B.description || "").trim().slice(0, 200), online = B.online === false ? 0 : 1, addon = B.addon ? 1 : 0;
    const cur = B.id ? await db.prepare("SELECT photo FROM bp_services WHERE id=?").bind(B.id).first() : null;
    if (B.id && !cur) throw err(404, "Servicio no encontrado");
    if (addon && (await db.prepare("SELECT COUNT(*) n FROM bp_services WHERE addon=0 AND id!=?").bind(B.id || "").first()).n < 1) throw err(400, "Tiene que quedar al menos un servicio principal");
    let at = "";
    if (addon && Array.isArray(B.addon_to)) {
      const mains = (await db.prepare("SELECT id FROM bp_services WHERE addon=0").all()).results.map((r) => r.id);
      at = B.addon_to.filter((x) => mains.includes(x)).join(",");
    }
    let photo = cur ? cur.photo : null;
    if (B.photo !== void 0) {
      photo = B.photo || null;
      if (photo && !await db.prepare("SELECT id FROM bp_images WHERE id=?").bind(photo).first()) throw err(400, "Foto inv\xE1lida");
    }
    if (B.id) await db.prepare("UPDATE bp_services SET name=?,price=?,duration=?,description=?,photo=?,online=?,addon=?,addon_to=? WHERE id=?").bind(nm, pr, du, desc, photo, online, addon, at, B.id).run();
    else await db.prepare("INSERT INTO bp_services(id,name,price,duration,description,photo,online,addon,addon_to) VALUES(?,?,?,?,?,?,?,?,?)").bind(uid("s"), nm, pr, du, desc, photo, online, addon, at).run();
    if (cur && cur.photo && cur.photo !== photo) await db.prepare("DELETE FROM bp_images WHERE id=?").bind(cur.photo).run();
    return J(200, { ok: true });
  }
  if (p === "/api/admin/service/del" && req.method === "POST") {
    if ((await db.prepare("SELECT COUNT(*) n FROM bp_services WHERE addon=0 AND id!=?").bind(B.id || "").first()).n < 1) throw err(400, "Tiene que quedar al menos un servicio principal");
    const cur = await db.prepare("SELECT photo FROM bp_services WHERE id=?").bind(B.id).first();
    await db.prepare("DELETE FROM bp_services WHERE id=?").bind(B.id).run();
    if (cur && cur.photo) await db.prepare("DELETE FROM bp_images WHERE id=?").bind(cur.photo).run();
    return J(200, { ok: true });
  }
  if (p === "/api/admin/promo/del" && req.method === "POST") {
    await db.prepare("DELETE FROM bp_promos WHERE id=?").bind(B.id).run();
    return J(200, { ok: true });
  }
  if (p === "/api/admin/settings" && req.method === "POST") {
    const c = Math.round(+B.commission), nm = String(B.name || "").trim().slice(0, 60);
    if (!(c >= 0 && c <= 100) || !nm) throw err(400, "Revis\xE1 el nombre y el porcentaje (0 a 100)");
    const put = /* @__PURE__ */ __name((k, v) => db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) VALUES(?,?)").bind(k, v), "put");
    if (c !== +st.commission) await audit(db, me, "Comisi\xF3n general cambiada", `${st.commission}% \u2192 ${c}%`);
    await db.batch([put("commission", String(c)), put("name", nm), put("address", String(B.address || "").trim().slice(0, 120)), put("phone", String(B.phone || "").trim().slice(0, 30)), put("instagram", String(B.instagram || "").trim().replace(/^@/, "").slice(0, 40))]);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/schedule" && req.method === "POST") {
    const sch = {}, T = /^([01]\d|2[0-3]):[0-5]\d$/;
    for (let d = 0; d < 7; d++) {
      const r = B.schedule && B.schedule[d] || [];
      if (!Array.isArray(r) || r.length > 3) throw err(400, "Horarios inv\xE1lidos");
      let last = "";
      for (const x of r) {
        const [a, b] = Array.isArray(x) ? x : [];
        if (!T.test(a) || !T.test(b) || a >= b || a < last) throw err(400, `Revis\xE1 el ${DN[d]}: cada franja debe terminar despu\xE9s de empezar y no pisarse con la otra`);
        last = b;
      }
      if (r.length) sch[d] = r.map(([a, b]) => [a, b]);
    }
    const bd = Math.round(+B.book_days), stp = B.step == null ? 15 : Math.round(+B.step);
    if (!(bd >= 1 && bd <= 30)) throw err(400, "Los d\xEDas para reservar van de 1 a 30");
    if (![5, 10, 15, 20, 30, 60].includes(stp)) throw err(400, "Los turnos pueden ofrecerse cada 5, 10, 15, 20, 30 o 60 minutos");
    const put = /* @__PURE__ */ __name((k, v) => db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) VALUES(?,?)").bind(k, v), "put");
    await db.batch([put("schedule", JSON.stringify(sch)), put("book_days", String(bd)), put("slot_step", String(stp))]);
    const fut = (await db.prepare("SELECT date,time,duration FROM bp_appts WHERE kind='turno' AND status='pending' AND date>=?").bind(n.date).all()).results;
    const outside = fut.filter((a) => !(sch[(/* @__PURE__ */ new Date(a.date + "T12:00:00Z")).getUTCDay()] || []).some(([x, y]) => tm(a.time) >= tm(x) && tm(a.time) < tm(y))).length;
    return J(200, { ok: true, outside });
  }
  if (p === "/api/admin/security" && req.method === "POST") {
    const q = String(B.question || "").trim().slice(0, 100), a = norm(B.answer), keep = !a && !!st.sec_a, mx = Math.round(+B.pin_max), lk = Math.round(+B.pin_lock);
    if (q.length < 5 || !keep && a.length < 2) throw err(400, "Escrib\xED la pregunta y su respuesta");
    if (!(mx >= 3 && mx <= 10) || !(lk >= 5 && lk <= 120)) throw err(400, "Intentos: de 3 a 10. Bloqueo: de 5 a 120 minutos");
    const put = /* @__PURE__ */ __name((k, v) => db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) VALUES(?,?)").bind(k, v), "put");
    await db.batch([put("sec_q", q), put("pin_max", String(mx)), put("pin_lock", String(lk)), ...keep ? [] : [put("sec_a", await hash("ans|" + a))]]);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/logo" && req.method === "POST") {
    const img = B.image || null;
    if (img && !await db.prepare("SELECT id FROM bp_images WHERE id=?").bind(img).first()) throw err(400, "Imagen inv\xE1lida");
    const old = st.logo;
    await db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) VALUES(?,?)").bind("logo", img || "").run();
    if (old && old !== img) await db.prepare("DELETE FROM bp_images WHERE id=?").bind(old).run();
    return J(200, { ok: true });
  }
  if (p === "/api/admin/late" && req.method === "POST") {
    const hrs = Math.round(+B.hours), pct = Math.round(+B.pct);
    if (!["off", "warn", "fee"].includes(B.mode)) throw err(400, "Eleg\xED una opci\xF3n");
    if (!(hrs >= 1 && hrs <= 48)) throw err(400, "Las horas van de 1 a 48");
    if (!(pct >= 1 && pct <= 100)) throw err(400, "El porcentaje va de 1 a 100");
    const put = /* @__PURE__ */ __name((k, v) => db.prepare("INSERT OR REPLACE INTO bp_settings(k,v) VALUES(?,?)").bind(k, v), "put");
    await db.batch([put("late_mode", B.mode), put("late_hours", String(hrs)), put("late_pct", String(pct))]);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/staff" && req.method === "POST") {
    const nm = String(B.name || "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (nm.length < 2) throw err(400, "Escrib\xED el nombre");
    const cm = B.comm === "" || B.comm == null ? null : Math.round(+B.comm);
    if (cm !== null && !(cm >= 0 && cm <= 100)) throw err(400, "La comisi\xF3n va de 0 a 100");
    if (await db.prepare("SELECT id FROM bp_staff WHERE active=1 AND LOWER(name)=LOWER(?) AND id!=?").bind(nm, B.id || "").first()) throw err(409, "Ya hay alguien con ese nombre");
    if (B.id) {
      if (!await db.prepare("SELECT id FROM bp_staff WHERE id=?").bind(B.id).first()) throw err(404, "Persona no encontrada");
      await db.prepare("UPDATE bp_staff SET name=?,comm=? WHERE id=?").bind(nm, cm, B.id).run();
      return J(200, { ok: true, id: B.id });
    }
    const np = String(B.pin || "");
    pinRule(np);
    if ((await db.prepare("SELECT COUNT(*) n FROM bp_staff WHERE active=1").first()).n >= 20) throw err(400, "Llegaste al m\xE1ximo de 20 personas");
    const id = uid("t");
    await db.prepare("INSERT INTO bp_staff(id,name,role,pin_hash,comm) VALUES(?,?,'barber',?,?)").bind(id, nm, await hash(np), cm).run();
    return J(200, { ok: true, id });
  }
  if (p === "/api/admin/staff/active" && req.method === "POST") {
    const s = await db.prepare("SELECT id,name,role FROM bp_staff WHERE id=?").bind(B.id).first();
    if (!s) throw err(404, "Persona no encontrada");
    if (s.role === "owner") throw err(400, "No se puede dar de baja al due\xF1o");
    if (B.active) {
      if (await db.prepare("SELECT id FROM bp_staff WHERE active=1 AND LOWER(name)=LOWER(?)").bind(s.name).first()) throw err(409, "Ya hay alguien activo con ese nombre");
      await db.prepare("UPDATE bp_staff SET active=1 WHERE id=?").bind(s.id).run();
      return J(200, { ok: true });
    }
    const pend = (await db.prepare("SELECT COUNT(*) n FROM bp_appts WHERE staff_id=? AND status='pending' AND date>=?").bind(s.id, n.date).first()).n;
    if (pend) throw err(409, `${s.name} tiene ${pend} turno${pend === 1 ? "" : "s"} pendiente${pend === 1 ? "" : "s"}. Movelos o cancelalos antes de darlo de baja.`);
    await db.batch([db.prepare("UPDATE bp_staff SET active=0 WHERE id=?").bind(s.id), db.prepare("DELETE FROM bp_sessions WHERE staff_id=?").bind(s.id), db.prepare("DELETE FROM bp_subs WHERE role='staff' AND ref=?").bind(s.id)]);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/staff-pin" && req.method === "POST") {
    const s = await staffOk(db, B.staff), np = String(B.pin || "");
    pinRule(np);
    await db.batch([db.prepare("UPDATE bp_staff SET pin_hash=? WHERE id=?").bind(await hash(np), s.id), db.prepare("DELETE FROM bp_sessions WHERE staff_id=?").bind(s.id)]);
    await lockClear(db, "login|" + s.id);
    await audit(db, me, "PIN restablecido", s.name);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/client" && req.method === "POST") {
    const c = await db.prepare("SELECT id FROM bp_clients WHERE id=?").bind(B.id).first();
    if (!c) throw err(404, "Cliente no encontrado");
    const nm = String(B.name || "").trim().slice(0, 80), wa = String(B.whatsapp || "").replace(/\D/g, ""), bd = B.birthday || null;
    if (!nm) throw err(400, "Ingres\xE1 el nombre");
    if (wa.length < 8) throw err(400, "Ingres\xE1 un WhatsApp v\xE1lido");
    if (bd && !isDate(bd)) throw err(400, "El cumplea\xF1os no es una fecha v\xE1lida");
    await db.prepare("UPDATE bp_clients SET name=?,whatsapp=?,birthday=?,notes=? WHERE id=?").bind(nm, wa, bd, String(B.notes || "").trim().slice(0, 300), c.id).run();
    return J(200, { ok: true });
  }
  if (p === "/api/admin/client/del" && req.method === "POST") {
    const c = await db.prepare("SELECT id,name FROM bp_clients WHERE id=? AND id!='c_mostrador'").bind(String(B.id || "")).first();
    if (!c) throw err(404, "Cliente no encontrado");
    if ((await db.prepare("SELECT COUNT(*) n FROM bp_appts WHERE client_id=? AND status='pending'").bind(c.id).first()).n) throw err(409, "Tiene un turno o est\xE1 en la fila. Cancelalo primero.");
    const debt = (await db.prepare("SELECT COALESCE(SUM(amount),0) n FROM bp_fees WHERE client_id=? AND paid=0").bind(c.id).first()).n;
    if (debt) throw err(409, `Debe ${money(debt)}. Registr\xE1 el cobro antes de borrarlo.`);
    await db.batch([db.prepare("UPDATE bp_appts SET client_id='c_mostrador' WHERE client_id=?").bind(c.id), db.prepare("UPDATE bp_fees SET client_id='c_mostrador' WHERE client_id=?").bind(c.id), db.prepare("DELETE FROM bp_clients WHERE id=?").bind(c.id)]);
    await audit(db, me, "Borr\xF3 un contacto", c.name);
    return J(200, { ok: true });
  }
  if (p === "/api/admin/summary") {
    const s = await summaryData(db, n.date);
    return J(200, { ...s, text: summaryText(s) });
  }
  throw err(404, "No encontrado");
}
__name(route, "route");
var adminSafe = /* @__PURE__ */ __name(async (req, db, st, n) => finStrip(await adminData(db, st, n), await finState(db, req)), "adminSafe");
var LOYH = { J, err, uid, hash, who, pushReady, sendWebPush, pushToRef, cleanSub, audit };
var worker_default = {
  async fetch(req, env, ctx) {
    const u = new URL(req.url), p = u.pathname;
    if (!p.startsWith("/api/")) return env.ASSETS.fetch(req);
    if (/^\/api\/img\/static-[a-z]+$/.test(p)) return new Response(null, { status: 302, headers: { location: u.origin + "/img/" + p.slice(16) + ".webp", "cache-control": "public, max-age=86400" } });
    if (!env.DB) return J(500, { error: "Falta el binding D1 llamado DB." });
    if (req.method === "POST" && p.startsWith("/api/admin/client")) dupC.t = 0;
    try {
      await init(env.DB);
      const res = await route(req, env.DB, u, p, env, ctx);
      if (req.method === "POST" && p !== "/api/sync/turno" && syncOn(env) && env.SYNC_URL) ctx.waitUntil(syncFlushOut(env, env.DB).catch((e) => console.error("SYNC_OUT_ERROR", String(e?.message || e))));
      return res;
    } catch (e) {
      if (/UNIQUE constraint failed/i.test(String(e && e.message))) return J(409, { error: "Ese cliente ya tiene un turno con ese barbero a esa misma hora." });
      return J(e.status || 400, { error: e.message, ...e.soft ? { soft: true } : {}, ...e.late ? { late: true, fee: e.fee } : {}, ...e.locked ? { locked: true, setup: !!e.setup } : {} });
    }
  },
  // Cron (wrangler.toml): recuerda por push los turnos de la próxima hora (al cliente, a su barbero y a los dueños) y reintenta los avisos pendientes.
  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    ctx.waitUntil((async () => {
      await init(env.DB);
      const n = now();
      const hourly = !event || !event.scheduledTime || new Date(event.scheduledTime).getUTCMinutes() < 10;
      if (hourly) {
        for (const q of ["CREATE INDEX IF NOT EXISTS bp_appts_pend ON bp_appts(date) WHERE status='pending'", "CREATE INDEX IF NOT EXISTS bp_items_held ON bp_items(appt_id) WHERE held=1", "CREATE INDEX IF NOT EXISTS bp_notif_pushed ON bp_notif(pushed)", "CREATE INDEX IF NOT EXISTS bp_sync_et ON bp_sync_out(estado,t)"]) await env.DB.prepare(q).run().catch(() => {
        });
        await runRecurring(env.DB, n);
        await env.DB.prepare("DELETE FROM bp_audit WHERE at<datetime('now','-400 day')").run();
        await env.DB.prepare("DELETE FROM bp_tomb WHERE t<?").bind(Date.now() - 120 * 864e5).run().catch(() => {
        });
        await env.DB.prepare("DELETE FROM bp_limits WHERE t<?").bind(Date.now() - 864e5).run();
        await closeOld(env.DB);
        await loyReconcile(env.DB).catch((e) => console.error("LOY_RECONCILE", String(e?.message || e)));
        await env.DB.prepare("DELETE FROM bp_images WHERE created_at<datetime('now','-1 day') AND id NOT IN (SELECT photo FROM bp_services WHERE photo IS NOT NULL) AND id NOT IN (SELECT photo FROM bp_products WHERE photo IS NOT NULL) AND id NOT IN (SELECT v FROM bp_settings WHERE k='logo')").run();
        await env.DB.prepare("DELETE FROM bp_notif WHERE created_at<datetime('now','-60 day')").run();
      }
      const rows = (await env.DB.prepare("SELECT a.id,a.time,a.staff_id,a.service_name sname,c.name cname,s.name staff,substr(c.whatsapp,-10) w FROM bp_appts a JOIN bp_clients c ON c.id=a.client_id JOIN bp_staff s ON s.id=a.staff_id WHERE a.kind='turno' AND a.status='pending' AND a.reminded=0 AND a.date=?").bind(n.date).all()).results.filter((a) => tm(a.time) > n.min && tm(a.time) - n.min <= 60);
      const owners = rows.length ? (await env.DB.prepare("SELECT id FROM bp_staff WHERE role='owner' AND active=1").all()).results.map((x) => x.id) : [];
      for (const a of rows) {
        const left = tm(a.time) - n.min, cuando = left >= 55 ? "en 1 hora" : `en ${left} min`;
        await env.DB.batch([.../* @__PURE__ */ new Set([a.staff_id, ...owners])].map((id) => env.DB.prepare("INSERT OR IGNORE INTO bp_notif(id,staff_id,kind,title,body,seen,pushed) VALUES(?,?,'reminder',?,?,1,0)").bind("nrem_" + a.id + "_" + id, id, `Turno ${cuando}`, `${a.cname} \xB7 ${a.sname} \xB7 ${a.time}`)));
        await pushToRef(env, env.DB, "client", a.w, { title: "Tu turno", body: `Hoy a las ${a.time} con ${a.staff}. Si no pod\xE9s venir, cancelalo desde la app.`, url: "/reservar/mis-turnos.html", tag: "cr_" + a.id }, 1800);
        await env.DB.prepare("UPDATE bp_appts SET reminded=1 WHERE id=?").bind(a.id).run();
      }
      await syncFlushOut(env, env.DB).catch((e) => console.error("SYNC_OUT_ERROR", String(e?.message || e)));
      await loyDrain(LOYH, env, env.DB).catch((e) => console.error("LOY_DRAIN", String(e?.message || e)));
      await flushPush(env);
    })());
  }
};
export {
  worker_default as default
};
//# sourceMappingURL=