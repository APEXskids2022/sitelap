/*  APEX SiteLap Blue - Attach Files to Invoice
 *  Web resource: crf9c_/invoiceattach.js   Command on the Invoice table: APEXInvoiceAttach.run  (parameter: PrimaryControl)
 *  Pick many backup files at once and file them against this invoice as Notes, in one pass. Modelled on Attach PO Files.
 *  Submit for Approval merges every PDF filed here (in filename order) into the invoice package behind the invoice sheet.
 *  Nothing is written until the list has been shown and confirmed; same-name files are skipped; generated INV # packages are skipped;
 *  files over the environment limit are reported and skipped; non-PDFs are filed but flagged; PDF total is shown against the 25 MB package limit.
 */
(function (root) {
  "use strict";
  var API = "/api/data/v9.2/", MAXPKG = 25 * 1024 * 1024;
  function J(url, opt) {
    opt = opt || {};
    var h = Object.assign({ "Content-Type": "application/json", "OData-Version": "4.0" }, opt.headers || {});
    return fetch(API + url, Object.assign({}, opt, { headers: h })).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(r.status + " " + t.slice(0, 300)); });
      return r.status === 204 ? null : r.text().then(function (t) { return t ? JSON.parse(t) : null; });
    });
  }
  function say(t, m) { return Xrm.Navigation.openAlertDialog({ title: t, text: m }); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function mb(n) { return (n / 1048576).toFixed(n < 1048576 ? 2 : 1) + " MB"; }
  function isPdf(f) { return /\.pdf$/i.test(f.name) || f.type === "application/pdf"; }
  function pick() {
    return new Promise(function (ok) {
      var i = document.createElement("input"); i.type = "file"; i.multiple = true; i.style.display = "none";
      i.onchange = function () { var a = Array.prototype.slice.call(i.files || []); i.remove(); ok(a); };
      document.body.appendChild(i); i.click();
    });
  }
  function b64(file) {
    return new Promise(function (ok, no) {
      var r = new FileReader(); r.onerror = function () { no(new Error("Could not read " + file.name)); };
      r.onload = function () { ok(String(r.result).split(",")[1] || ""); }; r.readAsDataURL(file);
    });
  }
  function confirmList(rows, tot, existing) {
    return new Promise(function (resolve) {
      var o = document.createElement("div");
      o.style.cssText = "position:fixed;inset:0;background:rgba(23,38,74,.45);z-index:2147483000;display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif";
      var go = rows.filter(function (r) { return r.go; }).length;
      var body = rows.map(function (r) {
        var col = r.go ? (r.pdf ? "#1F6F45" : "#8A5209") : "#B3261E";
        return '<tr><td style="padding:5px 8px;border-bottom:1px solid #ECE8DE;word-break:break-all">' + esc(r.f.name) + '</td><td style="padding:5px 8px;border-bottom:1px solid #ECE8DE;white-space:nowrap;text-align:right">' + mb(r.f.size) + '</td><td style="padding:5px 8px;border-bottom:1px solid #ECE8DE;color:' + col + ';font-weight:600">' + esc(r.note) + '</td></tr>';
      }).join("");
      var over = tot.pdf + existing > MAXPKG;
      o.innerHTML = '<div style="background:#fff;border-radius:10px;width:760px;max-width:94vw;max-height:88vh;display:flex;flex-direction:column;box-shadow:0 10px 40px rgba(0,0,0,.35)">' +
        '<div style="background:#17264A;color:#fff;padding:14px 20px;border-radius:10px 10px 0 0;font-size:18px;font-weight:600">Attach files</div>' +
        '<div style="padding:14px 20px;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr><th style="text-align:left;padding:5px 8px;border-bottom:2px solid #17264A">File</th><th style="text-align:right;padding:5px 8px;border-bottom:2px solid #17264A">Size</th><th style="text-align:left;padding:5px 8px;border-bottom:2px solid #17264A">What happens</th></tr></thead><tbody>' + body + '</tbody></table>' +
        '<div style="margin-top:12px;font-size:14px;color:' + (over ? "#B3261E" : "#55534C") + '">PDFs already on the invoice: ' + mb(existing) + ". Adding: " + mb(tot.pdf) + ". Package limit: 25 MB" + (over ? " - this will be too large to submit; shrink a file first." : ".") + '</div>' +
        '<div style="margin-top:6px;font-size:13px;color:#55534C">Only PDFs are merged into the invoice package, in filename order. Name files 1, 2, 3 at the start to set the order.</div></div>' +
        '<div style="padding:12px 20px;display:flex;gap:10px;justify-content:flex-end;border-top:1px solid #ECE8DE"><button id="ia-no" style="font:inherit;padding:8px 18px;border-radius:8px;border:1px solid #D9DDE6;background:#fff;color:#17264A;font-weight:600;cursor:pointer">Cancel</button><button id="ia-ok" ' + (go ? "" : "disabled ") + 'style="font:inherit;padding:8px 18px;border-radius:8px;border:1px solid #FBB03B;background:#FBB03B;color:#17264A;font-weight:700;cursor:pointer;opacity:' + (go ? 1 : 0.5) + '">Attach ' + go + " file" + (go === 1 ? "" : "s") + '</button></div></div>';
      document.body.appendChild(o);
      o.querySelector("#ia-no").onclick = function () { o.remove(); resolve(false); };
      o.querySelector("#ia-ok").onclick = function () { o.remove(); resolve(true); };
    });
  }
  async function run(fc) {
    try {
      var id = fc.data.entity.getId().replace(/[{}]/g, "").toLowerCase();
      if (!id) { await say("Save first", "Save the invoice, then attach files."); return; }
      var en = fc.data.entity.getEntityName(), isMs = en === "crf9c_jobmilestone", nav = isMs ? ["objectid_crf9c_jobmilestone", "crf9c_jobmilestones"] : ["objectid_crf9c_invoices", "crf9c_invoiceses"];
      var files = await pick(); if (!files.length) return;
      var lim = 5 * 1048576; try { var org = await J("organizations?$select=maxuploadfilesize"); if (org.value && org.value[0] && org.value[0].maxuploadfilesize) lim = org.value[0].maxuploadfilesize; } catch (e) { }
      var ex = (await J("annotations?$select=filename,filesize,mimetype&$filter=_objectid_value eq " + id + " and isdocument eq true")).value || [];
      var have = {}, existing = 0;
      ex.forEach(function (a) { have[String(a.filename || "").toLowerCase()] = 1; if (/pdf/i.test((a.mimetype || "") + (a.filename || "")) && !/^INV #/i.test(a.filename || "")) existing += Number(a.filesize || 0); });
      var seen = {}, tot = { pdf: 0 };
      var rows = files.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); }).map(function (f) {
        var k = f.name.toLowerCase(), r = { f: f, pdf: isPdf(f), go: true, note: "Attach" };
        if (/^INV #/i.test(f.name)) { r.go = false; r.note = "Skipped - generated invoice package"; }
        else if (have[k] || seen[k]) { r.go = false; r.note = "Skipped - already attached"; }
        else if (f.size > lim) { r.go = false; r.note = "Too big - limit is " + mb(lim); }
        else if (!r.pdf) { r.note = "Attach - not a PDF, will not be merged"; }
        seen[k] = 1; if (r.go && r.pdf) tot.pdf += f.size; return r;
      });
      if (!(await confirmList(rows, tot, existing))) return;
      var done = 0, bad = [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i]; if (!r.go) continue;
        try {
          var body = { subject: r.f.name.replace(/\.[^.]+$/, ""), filename: r.f.name, mimetype: r.f.type || (r.pdf ? "application/pdf" : "application/octet-stream"), isdocument: true, documentbody: await b64(r.f), };
          body[nav[0] + "@odata.bind"] = "/" + nav[1] + "(" + id + ")";
          await J("annotations", { method: "POST", body: JSON.stringify(body) }); done++;
        } catch (e) { bad.push(r.f.name + " (" + String(e.message || e).slice(0, 80) + ")"); }
      }
      try { fc.data.refresh(false); } catch (e) { }
      var msg = done + " file" + (done === 1 ? "" : "s") + " attached to this " + (isMs ? "milestone. They will be merged into the invoice package when the invoice is submitted." : "invoice.") + (done && !isMs ? " Press Submit for Approval to rebuild the package with them." : "");
      if (bad.length) msg += "\n\nNot attached:\n" + bad.join("\n");
      await say("Attach files", msg);
    } catch (e) { await say("Could not attach files", String(e.message || e)); }
  }
  root.APEXInvoiceAttach = { run: run };
})(window);
