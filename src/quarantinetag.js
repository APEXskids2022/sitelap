/*
  APEX SiteLap Blue - Quarantine Receipt red tag (A24)
  Custom Code Register entry: "Print Red Tag" button on Quarantine Receipt (form and grid).
  Builds a one-page letter-size red tag PDF in the browser with pdf-lib (already installed as
  crf9c_/lib/pdf-lib.min.js). Nothing is written to Dataverse; the PDF downloads and opens.
  Entry point from the command bar: APEXQuarantineTag.printFromForm(primaryControl)
  Pure builder (testable in Node): APEXQuarantineTag.build(data, PDFLib) -> Uint8Array
  data = { number, po, line, job, part, quantity, reason, detail, quarantinedOn, who, shelf }
*/
var APEXQuarantineTag = (function () {
  "use strict";

  function clean(s) {
    // Standard PDF fonts only cover WinAnsi; replace anything else so the tag never fails to build.
    return String(s == null ? "" : s).replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
  }

  function wrap(text, font, size, maxW) {
    var words = clean(text).split(/\s+/).filter(Boolean), lines = [], cur = "";
    words.forEach(function (w) {
      var t = cur ? cur + " " + w : w;
      if (font.widthOfTextAtSize(t, size) <= maxW) { cur = t; }
      else { if (cur) lines.push(cur); cur = w; }
    });
    if (cur) lines.push(cur);
    return lines;
  }

  async function build(d, PDFLib) {
    var rgb = PDFLib.rgb, StandardFonts = PDFLib.StandardFonts;
    var pdf = await PDFLib.PDFDocument.create();
    var page = pdf.addPage([612, 792]);
    var bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    var reg = await pdf.embedFont(StandardFonts.Helvetica);
    var red = rgb(0.80, 0.07, 0.07), dark = rgb(0.12, 0.12, 0.12), grey = rgb(0.40, 0.40, 0.40);

    // heavy red border
    page.drawRectangle({ x: 18, y: 18, width: 576, height: 756, borderColor: red, borderWidth: 6 });

    // banner
    page.drawRectangle({ x: 18, y: 600, width: 576, height: 174, color: red });
    var b1 = "QUARANTINED";
    var bs = 68;
    page.drawText(b1, { x: (612 - bold.widthOfTextAtSize(b1, bs)) / 2, y: 676, size: bs, font: bold, color: rgb(1, 1, 1) });
    var b2 = "DO NOT USE - DO NOT MOVE - HOLD FOR DISPOSITION";
    page.drawText(b2, { x: (612 - bold.widthOfTextAtSize(b2, 20)) / 2, y: 626, size: 20, font: bold, color: rgb(1, 1, 1) });

    // rows
    var rows = [
      ["QUARANTINE NO.", d.number],
      ["PO / LINE", [d.po, d.line ? "line " + d.line : ""].filter(Boolean).join("   ")],
      ["JOB", d.job],
      ["PART / ITEM", d.part],
      ["QUANTITY", d.quantity],
      ["REASON", [d.reason, d.detail].filter(Boolean).join(" - ")],
      ["QUARANTINED ON", d.quarantinedOn],
      ["PUT HERE BY", d.who],
      ["SHELF LOCATION", d.shelf]
    ];
    rows = rows.filter(function (r) { return r[0] !== "PART / ITEM" || r[1]; });
    var y = 566, left = 46, labelW = 170, valueX = left + labelW, maxW = 612 - 46 - valueX;
    rows.forEach(function (r) {
      var big = (r[0] === "QUARANTINE NO." || r[0] === "PO / LINE" || r[0] === "QUANTITY");
      var size = big ? 26 : 20;
      var lines = wrap(r[1] || "-", bold, size, maxW);
      var h = Math.max(1, lines.length) * (size + 4) + 14;
      page.drawLine({ start: { x: left, y: y + 8 }, end: { x: 612 - 46, y: y + 8 }, thickness: 0.8, color: rgb(0.8, 0.8, 0.8) });
      page.drawText(r[0], { x: left, y: y - size + 8, size: 11, font: bold, color: grey });
      lines.forEach(function (ln, i) {
        page.drawText(ln, { x: valueX, y: y - size + 4 - i * (size + 4), size: size, font: bold, color: dark });
      });
      y -= h;
    });

    var f = "Remove this tag only when the PM or Purchasing has released the material in SiteLap Blue.";
    page.drawText(clean(f), { x: 46, y: 44, size: 11, font: reg, color: grey });
    return await pdf.save();
  }

  function fmtDate(v) {
    if (!v) return "";
    var d = (v instanceof Date) ? v : new Date(v);
    if (isNaN(d)) return "";
    return (d.getMonth() + 1) + "/" + d.getDate() + "/" + d.getFullYear();
  }

  function loadScript(url) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = url; s.onload = res; s.onerror = function () { rej(new Error("Could not load " + url)); };
      document.head.appendChild(s);
    });
  }

  async function printFromForm(formContext) {
    try {
      var g = function (n) { var a = formContext.getAttribute(n); return a ? a.getValue() : null; };
      var lk = function (n) { var v = g(n); return v && v[0] ? v[0].name : ""; };
      var reasonAttr = formContext.getAttribute("crf9c_reason");
      var reason = reasonAttr && reasonAttr.getSelectedOption ? (reasonAttr.getSelectedOption() || {}).text : "";
      var owner = formContext.getAttribute("ownerid"); var who = owner && owner.getValue() && owner.getValue()[0] ? owner.getValue()[0].name : "";
      var data = {
        number: g("crf9c_quarantinenumber") || "",
        po: lk("crf9c_purchase"),
        line: lk("crf9c_poline"),
        job: lk("crf9c_job"),
        part: "",
        quantity: g("crf9c_quantity") == null ? "" : String(g("crf9c_quantity")),
        reason: reason || "",
        detail: g("crf9c_reasondetail") || "",
        quarantinedOn: fmtDate(g("crf9c_quarantinedon")),
        who: who,
        shelf: g("crf9c_shelflocation") || ""
      };
      var base = Xrm.Utility.getGlobalContext().getClientUrl();
      if (typeof PDFLib === "undefined") { await loadScript(base + "/WebResources/crf9c_/lib/pdf-lib.min.js"); }
      var bytes = await build(data, window.PDFLib);
      var blob = new Blob([bytes], { type: "application/pdf" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = "Red Tag " + clean(data.number) + ".pdf";
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
    } catch (e) {
      Xrm.Navigation.openAlertDialog({ text: "The red tag could not be built: " + (e && e.message ? e.message : e) });
    }
  }

  return { build: build, printFromForm: printFromForm };
})();
if (typeof module !== "undefined") { module.exports = APEXQuarantineTag; }
