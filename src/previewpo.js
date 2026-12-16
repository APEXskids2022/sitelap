/*  APEX SiteLap Blue — Purchase Order sheet, browser build.
 *
 *  A port of po_pdf_modern.py to pdf-lib, so the same sheet Annie signed off on
 *  can be produced in the browser from a command button, with no flow, no
 *  premium connector and no licence.
 *
 *  Runs unchanged in Node (for verification against the Python reference) and
 *  in the UCI client. Nothing here touches Dataverse — it takes a plain data
 *  object in and hands bytes back, which is what makes it testable.
 *
 *    const bytes = await APEXPOSheet.build(data, {
 *      pdfLib, fontkit,                 // libraries
 *      inter400, inter500, inter600, inter700, logo   // Uint8Array assets
 *    });
 *
 *  Geometry is identical to the Python reference. If a number here disagrees
 *  with a number there, the Python one is right: it was measured off the
 *  Access original.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.APEXPOSheet = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var PAGE_W = 612, PAGE_H = 792;
  var BOTTOM_LIMIT = 735.0;
  var LEFT = 18.0, RIGHT = 585.0;
  var BODY_S = 7.2, LINE_H = 9.0;
  var REQ_TOP = 248.0;
  var CONTINUATION_TOP = 76.0 + 15.0 + 9.0;

  var COLS = {
    li:   [18.0, 44.0],
    est:  [43.0, 98.0],
    part: [97.0, 179.8],
    desc: [178.8, 356.9],
    qty:  [355.9, 386.9],
    uom:  [385.9, 419.9],
    unit: [419.9, 489.9],
    ext:  [489.9, 585.0]
  };

  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /* ---------------------------------------------------------------- values */

  function y(top) { return PAGE_H - top; }

  function money(v) {
    var n = Number(v || 0);
    return "$" + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  /* Dates arrive as ISO and are formatted by hand, never through the browser's
     locale — a PO that reads 27-Sep-26 in Houston must not read 26-Sep-26 for
     someone whose machine is set to another zone. */
  function parts(iso) {
    if (!iso) return null;
    var m = String(iso).slice(0, 10).split("-");
    return { yr: +m[0], mo: +m[1], dy: +m[2] };
  }

  function dLong(iso) {
    var p = parts(iso);
    if (!p) return "";
    return p.dy + "-" + MONTHS[p.mo - 1] + "-" + String(p.yr).slice(2);
  }

  function dShort(iso) {
    var p = parts(iso);
    if (!p) return "";
    return p.mo + "/" + p.dy + "/" + p.yr;
  }

  function wrap(text, font, size, width) {
    /* Break a single token that is wider than its column. A part number such as
       TPS-LC-TIEDOWN_FACEPLATE has no spaces, so the word splitter had nothing to
       break on and the text ran straight past the column into the next one. Break
       after a separator where there is one, and by character where there is not. */
    function fit(word) {
      if (font.widthOfTextAtSize(word, size) <= width) return [word];
      var segs = [], cur = "", ch;
      for (var i = 0; i < word.length; i++) {
        ch = word.charAt(i);
        cur += ch;
        if (ch === "-" || ch === "_" || ch === "/") { segs.push(cur); cur = ""; }
      }
      if (cur) segs.push(cur);
      var res = [], line = "";
      segs.forEach(function (seg) {
        while (font.widthOfTextAtSize(seg, size) > width) {
          var take = "";
          for (var j = 0; j < seg.length; j++) {
            if (font.widthOfTextAtSize(take + seg.charAt(j), size) > width) break;
            take += seg.charAt(j);
          }
          if (!take) take = seg.charAt(0);
          if (line) { res.push(line); line = ""; }
          res.push(take);
          seg = seg.slice(take.length);
        }
        if (!seg) return;
        if (!line) line = seg;
        else if (font.widthOfTextAtSize(line + seg, size) <= width) line += seg;
        else { res.push(line); line = seg; }
      });
      if (line) res.push(line);
      return res;
    }

    var out = [];
    String(text == null ? "" : text).split("\n").forEach(function (para) {
      if (!para.trim()) { out.push(""); return; }
      var line = "";
      para.split(/\s+/).forEach(function (word) {
        var pieces = fit(word);
        pieces.forEach(function (piece, idx) {
          var trial = (line ? line + " " + piece : piece);
          if (font.widthOfTextAtSize(trial, size) <= width) line = trial;
          else { if (line) out.push(line); line = piece; }
          /* a token broken by force continues on its own line, never rejoined */
          if (idx < pieces.length - 1) { out.push(line); line = ""; }
        });
      });
      out.push(line);
    });
    return out;
  }

  /* Height of the requirement callouts, without drawing them. The only part of
     page 1 whose height depends on the data, so knowing it is what lets
     pagination be settled before anything is drawn. */
  function requirementsHeight(data, font) {
    var top = REQ_TOP, any = false;
    blocksOf(data).forEach(function (b) {
      if (!b.text) return;
      any = true;
      var body = wrap(b.text, font, BODY_S, 448.0);
      top += Math.max(body.length, b.label.length) * LINE_H + 7.0 + 3.0;
    });
    return (top + (any ? 2.0 : 0.0)) - REQ_TOP;
  }

  /* What actually prints in the Description column.
   *
   * The document requirement used to be typed into the description by hand, and
   * 2,340 line items still carry it that way. It now lives in fields on the line
   * (Docs Required, Document Types Required, Document Requirements), so the sheet
   * builds it from those — but only when the description does not already say it.
   * That way old POs reprint exactly as they always did, and a line where the
   * fields are filled and the description left clean prints from the fields. The
   * changeover needs no data cleanup to be correct.
   */
  function lineDescription(ln) {
    var desc = String(ln.desc == null ? "" : ln.desc);
    var rq = ln.reqdocs || []; if (!ln.docsreq && !rq.length) return desc;
    if (/documents?\s+required/i.test(desc)) return desc;

    var named = []; rq.forEach(function (t) { t = String(t || "").trim(); if (t && named.indexOf(t) === -1) named.push(t); });
    String(ln.doctypes || "").split(/[;,]/).forEach(function (t) {
      t = t.trim();
      if (t) named.push(t);
    });
    String(ln.docreqtext || "").split("\n").forEach(function (t) {
      t = t.trim();
      if (t && named.indexOf(t) === -1) named.push(t);
    });
    if (!named.length) return desc;   /* flagged, but nothing named — say nothing */

    return (desc ? desc + "\n\n" : "") + "Documents Required:\n" + named.join("\n");
  }

  /* ------------------------------------------------- revision comparison
   *
   * From Rev 1 on, the sheet is compared with the baseline filed when the
   * previous rev was marked Confirmed — what the vendor last confirmed — and
   * anything different prints in red bold: changed cells, new lines (tagged
   * NEW) and removed lines (struck through, tagged REMOVED). Rev 0 has nothing
   * to compare with and prints exactly as it always did. Internal edits made
   * while a rev is still going through approval do not move the baseline, so
   * every print of Rev N is measured against the same Rev N-1.
   */
  function norm(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }

  function paraSet(text) {
    var set = {};
    String(text == null ? "" : text).split("\n").forEach(function (p) {
      if (norm(p)) set[norm(p)] = true;
    });
    return set;
  }

  /* Word-level comparison. The current text and the baseline text are each cut
     into words (paragraph breaks are tokens too) and matched with a longest-
     common-subsequence pass. Words only in the current text are "added" (a),
     words only in the baseline are "deleted" (d), the rest are "same" (s). */
  var BR = "¶";
  function words(p) { var n = norm(p); return n ? n.split(" ") : []; }

  function tokensOf(text) {
    var out = [];
    String(text == null ? "" : text).split("\n").forEach(function (p, i) {
      if (i) out.push(BR);
      words(p).forEach(function (w) { out.push(w); });
    });
    return out;
  }

  function diffOps(cw, pw) {
    var n = cw.length, m = pw.length, i, j;
    var L = [];
    for (i = 0; i <= n; i++) { L.push(new Array(m + 1)); for (j = 0; j <= m; j++) L[i][j] = 0; }
    for (i = n - 1; i >= 0; i--) {
      for (j = m - 1; j >= 0; j--) {
        L[i][j] = cw[i] === pw[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      }
    }
    var ops = [];
    i = 0; j = 0;
    while (i < n && j < m) {
      if (cw[i] === pw[j]) { ops.push({ k: "s", w: cw[i] }); i++; j++; }
      else if (L[i][j + 1] >= L[i + 1][j]) { ops.push({ k: "d", w: pw[j] }); j++; }
      else { ops.push({ k: "a", w: cw[i] }); i++; }
    }
    while (j < m) { ops.push({ k: "d", w: pw[j] }); j++; }
    while (i < n) { ops.push({ k: "a", w: cw[i] }); i++; }
    return ops;
  }

  /* wrap(), but every output line also says which of its words are new (k "a")
     or, when showDel is on, which baseline words were deleted (k "d"):
     line.segs is a list of { s: word, k: "s" | "a" | "d" }, line.chg is true
     when any word on it was added. A paragraph with nothing changed wraps
     exactly as wrap() does, so lines and pagination are unaffected unless
     something actually changed. */
  function wrapMarked(text, font, size, width, prevText, compare, boldFont, showDel) {
    var out = [];
    if (!compare) {
      String(text == null ? "" : text).split("\n").forEach(function (para) {
        wrap(para, font, size, width).forEach(function (t) { out.push({ t: t, chg: false, segs: null }); });
      });
      return out;
    }
    var ops = diffOps(tokensOf(text), tokensOf(prevText));
    var paras = [[]];
    ops.forEach(function (o) {
      var cur = paras[paras.length - 1];
      if (o.w === BR) {
        if (o.k === "d") {
          /* a deleted break only splits when the paragraph so far is deleted words */
          if (showDel && cur.length && cur.every(function (t) { return t.k === "d"; })) paras.push([]);
        } else paras.push([]);
        return;
      }
      if (o.k === "d" && !showDel) return;
      cur.push({ s: o.w, k: o.k });
    });
    var sp = font.widthOfTextAtSize(" ", size);
    paras.forEach(function (toks) {
      var any = toks.some(function (t) { return t.k !== "s"; });
      if (!any) {
        wrap(toks.map(function (t) { return t.s; }).join(" "), font, size, width)
          .forEach(function (t) { out.push({ t: t, chg: false, segs: null }); });
        return;
      }
      var lines = [], cur = [], curW = 0;
      function flush() { if (cur.length) lines.push(cur); cur = []; curW = 0; }
      toks.forEach(function (t) {
        var fnt = t.k === "a" ? boldFont : font, ww = fnt.widthOfTextAtSize(t.s, size);
        if (ww > width) {
          flush();
          wrap(t.s, fnt, size, width).forEach(function (piece) { lines.push([{ s: piece, k: t.k }]); });
          return;
        }
        if (cur.length && curW + sp + ww > width) flush();
        curW += (cur.length ? sp : 0) + ww;
        cur.push({ s: t.s, k: t.k });
      });
      flush();
      lines.forEach(function (segs) {
        out.push({ t: segs.map(function (g) { return g.s; }).join(" "),
                   chg: segs.some(function (g) { return g.k === "a"; }), segs: segs });
      });
    });
    return out;
  }

  function numDiff(a, b) { return Number(a || 0) !== Number(b || 0); }

  /* What gets filed at Mark Confirmed, and compared against one rev later. */
  function snapshot(data) {
    return JSON.parse(JSON.stringify({ v: 1, po: data.po, vendor: data.vendor, lines: data.lines }));
  }


  /* ---------------------------------------------------------- change list
   *
   * What changed between the baseline and the current PO, as data: header
   * fields, the three notes boxes, and line by line. The approval copy prints
   * it as a Changes page and SiteLap can show the same list on screen.
   * Lines are matched by line number; a line whose part number is different
   * counts as the old part removed and the new part added. */
  function sumExt(lines) {
    return (lines || []).reduce(function (a, l) { return a + Number(l.ext || 0); }, 0);
  }
  function termsOfP(p) {
    return (String(p.terms || "").toLowerCase() === "other" && p.termsother) ? p.termsother : p.terms;
  }
  function addrOf(v) {
    return [v.addr1, v.addr2, v.city, [v.state, v.zip].filter(Boolean).join(" ")]
      .filter(function (x) { return norm(x); }).join(", ");
  }

  function computeChanges(data, prior) {
    var po = data.po || {}, pPo = prior.po || {}, v = data.vendor || {}, pv = prior.vendor || {};
    var header = [], notes = [], lines = [];
    function hdr(label, now, was) {
      if (norm(now) !== norm(was)) header.push({ label: label, now: norm(now) || "—", was: norm(was) || "—" });
    }
    hdr("Vendor", v.name, pv.name);
    hdr("Vendor address", addrOf(v), addrOf(pv));
    hdr("Vendor quote #", po.quote, pPo.quote);
    hdr("PO date", dLong(po.podate), dLong(pPo.podate));
    hdr("Payment terms", termsOfP(po), termsOfP(pPo));
    hdr("Delivery preference", po.shippref, pPo.shippref);
    hdr("Shipping method", po.shipmethod, pPo.shipmethod);

    var nb = blocksOf({ po: po }), pb = blocksOf({ po: pPo });
    nb.forEach(function (b, i) {
      if (norm(b.text) !== norm(pb[i].text)) notes.push({ label: b.label.join(" "), now: b.text, was: pb[i].text });
    });

    var priorBy = {}, curBy = {};
    (prior.lines || []).forEach(function (l) { priorBy[String(l.n)] = l; });
    (data.lines || []).forEach(function (ln) {
      var key = String(ln.n); curBy[key] = true;
      var pl = priorBy[key];
      if (!pl) { lines.push({ n: ln.n, kind: "added", now: ln, delta: Number(ln.ext || 0) }); return; }
      if (norm(pl.part) !== norm(ln.part)) {
        lines.push({ n: ln.n, kind: "removed", was: pl, delta: -Number(pl.ext || 0), replaced: true });
        lines.push({ n: ln.n, kind: "added", now: ln, delta: Number(ln.ext || 0), replaced: true });
        return;
      }
      var f = [];
      if (norm(ln.est) !== norm(pl.est)) f.push({ label: "Est. delivery", was: dShort(pl.est) || "—", now: dShort(ln.est) || "—" });
      if (numDiff(ln.qty, pl.qty)) f.push({ label: "Quantity", was: Number(pl.qty || 0).toFixed(2), now: Number(ln.qty || 0).toFixed(2) });
      if (norm(ln.uom) !== norm(pl.uom)) f.push({ label: "UOM", was: String(pl.uom || "—"), now: String(ln.uom || "—") });
      if (numDiff(ln.unit, pl.unit)) f.push({ label: "Unit price", was: money(pl.unit), now: money(ln.unit) });
      var dn = lineDescription(ln), dp = lineDescription(pl);
      if (norm(dn) !== norm(dp)) f.push({ label: "Description", redline: true, was: dp, now: dn });
      var delta = Number(ln.ext || 0) - Number(pl.ext || 0);
      if (f.length || Math.abs(delta) > 0.004) {
        lines.push({ n: ln.n, kind: "changed", part: ln.part, fields: f, delta: delta,
                     wasExt: Number(pl.ext || 0), nowExt: Number(ln.ext || 0) });
      }
    });
    (prior.lines || []).forEach(function (l) {
      if (!curBy[String(l.n)]) lines.push({ n: l.n, kind: "removed", was: l, delta: -Number(l.ext || 0) });
    });
    lines.sort(function (a, b) {
      var d = parseFloat(a.n) - parseFloat(b.n);
      if (d) return d;
      d = String(a.n).localeCompare(String(b.n), undefined, { numeric: true });
      if (d) return d;
      return (a.kind === "removed" ? 0 : 1) - (b.kind === "removed" ? 0 : 1);
    });

    var totalWas = sumExt(prior.lines);
    var totalNow = po.total != null ? Number(po.total) : sumExt(data.lines);
    return {
      rev: String(po.rev == null ? 0 : po.rev),
      prevRev: String(Number(po.rev == null ? 0 : po.rev) - 1),
      reason: String(po.reasonforchange || "").trim(),
      header: header, notes: notes, lines: lines,
      totalWas: totalWas, totalNow: totalNow, delta: totalNow - totalWas,
      counts: {
        added: lines.filter(function (l) { return l.kind === "added"; }).length,
        removed: lines.filter(function (l) { return l.kind === "removed"; }).length,
        changed: lines.filter(function (l) { return l.kind === "changed"; }).length
      },
      empty: !header.length && !notes.length && !lines.length
    };
  }

  function blocksOf(data) {
    var po = data.po || {};
    return [
      { label: ["Document", "Requirements"], text: (po.docreq || "").trim() },
      { label: ["Technical / QA", "Requirements"], text: (po.techreq || "").trim() },
      { label: ["Additional Notes"], text: (po.notes || "").trim() }
    ];
  }

  /* ------------------------------------------------------------------ build */

  function build(data, assets) {
    var L = assets.pdfLib;
    var rgb = L.rgb, degrees = L.degrees, setCharacterSpacing = L.setCharacterSpacing;

    var ACCENT = rgb(0.984, 0.682, 0.259);
    var ACCENT_DK = rgb(0.706, 0.439, 0.043);
    var INK = rgb(0.122, 0.247, 0.451);        /* #1F3F73 */
    var LABEL = rgb(0.435, 0.463, 0.522);
    var BODY_C = rgb(0.106, 0.122, 0.149);
    var ZEBRA = rgb(0.969, 0.973, 0.980);
    var CALLOUT = rgb(0.996, 0.973, 0.933);
    var HAIRLINE = rgb(0.851, 0.867, 0.890);
    var TOTAL_BG = rgb(0.976, 0.980, 0.988);
    var WHITE = rgb(1, 1, 1);
    var STAMP_C = rgb(0.55, 0.58, 0.62);
    var RED = rgb(0.80, 0.07, 0.07);          /* changed since the previous rev */

    return L.PDFDocument.create().then(function (doc) {
      doc.registerFontkit(assets.fontkit);
      return Promise.all([
        doc.embedFont(assets.inter400, { subset: true }),
        doc.embedFont(assets.inter500, { subset: true }),
        doc.embedFont(assets.inter600, { subset: true }),
        doc.embedFont(assets.inter700, { subset: true }),
        assets.logo ? doc.embedPng(assets.logo) : Promise.resolve(null)
      ]).then(function (e) {
        return draw(doc, { REG: e[0], MED: e[1], SEMI: e[2], BOLD: e[3] }, e[4]);
      });
    });

    function draw(doc, F, logo) {
      var REG = F.REG, MED = F.MED, SEMI = F.SEMI, BOLD = F.BOLD;
      var po = data.po || {}, vendor = data.vendor || {}, company = data.company || {};
      var rev = String(po.rev == null ? "0" : po.rev);
      var stamp = ("PO # " + po.number + " - " + String(vendor.name || "").toUpperCase() + "_REV" + rev).replace(/\s+/g, " ").trim();

      var revNo = Number(rev);
      var prior = (revNo >= 1 && data.prior && data.prior.po) ? data.prior : null;
      var pPo = prior ? (prior.po || {}) : {}, pVendor = prior ? (prior.vendor || {}) : {};
      function diff(cur, prev) { return !!prior && norm(cur) !== norm(prev); }
      function termsOf(p) {
        return (String(p.terms || "").toLowerCase() === "other" && p.termsother) ? p.termsother : p.terms;
      }

      var page = null;
      var APPROVAL = data.audience === "approval";     /* Tiago's copy: shows what the old values were */
      var changePages = [];

      /* ------------------------------------------------------------ pieces */

      function text(s, x, top, opts) {
        opts = opts || {};
        page.drawText(String(s == null ? "" : s), {
          x: x, y: y(top),
          font: opts.font || REG,
          size: opts.size || BODY_S,
          color: opts.color || BODY_C
        });
      }

      /* One line of marked text: added words red bold, deleted words (approval
         copy) grey and struck through, the rest as normal. */
      function drawSegs(line, x, top_) {
        if (!line.segs) { text(line.t, x, top_); return; }
        var sp = REG.widthOfTextAtSize(" ", BODY_S), cx = x;
        line.segs.forEach(function (g) {
          var f = g.k === "a" ? BOLD : REG;
          text(g.s, cx, top_, { font: f, color: g.k === "a" ? RED : (g.k === "d" ? STAMP_C : BODY_C) });
          var w_ = f.widthOfTextAtSize(g.s, BODY_S);
          if (g.k === "d") {
            page.drawLine({ start: { x: cx, y: y(top_ - 2.4) }, end: { x: cx + w_, y: y(top_ - 2.4) },
                            thickness: 0.5, color: STAMP_C });
          }
          cx += w_ + sp;
        });
      }

      function lsWidth(s, font, size, space) {
        return font.widthOfTextAtSize(s, size) + space * Math.max(s.length - 1, 0);
      }

      /* Character spacing is graphics state, not a drawText option: it is set
         with an operator and must be put back, or every later string inherits
         it. Same trap as the Python version, different API. */
      function lsDraw(s, x, top, font, size, color, space) {
        page.pushOperators(setCharacterSpacing(space));
        page.drawText(s, { x: x, y: y(top), font: font, size: size, color: color });
        page.pushOperators(setCharacterSpacing(0));
      }

      function caps(s, x, top, o) {
        o = o || {};
        var size = o.size || 6.2, space = o.space == null ? 0.7 : o.space;
        var font = o.font || MED, t = String(s).toUpperCase();
        var x0 = (o.align === "left") ? x : x - lsWidth(t, font, size, space);
        lsDraw(t, x0, top, font, size, o.color || LABEL, space);
      }

      function value(s, x, top, o) {
        o = o || {};
        text(s, x, top, { font: o.font || SEMI, size: o.size || 8.4, color: o.color || BODY_C });
      }

      /* value(), in red bold when it differs from the previous rev */
      function hv(s, x, top, changed, o) {
        o = o || {};
        value(s, x, top, changed ? { font: BOLD, size: o.size, color: RED } : o);
      }

      function rule(top, o) {
        o = o || {};
        page.drawLine({
          start: { x: o.x0 == null ? LEFT : o.x0, y: y(top) },
          end: { x: o.x1 == null ? RIGHT : o.x1, y: y(top) },
          thickness: o.w || 0.6,
          color: o.color || HAIRLINE
        });
      }

      function box(x, top, w, h, color) {
        page.drawRectangle({ x: x, y: y(top + h), width: w, height: h, color: color });
      }

      function section(label, top) {
        caps(label, LEFT, top, { size: 6.8, color: INK, align: "left", space: 1.1, font: SEMI });
        rule(top + 4.0, { color: ACCENT, w: 1.2 });
      }

      function revChip(cx, top) {
        var t = "REV " + rev;
        var w = lsWidth(t, SEMI, 7.0, 1.0) + 14;
        var h = 12.5, r = 6.2;
        /* pdf-lib's drawRectangle has square corners only, so the pill is an
           SVG path. Its coordinates run downward from the anchor. */
        page.drawSvgPath(
          "M " + r + " 0 H " + (w - r) +
          " A " + r + " " + r + " 0 0 1 " + w + " " + r +
          " V " + (h - r) +
          " A " + r + " " + r + " 0 0 1 " + (w - r) + " " + h +
          " H " + r +
          " A " + r + " " + r + " 0 0 1 0 " + (h - r) +
          " V " + r +
          " A " + r + " " + r + " 0 0 1 " + r + " 0 Z",
          { x: cx, y: y(top), color: ACCENT, borderWidth: 0 }
        );
        lsDraw(t, cx + 7, top + 8.8, SEMI, 7.0, rgb(0.25, 0.15, 0.02), 1.0);
      }

      /* ----------------------------------------------------------- headers */

      function masthead() {
        if (logo) {
          page.drawImage(logo, { x: 28.0, y: y(78.0), width: 88.3, height: 57.0 });
        }
        lsDraw("PURCHASE ORDER", 150.0, 62, SEMI, 17, INK, 1.6);

        var name = String(company.name || "");
        text(name, RIGHT - SEMI.widthOfTextAtSize(name, 8.6), 31, { font: SEMI, size: 8.6, color: INK });
        [company.ship_to, company.city_line, company.web, company.phone].forEach(function (line, i) {
          var s = String(line || "");
          text(s, RIGHT - REG.widthOfTextAtSize(s, 7.0), 42.0 + i * 9.0, { size: 7.0, color: LABEL });
        });
      }

      function idRow(top, lineRange) {
        caps("PO Number", 92.6, top + 2.0);
        value(po.number, 103.0, top + 11.0, { size: 16, font: BOLD, color: INK });
        revChip(103.0 + BOLD.widthOfTextAtSize(String(po.number || ""), 16) + 10.0, top + 1.0);

        caps("APEX Job #", 508.0, top + 2.0);
        value(po.job, 520.0, top + 11.0, { size: 10, font: BOLD, color: INK });

        if (lineRange) {
          caps(lineRange, PAGE_W / 2 - 40, top + 11.0, { size: 6.6, align: "left" });
        }
      }

      function detailBlock() {
        section("Vendor", 116.0);
        caps("Vendor", 92.6, 132.0);   hv(vendor.name, 103.0, 132.0, diff(vendor.name, pVendor.name));
        caps("Address", 92.6, 146.0);  hv(vendor.addr1, 103.0, 146.0, diff(vendor.addr1, pVendor.addr1));
        if (vendor.addr2) hv(vendor.addr2, 103.0, 157.0, diff(vendor.addr2, pVendor.addr2));
        caps("City", 92.6, 170.0);     hv(vendor.city, 103.0, 170.0, diff(vendor.city, pVendor.city));
        caps("State", 92.6, 184.0);    hv(vendor.state, 103.0, 184.0, diff(vendor.state, pVendor.state));
        caps("Zip", 175.0, 184.0);     hv(vendor.zip, 186.0, 184.0, diff(vendor.zip, pVendor.zip));

        caps("Vendor Quote #", 336.0, 132.0);  hv(po.quote, 346.0, 132.0, diff(po.quote, pPo.quote));
        var terms = termsOf(po);
        caps("Payment Terms", 336.0, 146.0);   hv(terms, 346.0, 146.0, diff(terms, termsOf(pPo)));

        caps("PO Date", 520.0, 132.0);         hv(dLong(po.podate), 530.0, 132.0, diff(po.podate, pPo.podate));
        if (po.revdate) {
          caps("PO Rev Date", 520.0, 146.0);   value(dLong(po.revdate), 530.0, 146.0);
        }

          if (po.reasonforchange) {
            caps("Rev Reason", 336.0, 160.0);
            var rrTxt = po.reasonforchange.replace(/\s+/g, " ").trim();
            var rrLines = [], rrCur = "";
            rrTxt.split(" ").forEach(function (w) {
              if ((rrCur ? rrCur + " " + w : w).length <= 55) rrCur = rrCur ? rrCur + " " + w : w;
              else { if (rrCur) rrLines.push(rrCur); rrCur = w; }
            });
            if (rrCur) rrLines.push(rrCur);
            if (rrLines.length > 3) { rrLines = rrLines.slice(0, 3); rrLines[2] = rrLines[2].slice(0, 52) + "..."; }
            rrLines.forEach(function (ln, i) { value(ln, 346.0, 160.0 + i * 10.0); });
          }

        section("Shipping", 200.0);
        caps("Delivery Preference", 336.0, 217.0); hv(po.shippref || "—", 346.0, 217.0, diff(po.shippref, pPo.shippref));
        caps("Shipping Method", 336.0, 232.0);     hv(po.shipmethod || "—", 346.0, 232.0, diff(po.shipmethod, pPo.shipmethod));
        caps("Ship To", 92.6, 217.0);
        value(String(company.ship_to || "").replace("SHIP TO: ", ""), 103.0, 217.0,
              { font: REG, size: 7.8 });
        value(company.city_line, 103.0, 228.0, { font: REG, size: 7.8 });

        return requirementBlocks(REQ_TOP);
      }

      function requirementBlocks(top) {
        var any = false;
        var pBlocks = prior ? blocksOf({ po: pPo }) : null;
        blocksOf(data).forEach(function (b, bi) {
          if (!b.text) return;
          any = true;
          var body = wrapMarked(b.text, REG, BODY_S, 448.0, pBlocks ? pBlocks[bi].text : "", !!prior, BOLD, APPROVAL);
          var h = Math.max(body.length, b.label.length) * LINE_H + 7.0;

          box(LEFT, top, RIGHT - LEFT, h, CALLOUT);
          box(LEFT, top, 2.6, h, ACCENT);

          b.label.forEach(function (lab, i) {
            caps(lab, 118.0, top + 11.5 + i * LINE_H, { size: 6.2, color: ACCENT_DK });
          });
          body.forEach(function (line, i) {
            drawSegs(line, 128.0, top + 11.5 + i * LINE_H);
          });
          top += h + 3.0;
        });
        return top + (any ? 2.0 : 0.0);
      }

      function tableHead(top) {
        box(LEFT, top, RIGHT - LEFT, 15.0, INK);
        var heads = [["li", "LI"], ["est", "Est. Del."], ["part", "Part Number"],
                     ["desc", "Description"], ["qty", "Qty"], ["uom", "UOM"],
                     ["unit", "Unit Price"], ["ext", "Ext. Price"]];
        heads.forEach(function (h) {
          var col = COLS[h[0]], t = h[1].toUpperCase();
          var w = lsWidth(t, SEMI, 6.4, 0.9), hx;
          if (h[0] === "unit" || h[0] === "ext") hx = col[1] - 12 - w;
          else if (h[0] === "part" || h[0] === "desc") hx = col[0] + 4;
          else hx = (col[0] + col[1]) / 2 - w / 2;
          lsDraw(t, hx, top + 10.2, SEMI, 6.4, WHITE, 0.9);
        });
        return top + 15.0 + 9.0;
      }

      function startPage(first, lineRange, withTable) {
        page = doc.addPage([PAGE_W, PAGE_H]);
        if (first) {
          masthead();
          idRow(80.0);
          rule(104.0, { color: ACCENT, w: 1.6 });
          return tableHead(detailBlock() + 8.0);
        }
        idRow(34.0, lineRange);
        rule(62.0, { color: ACCENT, w: 1.6 });
        return withTable ? tableHead(76.0) : CONTINUATION_TOP;
      }

      /* -------------------------------------------------------- pagination */

      /* Lines to print: the current ones, plus — from Rev 1 — any line the
         previous rev had that this one no longer does, in line-number order. */
      var priorBy = {}, curBy = {};
      if (prior) (prior.lines || []).forEach(function (l) { priorBy[String(l.n)] = l; });
      var sheetRows = (data.lines || []).map(function (ln) {
        curBy[String(ln.n)] = true;
        var pv = priorBy[String(ln.n)] || null;
        return { ln: ln, prev: pv, isNew: !!prior && !pv, removed: false };
      });
      if (prior) {
        var gone = (prior.lines || []).filter(function (l) { return !curBy[String(l.n)]; });
        if (gone.length) {
          gone.forEach(function (l) { sheetRows.push({ ln: l, prev: null, isNew: false, removed: true }); });
          sheetRows.sort(function (a, b) {
            var d = parseFloat(a.ln.n) - parseFloat(b.ln.n);
            return d || String(a.ln.n).localeCompare(String(b.ln.n), undefined, { numeric: true });
          });
        }
      }

      function cellChg(ln, pv_) {
        return !!pv_ && {
          est: norm(ln.est) !== norm(pv_.est),
          part: norm(ln.part) !== norm(pv_.part),
          qty: numDiff(ln.qty, pv_.qty),
          uom: norm(ln.uom) !== norm(pv_.uom),
          unit: numDiff(ln.unit, pv_.unit),
          ext: numDiff(ln.ext, pv_.ext)
        };
      }

      var measured = sheetRows.map(function (r) {
        var ln = r.ln;
        var cc = APPROVAL ? cellChg(ln, r.prev) : null;
        var desc = wrapMarked(lineDescription(ln), REG, BODY_S, COLS.desc[1] - COLS.desc[0] - 10,
                              r.prev ? lineDescription(r.prev) : "", !!r.prev, BOLD, APPROVAL);
        var part = wrap(ln.part, REG, BODY_S, COLS.part[1] - COLS.part[0] - 8);
        var anyCell = !!cc && (cc.est || cc.qty || cc.uom || cc.unit || cc.ext);
        return { ln: ln, row: r, desc: desc, part: part, cc: cc,
                 rows: Math.max(desc.length, part.length + (cc && cc.part ? 1 : 0), anyCell ? 2 : 1, 1) };
      });

      var firstTop = REQ_TOP + requirementsHeight(data, REG) + 8.0 + 24.0;
      var pages = [[]], t = firstTop;
      measured.forEach(function (m, idx) {
        var h = m.rows * LINE_H + 8.0;
        if (pages[pages.length - 1].length && t + h > BOTTOM_LIMIT) {
          pages.push([]);
          t = CONTINUATION_TOP;
        }
        pages[pages.length - 1].push(idx);
        t += h;
      });
      if (t + 46 > BOTTOM_LIMIT) pages.push([]);

      function pageRange(i) {
        var idxs = pages[i];
        if (!idxs.length) return null;
        var a = measured[idxs[0]].ln.n, b = measured[idxs[idxs.length - 1]].ln.n;
        return idxs.length === 1 ? "Line " + a : "Lines " + a + "–" + b;
      }

      /* -------------------------------------------------------------- draw */

      var top = startPage(true, null, true);
      var zebra = 0, pageIdx = 0;

      measured.forEach(function (m, i) {
        var h = m.rows * LINE_H + 8.0;
        if (pages[pageIdx].indexOf(i) === -1) {
          pageIdx += 1;
          top = startPage(false, pageRange(pageIdx), pages[pageIdx].length > 0);
          zebra = 0;
        }
        if (zebra % 2 === 1) box(LEFT, top - 4.0, RIGHT - LEFT, h, ZEBRA);

        var ln = m.ln, r = m.row, pv = r.prev;
        var all_red = r.isNew || r.removed;       /* every cell of a new or removed line */
        function flag(a, b, numeric) {
          if (all_red) return true;
          if (!pv) return false;
          return numeric ? numDiff(a, b) : norm(a) !== norm(b);
        }
        /* One place that draws a cell, so changed / new / removed are styled the
           same way everywhere: red bold for changed or new, red struck through
           for removed. */
        function put(s_, x, top_, font, chg) {
          var f = (chg && !r.removed) ? BOLD : font;
          text(s_, x, top_, { font: f, color: chg ? RED : BODY_C });
          if (r.removed && s_) {
            var w_ = f.widthOfTextAtSize(s_, BODY_S);
            page.drawLine({ start: { x: x, y: y(top_ - 2.4) }, end: { x: x + w_, y: y(top_ - 2.4) },
                            thickness: 0.6, color: RED });
          }
        }
        function centred(s_, col, top_, font, chg) {
          var f = (chg && !r.removed) ? BOLD : font;
          put(s_, (col[0] + col[1]) / 2 - f.widthOfTextAtSize(s_, BODY_S) / 2, top_, font, chg);
        }
        function right(s_, x, top_, font, chg) {
          var f = (chg && !r.removed) ? BOLD : font;
          put(s_, x - f.widthOfTextAtSize(s_, BODY_S), top_, font, chg);
        }

        centred(String(ln.n == null ? "" : ln.n), COLS.li, top, REG, all_red);
        if (all_red) {
          var tag = r.isNew ? "NEW" : "REMOVED", tw = lsWidth(tag, SEMI, 4.6, 0.4);
          lsDraw(tag, (COLS.li[0] + COLS.li[1]) / 2 - tw / 2, top + 11.0, SEMI, 4.6, RED, 0.4);
        }
        centred(dShort(ln.est), COLS.est, top, REG, flag(ln.est, pv && pv.est));
        var partChg = flag(ln.part, pv && pv.part);
        m.part.forEach(function (line, j) { put(line, COLS.part[0] + 4, top + j * LINE_H, MED, partChg); });
        m.desc.forEach(function (line, j) {
          if (!all_red && line.segs) drawSegs(line, COLS.desc[0] + 4, top + j * LINE_H);
          else put(line.t, COLS.desc[0] + 4, top + j * LINE_H, REG, all_red);
        });
        centred(ln.qty == null ? "" : Number(ln.qty).toFixed(2), COLS.qty, top, REG, flag(ln.qty, pv && pv.qty, true));
        centred(String(ln.uom || ""), COLS.uom, top, REG, flag(ln.uom, pv && pv.uom));
        right(money(ln.unit), COLS.unit[1] - 12, top, REG, flag(ln.unit, pv && pv.unit, true));
        right(money(ln.ext), COLS.ext[1] - 12, top, MED, flag(ln.ext, pv && pv.ext, true));

        /* Approval copy: what each changed cell used to say, small, grey, struck through. */
        if (APPROVAL && m.cc && !all_red) {
          var cc_ = m.cc, ot = top + LINE_H;
          function was_(s_, x_) {
            if (!s_) return;
            text(s_, x_, ot, { size: 6.2, color: STAMP_C });
            page.drawLine({ start: { x: x_, y: y(ot - 2.0) }, end: { x: x_ + REG.widthOfTextAtSize(s_, 6.2), y: y(ot - 2.0) },
                            thickness: 0.5, color: STAMP_C });
          }
          function wasC(s_, col) { was_(s_, (col[0] + col[1]) / 2 - REG.widthOfTextAtSize(s_, 6.2) / 2); }
          if (cc_.est) wasC(dShort(pv.est), COLS.est);
          if (cc_.qty) wasC(pv.qty == null ? "" : Number(pv.qty).toFixed(2), COLS.qty);
          if (cc_.uom) wasC(String(pv.uom || ""), COLS.uom);
          if (cc_.unit) { var u_ = money(pv.unit); was_(u_, COLS.unit[1] - 12 - REG.widthOfTextAtSize(u_, 6.2)); }
          if (cc_.ext) { var e_ = money(pv.ext); was_(e_, COLS.ext[1] - 12 - REG.widthOfTextAtSize(e_, 6.2)); }
          if (cc_.part) {
            ot = top + m.part.length * LINE_H;
            was_(pv.part, COLS.part[0] + 4);
          }
        }

        top += h;
        zebra += 1;
      });

      /* ----------------------------------------------------------- PO total */

      if (pageIdx < pages.length - 1) {
        pageIdx += 1;
        top = startPage(false, pageRange(pageIdx), pages[pageIdx].length > 0);
      }

      var total = po.total;
      if (total == null) {
        total = (data.lines || []).reduce(function (s, l) { return s + Number(l.ext || 0); }, 0);
      }
      top += 6.0;
      var boxX = COLS.unit[0] - 40;
      rule(top, { x0: boxX, color: ACCENT, w: 1.6 });
      box(boxX, top, RIGHT - boxX, 26, TOTAL_BG);
      caps("PO Total", COLS.unit[1] - 12, top + 17.0, { size: 7.0, color: LABEL, space: 1.0 });
      var tv = money(total);
      var priorTotal = prior ? (prior.lines || []).reduce(function (a, l) { return a + Number(l.ext || 0); }, 0) : 0;
      var totalChg = !!prior && Math.abs(Number(total) - priorTotal) > 0.004;
      text(tv, RIGHT - 12 - BOLD.widthOfTextAtSize(tv, 12), top + 17.5,
           { font: BOLD, size: 12, color: totalChg ? RED : INK });

      /* --------------------------------------------- side stamp and footers */

      if (prior && APPROVAL) drawChangePages();

      var all = doc.getPages();
      var ident = "PO " + po.number + " · Job " + po.job;
      all.forEach(function (pg, i) {
        page = pg;
        /* Reads top-to-bottom, the way Annie asked for it: pdf-lib's positive
           rotation runs the text upward, so this is -90 and the anchor is the
           TOP of the run, not the bottom. */
        pg.drawText(stamp, {
          x: PAGE_W - 22, y: y(430) + REG.widthOfTextAtSize(stamp, 15) / 2,
          font: REG, size: 12, color: STAMP_C, rotate: degrees(-90)
        });
        rule(752);
        text(ident, LEFT, 763, { size: 7.0, color: LABEL });
        var pn = "Page " + (i + 1) + " of " + all.length;
        text(pn, RIGHT - REG.widthOfTextAtSize(pn, 7.0), 763, { size: 7.0, color: LABEL });
        if (changePages.indexOf(pg) >= 0) {
          var lg0 = "FOR APPROVAL ONLY  ·  not part of the vendor copy";
          text(lg0, PAGE_W / 2 - MED.widthOfTextAtSize(lg0, 7.0) / 2, 763, { font: MED, size: 7.0, color: ACCENT_DK });
        } else if (prior) {
          var lg = APPROVAL
            ? "Red = changed from Rev " + (revNo - 1) + "  ·  grey struck-through = was  ·  NEW = added  ·  red struck-through = removed"
            : "Red = changed from Rev " + (revNo - 1) + "  ·  NEW = added  ·  struck through = removed";
          text(lg, PAGE_W / 2 - MED.widthOfTextAtSize(lg, 7.0) / 2, 763, { font: MED, size: 7.0, color: RED });
        }
      });


      /* ----------------------------------------------- Changes page(s), approval copy only */

      function drawChangePages() {
        var ch = computeChanges(data, prior);
        var cIdx = 0, top;
        var X = { line: 22, what: 58, was: 154, now: 308, eff: RIGHT - 6 };
        var WCOL = 142, WIDE = 296;

        function newPage(first) {
          page = doc.insertPage(cIdx++, [PAGE_W, PAGE_H]);
          changePages.push(page);
          if (first) {
            caps("Change summary for approval", LEFT, 38, { size: 6.8, color: ACCENT_DK, align: "left", space: 1.1, font: SEMI });
            text("Changes from Rev " + ch.prevRev + " to Rev " + ch.rev, LEFT, 60, { font: BOLD, size: 17, color: INK });
            text("PO # " + po.number + "  ·  " + String(vendor.name || "") + "  ·  Job " + po.job, LEFT, 76, { size: 8.4, color: LABEL, font: MED });
            box(LEFT, 86, RIGHT - LEFT, 18, CALLOUT);
            box(LEFT, 86, 2.6, 18, ACCENT);
            text("For approval only. This page is not part of the copy that goes to the vendor.", LEFT + 10, 98, { size: 7.6, font: MED, color: ACCENT_DK });
            return 114;
          }
          text("Changes from Rev " + ch.prevRev + " to Rev " + ch.rev + "  (continued)", LEFT, 48, { font: BOLD, size: 11, color: INK });
          text("PO # " + po.number, LEFT, 61, { size: 7.6, color: LABEL, font: MED });
          return 76;
        }
        function ensure(h, headFn) {
          if (top + h <= BOTTOM_LIMIT) return;
          top = newPage(false);
          if (headFn) top = headFn(top);
        }
        function signed(n) { return (n < 0 ? "−" : "+") + money(Math.abs(n)); }

        top = newPage(true);

        /* cost box */
        var bh = 40;
        box(LEFT, top, RIGHT - LEFT, bh, TOTAL_BG);
        rule(top, { color: ACCENT, w: 1.4 });
        var cols3 = [LEFT + 14, LEFT + 150, LEFT + 286];
        caps("Rev " + ch.prevRev + " total", cols3[0], top + 14, { size: 6.2, align: "left" });
        text(money(ch.totalWas), cols3[0], top + 30, { font: BOLD, size: 12, color: BODY_C });
        caps("Rev " + ch.rev + " total", cols3[1], top + 14, { size: 6.2, align: "left" });
        text(money(ch.totalNow), cols3[1], top + 30, { font: BOLD, size: 12, color: BODY_C });
        caps("Change", cols3[2], top + 14, { size: 6.2, align: "left" });
        text(Math.abs(ch.delta) < 0.005 ? "$0.00" : signed(ch.delta), cols3[2], top + 30,
             { font: BOLD, size: 12, color: Math.abs(ch.delta) < 0.005 ? INK : RED });
        var cnt = [];
        if (ch.counts.changed) cnt.push(ch.counts.changed + " line" + (ch.counts.changed === 1 ? "" : "s") + " changed");
        if (ch.counts.added) cnt.push(ch.counts.added + " added");
        if (ch.counts.removed) cnt.push(ch.counts.removed + " removed");
        if (ch.header.length || ch.notes.length) cnt.push("order information changed");
        var ct = cnt.length ? cnt.join("  ·  ") : "No changes";
        text(ct, RIGHT - 12 - MED.widthOfTextAtSize(ct, 7.6), top + 30, { font: MED, size: 7.6, color: LABEL });
        top += bh + 10;

        /* reason */
        if (ch.reason) {
          var rl = wrap(ch.reason, REG, 7.8, RIGHT - LEFT - 24);
          var rh = rl.length * 10.5 + 22;
          box(LEFT, top, RIGHT - LEFT, rh, CALLOUT);
          box(LEFT, top, 2.6, rh, ACCENT);
          caps("Reason for change", LEFT + 12, top + 12, { size: 6.2, align: "left", color: ACCENT_DK });
          rl.forEach(function (t, i) { text(t, LEFT + 12, top + 24 + i * 10.5, { size: 7.8 }); });
          top += rh + 10;
        }

        if (ch.empty) {
          text("Nothing on this PO differs from Rev " + ch.prevRev + ".", LEFT, top + 10, { size: 8.4, color: LABEL });
          return;
        }

        function tableHead(t) {
          box(LEFT, t, RIGHT - LEFT, 14, INK);
          caps("Line", X.line, t + 9.5, { size: 5.8, color: WHITE, align: "left" });
          caps("What", X.what, t + 9.5, { size: 5.8, color: WHITE, align: "left" });
          caps("Was", X.was, t + 9.5, { size: 5.8, color: WHITE, align: "left" });
          caps("Now", X.now, t + 9.5, { size: 5.8, color: WHITE, align: "left" });
          caps("Cost effect", X.eff, t + 9.5, { size: 5.8, color: WHITE });
          return t + 14 + 8;
        }
        /* Only the lines that actually changed, not the whole description again. */
        function redlineLines(f, width) {
          var all_ = wrapMarked(f.now, REG, BODY_S, width, f.was, true, BOLD, true);
          var only = all_.filter(function (l) { return l.segs && l.segs.some(function (g) { return g.k !== "s"; }); });
          return only.length ? only : all_;
        }
        function drawRedline(f, x, t, width) {
          var ls = redlineLines(f, width);
          ls.forEach(function (line, i) { drawSegs(line, x, t + i * LINE_H); });
          return ls.length;
        }
        function itemRow(n, rows, effect) {
          /* rows: [{what, was, now, nowRed, redline: field}] */
          var first = true, used = 0;
          rows.forEach(function (r) {
            var wl = r.redline ? null : wrap(r.was || "", REG, BODY_S, WCOL);
            var nl = r.redline ? null : wrap(r.now || "", REG, BODY_S, WCOL);
            var h = r.redline
              ? redlineLines(r.redline, WIDE).length
              : Math.max(wl.length, nl.length, 1);
            ensure(h * LINE_H + 6, tableHead);
            if (first) text(String(n), X.line, top, { font: SEMI });
            text(r.what, X.what, top, { font: r.tag ? BOLD : MED, color: r.tag ? RED : BODY_C, size: r.tag ? 6.8 : BODY_S });
            if (r.redline) drawRedline(r.redline, X.was, top, WIDE);
            else {
              wl.forEach(function (t_, i) {
                text(t_, X.was, top + i * LINE_H, { color: r.was === "—" ? STAMP_C : BODY_C });
              });
              nl.forEach(function (t_, i) {
                text(t_, X.now, top + i * LINE_H, { font: BOLD, color: r.now === "—" ? STAMP_C : RED });
              });
            }
            if (first && effect != null) {
              var es = Math.abs(effect) < 0.005 ? "—" : signed(effect);
              text(es, X.eff - MED.widthOfTextAtSize(es, BODY_S), top, { font: MED, color: Math.abs(effect) < 0.005 ? STAMP_C : RED });
            }
            first = false;
            top += h * LINE_H + 3;
            used += h;
          });
          top += 3;
          rule(top - 2, { color: HAIRLINE, w: 0.5 });
          top += 3;
        }
        function lineSummary(l) {
          return String(l.part || "") + "\n" + Number(l.qty || 0).toFixed(2) + " " + String(l.uom || "") +
                 " × " + money(l.unit) + " = " + money(l.ext);
        }

        /* order information */
        if (ch.header.length || ch.notes.length) {
          ensure(40, null);
          section("Order information", top); top += 14;
          top = tableHead(top);
          ch.header.forEach(function (h) {
            itemRow("", [{ what: h.label, was: h.was, now: h.now }], null);
          });
          ch.notes.forEach(function (n) {
            itemRow("", [{ what: n.label, redline: { was: n.was, now: n.now } }], null);
          });
          top += 4;
        }

        /* line items */
        if (ch.lines.length) {
          ensure(50, null);
          section("Line items", top); top += 14;
          top = tableHead(top);
          ch.lines.forEach(function (l) {
            if (l.kind === "added") {
              itemRow(l.n, [{ what: l.replaced ? "NEW PART" : "ADDED", tag: true, was: "—",
                              now: lineSummary(l.now) }], l.delta);
            } else if (l.kind === "removed") {
              itemRow(l.n, [{ what: "REMOVED", tag: true, was: lineSummary(l.was), now: "—" }], l.delta);
            } else {
              var rows = l.fields.map(function (f) {
                return f.redline ? { what: f.label, redline: f } : { what: f.label, was: f.was, now: f.now };
              });
              if (!rows.length) rows.push({ what: "Line total", was: money(l.wasExt), now: money(l.nowExt) });
              itemRow(l.n, rows, l.delta);
            }
          });
        }
      }

      doc.setTitle("PO " + po.number + " - " +
                   String(vendor.name || "").toUpperCase() + "_REV" + rev);
      return doc.save();
    }
  }

  function filenameFor(data) {
    return "PO # " + data.po.number + " - " +
           String(data.vendor.name || "").toUpperCase() +
           "_REV" + String(data.po.rev == null ? "0" : data.po.rev) + ".pdf";
  }

  return { build: build, filenameFor: filenameFor, wrap: wrap, money: money,
           lineDescription: lineDescription, snapshot: snapshot, computeChanges: computeChanges };
});
/*  APEX SiteLap Blue — Preview PO
 *  Web resource: crf9c_/previewpo.js
 *  Command:      Purchase main form  →  APEXPreviewPO.run   (parameter: PrimaryControl)
 *
 *  Builds the PO sheet from the record in front of you and opens it. Writes
 *  nothing, files nothing, changes no stage — stage 2 of the issuance flow is
 *  an action you can leave freely, so it is a button, not a status.
 *
 *  Depends on four web resources, all served from this environment (nothing is
 *  fetched from the internet at run time):
 *      crf9c_/lib/pdf-lib.min.js
 *      crf9c_/lib/fontkit.umd.min.js
 *      crf9c_/lib/inter-{400,500,600,700}.js
 *      crf9c_/img/apex-po-logo.png
 *  and on APEXPOSheet, which is appended to this file at deploy time.
 */
(function () {
  "use strict";

  /* APEX's own letterhead. Constants, not data: these belong to the sheet, not
     to any PO, and there is no table that holds them. */
  var COMPANY = {
    name: "APEX Manufactured Solutions, LLC",
    ship_to: "SHIP TO: 13720 FM529, BLDG 500",
    city_line: "Houston, Texas 77041",
    web: "www.apexskids.com",
    phone: "(832) 568-7019 (Main)   (832) 346-3453 (Fax)"
  };

  var LIB = "/WebResources/crf9c_/lib/";
  var LOGO = "/WebResources/crf9c_/img/apex-po-logo.png";
  var API = "/api/data/v9.2/";

  /* ---------------------------------------------------------------- loading */

  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = url;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error(url.split("/").pop() + " did not load")); };
      document.head.appendChild(s);
    });
  }

  function bytesFromB64(b64) {
    var bin = atob(b64);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  var assetsPromise = null;
  function loadAssets() {
    if (assetsPromise) return assetsPromise;       /* once per session, then cached */
    assetsPromise = Promise.resolve()
      .then(function () {
        var need = [];
        if (!window.PDFLib) need.push(loadScript(LIB + "pdf-lib.min.js"));
        if (!window.fontkit) need.push(loadScript(LIB + "fontkit.umd.min.js"));
        ["400", "500", "600", "700"].forEach(function (w) {
          if (!(window.APEXFonts && window.APEXFonts[w])) need.push(loadScript(LIB + "inter-" + w + ".js"));
        });
        return Promise.all(need);
      })
      .then(function () { return fetch(LOGO); })
      .then(function (r) {
        if (!r.ok) throw new Error("the APEX logo web resource is missing");
        return r.arrayBuffer();
      })
      .then(function (buf) {
        if (!window.PDFLib || !window.fontkit) throw new Error("the PDF libraries did not load");
        return {
          pdfLib: window.PDFLib,
          fontkit: window.fontkit,
          inter400: bytesFromB64(window.APEXFonts["400"]),
          inter500: bytesFromB64(window.APEXFonts["500"]),
          inter600: bytesFromB64(window.APEXFonts["600"]),
          inter700: bytesFromB64(window.APEXFonts["700"]),
          logo: new Uint8Array(buf)
        };
      })
      .catch(function (e) { assetsPromise = null; throw e; });   /* let a retry work */
    return assetsPromise;
  }

  /* ------------------------------------------------------------------- data */

  function getJson(url) {
    return fetch(url, {
      headers: { Accept: "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0",
                 Prefer: 'odata.include-annotations="*"' }
    }).then(function (r) {
      if (!r.ok) return r.json().then(function (j) {
        throw new Error((j.error && j.error.message) || ("HTTP " + r.status));
      });
      return r.json();
    });
  }

  var FMT = "@OData.Community.Display.V1.FormattedValue";

  /* A choice prints as its label, never its number. */
  function label(row, col) {
    var v = row[col + FMT];
    return v == null ? "" : String(v);
  }

  function dateOnly(v) {
    return v ? String(v).slice(0, 10) : null;
  }

  function loadPO(poId) {
    var head, vendor;
    return getJson(API + "crf9c_purchases(" + poId + ")")
      .then(function (h) {
        head = h;
        var vid = h._crf9c_vendor_value;
        return vid ? getJson(API + "crf9c_vendors(" + vid + ")") : null;
      })
      .then(function (v) {
        vendor = v || {};
        return getJson(API + "crf9c_purchaselineitems" +
          "?$filter=_crf9c_po_value eq " + poId + " and crf9c_status ne 241490003" +
          "&$select=crf9c_newcolumn,crf9c_estdeliverydate,crf9c_partnumber,crf9c_description," +
          "crf9c_qty,crf9c_uom,crf9c_unitprice,crf9c_extpricecalc," +
          "crf9c_purchaselineitemid,crf9c_docsrequired,crf9c_documenttypesrequired,crf9c_documentrequirements" +
          "&$orderby=crf9c_newcolumn asc");
      }) .then(function (lines) { return getJson(API + "crf9c_linedocumentrequirements?$select=crf9c_name,crf9c_description,_crf9c_purchaseline_value&$filter=" + encodeURIComponent("crf9c_PurchaseLine/_crf9c_po_value eq " + poId) + "&$top=2000").then(function (rq) { lines.__rq = rq.value || []; return lines; }).catch(function () { lines.__rq = []; return lines; }); }) .then(function (lines) { var terms = label(head, "crf9c_terms");
        return {
          company: COMPANY,
          po: {
            number: head.crf9c_newcolumn || "",
            job: head["_crf9c_job_value" + FMT] || "",
            podate: dateOnly(head.crf9c_podate),
            rev: head.crf9c_rev == null ? "0" : String(head.crf9c_rev),
            revdate: dateOnly(head.crf9c_revdate),
            reasonforchange: head.crf9c_reasonforchange == null ? "" : String(head.crf9c_reasonforchange),
            quote: head.crf9c_quotenumber || "",
            terms: terms,
            termsother: head.crf9c_termsother || null,
            shippref: label(head, "crf9c_shippreference"),
            shipmethod: label(head, "crf9c_shipmethod"),
            docreq: head.crf9c_docrequirements || "",
            techreq: head.crf9c_technicalrequirements || "",
            notes: head.crf9c_additionalnotes || "",
            total: null                     /* summed from the lines that print */
          },
          vendor: {
            name: vendor.crf9c_newcolumn || "",
            addr1: vendor.crf9c_addressline1 || "",
            addr2: vendor.crf9c_addressline2 || "",
            city: vendor.crf9c_city || "",
            state: label(vendor, "crf9c_state") || vendor.crf9c_state || "",
            zip: vendor.crf9c_zip || ""
          },
          lines: (lines.value || []).map(function (l) {
            return {
              n: l.crf9c_newcolumn || "",
              est: dateOnly(l.crf9c_estdeliverydate),
              part: l.crf9c_partnumber || "",
              desc: l.crf9c_description || "",
              qty: l.crf9c_qty,
              uom: label(l, "crf9c_uom") || l.crf9c_uom || "",
              unit: l.crf9c_unitprice,
              ext: l.crf9c_extpricecalc,
              /* Document requirement, built by the sheet rather than typed */
              docsreq: l.crf9c_docsrequired === true,
              doctypes: label(l, "crf9c_documenttypesrequired"),
              docreqtext: l.crf9c_documentrequirements || "", reqdocs: (lines.__rq || []).filter(function (r) { return r._crf9c_purchaseline_value === l.crf9c_purchaselineitemid; }).map(function (r) { var d = String(r.crf9c_description || "").trim(); return d && /^other$/i.test(String(r.crf9c_name || "").trim()) ? d : String(r.crf9c_name || "").trim(); }) };
          })
        };
      });
  }

  /* ----------------------------------------------------------------- baseline */

  /* Filed by Mark Confirmed, one per rev: what the vendor was last sent at that
     rev. The next rev is printed against it. Kept as a note beside the packages. */
  function baselineName(number, rev) {
    return "PO # " + number + "_REV" + rev + "_BASELINE.json";
  }

  /* The baseline for the rev before this one, or null — Rev 0 has none, and a PO
     confirmed before this existed has none either. Never throws: a missing
     baseline means no highlighting, not no PO. */
  function loadBaseline(poId, number, rev) {
    var k = Number(rev) - 1;
    if (!(k >= 0)) return Promise.resolve(null);
    var name = baselineName(number, k);
    return getJson(API + "annotations?$select=annotationid&$filter=_objectid_value eq " + poId +
                   " and isdocument eq true and filename eq '" + encodeURIComponent(name) + "'")
      .then(function (r) {
        var row = (r.value || [])[0];
        if (!row) return null;
        return getJson(API + "annotations(" + row.annotationid + ")?$select=documentbody")
          .then(function (n) {
            var snap = JSON.parse(new TextDecoder("utf-8").decode(bytesFromB64(n.documentbody)));
            return (snap && snap.po && Array.isArray(snap.lines)) ? snap : null;
          });
      })
      .catch(function () { return null; });
  }

  /* ------------------------------------------------------------------- open */

  /* Opened as a blob in a new tab rather than downloaded: Preview writes
     nothing and should leave nothing behind, including in Downloads. */
  function openPdf(bytes, filename) {
    var blob = new Blob([bytes], { type: "application/pdf" });
    var url = URL.createObjectURL(blob);
    var w = window.open(url, "_blank");
    if (!w) {
      /* Pop-up blocked — fall back to a click the browser will honour. */
      var a = document.createElement("a");
      a.href = url; a.download = filename; a.style.display = "none";
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
    }
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function alertDialog(title, text) {
    return Xrm.Navigation.openAlertDialog({ title: title, text: text },
                                          { height: 220, width: 480 });
  }

  /* ------------------------------------------------------------------- main */

  function run(primaryControl) {
    var formCtx = primaryControl;
    if (!formCtx || !formCtx.data || !formCtx.data.entity) {
      return alertDialog("Preview PO", "Open a purchase order first.");
    }
    var idRaw = formCtx.data.entity.getId();
    if (!idRaw) {
      return alertDialog("Preview PO", "Save this purchase order before previewing it.");
    }
    var poId = idRaw.replace(/[{}]/g, "");

    /* Unsaved edits would not appear on the sheet, which is worse than a
       refusal: it looks like the change did not take. */
    if (formCtx.data.entity.getIsDirty && formCtx.data.entity.getIsDirty()) {
      return alertDialog("Preview PO",
        "This purchase order has unsaved changes.\n\nSave it first, then preview — " +
        "otherwise the sheet is built from what is stored, not what is on screen.");
    }

    Xrm.Utility.showProgressIndicator("Building the PO…");

    return Promise.all([loadAssets(), loadPO(poId)])
      .then(function (both) {
        var assets = both[0], data = both[1];
        if (!data.lines.length) {
          throw new Error("This purchase order has no line items, so there is nothing to print.");
        }
        return loadBaseline(poId, data.po.number, data.po.rev).then(function (baseline) {
          data.prior = baseline;       /* Rev 1+ only; null prints without highlighting */
          /* Before the PO is approved, preview what the approver sees (with the Changes
             page); once approved or confirmed, preview the vendor copy. */
          var stageAttr = formCtx.getAttribute ? formCtx.getAttribute("crf9c_postage") : null;
          var stageVal = stageAttr ? stageAttr.getValue() : null;
          data.audience = (stageVal === 241490000 || stageVal === 241490001) ? "approval" : "vendor";
          return window.APEXPOSheet.build(data, assets);
        }).then(function (bytes) {
          Xrm.Utility.closeProgressIndicator();
          openPdf(bytes, window.APEXPOSheet.filenameFor(data));
        });
      })
      .catch(function (e) {
        Xrm.Utility.closeProgressIndicator();
        return alertDialog("Preview PO",
          "The PO could not be built.\n\n" + ((e && e.message) || "Unexpected error") +
          "\n\nNothing was changed on the record.");
      });
  }

  window.APEXPreviewPO = { run: run, loadPO: loadPO, loadAssets: loadAssets, COMPANY: COMPANY,
                           loadBaseline: loadBaseline, baselineName: baselineName };
})();

/*v1792527403595*/