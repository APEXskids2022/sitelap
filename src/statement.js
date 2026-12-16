/*  APEX SiteLap Blue - Customer statement PDF
 *  Web resource: crf9c_/statement.js   exposes APEXStatement.build(data, assets) -> Uint8Array, APEXStatement.fileName(customer, asOf)
 *  data: { customer:{name, lines[]}, asOf:'YYYY-MM-DD', rows:[{inv, date, due, job, po, amount, paid, balance, late}],
 *          payments:[{date, ref, inv, amount}], paymentsFrom:'YYYY-MM-DD', ach:[] }
 */
(function (root) {
  "use strict";
  var W = 612, H = 792, M = 40;
  var C = { navy: [0x17,0x26,0x4A], acc: [0xFB,0xAE,0x42], accd: [0xB4,0x70,0x0B], ink: [0x1F,0x29,0x37], mut: [0x6B,0x72,0x80], line: [0xE2,0xDE,0xD4], zeb: [0xF7,0xF8,0xFB], white: [255,255,255], red: [0xB4,0x2B,0x2B] };
  function col(P, k) { var c = C[k]; return P.rgb(c[0]/255, c[1]/255, c[2]/255); }
  function money(v) { var n = Number(v || 0), s = Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ","); return (n < 0 ? "-$" : "$") + s; }
  function dUS(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ""); return m ? m[2] + "/" + m[3] + "/" + m[1] : (iso || ""); }
  function fileName(cust, asOf) { var n = String(cust || "Customer").replace(/[\\\/:*?"<>|,.]/g, "").replace(/\s+/g, " ").trim(); var s = " - Statement " + asOf + ".pdf"; return (n.slice(0, 50 - s.length)).trim() + s; }

  async function build(d, A) {
    var P = A.pdfLib, doc = await P.PDFDocument.create(); doc.registerFontkit(A.fontkit);
    var F = { r: await doc.embedFont(A.inter400, { subset: true }), m: await doc.embedFont(A.inter500, { subset: true }), s: await doc.embedFont(A.inter600, { subset: true }), b: await doc.embedFont(A.inter700, { subset: true }) };
    var logo = await doc.embedPng(A.logo), pages = [], pg, y;
    function rr(p, x, yb, w, h, r, fill, stroke) {
      var s = "M " + r + " 0 H " + (w - r) + " A " + r + " " + r + " 0 0 1 " + w + " " + r + " V " + (h - r) + " A " + r + " " + r + " 0 0 1 " + (w - r) + " " + h + " H " + r + " A " + r + " " + r + " 0 0 1 0 " + (h - r) + " V " + r + " A " + r + " " + r + " 0 0 1 " + r + " 0 Z";
      var o = { x: x, y: yb + h }; if (fill) o.color = col(P, fill); if (stroke) { o.borderColor = col(P, stroke); o.borderWidth = 0.8; } p.drawSvgPath(s, o);
    }
    function rect(p, x, yb, w, h, k) { p.drawRectangle({ x: x, y: yb, width: w, height: h, color: col(P, k) }); }
    function txt(p, x, yy, t, f, sz, k, al) { t = String(t); var w = F[f].widthOfTextAtSize(t, sz); p.drawText(t, { x: al === "r" ? x - w : al === "c" ? x - w / 2 : x, y: yy, font: F[f], size: sz, color: col(P, k) }); }
    function lab(p, x, yy, t, al, k, sz) { t = String(t).toUpperCase(); sz = sz || 6.6; var sp = 0.8, w = F.s.widthOfTextAtSize(t, sz) + sp * t.length; p.pushOperators(P.setCharacterSpacing(sp)); p.drawText(t, { x: al === "r" ? x - w : x, y: yy, font: F.s, size: sz, color: col(P, k || "mut") }); p.pushOperators(P.setCharacterSpacing(0)); }
    function head(p) {
      var lw = 120, lh = lw * logo.height / logo.width; p.drawImage(logo, { x: M, y: H - M - lh + 6, width: lw, height: lh });
      lab(p, W - M, H - M - 4, "Statement of account", "r"); txt(p, W - M, H - M - 26, "As of " + dUS(d.asOf), "b", 16, "navy", "r");
      rect(p, M, H - M - lh - 12, W - 2 * M, 2.5, "acc"); return H - M - lh - 36;
    }
    var X = { inv: M + 8, date: 128, due: 182, job: 236, po: 266, amt: 424, paid: 486, bal: W - M - 8, late: 0 };
    function thead(p, yy) {
      rect(p, M, yy - 16, W - 2 * M, 20, "navy");
      lab(p, X.inv, yy - 9, "Invoice", "l", "white"); lab(p, X.date, yy - 9, "Date", "l", "white"); lab(p, X.due, yy - 9, "Due", "l", "white"); lab(p, X.job, yy - 9, "Job", "l", "white"); lab(p, X.po, yy - 9, "Customer PO", "l", "white");
      lab(p, X.amt, yy - 9, "Amount", "r", "white"); lab(p, X.paid, yy - 9, "Paid", "r", "white"); lab(p, X.bal, yy - 9, "Balance", "r", "white"); return yy - 20;
    }
    pg = doc.addPage([W, H]); pages.push(pg); y = head(pg);
    lab(pg, M, y, "Statement for"); txt(pg, M, y - 14, d.customer.name, "s", 11, "navy");
    (d.customer.lines || []).forEach(function (t, i) { txt(pg, M, y - 27 - i * 11.5, t, "r", 8.8, "ink"); });
    /* aging summary */
    var b = { cur: 0, a: 0, b: 0, c: 0, d: 0 }, tot = 0;
    d.rows.forEach(function (r) { var l = r.late, v = Number(r.balance || 0); tot += v; if (l <= 0) b.cur += v; else if (l <= 30) b.a += v; else if (l <= 60) b.b += v; else if (l <= 90) b.c += v; else b.d += v; });
    var cells = [["Current", b.cur], ["1-30 past due", b.a], ["31-60", b.b], ["61-90", b.c], ["Over 90", b.d]], bx = 262, bw = (W - M - bx) / 5;
    rr(pg, bx - 6, y - 52, W - M - bx + 6, 58, 5, "zeb", "line");
    cells.forEach(function (c, i) { var cx = bx + i * bw; lab(pg, cx + 2, y - 4, c[0], "l", "mut", 5.8); txt(pg, cx + 2, y - 20, money(c[1]), "s", 8.6, i > 0 && c[1] > 0.005 ? "red" : "ink"); });
    rect(pg, bx - 6, y - 52, W - M - bx + 6, 0.01, "zeb"); lab(pg, bx + 2, y - 38, "Total due", "l", "navy", 6.4); txt(pg, W - M - 8, y - 42, money(tot), "b", 14, "navy", "r");
    y -= 78; y = thead(pg, y);
    var idx = 0;
    d.rows.forEach(function (r) {
      if (y < 110) { pg = doc.addPage([W, H]); pages.push(pg); y = head(pg) - 4; y = thead(pg, y); }
      var h = 18; if (idx % 2 === 0) rect(pg, M, y - h + 5, W - 2 * M, h, "zeb");
      txt(pg, X.inv, y - 7, r.inv, "s", 8.2, "navy"); txt(pg, X.date, y - 7, dUS(r.date), "r", 8, "ink"); txt(pg, X.due, y - 7, dUS(r.due), "r", 8, r.late > 0 ? "red" : "ink");
      txt(pg, X.job, y - 7, r.job || "", "r", 8, "ink"); var po = String(r.po || ""); while (po.length > 22 && F.r.widthOfTextAtSize(po, 7.2) > 102) po = po.slice(0, -1);
      txt(pg, X.po, y - 7, po, "r", 7.2, "mut"); txt(pg, X.amt, y - 7, money(r.amount), "r", 8, "ink", "r"); txt(pg, X.paid, y - 7, money(r.paid), "r", 8, "ink", "r"); txt(pg, X.bal, y - 7, money(r.balance), "s", 8.4, "ink", "r");
      y -= h; idx++;
    });
    if (!d.rows.length) { txt(pg, M + 8, y - 8, "No open invoices.", "r", 9, "mut"); y -= 20; }
    pg.drawLine({ start: { x: M, y: y + 5 }, end: { x: W - M, y: y + 5 }, thickness: 0.6, color: col(P, "line") });
    txt(pg, W - M - 8, y - 10, "Total due  " + money(tot), "b", 10.5, "navy", "r"); y -= 34;
    if (d.payments && d.payments.length) {
      if (y < 170) { pg = doc.addPage([W, H]); pages.push(pg); y = head(pg) - 4; }
      lab(pg, M, y, "Payments received since " + dUS(d.paymentsFrom)); y -= 14;
      d.payments.forEach(function (p) {
        if (y < 80) { pg = doc.addPage([W, H]); pages.push(pg); y = head(pg) - 4; }
        txt(pg, M + 8, y, dUS(p.date), "r", 8, "ink"); txt(pg, 128, y, p.inv, "s", 8, "navy"); txt(pg, 200, y, String(p.ref || "").slice(0, 52), "r", 7.6, "mut"); txt(pg, W - M - 8, y, money(p.amount), "r", 8, "ink", "r"); y -= 12.5;
      });
      y -= 10;
    }
    if (d.ach && d.ach.length) {
      var ah = 22 + (d.ach.length + 1) * 11.5;
      if (y - ah < 60) { pg = doc.addPage([W, H]); pages.push(pg); y = head(pg) - 4; }
      rr(pg, M, y - ah + 12, 290, ah, 5, "white", "line"); rect(pg, M, y - ah + 12, 3, ah, "acc"); lab(pg, M + 14, y - 3, "ACH Instructions", "l", "accd");
      d.ach.forEach(function (t, i) { txt(pg, M + 14, y - 17 - i * 11.5, t, "r", 8.2, "ink"); }); txt(pg, M + 14, y - 17 - d.ach.length * 11.5, "Reference the invoice number(s) on the payment.", "r", 8.2, "ink");
    }
    pages.forEach(function (p, i) {
      p.drawLine({ start: { x: M, y: 46 }, end: { x: W - M, y: 46 }, thickness: 0.6, color: col(P, "line") });
      txt(p, M, 32, "Statement  ·  " + d.customer.name + "  ·  " + dUS(d.asOf), "m", 7.2, "mut"); txt(p, W - M, 32, "Page " + (i + 1) + " of " + pages.length, "m", 7.2, "mut", "r");
    });
    return await doc.save();
  }
  root.APEXStatement = { build: build, fileName: fileName };
})(typeof window !== "undefined" ? window : this);
