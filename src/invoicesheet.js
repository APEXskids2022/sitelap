/*  APEX SiteLap Blue - Invoice sheet + Generate Invoice
 *  Web resource: crf9c_/invoicesheet.js
 *  Commands: Milestone form -> APEXInvoice.generate (PrimaryControl)
 *  Depends on (all served from this environment): crf9c_/lib/pdf-lib.min.js,
 *  crf9c_/lib/fontkit.umd.min.js, crf9c_/lib/inter-{400,500,600,700}.js, crf9c_/img/apex-po-logo.png
 *  Layout approved by Annie 13 Oct 2026 (sample: invoice 1087-002). No bank details live in this file.
 *  Credit memos (data.doc === "cm") use the same sheet: CREDIT MEMO badge, credit details, Total credit, and a
 *  Credit Application box in place of the ACH box. Added 1 Nov 2026.
 */
(function (root) {
  "use strict";
  var W = 612, H = 792, M = 44;
  var C = { navy: [0x17,0x26,0x4A], acc: [0xFB,0xAE,0x42], accd: [0xB4,0x70,0x0B], ink: [0x1F,0x29,0x37], mut: [0x6B,0x72,0x80],
            line: [0xE2,0xDE,0xD4], zeb: [0xF7,0xF8,0xFB], tint: [0xFE,0xF3,0xE1], white: [255,255,255], red: [0xB3,0x26,0x1E], redt: [0xFD,0xEC,0xEA] };
  function col(P, k) { var c = C[k]; return P.rgb(c[0]/255, c[1]/255, c[2]/255); }

  function money(v) { var n = Number(v || 0), s = Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ","); return (n < 0 ? "-$" : "$") + s; }
  function dUS(iso) { if (!iso) return ""; var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); return m ? m[2] + "/" + m[3] + "/" + m[1] : iso; }
  function wrap(text, font, size, width) {
    var paras = String(text || "").split(/\r?\n/);
    if (paras.length > 1) { var all = []; paras.forEach(function (p) { if (p.trim()) all = all.concat(wrap(p, font, size, width)); }); return all; }
    var out = [], words = String(text || "").split(/\s+/), cur = "";
    words.forEach(function (w) {
      var t = cur ? cur + " " + w : w;
      if (font.widthOfTextAtSize(t, size) <= width) cur = t;
      else { if (cur) out.push(cur); cur = w; }
    });
    if (cur) out.push(cur);
    return out;
  }

  /* data: {number, date, due, terms, job, po, pm, billTo:{name, lines[]}, asset, project,
            lines:[{desc, subs[], qty, rate, amount}], note, subtotal, total, ach[]} */
  async function build(data, A) {
    var cm = data.doc === "cm";
    var P = A.pdfLib, doc = await P.PDFDocument.create();
    doc.registerFontkit(A.fontkit);
    var F = {
      r: await doc.embedFont(A.inter400, { subset: true }), m: await doc.embedFont(A.inter500, { subset: true }),
      s: await doc.embedFont(A.inter600, { subset: true }), b: await doc.embedFont(A.inter700, { subset: true })
    };
    var logo = await doc.embedPng(A.logo);
    var pages = [], page, y;

    function rr(pg, x, yb, w, h, r, fill, stroke) {            /* rounded rect, anchored at top-left in PDF coords */
      var p = "M " + r + " 0 H " + (w - r) + " A " + r + " " + r + " 0 0 1 " + w + " " + r + " V " + (h - r) + " A " + r + " " + r + " 0 0 1 " + (w - r) + " " + h +
              " H " + r + " A " + r + " " + r + " 0 0 1 0 " + (h - r) + " V " + r + " A " + r + " " + r + " 0 0 1 " + r + " 0 Z";
      var o = { x: x, y: yb + h };
      if (fill) o.color = col(P, fill);
      if (stroke) { o.borderColor = col(P, stroke); o.borderWidth = 0.8; }
      pg.drawSvgPath(p, o);
    }
    function rect(pg, x, yb, w, h, k) { pg.drawRectangle({ x: x, y: yb, width: w, height: h, color: col(P, k) }); }
    function txt(pg, x, yy, t, f, sz, k, al) {
      t = String(t); var w = F[f].widthOfTextAtSize(t, sz);
      pg.drawText(t, { x: al === "r" ? x - w : al === "c" ? x - w / 2 : x, y: yy, font: F[f], size: sz, color: col(P, k) });
    }
    function lab(pg, x, yy, t, al, k, sz) {
      t = String(t).toUpperCase(); sz = sz || 6.8; var sp = 0.9, w = F.s.widthOfTextAtSize(t, sz) + sp * t.length;
      pg.pushOperators(P.setCharacterSpacing(sp));
      pg.drawText(t, { x: al === "r" ? x - w : x, y: yy, font: F.s, size: sz, color: col(P, k || "mut") });
      pg.pushOperators(P.setCharacterSpacing(0));
    }
    function head(pg, first) {
      var lw = 150, lh = lw * logo.height / logo.width;
      pg.drawImage(logo, { x: M, y: H - M - lh + 6, width: lw, height: lh });
      lab(pg, W - M, H - M - 4, cm ? "Credit Memo" : "Invoice", "r");
      txt(pg, W - M, H - M - 30, data.number, "b", 24, "navy", "r");
      var ct = cm ? "CREDIT MEMO" : data.kind ? data.kind + " INVOICE" : "INVOICE", cw = F.s.widthOfTextAtSize(ct, 7) + 22;
      rr(pg, W - M - cw, H - M - 52, cw, 14, 3, "acc");
      txt(pg, W - M - cw / 2, H - M - 48, ct, "s", 7, "navy", "c");
      if (Number(data.rev) > 0) {
        var nw = F.b.widthOfTextAtSize(data.number, 24), rt = "REV " + data.rev, rw = F.s.widthOfTextAtSize(rt, 7) + 16;
        rr(pg, W - M - nw - 10 - rw, H - M - 26, rw, 15, 3, "navy");
        txt(pg, W - M - nw - 10 - rw / 2, H - M - 22, rt, "s", 7, "white", "c");
      }
      rect(pg, M, H - M - lh - 14, W - 2 * M, 2.5, "acc");
      return H - M - lh - 44;
    }
    function tableHead(pg, yy) {
      rect(pg, M, yy - 18, W - 2 * M, 22, "navy");
      lab(pg, M + 10, yy - 11, "Description", "l", "white"); lab(pg, 360, yy - 11, "Qty", "r", "white");
      lab(pg, 440, yy - 11, "Rate", "r", "white"); lab(pg, W - M - 10, yy - 11, "Amount", "r", "white");
      return yy - 22;
    }
    page = doc.addPage([W, H]); pages.push(page); y = head(page, true);

    /* bill to + details */
    lab(page, M, y, "Bill to");
    txt(page, M, y - 15, data.billTo.name, "s", 10.5, "navy");
    (data.billTo.lines || []).forEach(function (t, i) { txt(page, M, y - 29 - i * 12, t, "r", 9, "ink"); });
    var py = y - 29 - (data.billTo.lines || []).length * 12 - 14;
    if (data.asset || data.project) {
      lab(page, M, py, "Project");
      var yy = py - 13;
      if (data.asset) { txt(page, M, yy, "Asset: " + data.asset, "r", 9, "ink"); yy -= 12; }
      if (data.project) wrap(data.project, F.r, 8, 270).forEach(function (t) { txt(page, M, yy, t, "r", 8, "mut"); yy -= 11; });
    }
    var rows = cm ? [["Credit memo date", dUS(data.date)], ["Credits invoice", data.credits || ""], ["Applied to invoice", data.applyTo || "Not applied yet"], ["Job", data.job],
                ["Customer PO", data.po || ""], ["Project manager", data.pm || ""]]
              : [["Invoice date", dUS(data.date)], ["Terms", data.terms], ["Due date", dUS(data.due)], ["Job", data.job],
                ["Customer PO", data.po || ""], ["Project manager", data.pm || ""]];
    var x0 = 330;
    rr(page, x0 - 12, y - 108, W - M - x0 + 12, 126, 5, "zeb", "line");
    rows.forEach(function (r, i) { var yy2 = y - 6 - i * 19; lab(page, x0, yy2, r[0]); txt(page, W - M - 10, yy2, r[1], "m", 8.8, "ink", "r"); });
    y -= 140;
    y = tableHead(page, y);

    /* line rows with simple pagination */
    var zebra = true, top = y;
    data.lines.forEach(function (ln, idx) {
      var dl = wrap(ln.desc, F.s, 9.5, 285), subs = [];
      (ln.subs || []).forEach(function (s) { wrap(s, F.r, 8.5, 285).forEach(function (t) { subs.push(t); }); });
      var h = 14 + dl.length * 12 + subs.length * 12 + 10;
      if (y - h < 120) { page = doc.addPage([W, H]); pages.push(page); y = head(page, false) - 6; y = tableHead(page, y); }
      if (idx % 2 === 0) rect(page, M, y - h, W - 2 * M, h, "zeb");
      var ty = y - 16;
      dl.forEach(function (t, i) { txt(page, M + 10, ty - i * 12, t, "s", 9.5, ln.changed ? "red" : "navy"); });
      txt(page, 360, ty, String(ln.qty), "r", 9, ln.changed ? "red" : "ink", "r"); txt(page, 440, ty, money(ln.rate), "r", 9, ln.changed ? "red" : "ink", "r");
      txt(page, W - M - 10, ty, money(ln.amount), "s", 9.5, ln.changed ? "red" : "ink", "r");
      subs.forEach(function (t, i) { txt(page, M + 10, ty - dl.length * 12 - i * 12 + 2, t, "r", 8.5, "mut"); });
      page.drawLine({ start: { x: M, y: y - h }, end: { x: W - M, y: y - h }, thickness: 0.6, color: col(P, "line") });
      y -= h;
    });
    if (data.note) {
      if (y - 40 < 120) { page = doc.addPage([W, H]); pages.push(page); y = head(page, false) - 6; }
      y -= 10; rr(page, M + 10, y - 22, W - 2 * M - 20, 22, 3, "tint"); rect(page, M + 10, y - 22, 3, 22, "acc");
      txt(page, M + 22, y - 15, data.note, "m", 8.5, "accd"); y -= 24;
    }
    if (data.revNote) {
      if (y - 40 < 120) { page = doc.addPage([W, H]); pages.push(page); y = head(page, false) - 6; }
      y -= 8; rr(page, M + 10, y - 22, W - 2 * M - 20, 22, 3, "redt"); rect(page, M + 10, y - 22, 3, 22, "red");
      txt(page, M + 22, y - 15, data.revNote, "m", 8.5, "red"); y -= 24;
    }
    /* totals, ACH */
    var need = 190;
    if (y - need < 60) { page = doc.addPage([W, H]); pages.push(page); y = head(page, false) - 6; }
    y -= 26;
    lab(page, W - M - 150, y, "Subtotal", "r"); txt(page, W - M - 10, y, money(data.subtotal), "r", 9, "ink", "r");
    rr(page, W - M - 230, y - 40, 230, 28, 4, "navy");
    lab(page, W - M - 150, y - 30, cm ? "Total credit" : "Total due", "r", "white", 7.5); txt(page, W - M - 10, y - 31, money(data.total), "b", 13, "white", "r");
    y -= 80;
    if (cm) {
      var ap = (data.applyLines && data.applyLines.length) ? data.applyLines : [["This credit has not been applied to an invoice yet.", ""]];
      var bw = 330, bh = 28 + ap.length * 13 + 16;
      rr(page, M, y - bh + 12, bw, bh, 5, "white", "line"); rect(page, M, y - bh + 12, 3, bh, "acc");
      lab(page, M + 16, y - 4, "Credit Application", "l", "accd");
      ap.forEach(function (r, i) { var last = i === ap.length - 1 && r[1]; txt(page, M + 16, y - 20 - i * 13, r[0], last ? "s" : "r", 8.5, last ? "navy" : "ink"); if (r[1]) txt(page, M + bw - 14, y - 20 - i * 13, r[1], last ? "b" : "m", 8.5, last ? "navy" : "ink", "r"); });
      txt(page, M + 16, y - 20 - ap.length * 13, "No payment is due on this credit memo.", "r", 8.5, "mut");
    } else {
    var ach = data.ach && data.ach.length ? data.ach : ["[ACH instructions are not set up yet - see Company Settings]"];
    var ah = 28 + ach.length * 12 + 14;
    rr(page, M, y - ah + 12, 300, ah, 5, "white", "line"); rect(page, M, y - ah + 12, 3, ah, "acc");
    lab(page, M + 16, y - 4, "ACH Instructions", "l", "accd");
    ach.forEach(function (t, i) { txt(page, M + 16, y - 20 - i * 12, t, "r", 8.5, "ink"); });
    txt(page, M + 16, y - 20 - ach.length * 12, "Reference invoice " + data.number + " on the payment.", "r", 8.5, "ink");
    }

    pages.forEach(function (pg, i) {
      pg.drawLine({ start: { x: M, y: 48 }, end: { x: W - M, y: 48 }, thickness: 0.6, color: col(P, "line") });
      txt(pg, M, 34, (cm ? "Credit Memo " : "Invoice ") + data.number + "  ·  Job " + data.job, "m", 7.5, "mut");
      txt(pg, W - M, 34, "Page " + (i + 1) + " of " + pages.length, "m", 7.5, "mut", "r");
    });
    return await doc.save();
  }
  /* INV # 1087-002_REV0 - PO # <po> - PARTIAL.pdf ; filenames may not exceed 50 characters (extension included), so the PO goes first */
  function isCM(num) { return /-CM\d+$/i.test(String(num || "")); }
  function fileName(num, rev, po, kind) {
    var cmf = isCM(num);
    var head = (cmf ? "CM # " : "INV # ") + num + "_REV" + (rev || 0), tail = cmf ? "" : " - " + kind, p = String(po || "").replace(/[\\\/:*?"<>|]/g, "-").trim();
    var full = head + (p ? " - PO # " + p : "") + tail + ".pdf";
    return full.length > 50 ? head + tail + ".pdf" : full;
  }
  root.APEXInvoiceSheet = { build: build, money: money, fileName: fileName, isCM: isCM };
})(typeof window !== "undefined" ? window : this);

/*  ---------------- Generate Invoice command (milestone form) ---------------- */
(function (root) {
  "use strict";
  var API = "/api/data/v9.2/", LIB = "/WebResources/crf9c_/lib/", LOGO = "/WebResources/crf9c_/img/apex-po-logo.png";
  var ANN = { Prefer: 'odata.include-annotations="*"' };
  function J(url, opt) {
    opt = opt || {};
    var h = Object.assign({ "Content-Type": "application/json", "OData-Version": "4.0" }, opt.headers || {});
    return fetch(API + url, Object.assign({}, opt, { headers: h })).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(r.status + " " + t.slice(0, 300)); });
      return r.status === 204 ? null : r.text().then(function (t) { return t ? JSON.parse(t) : null; });
    });
  }
  function loadScript(u) { return new Promise(function (ok, no) { var s = document.createElement("script"); s.src = u; s.onload = ok; s.onerror = function () { no(new Error(u.split("/").pop() + " did not load")); }; document.head.appendChild(s); }); }
  function b64(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  var assets = null;
  function loadAssets() {
    if (assets) return assets;
    assets = Promise.all([loadScript(LIB + "pdf-lib.min.js"), loadScript(LIB + "fontkit.umd.min.js"), loadScript(LIB + "inter-400.js"), loadScript(LIB + "inter-500.js"), loadScript(LIB + "inter-600.js"), loadScript(LIB + "inter-700.js"), fetch(LOGO).then(function (r) { return r.arrayBuffer(); })])
      .then(function (a) { var F = window.APEXFonts; return { pdfLib: window.PDFLib, fontkit: window.fontkit, inter400: b64(F["400"]), inter500: b64(F["500"]), inter600: b64(F["600"]), inter700: b64(F["700"]), logo: new Uint8Array(a[6]) }; })
      .catch(function (e) { assets = null; throw e; });
    return assets;
  }
  function iso(d) { function p(n) { return (n < 10 ? "0" : "") + n; } return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); }
  function addDays(d, n) { var x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); return x; }
  function say(t, m) { return Xrm.Navigation.openAlertDialog({ title: t, text: m }); }

  async function generate(fc) {
    var id = fc.data.entity.getId().replace(/[{}]/g, "").toLowerCase();
    var ms = await J("crf9c_jobmilestones(" + id + ")?$select=crf9c_sequence,crf9c_event,crf9c_amount,crf9c_status,crf9c_invoicenumber,_crf9c_job_value", { headers: ANN });
    if (ms.crf9c_status !== 241490002) { return say("Not ready to invoice", "This milestone is not marked Achieved. Set it to Achieved (with its actual date) first."); }
    if (ms.crf9c_invoicenumber) { return say("Already invoiced", "This milestone is already billed on invoice " + ms.crf9c_invoicenumber + "."); }
    var job = await J("crf9c_jobs(" + ms._crf9c_job_value + ")?$select=crf9c_jobnumber,crf9c_ponumber,crf9c_customerinstallationplatform,crf9c_poprojectname,crf9c_invoiceitemdetail,_crf9c_customer_value,_crf9c_projectmanager_value", { headers: ANN });
    var cu = await J("crf9c_customers(" + job._crf9c_customer_value + ")", { headers: ANN });
    var method = cu.crf9c_invoiceapprovalmethod;           /* 0 none, 1 portal service sheet, 2 MCC */
    var mccNames = [];
    if (method === 241490002) {
      var notes = await J("annotations?$select=filename,subject,notetext,isdocument&$filter=_objectid_value eq " + id);
      (notes.value || []).forEach(function (n) {
        if (n.isdocument && n.filename) mccNames.push(n.filename);
        var re = /rte_attachment[^>]*>([^<]+)</g, m;
        while ((m = re.exec(n.notetext || ""))) mccNames.push(m[1].trim());
      });
      if (!mccNames.length) return say("Signed MCC needed first", cu.crf9c_customername + " requires an approved Milestone Completion Certificate before invoicing. Attach the signed MCC to this milestone (Timeline note), then try again.");
    }
    /*backupcheck*/ if (method !== 241490002) { var bn = await J("annotations?$select=filename,notetext,isdocument&$filter=_objectid_value eq " + id); var hasBk = (bn.value || []).some(function (n) { return n.isdocument || /rte_attachment/.test(n.notetext || ""); }); if (!hasBk && !(await Xrm.Navigation.openConfirmDialog({ title: "No backup attached", text: "No backup is attached to this milestone. Backup attached here goes into the invoice package. Generate the invoice without it?", confirmButtonLabel: "Generate anyway", cancelButtonLabel: "Cancel" })).confirmed) return; } var ok = await Xrm.Navigation.openConfirmDialog({ title: "Generate invoice", text: "Create an invoice for Job " + job.crf9c_jobnumber + " milestone #" + ms.crf9c_sequence + " (" + ms.crf9c_event + ") for $" + Number(ms.crf9c_amount).toFixed(2) + "." + (mccNames.length ? " Signed MCC on file: " + mccNames.join("; ") + "." : "") + " It will be saved as a Draft for Tiago's approval.", confirmButtonLabel: "Generate" });
    if (!ok.confirmed) return;
    Xrm.Utility.showProgressIndicator("Generating invoice...");
    try {
      var ex = await J("crf9c_invoiceses?$select=crf9c_newcolumn&$filter=startswith(crf9c_newcolumn,'" + job.crf9c_jobnumber + "-') and statecode eq 0");
      var mx = 0; (ex.value || []).forEach(function (r) { var m = /-(\d+)$/.exec(r.crf9c_newcolumn || ""); if (m) mx = Math.max(mx, +m[1]); });
      var num = job.crf9c_jobnumber + "-" + ("00" + (mx + 1)).slice(-3);
      var today = new Date(), due = addDays(today, 30);
      var desc = "Milestone #" + ms.crf9c_sequence + " - " + ms.crf9c_event;
      var later = await J("crf9c_jobmilestones?$select=crf9c_sequence&$top=1&$filter=_crf9c_job_value eq " + ms._crf9c_job_value + " and statecode eq 0 and crf9c_sequence gt " + ms.crf9c_sequence);
      var kind = (later.value && later.value.length) ? "PARTIAL" : "FINAL";
      var inv = await J("crf9c_invoiceses", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({
        crf9c_newcolumn: num, crf9c_invoicedate: iso(today), crf9c_duedate: iso(due), crf9c_invoicetotal: ms.crf9c_amount, crf9c_type: 241490000, crf9c_rev: "0", crf9c_revdate: iso(today),
        crf9c_terms: 241490000, crf9c_approvalstatus: 241490000, crf9c_deliverystatus: 241490000, crf9c_paymentstatus: 241490000,
        crf9c_customerapprovalrequired: method !== 241490000 && method != null, crf9c_description: desc,
        "crf9c_Job@odata.bind": "/crf9c_jobs(" + ms._crf9c_job_value + ")" }) });
      var iid = inv.crf9c_invoicesid;
      await J("crf9c_invoicelineitemses", { method: "POST", body: JSON.stringify({ crf9c_description: desc, crf9c_qty: 1, crf9c_unitprice: ms.crf9c_amount, crf9c_extprice: ms.crf9c_amount,
        "crf9c_Invoice@odata.bind": "/crf9c_invoiceses(" + iid + ")", "crf9c_Milestone@odata.bind": "/crf9c_jobmilestones(" + id + ")" }) });
      await J("crf9c_jobmilestones(" + id + ")", { method: "PATCH", body: JSON.stringify({ crf9c_invoicenumber: num, crf9c_invoiceddate: iso(today), crf9c_status: 241490003 }) });
      var A = await loadAssets();
      var addr = [cu.crf9c_billingaddressline1, cu.crf9c_billingaddressline2, [cu.crf9c_billingcity, cu["crf9c_billingstate@OData.Community.Display.V1.FormattedValue"]].filter(Boolean).join(", ") + " " + (cu.crf9c_billingzipcode || "")].filter(function (x) { return x && String(x).trim(); });
      var subs = []; if (job.crf9c_customerinstallationplatform) subs.push("Asset: " + job.crf9c_customerinstallationplatform); if (job.crf9c_poprojectname) subs.push("Project: " + job.crf9c_poprojectname); String(job.crf9c_invoiceitemdetail || "").split(/\r?\n/).forEach(function (t) { if (t.trim()) subs.push(t.trim()); });
      var ach = [];
      try { var s = await J("crf9c_companysettings?$select=crf9c_value&$filter=crf9c_name eq 'ACH Instructions'"); if (s.value && s.value[0] && s.value[0].crf9c_value) ach = s.value[0].crf9c_value.split(/\r?\n/); } catch (e) { /* table not set up yet: sheet prints a clear placeholder */ }
      var bytes = await root.APEXInvoiceSheet.build({ number: num, kind: kind, rev: "0", date: iso(today), due: iso(due), terms: "Net 30", job: job.crf9c_jobnumber, po: job.crf9c_ponumber,
        pm: job["_crf9c_projectmanager_value@OData.Community.Display.V1.FormattedValue"] || "", billTo: { name: cu.crf9c_customername, lines: addr },
        asset: job.crf9c_customerinstallationplatform, project: job.crf9c_poprojectname,
        lines: [{ desc: desc, subs: subs, qty: 1, rate: ms.crf9c_amount, amount: ms.crf9c_amount }],
        note: method === 241490002 ? "Approved Certificate of Milestone Completion attached" : "", subtotal: ms.crf9c_amount, total: ms.crf9c_amount, ach: ach }, A);
      var up = await fetch(API + "crf9c_invoiceses(" + iid + ")/crf9c_invoicefile", { method: "PATCH", headers: { "Content-Type": "application/octet-stream", "x-ms-file-name": root.APEXInvoiceSheet.fileName(num, 0, job.crf9c_ponumber, kind) }, body: bytes });
      if (!up.ok) throw new Error("PDF saved nowhere: " + up.status);
      var url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); window.open(url, "_blank");
      Xrm.Utility.closeProgressIndicator();
      await say("Invoice " + num + " created", "Saved as a Draft with its PDF attached. Next step: Submit it to Tiago for approval.");
      fc.data.refresh(false);
    } catch (e) { Xrm.Utility.closeProgressIndicator(); await say("Could not generate invoice", String(e.message || e)); }
  }
  root.APEXInvoice = { generate: generate };
})(window);
