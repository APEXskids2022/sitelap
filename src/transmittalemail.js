/* SiteLap - Outgoing transmittal notification email.
 * Builds a DRAFT email activity on the transmittal. Never sends.
 * Sent as Document Control (dc@apexskids.com), matching the format Annie has been
 * sending by hand: To = the customer's transmittal distribution, Cc = the job's
 * project manager and Annie, attachment = whatever is filed on the transmittal.
 * Created 1 Oct 2026. */
var APEXTransmittalEmail = (function () {
  "use strict";
  var API = location.origin + "/api/data/v9.2/";
  var QUEUE_DC = "9773298c-b4bd-f111-aaae-6045bd0192d6";
  var ANNIE    = "cb95df98-dd8b-f111-ab0f-70a8a5b2d5ff";
  var ACTIVE   = 241490000;
  var MAX_MAIL = 20 * 1024 * 1024;
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var H  = { Accept: "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" };
  var HJ = { "Content-Type": "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" };

  /* ---- Added 4 Oct 2026: document table in the body + generated Transmittal Form PDF ---- */
  var HF = { Accept: "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0", Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' };
  var FV = "@OData.Community.Display.V1.FormattedValue";
  async function getF(u) {
    var r = await fetch(API + u, { headers: HF });
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 200));
    return r.json();
  }
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function dmy(v, longYear) {
    var m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return "";
    return m[3] + "-" + MON[+m[2] - 1] + "-" + (longYear ? m[1] : m[1].slice(2));
  }
  function todayIso() { var n = new Date(); return n.getFullYear() + "-" + ("0" + (n.getMonth() + 1)).slice(-2) + "-" + ("0" + n.getDate()).slice(-2); }
  function oneLine(s) { return String(s == null ? "" : s).replace(/\s*\n\s*/g, " - ").replace(/\s+/g, " ").trim(); }
  function isBP(d) {
    var c = d.cust ? String(d.cust.crf9c_customername || "") : "";
    return /worley/i.test(c) || d.lines.some(function (l) { return l.doc && l.doc.crf9c_customerdocnumbersecondary; });
  }
  /* Columns follow the settled house style: BP/Worley form (two customer numbers, SDS Code =
   * primary code, Cust Rev) or the APEX standard form (one customer number, all DRS codes). */
  function cols(d) {
    var bp = isBP(d), c = [];
    c.push({ h: "Item", w: 24, v: function (l) { return l.crf9c_line_item_number == null ? "" : String(l.crf9c_line_item_number); } });
    c.push({ h: bp ? "BP Document Number" : "Customer Document Number", w: bp ? 124 : 130, v: function (l) { return l.doc.crf9c_customerdocnumberprimary || ""; } });
    if (bp) c.push({ h: "Worley Document Number", w: 142, v: function (l) { return l.doc.crf9c_customerdocnumbersecondary || ""; } });
    c.push({ h: "APEX Document Number", w: 92, v: function (l) { return l.doc.crf9c_newcolumn || ""; } });
    c.push({ h: "Description", w: 0, v: function (l) { return l.doc.crf9c_description || ""; } });
    c.push({ h: bp ? "SDS Code" : "DRS Code", w: bp ? 32 : 80, v: function (l) { return (bp ? (l.crf9c_sdscode || l.doc.crf9c_primarysdrcode) : (l.doc.crf9c_vdrlcode || l.crf9c_sdscode)) || ""; } });
    c.push({ h: "Tag", w: 40, v: function (l) { return l.crf9c_tagnumbers || l.doc.crf9c_tagnumber || ""; } });
    c.push({ h: "Cust Rev", w: 28, v: function (l) { return l.crf9c_customer_rev_number || ""; } });
    c.push({ h: "APEX Rev", w: 28, v: function (l) { return l.crf9c_revattransmittal || ""; } });
    c.push({ h: "Rev Date", w: 44, v: function (l) { return dmy(l.crf9c_revdateattransmittal); } });
    c.push({ h: "Issue Purpose", w: 62, v: function (l) { return l["crf9c_issuepurpose" + FV] || ""; } });
    return c;
  }

  /* The view of what was transmitted, in the email body - replaces the pasted screenshot. */
  function docTable(d) {
    if (!d.lines.length) return "";
    var c = cols(d);
    var th = 'style="background:#DEEAF6;border:1px solid #808080;padding:4px 6px;font-size:11px;font-weight:bold;text-align:left;vertical-align:bottom"';
    var td = 'style="border:1px solid #808080;padding:4px 6px;font-size:11px;vertical-align:top"';
    var h = '<table style="border-collapse:collapse;font-family:Arial,sans-serif;margin:6px 0 4px;color:#222">' +
      '<tr>' + c.map(function (x) { return "<th " + th + ">" + esc(x.h) + "</th>"; }).join("") + "</tr>";
    d.lines.forEach(function (l) {
      h += "<tr>" + c.map(function (x) { return "<td " + td + ">" + esc(oneLine(x.v(l))) + "</td>"; }).join("") + "</tr>";
    });
    h += '<tr><td colspan="' + c.length + '" style="border:1px solid #808080;padding:4px 6px;font-size:11px;font-weight:bold;text-align:center">Number of Documents: ' + d.lines.length + "</td></tr></table>";
    return h;
  }

  /* pdf-lib is already in the environment (crf9c_/lib/pdf-lib.min.js, used by Preview PO). */
  async function libs() {
    var base = (function () { try { return Xrm.Utility.getGlobalContext().getClientUrl(); } catch (e) { return location.origin; } })();
    if (!window.PDFLib) {
      var t = await (await fetch(base + "/WebResources/crf9c_/lib/pdf-lib.min.js")).text();
      var od = window.define; window.define = undefined;
      try { (0, eval)(t); } finally { window.define = od; }
    }
    if (!window.PDFLib) throw new Error("the PDF library did not load");
    var logo = null;
    try { var lr = await fetch(base + "/WebResources/crf9c_/img/apex-po-logo.png"); if (lr.ok) logo = new Uint8Array(await lr.arrayBuffer()); } catch (e2) {}
    return { L: window.PDFLib, logo: logo };
  }
  function clean(s) { return String(s == null ? "" : s).replace(/[^\x20-\x7E -ÿ–—‘’“”•…]/g, "?"); }
  function wrap(text, font, size, width) {
    var out = [], line = "";
    var toks = clean(text).match(/[^\s-]+-?|\s+|-/g) || [];
    toks.forEach(function (tok) {
      if (/^\s+$/.test(tok)) { if (line) line += " "; return; }
      if (font.widthOfTextAtSize(line + tok, size) <= width) { line += tok; return; }
      if (line.trim()) out.push(line.trim());
      line = "";
      while (font.widthOfTextAtSize(tok, size) > width && tok.length > 1) {
        var n = tok.length; while (n > 1 && font.widthOfTextAtSize(tok.slice(0, n), size) > width) n--;
        out.push(tok.slice(0, n)); tok = tok.slice(n);
      }
      line = tok;
    });
    if (line.trim() || !out.length) out.push(line.trim());
    return out;
  }
  function fit(s, font, size, width) {
    s = clean(s); if (font.widthOfTextAtSize(s, size) <= width) return s;
    while (s.length > 1 && font.widthOfTextAtSize(s + "…", size) > width) s = s.slice(0, -1);
    return s + "…";
  }

  /* The outgoing Transmittal Form, built from the record - same layout as the 1103-00-DT-0013
   * form: title block, TO / JOB / PO / ATTENTION / TRANSMITTED / RESPOND BY, contents table,
   * count, Transmitted by / Date. Landscape Letter, 0.375in margins; header repeats per page. */
  async function formPdf(d) {
    var lib = await libs(), L = lib.L;
    var num = d.t.crf9c_newcolumn || "", job = d.job || {};
    var doc = await L.PDFDocument.create();
    doc.setTitle(num + " - Transmittal Form"); doc.setAuthor("APEX Manufactured Solutions, LLC"); doc.setCreator("SiteLap Blue");
    var F = await doc.embedFont(L.StandardFonts.Helvetica), B = await doc.embedFont(L.StandardFonts.HelveticaBold);
    var logo = null; if (lib.logo) { try { logo = await doc.embedPng(lib.logo); } catch (e) {} }
    var W = 792, HH = 612, M = 27, CW = W - 2 * M;
    var NAVY = L.rgb(0.090, 0.149, 0.290), GRID = L.rgb(0.5, 0.5, 0.5), LAB = L.rgb(0.851, 0.886, 0.953),
        THF = L.rgb(0.871, 0.918, 0.965), RED = L.rgb(0.753, 0, 0), INK = L.rgb(0.133, 0.133, 0.133),
        MUTED = L.rgb(0.4, 0.4, 0.4), WHITE = L.rgb(1, 1, 1);
    function txt(p, s, x, y, f, size, color) { p.drawText(clean(s), { x: x, y: y, size: size, font: f, color: color || INK }); }
    function box(p, x, y, w, h, fill, border) { var o = { x: x, y: y, width: w, height: h }; if (fill) o.color = fill; if (border) { o.borderColor = border; o.borderWidth = 0.75; } p.drawRectangle(o); }
    var custName = d.cust ? (d.cust.crf9c_customername || "") : "";
    var toLine = custName + (/worley/i.test(custName) && /^BP\b/i.test(job.crf9c_jobname || "") ? " (on behalf of BP Exploration & Production, Inc.)" : "");
    var jobLine = (job.crf9c_jobnumber || "") + (job.crf9c_jobname ? " — " + job.crf9c_jobname : "");
    var po = job.crf9c_ponumber && job.crf9c_ponumber !== "N / A" ? job.crf9c_ponumber : "";
    function head(p) {
      var top = HH - M, x = M;
      if (logo) { var s = 40 / logo.height; p.drawImage(logo, { x: M, y: top - 40, width: logo.width * s, height: 40 }); x = M + logo.width * s + 12; }
      txt(p, "DOCUMENT TRANSMITTAL", x, top - 15, B, 16, NAVY);
      txt(p, "APEX Manufactured Solutions, LLC", x, top - 28, F, 9.5);
      txt(p, "13720 FM 529 BLDG 500, Houston, TX 77041", x, top - 39, F, 8.5, MUTED);
      var bw = 210, bx = W - M - bw;
      box(p, bx, top - 42, bw, 42, NAVY);
      txt(p, "TRANSMITTAL", bx + 10, top - 14, B, 7.5, WHITE);
      txt(p, fit(num, B, 15, bw - 20), bx + 10, top - 34, B, 15, WHITE);
      var y = top - 52, lw = 88, vw = CW / 2 - lw, rh = 19;
      var rows = [["TO", toLine, "ATTENTION", "Document Control"],
                  ["JOB", jobLine, "TRANSMITTED", dmy(d.t.crf9c_transmitdate || d.t.crf9c_issuedon, true)],
                  ["PURCHASE ORDER", po, "RESPOND BY", dmy(d.t.crf9c_expectedreturndate, true)]];
      rows.forEach(function (r, i) {
        var yy = y - (i + 1) * rh;
        for (var c = 0; c < 2; c++) {
          var cx = M + c * (CW / 2);
          box(p, cx, yy, lw, rh, LAB, GRID); box(p, cx + lw, yy, vw, rh, null, GRID);
          txt(p, r[c * 2], cx + 6, yy + 6.5, B, 7.5, MUTED);
          var vs = 9.5, vv = clean(r[c * 2 + 1]);
          while (vs > 7.5 && F.widthOfTextAtSize(vv, vs) > vw - 12) vs -= 0.5;
          txt(p, fit(vv, F, vs, vw - 12), cx + lw + 6, yy + 6, F, vs, (c === 1 && i === 2) ? RED : INK);
        }
      });
      return y - rows.length * rh - 12;
    }
    var C = cols(d), fixed = 0; C.forEach(function (c) { fixed += c.w; });
    C.forEach(function (c) { if (!c.w) c.w = CW - fixed; });
    var FS = 7.5, LH = 9.4, PAD = 5, BOTTOM = M + 26;
    function thead(p, y) {
      var hl = C.map(function (c) { return wrap(c.h, B, 7, c.w - 8); });
      var n = 1; hl.forEach(function (a) { n = Math.max(n, a.length); });
      var h = n * 8.5 + 8, x = M;
      C.forEach(function (c, i) {
        box(p, x, y - h, c.w, h, THF, GRID);
        hl[i].forEach(function (s, j) { txt(p, s, x + 4, y - 11 - j * 8.5, B, 7); });
        x += c.w;
      });
      return y - h;
    }
    var pages = [], p = doc.addPage([W, HH]); pages.push(p);
    var y = thead(p, head(p));
    function newPage(withTable) { p = doc.addPage([W, HH]); pages.push(p); y = head(p); if (withTable) y = thead(p, y); }
    d.lines.forEach(function (l) {
      var cells = C.map(function (c) { return wrap(oneLine(c.v(l)), F, FS, c.w - 8); });
      var n = 1; cells.forEach(function (a) { n = Math.max(n, a.length); });
      var h = Math.max(20, n * LH + 2 * PAD);
      if (y - h < BOTTOM) newPage(true);
      var x = M;
      C.forEach(function (c, i) {
        box(p, x, y - h, c.w, h, null, GRID);
        cells[i].forEach(function (s, j) { txt(p, s, x + 4, y - PAD - FS + 1 - j * LH, F, FS); });
        x += c.w;
      });
      y -= h;
    });
    if (y - 18 < BOTTOM) newPage(true);
    box(p, M, y - 18, CW, 18, null, GRID);
    var cnt = "Number of Documents:  " + d.lines.length;
    txt(p, cnt, M + (CW - B.widthOfTextAtSize(cnt, 8.5)) / 2, y - 12, B, 8.5);
    y -= 18;
    if (y - 40 < BOTTOM) newPage(false);
    var sy = y - 32;
    txt(p, "Transmitted by", M, sy, F, 8.5, MUTED);
    p.drawLine({ start: { x: M + 64, y: sy - 2 }, end: { x: M + 300, y: sy - 2 }, thickness: 0.6, color: GRID });
    txt(p, "Date", M + 330, sy, F, 8.5, MUTED);
    p.drawLine({ start: { x: M + 352, y: sy - 2 }, end: { x: M + 480, y: sy - 2 }, thickness: 0.6, color: GRID });
    var gen = num + "  ·  Job " + (job.crf9c_jobnumber || "") + "  ·  Generated from SiteLap Blue on " + dmy(todayIso(), true);
    pages.forEach(function (pg, i) {
      txt(pg, gen, M, M + 4, F, 7, MUTED);
      var pn = "Page " + (i + 1) + " of " + pages.length;
      txt(pg, pn, W - M - F.widthOfTextAtSize(pn, 7), M + 4, F, 7, MUTED);
    });
    var bytes = await doc.save(), bin = "";
    for (var k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
    return { b64: btoa(bin), size: bytes.length, pages: pages.length };
  }

  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  async function get(u) {
    var r = await fetch(API + u, { headers: H });
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 200));
    return r.json();
  }
  async function post(u, b) {
    var r = await fetch(API + u, { method: "POST", headers: HJ, body: JSON.stringify(b) });
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 300));
    var m = (r.headers.get("OData-EntityId") || "").match(/\(([0-9a-f-]{36})\)/i);
    return m ? m[1] : null;
  }

  /* A modern command's JavaScript does not necessarily run against the document on
   * screen, so a panel appended to the script's own document is built perfectly and
   * never seen. Resolve the host document once. */
  var DOC = null;
  function D() {
    if (DOC) return DOC;
    try { if (window.top && window.top.document && window.top.document.body) return (DOC = window.top.document); } catch (e) {}
    try { if (window.parent && window.parent.document && window.parent.document.body) return (DOC = window.parent.document); } catch (e2) {}
    return (DOC = document);
  }

  function box(title, html) {
    var old = D().getElementById("apextxdlg"); if (old) old.remove();
    var w = D().createElement("div"); w.id = "apextxdlg";
    w.style.cssText = "position:fixed;inset:0;z-index:2147483600;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif";
    w.innerHTML = '<div style="background:#fff;border-radius:10px;max-width:620px;width:92%;box-shadow:0 18px 50px rgba(0,0,0,.3);overflow:hidden">' +
      '<div style="background:#1b2a4a;color:#fff;padding:14px 20px;font-size:15px;font-weight:600">' + esc(title) + '</div>' +
      '<div style="padding:18px 20px;font-size:14px;color:#222;line-height:1.5;max-height:60vh;overflow:auto">' + html + '</div>' +
      '<div style="padding:0 20px 18px;text-align:right"><button id="apextxok" style="background:#1b2a4a;color:#fff;border:0;border-radius:6px;padding:8px 18px;font-size:14px;cursor:pointer">Close</button></div></div>';
    D().body.appendChild(w);
    D().getElementById("apextxok").onclick = function () { w.remove(); };
  }

  /* Email parties can only bind to the stock tables, so each distribution person
   * needs a Dataverse Contact. Same find-or-create as the vendor email. */
  async function ensureContact(name, email) {
    var addr = String(email || "").trim();
    if (!EMAIL_RE.test(addr)) return null;
    var found = (await get("contacts?$select=contactid&$filter=emailaddress1 eq '" + addr.replace(/'/g, "''") + "'&$top=1")).value;
    if (found.length) return found[0].contactid;
    var whole = String(name || addr).trim();
    var bits = whole.split(/\s+/);
    var last = bits.length > 1 ? bits.pop() : whole;
    var first = bits.length ? bits.join(" ") : "";
    return post("contacts", {
      firstname: first || undefined, lastname: last, emailaddress1: addr,
      description: "Created by SiteLap for transmittal distribution, " + new Date().toISOString().slice(0, 10) + "."
    });
  }

  async function gather(tid) {
    var t = await get("crf9c_transmittals(" + tid + ")?$select=crf9c_newcolumn,crf9c_aconex_mail_number,crf9c_issuedon,crf9c_transmitdate,crf9c_document_count,crf9c_expectedreturndate,_crf9c_job_value");
    var job = t._crf9c_job_value
      ? await get("crf9c_jobs(" + t._crf9c_job_value + ")?$select=crf9c_jobnumber,crf9c_jobname,crf9c_ponumber,_crf9c_customer_value,_crf9c_projectmanager_value,crf9c_transmittalportal,crf9c_customerprojectref,crf9c_transmittaltitle")
      : null;
    var cust = job && job._crf9c_customer_value
      ? await get("crf9c_customers(" + job._crf9c_customer_value + ")?$select=crf9c_customername")
      : null;
    /* Added 4 Oct 2026: a job's own distribution list wins. Worley's people differ
     * by job (1108 vs the THM jobs), so a customer-wide flag can't be the source.
     * A job with no rows in Job Transmittal Distribution falls back to the
     * customer's contacts marked Transmittal Distribution, as before. */
    var dist = [], distSource = "customer";
    if (t._crf9c_job_value) {
      var jd = (await get("crf9c_jobdistributions?$select=_crf9c_contact_person_value,crf9c_recipient_type,crf9c_active&$filter=_crf9c_job_value eq " +
        t._crf9c_job_value + " and statecode eq 0 and crf9c_transmittal_notice eq true")).value.filter(function (r) { return r.crf9c_active !== false && r._crf9c_contact_person_value; });
      for (var q = 0; q < jd.length; q++) {
        var cp = await get("crf9c_contact_persons(" + jd[q]._crf9c_contact_person_value + ")?$select=crf9c_name,crf9c_email,crf9c_status");
        if (cp.crf9c_status === 241490001) continue;   // Inactive
        dist.push({ crf9c_name: cp.crf9c_name, crf9c_email: cp.crf9c_email, cc: jd[q].crf9c_recipient_type === 2 });
      }
      if (dist.length) distSource = "job";
    }
    if (!dist.length && job && job._crf9c_customer_value) {
      dist = (await get("crf9c_contact_persons?$select=crf9c_name,crf9c_email&$filter=_crf9c_customer_value eq " +
        job._crf9c_customer_value + " and crf9c_transmittal_distribution eq true and crf9c_status eq " + ACTIVE +
        "&$orderby=crf9c_name")).value;
    }
    var lines = (await getF("crf9c_transmittallineitems?$select=crf9c_line_item_number,crf9c_newcolumn,crf9c_revattransmittal,crf9c_customer_rev_number,crf9c_revdateattransmittal,crf9c_issuepurpose,crf9c_sdscode,crf9c_tagnumbers,_crf9c_projectdocument_value&$filter=_crf9c_transmittal_value eq " +
      tid + "&$orderby=crf9c_line_item_number")).value;
    for (var k = 0; k < lines.length; k++) {
      var pd = lines[k]._crf9c_projectdocument_value;
      lines[k].doc = pd ? await get("crf9c_projectdocuments(" + pd + ")?$select=crf9c_newcolumn,crf9c_description,crf9c_customerdocnumberprimary,crf9c_customerdocnumbersecondary,crf9c_primarysdrcode,crf9c_vdrlcode,crf9c_tagnumber") : {};
    }
    return { t: t, job: job, cust: cust, dist: dist, distSource: distSource, lines: lines };
  }

  function isFusion(d) { return !!(d && d.job && Number(d.job.crf9c_transmittalportal) === 241490001); }

  function subjectOf(d) {
    if (isFusion(d)) {
      var fnum = d.t.crf9c_newcolumn || "";
      var fref = String(d.job.crf9c_customerprojectref || "").trim();
      var fpo = String(d.job.crf9c_ponumber || "").trim();
      var ftitle = String(d.job.crf9c_transmittaltitle || d.job.crf9c_jobname || "").trim();
      return (fref ? fref + " " : "") + (fpo && fpo !== "N / A" ? fpo + "- " : "") + ftitle + " - Transmittal # " + fnum + " - UPLOADED TO FUSIONLIVE";
    }
    var num = d.t.crf9c_newcolumn || "";
    var aconex = String(d.t.crf9c_aconex_mail_number || "").trim();
    var head = "TRANSMITTAL # " + num + (aconex ? " / ACONEX MAIL # " + aconex : "");
    var name = d.job ? (d.job.crf9c_jobname || "") : "";
    var po = d.job ? (d.job.crf9c_ponumber || "") : "";
    return head + " - UPLOADED - " + name + (po && po !== "N / A" ? " - PO # " + po : "") + " - APEX MANUFACTURED SOLUTIONS";
  }

  function body(d, who) {
    var po = d.job ? (d.job.crf9c_ponumber || "") : "";
    var name = d.job ? (d.job.crf9c_jobname || "") : "";
    var ref = (po && po !== "N / A" ? "PO # " + po + " / " : "") + name;
    return '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222">' +
      '<p>All;</p>' +
      (isFusion(d) ? '<p>Please be advised that the following documents have been uploaded to FusionLive for approval.</p>' : '<p>Please be advised that the following transmittal has been uploaded to Aconex. ' + esc(ref) + '.:</p>') +
      docTable(d) + '<p style="margin-top:18px">Thanks,<br>' + esc(who) + '</p>' +
      '<p style="margin-top:14px;color:#666;font-size:12px">Raised from SiteLap against transmittal ' +
      esc(d.t.crf9c_newcolumn || "") + '.</p></div>';
  }

  async function build(tid) {
    var d = await gather(tid);
    if (!d.dist.length) {
      return { created: false, reason: "no distribution",
               customer: d.cust ? d.cust.crf9c_customername : null };
    }

    var me = null, who = "APEX Manufactured Solutions";
    try {
      var ctx = Xrm.Utility.getGlobalContext().userSettings;
      me = ctx.userId.replace(/[{}]/g, "");
      who = ctx.userName || who;
    } catch (e) {}

    var parties = [];
    /* Document control speaks with one voice: the queue sends, not whoever
     * happened to press the button. */
    parties.push({ "partyid_queue@odata.bind": "/queues(" + QUEUE_DC + ")", participationtypemask: 1 });

    var unresolved = [];
    for (var i = 0; i < d.dist.length; i++) {
      var cid = null;
      try { cid = await ensureContact(d.dist[i].crf9c_name, d.dist[i].crf9c_email); } catch (e2) { cid = null; }
      var em = String(d.dist[i].crf9c_email || "").toLowerCase(), apx = /@apexskids\.com$/.test(em);
      /* Customers go in To; Cc is APEX people only. DC and Annie are added below. */
      if (apx && (em === "dc@apexskids.com" || em === "annie.mauldin@apexskids.com" || em === "tiago.salies@apexskids.com")) continue;
      if (cid) parties.push({ "partyid_contact@odata.bind": "/contacts(" + cid + ")", participationtypemask: apx ? 3 : 2 });
      else unresolved.push(d.dist[i].crf9c_name || d.dist[i].crf9c_email);
    }
    if (!parties.some(function (p) { return p.participationtypemask === 2; })) {
      return { created: false, reason: "no usable addresses", unresolved: unresolved };
    }

    /* Cc mirrors what Annie sends today: the job's project manager, and Annie. */
    var pm = d.job && d.job._crf9c_projectmanager_value;
    if (pm) parties.push({ "partyid_systemuser@odata.bind": "/systemusers(" + pm + ")", participationtypemask: 3 });
    if (!pm || pm.toLowerCase() !== ANNIE) {
      parties.push({ "partyid_systemuser@odata.bind": "/systemusers(" + ANNIE + ")", participationtypemask: 3 });
    }
    try { var tu = (await get("systemusers?$select=systemuserid&$filter=fullname eq 'Tiago Salies'")).value; if (tu.length) parties.push({ "partyid_systemuser@odata.bind": "/systemusers(" + tu[0].systemuserid + ")", participationtypemask: 3 }); } catch (e3) {}
    /* Document Control is copied on every transmittal email (Annie, 4 Oct 2026). */
    parties.push({ "partyid_queue@odata.bind": "/queues(" + QUEUE_DC + ")", participationtypemask: 3 });

    var emailId = await post("emails", {
      subject: subjectOf(d),
      description: body(d, who),
      directioncode: true,
      "regardingobjectid_crf9c_transmittal@odata.bind": "/crf9c_transmittals(" + tid + ")",
      email_activity_parties: parties
    });

    /* Attach whatever is filed on the transmittal - the Aconex transmittal form,
     * the transmittal workbook, whatever Annie has put there. */
    var filed = 0, omitted = [], bytes = 0;
    var notes = (await get("annotations?$select=annotationid,filename,filesize&$filter=_objectid_value eq " + tid + " and isdocument eq true")).value;
    /* The working workbook stays in SiteLap; the customer gets the Transmittal Form PDF. */
    notes = notes.filter(function (n) { var f = n.filename || ""; return !/\.xlsx?$/i.test(f) && !/ - Transmittal Form\.pdf$/i.test(f); });
    var formName = null, formErr = null;
    try {
      var tnum = d.t.crf9c_newcolumn || "", acx = String(d.t.crf9c_aconex_mail_number || "").trim();
      var pdf = await formPdf(d);
      formName = (acx ? acx + " - " : "") + tnum + " - Transmittal Form.pdf";
      await post("activitymimeattachments", {
        "objectid_email@odata.bind": "/emails(" + emailId + ")", objecttypecode: "email",
        filename: formName, mimetype: "application/pdf", body: pdf.b64
      });
      filed++; bytes += pdf.size;
    } catch (ef) { formErr = String(ef && ef.message ? ef.message : ef); }
    for (var j = 0; j < notes.length; j++) {
      if (bytes + (notes[j].filesize || 0) > MAX_MAIL) { omitted.push(notes[j].filename); continue; }
      try {
        var full = await get("annotations(" + notes[j].annotationid + ")?$select=documentbody,filename,mimetype");
        await post("activitymimeattachments", {
          "objectid_email@odata.bind": "/emails(" + emailId + ")", objecttypecode: "email",
          filename: full.filename, mimetype: full.mimetype || "application/pdf", body: full.documentbody
        });
        filed++; bytes += (notes[j].filesize || 0);
      } catch (e3) { omitted.push(notes[j].filename); }
    }

    return { created: true, emailId: emailId, to: d.dist.length, distSource: d.distSource, attached: filed,
             omitted: omitted, bytes: bytes, unresolved: unresolved,
             formName: formName, formErr: formErr,
             aconex: String(d.t.crf9c_aconex_mail_number || "").trim(),
             lines: d.lines.length };
  }

  /* The form command passes PrimaryControl (the form context), not an id string.
   * Accept either, plus a grid item reference, so the one entry point works from the
   * button, a grid or the console. Fixed 4 Oct 2026: String(formContext) was being
   * sent to the API as "[object Object]", giving 400 "Error in query syntax". */
  function idOf(x) {
    if (!x) return null;
    if (typeof x === "string") return x;
    try { if (x.data && x.data.entity && x.data.entity.getId) return x.data.entity.getId(); } catch (e) {}
    try { if (typeof x.getId === "function") return x.getId(); } catch (e2) {}
    if (Array.isArray(x) && x.length) return idOf(x[0]);
    return x.Id || x.id || null;
  }

  async function draft(target) {
    var tid = idOf(target);
    if (!tid) { box("Nothing selected", "<p>Save the transmittal, or tick one in the list, and try again.</p>"); return; }
    tid = String(tid).replace(/[{}]/g, "").toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tid)) {
      box("Transmittal not recognised", "<p>Could not read this transmittal's id. Save the record and try again.</p>"); return;
    }
    try {
      var r = await build(tid);
      if (!r.created && r.reason === "no distribution") {
        box("No distribution list yet",
          "<p>No contacts at <strong>" + esc(r.customer || "this customer") + "</strong> are marked for the transmittal distribution, so there is nobody to address this to.</p>" +
          '<p style="color:#666">Open Contacts for that customer, tick <strong>Transmittal Distribution</strong> on the people who should receive transmittals, and run this again.</p>');
        return;
      }
      if (!r.created) {
        box("Could not address the email",
          "<p>None of the distribution addresses could be used.</p><p style=\"color:#a8620a\">" +
          esc((r.unresolved || []).join(", ")) + "</p>");
        return;
      }
      var link = location.origin + "/main.aspx?pagetype=entityrecord&etn=email&id=" + r.emailId;
      var warn = "";
      if (!r.aconex) warn += '<p style="color:#a8620a">No Aconex Mail # on this transmittal, so that part of the subject is left out. Fill the field in and re-run if you want it.</p>';
      if (r.formErr) warn += '<p style="color:#a8620a">The Transmittal Form PDF could not be built: ' + esc(r.formErr) + '</p>';
      if (!r.attached) warn += '<p style="color:#a8620a">Nothing is filed on this transmittal, so the draft has no attachment. Add the Aconex transmittal form to the draft before you send it.</p>';
      if (r.omitted.length) warn += '<p style="color:#a8620a">' + r.omitted.length + ' file' + (r.omitted.length === 1 ? " was" : "s were") +
        ' left off to keep the message under 20 MB: ' + esc(r.omitted.join(", ")) + '</p>';
      if (r.unresolved.length) warn += '<p style="color:#a8620a">Skipped (no usable address): ' + esc(r.unresolved.join(", ")) + '</p>';
      box("Transmittal email drafted",
        "<p>A <strong>draft</strong> is waiting &mdash; nothing has been sent.</p>" +
        "<p>Addressed to <strong>" + r.to + "</strong> contact" + (r.to === 1 ? "" : "s") + " on the " + (r.distSource === "job" ? "job's" : "customer's") + " distribution, from Document Control. " +
        r.attached + " file" + (r.attached === 1 ? "" : "s") + " attached" +
        (r.bytes ? " (" + Math.round(r.bytes / 1024 / 1024 * 10) / 10 + " MB)" : "") + ".</p>" + warn +
        '<p><a href="' + link + '" target="_blank" style="color:#1b2a4a;font-weight:600">Open the draft</a></p>');
    } catch (e) {
      box("Transmittal email could not be drafted",
        '<p>Nothing was changed on the transmittal. Only the email step failed.</p><p style="color:#666;font-size:12px">' +
        esc(e && e.message ? e.message : e) + "</p>");
    }
  }

  return { draft: draft, build: build, gather: gather, subjectOf: subjectOf, formPdf: formPdf, docTable: docTable };
})();
