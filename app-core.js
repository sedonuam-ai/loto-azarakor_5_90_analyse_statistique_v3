/* app-core.js — noyau de calcul AZARAKOR-LOTO5_90 (sans interface, testable sous Node).
   Contient : validation des tirages et intervalles, fréquences, 6 associations, classement des structures,
   génération/réduction de grilles, optimisation, test chronologique, simulation avec graine,
   sauvegarde/restauration avec contrôle d'intégrité, import (texte/Excel) avec classement des lignes. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AZ = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var APP_NAME = "AZARAKOR-LOTO5_90";
  var PAIRS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  var PAIR_NAMES = ["I1-I2", "I1-I3", "I1-I4", "I2-I3", "I2-I4", "I3-I4"];

  /* ---------- intervalles et validation ---------- */
  function ints(n) { return [n[1] - n[0], n[2] - n[1], n[3] - n[2], n[4] - n[3]]; }
  function key(s) { return s.join("-"); }
  function cmpLex(a, b) { for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }

  /* Retourne la liste des erreurs (vide si le tirage est valide). */
  function validateNumbers(n) {
    var e = [], i;
    if (!Array.isArray(n) || n.length !== 5) return ["Il faut exactement 5 numéros."];
    for (i = 0; i < 5; i++) if (typeof n[i] !== "number" || !Number.isInteger(n[i])) return ["Les numéros doivent être des nombres entiers."];
    for (i = 0; i < 5; i++) if (n[i] < 1 || n[i] > 90) { e.push("Les numéros doivent être compris entre 1 et 90."); break; }
    if (new Set(n).size !== 5) e.push("Les 5 numéros doivent être distincts.");
    for (i = 1; i < 5; i++) if (n[i] < n[i - 1]) { e.push("Les numéros doivent être en ordre croissant."); break; }
    if (!e.length) {
      var I = ints(n);
      if (I.some(function (x) { return x <= 0; })) e.push("Un intervalle est nul ou négatif.");
      if (I[0] + I[1] + I[2] + I[3] !== n[4] - n[0]) e.push("La somme des intervalles ne vaut pas N5 − N1.");
    }
    return e;
  }
  function validateDraw(d) {
    if (!d || typeof d !== "object") return ["Tirage illisible."];
    var e = [];
    if (typeof d.id !== "string" || !d.id.trim()) e.push("Numéro de tirage manquant.");
    else if (d.id.length > 40) e.push("Numéro de tirage trop long.");
    return e.concat(validateNumbers(d.n));
  }
  function normalizeId(raw) {
    if (raw === null || raw === undefined) return null;
    var s = String(raw).trim();
    if (!s) return null;
    if (/^\D{0,4}\s*\d+\s*$/.test(s)) return "N°" + parseInt(s.match(/\d+/)[0], 10);
    return s.slice(0, 40);
  }
  function nextNumericId(draws) {
    var m = 0;
    draws.forEach(function (d) { var x = /\d+/.exec(d.id || ""); if (x) m = Math.max(m, parseInt(x[0], 10)); });
    return m + 1;
  }
  function comboKey(n) { return n.join(","); }

  /* Audit d'un historique : retourne {ok, issues:[{type,id,msg}]} */
  function auditDraws(draws) {
    var issues = [], ids = {}, combos = {};
    draws.forEach(function (d, i) {
      var errs = validateDraw(d);
      errs.forEach(function (m) { issues.push({ type: "invalide", id: d && d.id, index: i, msg: m }); });
      if (d && typeof d.id === "string") {
        var ni = normalizeId(d.id);
        if (ids[ni] !== undefined) issues.push({ type: "id-doublon", id: d.id, index: i, msg: "Numéro de tirage déjà utilisé (ligne " + (ids[ni] + 1) + ")." });
        else ids[ni] = i;
      }
      if (d && Array.isArray(d.n) && !errs.length) {
        var ck = comboKey(d.n);
        if (combos[ck] !== undefined) issues.push({ type: "combinaison-doublon", id: d.id, index: i, msg: "Même combinaison que la ligne " + (combos[ck] + 1) + "." });
        else combos[ck] = i;
      }
    });
    return { ok: issues.length === 0, issues: issues };
  }

  /* ---------- statistiques ---------- */
  function structs(list) { return list.map(function (d) { return ints(d.n); }); }
  function pairCounters(S) {
    return PAIRS.map(function (p) {
      var m = new Map();
      S.forEach(function (s) { var k = s[p[0]] + "|" + s[p[1]]; m.set(k, (m.get(k) || 0) + 1); });
      return m;
    });
  }
  function supportFn(S) {
    var pc = pairCounters(S);
    return function (s) {
      var t = 0;
      for (var k = 0; k < 6; k++) t += pc[k].get(s[PAIRS[k][0]] + "|" + s[PAIRS[k][1]]) || 0;
      return t;
    };
  }
  /* Table d'une association (k = 0..5) : [{x,y,c}] triée par occurrences décroissantes */
  function assocTable(list, k) {
    var a = PAIRS[k][0], b = PAIRS[k][1], m = new Map();
    list.forEach(function (d) { var s = ints(d.n), kk = s[a] + "|" + s[b]; m.set(kk, (m.get(kk) || 0) + 1); });
    var rows = [];
    m.forEach(function (c, kk) { var p = kk.split("|"); rows.push({ x: +p[0], y: +p[1], c: c }); });
    rows.sort(function (p, q) { return q.c - p.c || p.x - q.x || p.y - q.y; });
    return rows;
  }
  function freqs(list) {
    var t = new Array(90).fill(0), pos = [0, 1, 2, 3].map(function () { return new Array(90).fill(0); });
    list.forEach(function (d) { ints(d.n).forEach(function (v, k) { t[v]++; pos[k][v]++; }); });
    return { t: t, pos: pos };
  }
  function rankStructures(list) {
    var S = structs(list), sup = supportFn(S), seen = new Map();
    list.forEach(function (d, i) {
      var k = key(S[i]), e = seen.get(k) || { s: S[i], occ: 0 };
      e.occ++; e.last = d; seen.set(k, e);
    });
    var out = [];
    seen.forEach(function (e) { out.push({ s: e.s, occ: e.occ, sup: sup(e.s), last: e.last }); });
    out.sort(function (x, y) { return y.sup - x.sup || cmpLex(x.s, y.s); });
    out.forEach(function (e, i) { e.rank = i + 1; });
    return out;
  }

  /* ---------- grilles ---------- */
  function buildGrids(structList, n) {
    var out = [];
    for (var i = 0; i < structList.length; i++) {
      var e = structList[i], s = e.s || e, sum = s[0] + s[1] + s[2] + s[3];
      for (var st = 1; st <= 90 - sum; st++) {
        var g = [st];
        for (var j = 0; j < 4; j++) g.push(g[g.length - 1] + s[j]);
        out.push({ n: g, s: s, rank: e.rank, sup: e.sup });
        if (out.length === n) return out;
      }
    }
    return out;
  }
  function matches(g, d) { var c = 0; for (var i = 0; i < g.length; i++) if (d.indexOf(g[i]) >= 0) c++; return c; }
  function backtest(grids, list) {
    return grids.map(function (g) {
      var r = { max: 0, c2: 0, c3: 0, c4: 0, c5: 0 };
      list.forEach(function (d) {
        var m = matches(g.n, d.n);
        if (m > r.max) r.max = m;
        if (m >= 2) r.c2++; if (m >= 3) r.c3++; if (m >= 4) r.c4++; if (m >= 5) r.c5++;
      });
      return r;
    });
  }
  var W_DEFAULT = { max: 1, c2: 1, c3: 2, c4: 4, c5: 10, sup: 1 };
  function reductionGrids(list, n) { return buildGrids(rankStructures(list), n); }
  /* Optimisation : pool = nombre de grilles candidates (50 par défaut, comme le classeur) */
  function optimisation(list, weights, pool) {
    weights = weights || W_DEFAULT; pool = pool || 50;
    var grids = reductionGrids(list, pool), bt = backtest(grids, list), sup = supportFn(structs(list));
    var rows = grids.map(function (g, i) {
      var s = sup(g.s), b = bt[i];
      return { idx: i + 1, g: g, bt: b, sup: s,
        score: weights.max * b.max + weights.c2 * b.c2 + weights.c3 * b.c3 + weights.c4 * b.c4 + weights.c5 * b.c5 + weights.sup * s };
    });
    rows.sort(function (a, b) { return b.score - a.score || a.idx - b.idx; });
    return rows;
  }
  /* Sélection du générateur : N grilles parmi un pool max(50,N) */
  function selectGrids(list, weights, n) {
    return optimisation(list, weights, Math.max(50, n)).slice(0, n);
  }
  function gridErrors(n) {
    var e = [];
    if (!Array.isArray(n) || n.length !== 5) return ["La grille n'a pas 5 numéros."];
    if (n.some(function (x) { return !Number.isInteger(x) || x < 1 || x > 90; })) e.push("Numéro hors de 1 à 90.");
    if (new Set(n).size !== 5) e.push("Numéros non distincts.");
    return e;
  }
  /* Contrôles du générateur : retourne [{label, pass, detail}] */
  function validateGrids(grids, expected) {
    var checks = [], bad5 = 0, badDistinct = 0, badRange = 0, seen = new Set(), dup = 0;
    grids.forEach(function (g) {
      var n = g.n || g;
      if (!Array.isArray(n) || n.length !== 5) { bad5++; return; }
      if (new Set(n).size !== 5) badDistinct++;
      if (n.some(function (x) { return !Number.isInteger(x) || x < 1 || x > 90; })) badRange++;
      var k = n.slice().sort(function (a, b) { return a - b; }).join(",");
      if (seen.has(k)) dup++; else seen.add(k);
    });
    checks.push({ label: "5 numéros par grille", pass: bad5 === 0, detail: bad5 ? bad5 + " grille(s) en défaut" : "" });
    checks.push({ label: "Numéros distincts", pass: badDistinct === 0, detail: badDistinct ? badDistinct + " grille(s) en défaut" : "" });
    checks.push({ label: "Numéros de 1 à 90", pass: badRange === 0, detail: badRange ? badRange + " grille(s) en défaut" : "" });
    checks.push({ label: "Aucune grille identique", pass: dup === 0, detail: dup ? dup + " doublon(s)" : "" });
    if (expected !== undefined) checks.push({ label: "Nombre de grilles demandé (" + expected + ")", pass: grids.length === expected, detail: grids.length === expected ? "" : grids.length + " disponible(s)" });
    return { ok: checks.every(function (c) { return c.pass; }), checks: checks };
  }
  function gridsToText(grids) { return grids.map(function (g) { return (g.n || g).join(" - "); }).join("\n"); }
  function gridsToCsv(grids) {
    return "grille;n1;n2;n3;n4;n5\n" + grids.map(function (g, i) { return (i + 1) + ";" + (g.n || g).join(";"); }).join("\n") + "\n";
  }

  /* ---------- test chronologique (hors échantillon) ---------- */
  /* Les grilles du tirage t sont construites UNIQUEMENT avec les tirages t-W … t-1. */
  function chronoGrids(draws, t, W, N) {
    var win = draws.slice(t - W, t), S = structs(win), c = new Map();
    S.forEach(function (s) { var k = key(s); c.set(k, (c.get(k) || 0) + 1); });
    var st = [];
    c.forEach(function (v, k) { st.push({ s: k.split("-").map(Number), v: v }); });
    st.sort(function (a, b) { return b.v - a.v || cmpLex(a.s, b.s); });
    return buildGrids(st, N);
  }
  function chrono(draws, W, N) {
    var res = [];
    for (var t = W; t < draws.length; t++) {
      var grids = chronoGrids(draws, t, W, N), m = grids.map(function (g) { return matches(g.n, draws[t].n); });
      res.push({
        t: draws[t], idx: t, from: draws[t - W].id, to: draws[t - 1].id, count: grids.length,
        max: m.length ? Math.max.apply(null, m) : 0,
        c2: m.filter(function (x) { return x >= 2; }).length, c3: m.filter(function (x) { return x >= 3; }).length,
        c4: m.filter(function (x) { return x >= 4; }).length, c5: m.filter(function (x) { return x >= 5; }).length
      });
    }
    return res;
  }
  /* Contrôle d'étanchéité : on remplace le tirage testé et tous les suivants par d'autres valeurs ;
     les grilles construites doivent rester strictement identiques. */
  function chronoLeakCheck(draws, W, N) {
    var checked = 0, leaks = [];
    for (var t = W; t < draws.length; t++) {
      var ref = chronoGrids(draws, t, W, N).map(function (g) { return g.n.join(","); }).join("|");
      var alt = draws.map(function (d, i) {
        if (i < t) return d;
        var base = ((i * 7 + t * 13) % 80) + 1;
        return { id: d.id, n: [base, base + 2, base + 3, base + 4, base + 5].map(function (x) { return Math.min(90, x); }) };
      });
      var got = chronoGrids(alt, t, W, N).map(function (g) { return g.n.join(","); }).join("|");
      checked++;
      if (ref !== got) leaks.push(draws[t].id);
    }
    return { ok: leaks.length === 0, checked: checked, leaks: leaks };
  }

  /* ---------- simulation aléatoire reproductible (graine) ---------- */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function randomGrid(rng) {
    var a = [], x;
    while (a.length < 5) { x = 1 + Math.floor(rng() * 90); if (a.indexOf(x) < 0) a.push(x); }
    return a.sort(function (p, q) { return p - q; });
  }
  /* Meilleur nombre de correspondances d'un lot de k grilles distinctes tirées au hasard */
  function bestOfRandomLot(rng, k, set) {
    var seen = new Set(), best = 0;
    k = Math.min(k, 43949268); // nombre total de combinaisons possibles C(90,5)
    while (seen.size < k) {
      var g = randomGrid(rng), kk = ((((g[0] * 91 + g[1]) * 91 + g[2]) * 91 + g[3]) * 91 + g[4]);
      if (seen.has(kk)) continue;
      seen.add(kk);
      var c = 0; for (var i = 0; i < 5; i++) if (set[g[i]]) c++;
      if (c > best) best = c;
    }
    return best;
  }
  function meanSd(a) {
    var n = a.length, m = a.reduce(function (s, x) { return s + x; }, 0) / n;
    var v = a.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / Math.max(1, n - 1);
    return { mean: m, sd: Math.sqrt(v) };
  }
  /* sr = résultat de chrono(). Le hasard utilise, pour chaque tirage testé, le MÊME nombre de grilles que SR. */
  function runSimulation(draws, W, sr, opts) {
    opts = opts || {};
    var seed = opts.seed >>> 0, R = Math.max(1, opts.R || 300), extra = opts.extraSizes || [];
    var rng = mulberry32(seed), tested = sr.map(function (r) { var s = {}; r.t.n.forEach(function (x) { s[x] = 1; }); return s; });
    var srTot = { n2: 0, n3: 0, n4: 0, n5: 0, mean: 0 };
    sr.forEach(function (r) { if (r.max >= 2) srTot.n2++; if (r.max >= 3) srTot.n3++; if (r.max >= 4) srTot.n4++; if (r.max >= 5) srTot.n5++; srTot.mean += r.max; });
    srTot.mean /= Math.max(1, sr.length);
    function replicate(sizeOf) {
      var t = { n2: 0, n3: 0, n4: 0, n5: 0, sum: 0 };
      for (var i = 0; i < tested.length; i++) {
        var b = bestOfRandomLot(rng, sizeOf(i), tested[i]);
        if (b >= 2) t.n2++; if (b >= 3) t.n3++; if (b >= 4) t.n4++; if (b >= 5) t.n5++; t.sum += b;
      }
      t.mean = t.sum / Math.max(1, tested.length);
      return t;
    }
    function summarize(reps) {
      var out = {};
      ["n2", "n3", "n4", "n5", "mean"].forEach(function (f) {
        var arr = reps.map(function (r) { return r[f]; }), ms = meanSd(arr);
        out[f] = { mean: ms.mean, sd: ms.sd };
        var ref = srTot[f];
        // part des simulations au hasard qui font au moins aussi bien que SR (avec correction +1)
        out[f].p = (arr.filter(function (x) { return x >= ref - 1e-12; }).length + 1) / (arr.length + 1);
      });
      return out;
    }
    var matched = []; for (var r = 0; r < R; r++) matched.push(replicate(function (i) { return sr[i].count; }));
    var res = { seed: seed, R: R, tests: sr.length, sr: srTot, matched: summarize(matched), extra: [] };
    extra.forEach(function (k) {
      var reps = []; for (var r2 = 0; r2 < R; r2++) reps.push(replicate(function () { return k; }));
      var s = summarize(reps); s.k = k; res.extra.push(s);
    });
    return res;
  }

  /* ---------- sauvegarde / restauration ---------- */
  function fnv1a(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ("00000000" + h.toString(16)).slice(-8);
  }
  function canonical(draws) { return draws.map(function (d) { return d.id + ":" + d.n.join(","); }).join("|"); }
  function checksum(draws) { return fnv1a(canonical(draws)); }
  function makeBackupJson(draws, version, now, sets, game) {
    var clean = draws.map(function (d) { return { id: d.id, n: d.n.slice() }; });
    var o = { app: APP_NAME, format: 2, version: version || "", exportedAt: (now || new Date()).toISOString(),
      count: clean.length, checksum: checksum(clean), draws: clean };
    if (game && game.id) o.game = { id: String(game.id), name: String(game.name || "") };
    if (sets && sets.length) { o.sets = JSON.parse(JSON.stringify(sets)); o.setsChecksum = fnv1a(setsCanonical(sets)); }
    return JSON.stringify(o, null, 1);
  }
  function toCsv(draws) {
    return "tirage;n1;n2;n3;n4;n5;i1;i2;i3;i4\n" + draws.map(function (d) {
      return d.id + ";" + d.n.join(";") + ";" + ints(d.n).join(";");
    }).join("\n") + "\n";
  }
  /* Analyse d'une sauvegarde JSON. Retourne {ok, draws, errors[], warnings[]}. Règle stricte : aucune erreur tolérée. */
  function parseBackupJson(text) {
    var errors = [], warnings = [], obj, draws;
    if (typeof text !== "string" || !text.trim()) return { ok: false, draws: [], errors: ["Fichier vide."], warnings: [] };
    if (text.length > 8 * 1024 * 1024) return { ok: false, draws: [], errors: ["Fichier trop volumineux."], warnings: [] };
    try { obj = JSON.parse(text); } catch (e) { return { ok: false, draws: [], errors: ["Ce fichier n'est pas un JSON valide."], warnings: [] }; }
    if (Array.isArray(obj)) { draws = obj; warnings.push("Ancien format sans contrôle d'intégrité (pas de somme de contrôle)."); }
    else if (obj && typeof obj === "object" && Array.isArray(obj.draws)) {
      draws = obj.draws;
      if (obj.app && obj.app !== APP_NAME) errors.push("Ce fichier ne provient pas de " + APP_NAME + ".");
      if (typeof obj.count === "number" && obj.count !== draws.length) errors.push("Nombre de tirages annoncé (" + obj.count + ") différent du contenu (" + draws.length + ").");
    } else return { ok: false, draws: [], errors: ["Structure JSON non reconnue (liste « draws » absente)."], warnings: [] };
    if (!draws.length) errors.push("Aucun tirage dans la sauvegarde.");
    var clean = [];
    draws.forEach(function (d, i) {
      var dd = d;
      if (Array.isArray(d) && d.length === 2 && Array.isArray(d[1])) dd = { id: d[0], n: d[1] };
      var errs = validateDraw(dd);
      if (errs.length) errors.push("Tirage " + (i + 1) + (dd && dd.id ? " (" + dd.id + ")" : "") + " : " + errs.join(" "));
      else clean.push({ id: dd.id, n: dd.n.slice() });
    });
    if (!errors.length) {
      var au = auditDraws(clean);
      au.issues.forEach(function (is) {
        if (is.type === "id-doublon") errors.push("Tirage " + (is.index + 1) + " (" + is.id + ") : " + is.msg);
        else warnings.push("Tirage " + (is.index + 1) + " (" + is.id + ") : " + is.msg);
      });
      if (obj && !Array.isArray(obj) && obj.checksum !== undefined && obj.checksum !== checksum(clean))
        errors.push("Somme de contrôle incorrecte : le fichier a été modifié ou endommagé.");
    }
    var sets = [];
    if (!errors.length && obj && !Array.isArray(obj) && obj.sets !== undefined) {
      if (!Array.isArray(obj.sets)) warnings.push("Jeux de grilles ignorés : format inattendu.");
      else {
        var good = [], bad = 0, sumOk = true;
        try { if (obj.setsChecksum !== undefined && obj.setsChecksum !== fnv1a(setsCanonical(obj.sets))) sumOk = false; } catch (e) { sumOk = false; }
        if (!sumOk) warnings.push("Jeux de grilles ignorés : somme de contrôle incorrecte.");
        else obj.sets.forEach(function (st) { if (validateSetObject(st).length === 0) good.push(JSON.parse(JSON.stringify(st))); else bad++; });
        if (bad) warnings.push(bad + " jeu(x) de grilles invalide(s) ignoré(s).");
        sets = good;
      }
    }
    var game = (obj && !Array.isArray(obj) && obj.game && typeof obj.game === "object" && typeof obj.game.id === "string") ? { id: obj.game.id, name: String(obj.game.name || "") } : null;
    return { ok: errors.length === 0, draws: errors.length ? [] : clean, sets: sets, game: game, errors: errors, warnings: warnings };
  }

  /* ---------- import : texte collé / CSV / Excel ---------- */
  function toInt(v) {
    if (typeof v === "number") return v;
    if (typeof v === "string" && /^\s*\d+\s*$/.test(v)) return parseInt(v, 10);
    return NaN;
  }
  /* Une ligne exportée par l'application contient 5 numéros puis les 4 intervalles : on les contrôle puis on les retire. */
  function dropIntervals(v) {
    if (v.length === 9) {
      var I = ints(v.slice(0, 5));
      if (I.join() === v.slice(5).join()) return { nums: v.slice(0, 5) };
      return { nums: v, problem: "Intervalles incohérents avec les 5 numéros." };
    }
    return { nums: v };
  }
  /* Lignes de texte -> candidats [{line,idRaw,nums,problem}] ; stricte : 5 nombres (ou id + 5 nombres) */
  function parseTextLines(text) {
    var out = [], lines = String(text || "").split(/\r?\n/), first = true;
    lines.forEach(function (raw, i) {
      var ln = raw.trim();
      if (!ln) return;
      var noId = ln.replace(/N\s*°\s*\d+/gi, "");
      if (/[A-Za-zÀ-ÿ]/.test(noId)) {
        if (first) { first = false; return; }        // en-tête (tirage;n1;…) ignoré
        out.push({ line: i + 1, idRaw: null, nums: [], problem: "Caractères non reconnus." });
        return;
      }
      first = false;
      var v = (ln.match(/\d+/g) || []).map(Number), idRaw = null, d;
      var idm = /N\s*°\s*(\d+)/i.exec(ln);
      if (idm) { idRaw = idm[1]; v = (ln.replace(idm[0], "").match(/\d+/g) || []).map(Number); }
      else if (v.length === 6 || v.length === 10) { idRaw = String(v[0]); v = v.slice(1); }
      d = dropIntervals(v);
      var c = { line: i + 1, idRaw: idRaw, nums: d.nums };
      if (d.problem) c.problem = d.problem;
      else if (d.nums.length !== 5) c.problem = "5 numéros attendus (trouvé " + d.nums.length + ").";
      out.push(c);
    });
    return out;
  }
  /* Feuille Excel -> candidats. Reconnaît un en-tête N1…N5 ; sinon lecture stricte ligne par ligne. */
  /* Disposition « un tirage par colonne » : une ligne d'en-têtes (D-1246, D-1247…) puis 5 lignes de numéros sous chaque en-tête. */
  function blockCandidates(rows) {
    var out = [], found = false, i = 0, idLike = function (c) { return typeof c === "string" && /^\s*[^\d\s]{0,6}[\s\-°.:]*\d{1,6}\s*$/.test(c) && /\d/.test(c); };
    function numCell(r, c) { var x = rows[r] && rows[r].cells ? rows[r].cells[c] : undefined; return x !== undefined && x !== "" && !isNaN(toInt(x)); }
    while (i < rows.length) {
      var cells = rows[i].cells || [], hdrCols = [], hasNum = false;
      cells.forEach(function (c, ci) { if (c === undefined || c === "") return; if (typeof c === "number" || (typeof c === "string" && /^\s*\d+\s*$/.test(c))) hasNum = true; else if (idLike(c)) hdrCols.push(ci); });
      if (!hasNum && hdrCols.length) {
        var okCols = hdrCols.filter(function (ci) { for (var k = 1; k <= 5; k++) if (!numCell(i + k, ci)) return false; return true; });
        if (hdrCols.length >= 2 ? okCols.length >= 1 : (found && okCols.length === 1)) {
          found = true;
          hdrCols.forEach(function (ci) {
            var vals = [], bad = false;
            for (var k = 1; k <= 5; k++) { var x = rows[i + k] && rows[i + k].cells ? rows[i + k].cells[ci] : undefined; if (x === undefined || x === "" || isNaN(toInt(x))) { bad = true; vals.push(NaN); } else vals.push(toInt(x)); }
            out.push({ line: rows[i].r, idRaw: cells[ci], nums: vals, sortHint: true, problem: bad ? "Bloc incomplet sous « " + cells[ci] + " » : 5 numéros attendus." : undefined });
          });
          i += 6; continue;
        }
      }
      i++;
    }
    return out;
  }
  /* Remet les tirages dans l'ordre chronologique (numéro de tirage croissant) si tous les identifiants contiennent un numéro. */
  function sortDraws(list) {
    var keyed = list.map(function (d, i) { var m = /\d+/.exec(d.id || ""); return { d: d, i: i, k: m ? parseInt(m[0], 10) : NaN }; });
    if (keyed.some(function (x) { return isNaN(x.k); })) return list.slice();
    keyed.sort(function (a, b) { return a.k - b.k || a.i - b.i; });
    return keyed.map(function (x) { return x.d; });
  }
  /* Numéros de tirage consécutifs ? */
  function continuity(list) {
    var ks = [], seen = {};
    list.forEach(function (d) { var m = /\d+/.exec(d.id || ""); if (m) { var k = parseInt(m[0], 10); ks.push(k); seen[k] = 1; } });
    if (!ks.length) return { first: null, last: null, count: list.length, missing: [] };
    var mn = Math.min.apply(null, ks), mx = Math.max.apply(null, ks), miss = [];
    for (var k = mn; k <= mx && miss.length < 500; k++) if (!seen[k]) miss.push(k);
    return { first: mn, last: mx, count: list.length, missing: miss };
  }
  function sheetToCandidates(sheet) {
    var rows = sheet.rows, hdr = null, hi = -1, i, j;
    for (i = 0; i < Math.min(rows.length, 15) && !hdr; i++) {
      var cols = {};
      (rows[i].cells || []).forEach(function (c, ci) {
        if (typeof c === "string") { var m = /^\s*N\s*([1-5])\s*$/i.exec(c); if (m) cols[m[1]] = ci; }
      });
      if (Object.keys(cols).length === 5) { hdr = cols; hi = i; }
    }
    var out = [];
    if (hdr) {
      var idCol = -1, hc = rows[hi].cells;
      hc.forEach(function (c, ci) { if (typeof c === "string" && /^\s*(TIRAGE|N°\s*TIRAGE|NUM[ÉE]RO\s*TIRAGE|ID|NUM[ÉE]RO|REF)\s*$/i.test(c)) idCol = ci; });
      for (i = hi + 1; i < rows.length; i++) {
        var cells = rows[i].cells || [], vals = [1, 2, 3, 4, 5].map(function (k) { return cells[hdr[k]]; });
        var idv = idCol >= 0 ? cells[idCol] : undefined;
        if (vals.every(function (x) { return x === undefined; }) && (idv === undefined || idv === "")) continue;
        var nums = vals.map(function (x) { return x === undefined ? NaN : toInt(x); }), prob = null;
        if (nums.some(function (x) { return isNaN(x); })) prob = vals.some(function (x) { return x === undefined; }) ? "Case vide parmi N1…N5." : "Valeur non numérique ou non entière.";
        out.push({ line: rows[i].r, idRaw: idv === undefined ? null : idv, nums: nums, problem: prob || undefined });
      }
      return out;
    }
    var blocks = blockCandidates(rows);
    if (blocks.length) return blocks;
    rows.forEach(function (row) {
      var cells = []; (row.cells || []).forEach(function (c, ci) { if (c !== undefined) cells.push(c); });
      if (!cells.length) return;
      var numCells = cells.filter(function (c) { return !isNaN(toInt(c)) || (typeof c === "number"); });
      if (!numCells.length) return;                                  // ligne de texte seul : titre / en-tête
      var idRaw = null, vals = cells.slice();
      var f = vals[0];
      if (typeof f === "string" && isNaN(toInt(f))) { idRaw = f; vals = vals.slice(1); }
      else if (typeof f === "number" || !isNaN(toInt(f))) {
        var fv = toInt(f);
        if (fv > 90 && vals.length === 6) { idRaw = fv; vals = vals.slice(1); }
      }
      var nums = vals.map(toInt);
      var cand = { line: row.r, idRaw: idRaw, nums: nums };
      if (nums.some(function (x) { return isNaN(x); })) cand.problem = "Valeur non numérique ou non entière.";
      else if (nums.length !== 5) cand.problem = nums.length < 5 ? "Moins de 5 numéros (" + nums.length + ")." : "Plus de 5 nombres sur la ligne (" + nums.length + ") : ajoutez un en-tête N1…N5.";
      out.push(cand);
    });
    return out;
  }
  function pickSheet(sheets) {
    var named = sheets.find(function (s) { return /^tirages?$/i.test(s.name.trim()); });
    if (named) return named;
    var best = null, bc = -1;
    sheets.forEach(function (s) {
      var c = sheetToCandidates(s).filter(function (x) { return !x.problem && validateNumbers(x.nums).length === 0; }).length;
      if (c > bc) { bc = c; best = s; }
    });
    return best;
  }
  /* Classe chaque candidat : ok | dup | bad. opts.sort : trier les 5 numéros avant contrôle. */
  function classifyCandidates(cands, existing, opts) {
    opts = opts || {};
    var ids = new Map(), combos = new Map(), next = nextNumericId(existing), rows = [];
    existing.forEach(function (d) { ids.set(normalizeId(d.id), d.id); combos.set(comboKey(d.n), d.id); });
    cands.forEach(function (c) {
      var r = { line: c.line, id: null, n: c.nums, status: "bad", reason: "" };
      var nid = normalizeId(c.idRaw);
      if (c.problem) { r.reason = c.problem; rows.push(r); return; }
      var n = c.nums.slice();
      if (opts.sort) n.sort(function (a, b) { return a - b; });
      var errs = validateNumbers(n);
      if (errs.length) { r.reason = errs.join(" "); rows.push(r); return; }
      r.n = n;
      var ck = comboKey(n);
      if (nid && ids.has(nid)) { r.status = "dup"; r.id = nid; r.reason = "Tirage " + nid + " déjà enregistré."; rows.push(r); return; }
      if (combos.has(ck)) { r.status = "dup"; r.id = nid; r.reason = "Combinaison déjà enregistrée (" + combos.get(ck) + ")."; rows.push(r); return; }
      if (!nid) nid = "N°" + (next++);
      else { var x = /\d+/.exec(nid); if (x) next = Math.max(next, parseInt(x[0], 10) + 1); }
      while (ids.has(nid)) nid = "N°" + (next++);
      r.id = nid; r.status = "ok"; ids.set(nid, nid); combos.set(ck, nid);
      rows.push(r);
    });
    return {
      rows: rows,
      read: rows.length,
      accepted: rows.filter(function (r) { return r.status === "ok"; }).length,
      refused: rows.filter(function (r) { return r.status === "bad"; }).length,
      already: rows.filter(function (r) { return r.status === "dup"; }).length
    };
  }

  /* ---------- jeux de grilles enregistrés : contrôle avec un tirage ---------- */
  function checkGrids(grids, drawNums) {
    var set = {}; drawNums.forEach(function (x) { set[x] = 1; });
    var tiers = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, best = 0;
    var rows = grids.map(function (g, i) {
      var hits = g.filter(function (x) { return set[x]; });
      tiers[hits.length]++; if (hits.length > best) best = hits.length;
      return { idx: i + 1, n: g.slice(), hits: hits, count: hits.length };
    });
    return { rows: rows, tiers: tiers, best: best, winners: tiers[5] };
  }
  function setsCanonical(sets) {
    return sets.map(function (s) { return s.id + ":" + s.grids.map(function (g) { return g.join(","); }).join(";"); }).join("|");
  }
  function validateSetObject(s) {
    var e = [];
    if (!s || typeof s !== "object") return ["Jeu illisible."];
    if (typeof s.id !== "string" || !s.id.trim() || s.id.length > 40) e.push("Identifiant de jeu invalide.");
    if (typeof s.createdAt !== "string") e.push("Date manquante.");
    if (!Array.isArray(s.grids) || !s.grids.length || s.grids.length > 500) return e.concat(["Liste de grilles invalide (1 à 500 grilles)."]);
    var seen = {}, dup = 0;
    s.grids.forEach(function (g) {
      if (gridErrors(g).length) e.push("Grille invalide : " + JSON.stringify(g));
      else { var k = g.slice().sort(function (a, b) { return a - b; }).join(","); if (seen[k]) dup++; seen[k] = 1; }
    });
    if (dup) e.push(dup + " grille(s) identique(s).");
    if (s.checks !== undefined) {
      if (!Array.isArray(s.checks)) e.push("Contrôles illisibles.");
      else s.checks.forEach(function (c) {
        if (!c || typeof c.drawId !== "string" || validateNumbers(c.n).length) e.push("Contrôle invalide.");
      });
    }
    return e;
  }

  return {
    APP_NAME: APP_NAME, PAIRS: PAIRS, PAIR_NAMES: PAIR_NAMES, W_DEFAULT: W_DEFAULT,
    ints: ints, key: key, cmpLex: cmpLex, validateNumbers: validateNumbers, validateDraw: validateDraw, normalizeId: normalizeId,
    nextNumericId: nextNumericId, auditDraws: auditDraws,
    structs: structs, supportFn: supportFn, assocTable: assocTable, freqs: freqs, rankStructures: rankStructures,
    buildGrids: buildGrids, matches: matches, backtest: backtest, reductionGrids: reductionGrids,
    optimisation: optimisation, selectGrids: selectGrids, gridErrors: gridErrors, validateGrids: validateGrids,
    gridsToText: gridsToText, gridsToCsv: gridsToCsv,
    chronoGrids: chronoGrids, chrono: chrono, chronoLeakCheck: chronoLeakCheck,
    mulberry32: mulberry32, randomGrid: randomGrid, bestOfRandomLot: bestOfRandomLot, runSimulation: runSimulation,
    fnv1a: fnv1a, checksum: checksum, makeBackupJson: makeBackupJson, toCsv: toCsv, parseBackupJson: parseBackupJson,
    checkGrids: checkGrids, setsCanonical: setsCanonical, validateSetObject: validateSetObject,
    parseTextLines: parseTextLines, sheetToCandidates: sheetToCandidates, pickSheet: pickSheet, classifyCandidates: classifyCandidates, sortDraws: sortDraws, continuity: continuity, blockCandidates: blockCandidates
  };
});
