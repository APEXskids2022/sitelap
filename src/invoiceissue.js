/*  APEX SiteLap Blue - Invoice issuance commands (modelled on issuepo.js)
 *  Web resource: crf9c_/invoiceissue.js    Commands on the Invoice table (PrimaryControl):
 *    APEXInvoiceIssue.preview | submit | approve | returnWithComment | comment | markSent | markConfirmed
 *  Needs crf9c_/invoicesheet.js (generator) plus the PDF libraries, fonts and logo already in the environment.
 *  Rules: package = invoice sheet + signed MCC (from the milestone) + PDFs attached to the invoice, by filename.
 *  Whole package must be <= 25 MB. File name <= 50 characters (see APEXInvoiceSheet.fileName).
 *  Credit memos (Type = Credit Memo, number like 1084-CM01, negative total) use the same commands: the sheet prints as a
 *  CREDIT MEMO with a Credit Application box, and the approval email says CREDIT MEMO. See crf9c_/creditmemo.js. 1 Nov 2026.
 */
(function (root) {
  "use strict";
  var API = "/api/data/v9.2/", LIB = "/WebResources/crf9c_/lib/", LOGO = "/WebResources/crf9c_/img/apex-po-logo.png", MAXB = 25 * 1024 * 1024;
  var ANN = { Prefer: 'odata.include-annotations="*"' };
  var FV = "@OData.Community.Display.V1.FormattedValue";
  var AP = { draft: 241490000, pending: 241490001, approved: 241490002, customer: 241490003, toSend: 241490004, rejected: 241490005 };
  var DL = { notSent: 241490000, sent: 241490001, pendingConf: 241490002, confirmed: 241490003 };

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
  function toB64(u8) { var s = "", i, c = 0x8000; for (i = 0; i < u8.length; i += c) s += String.fromCharCode.apply(null, u8.subarray(i, i + c)); return btoa(s); }
  var assets = null;
  function loadAssets() {
    if (assets) return assets;
    assets = Promise.all([loadScript(LIB + "pdf-lib.min.js"), loadScript(LIB + "fontkit.umd.min.js"), loadScript(LIB + "inter-400.js"), loadScript(LIB + "inter-500.js"), loadScript(LIB + "inter-600.js"), loadScript(LIB + "inter-700.js"),
      root.APEXInvoiceSheet ? Promise.resolve() : loadScript("/WebResources/crf9c_/invoicesheet.js"), fetch(LOGO).then(function (r) { return r.arrayBuffer(); })])
      .then(function (a) { var F = window.APEXFonts; return { pdfLib: window.PDFLib, fontkit: window.fontkit, inter400: b64(F["400"]), inter500: b64(F["500"]), inter600: b64(F["600"]), inter700: b64(F["700"]), logo: new Uint8Array(a[7]) }; })
      .catch(function (e) { assets = null; throw e; });
    return assets;
  }
  function iso(d) { function p(n) { return (n < 10 ? "0" : "") + n; } return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); }
  function say(t, m) { return Xrm.Navigation.openAlertDialog({ title: t, text: m }); }
  function yes(t, m, label) { return Xrm.Navigation.openConfirmDialog({ title: t, text: m, confirmButtonLabel: label }).then(function (r) { return r.confirmed; }); }
  function me() { var g = Xrm.Utility.getGlobalContext().userSettings; return { id: g.userId.replace(/[{}]/g, "").toLowerCase(), name: g.userName }; }
  function idOf(fc) { return fc.data.entity.getId().replace(/[{}]/g, "").toLowerCase(); }
  function patch(id, body) { return J("crf9c_invoiceses(" + id + ")", { method: "PATCH", body: JSON.stringify(body) }); }

  /* small text prompt (Xrm dialogs cannot take typed input) */
  function promptText(title, label, required) {
    return new Promise(function (resolve) {
      var o = document.createElement("div");
      o.style.cssText = "position:fixed;inset:0;background:rgba(23,38,74,.45);z-index:2147483000;display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif";
      o.innerHTML = '<div style="background:#fff;border-radius:8px;width:460px;max-width:92vw;padding:20px;box-shadow:0 8px 30px rgba(0,0,0,.3)"><div style="font-size:18px;font-weight:600;color:#17264A;margin-bottom:6px"></div><div style="font-size:13px;color:#555;margin-bottom:8px"></div><textarea style="width:100%;height:110px;box-sizing:border-box;border:1px solid #E2DED4;border-radius:4px;padding:8px;font:14px Segoe UI,Arial"></textarea><div style="text-align:right;margin-top:12px"><button data-c style="margin-right:8px;padding:7px 16px;border:1px solid #E2DED4;background:#fff;border-radius:4px;cursor:pointer">Cancel</button><button data-o style="padding:7px 16px;border:0;background:#4A86E0;color:#fff;border-radius:4px;cursor:pointer">Save</button></div></div>';
      o.children[0].children[0].textContent = title; o.children[0].children[1].textContent = label;
      document.body.appendChild(o);
      var ta = o.querySelector("textarea"); ta.focus();
      function done(v) { document.body.removeChild(o); resolve(v); }
      o.querySelector("[data-c]").onclick = function () { done(null); };
      o.querySelector("[data-o]").onclick = function () { var v = ta.value.trim(); if (required && !v) { ta.style.borderColor = "#C0392B"; return; } done(v); };
    });
  }

  /* ---- everything the sheet needs, read from the invoice record ---- */
  async function collect(id) {
    var inv = await J("crf9c_invoiceses(" + id + ")?$select=crf9c_newcolumn,crf9c_invoicedate,crf9c_duedate,crf9c_invoicetotal,crf9c_approvalstatus,crf9c_deliverystatus,crf9c_rev,crf9c_revdate,crf9c_reasonforchange,crf9c_terms,crf9c_senton,crf9c_type,_crf9c_job_value,_crf9c_credited_invoice_value,_crf9c_apply_to_invoice_value", { headers: ANN });
    var job = await J("crf9c_jobs(" + inv._crf9c_job_value + ")?$select=crf9c_jobnumber,crf9c_ponumber,crf9c_customerinstallationplatform,crf9c_poprojectname,crf9c_invoiceitemdetail,_crf9c_customer_value,_crf9c_projectmanager_value", { headers: ANN });
    var cu = await J("crf9c_customers(" + job._crf9c_customer_value + ")", { headers: ANN });
    var lines = (await J("crf9c_invoicelineitemses?$select=crf9c_description,crf9c_qty,crf9c_unitprice,crf9c_extprice,_crf9c_milestone_value&$filter=_crf9c_invoice_value eq " + id + " and statecode eq 0&$orderby=createdon asc")).value || [];
    var msIds = [], maxSeq = null;
    for (var i = 0; i < lines.length; i++) {
      var mid = lines[i]._crf9c_milestone_value; if (!mid) continue;
      if (msIds.indexOf(mid) < 0) msIds.push(mid);
      var m = await J("crf9c_jobmilestones(" + mid + ")?$select=crf9c_sequence");
      if (m.crf9c_sequence != null && (maxSeq == null || m.crf9c_sequence > maxSeq)) maxSeq = m.crf9c_sequence;
    }
    var kind = "";
    if (maxSeq != null) {
      var later = await J("crf9c_jobmilestones?$select=crf9c_sequence&$top=1&$filter=_crf9c_job_value eq " + inv._crf9c_job_value + " and statecode eq 0 and crf9c_sequence gt " + maxSeq);
      kind = (later.value && later.value.length) ? "PARTIAL" : "FINAL";
    }
    var method = cu.crf9c_invoiceapprovalmethod, rev = String(inv.crf9c_rev || "0");
    var addr = [cu.crf9c_billingaddressline1, cu.crf9c_billingaddressline2, [cu.crf9c_billingcity, cu["crf9c_billingstate" + FV]].filter(Boolean).join(", ") + " " + (cu.crf9c_billingzipcode || "")].filter(function (x) { return x && String(x).trim(); });
    var subs = []; if (job.crf9c_customerinstallationplatform) subs.push("Asset: " + job.crf9c_customerinstallationplatform); if (job.crf9c_poprojectname) subs.push("Project: " + job.crf9c_poprojectname);
    String(job.crf9c_invoiceitemdetail || "").split(/\r?\n/).forEach(function (t) { if (t.trim()) subs.push(t.trim()); });
    var ach = []; try { var s = await J("crf9c_companysettings?$select=crf9c_value&$filter=crf9c_name eq 'ACH Instructions'"); if (s.value[0] && s.value[0].crf9c_value) ach = s.value[0].crf9c_value.split(/\r?\n/).filter(function (x) { return x.trim(); }); } catch (e) { }
    var notes = []; if (method === 241490002) notes.push("Approved Certificate of Milestone Completion attached");
    var revNote = (Number(rev) > 0 && inv.crf9c_reasonforchange) ? "Revision " + rev + ": " + inv.crf9c_reasonforchange : "";
    var terms = String(inv["crf9c_terms" + FV] || "").replace(/^NET/, "Net");
    var data = { number: inv.crf9c_newcolumn, kind: kind, rev: rev, date: inv.crf9c_invoicedate, due: inv.crf9c_duedate, terms: terms, job: job.crf9c_jobnumber, po: job.crf9c_ponumber,
      pm: job["_crf9c_projectmanager_value" + FV] || "", billTo: { name: cu.crf9c_customername, lines: addr }, asset: job.crf9c_customerinstallationplatform, project: job.crf9c_poprojectname,
      lines: lines.map(function (l, ix) { return { ms: !!l._crf9c_milestone_value, changed: Number(rev) > 0 && !l._crf9c_milestone_value, desc: l.crf9c_description, subs: ix === (function () { for (var z = 0; z < lines.length; z++) if (lines[z]._crf9c_milestone_value) return z; return 0; })() ? subs : [], qty: l.crf9c_qty, rate: l.crf9c_unitprice, amount: l.crf9c_extprice }; }),
      note: notes.join("  ·  "), revNote: revNote, subtotal: inv.crf9c_invoicetotal, total: inv.crf9c_invoicetotal, ach: ach };
    var cm = isCMInv(inv);
    if (cm) await cmData(inv, lines, data);
    return { inv: inv, job: job, data: data, method: method, msIds: msIds, kind: cm ? "" : kind, rev: rev, cm: cm };
  }

  /* ---- credit memo: what the sheet needs beyond an invoice ---- */
  function isCMInv(inv) { return inv.crf9c_type === 241490004 || /-CM\d+$/i.test(String(inv.crf9c_newcolumn || "")); }
  function m2(n) { n = Number(n || 0); return (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  async function cmData(inv, lines, data) {
    var amt = Math.round(-Number(inv.crf9c_invoicetotal || 0) * 100) / 100;
    data.doc = "cm"; data.note = ""; data.terms = ""; data.due = null;
    data.credits = inv["_crf9c_credited_invoice_value" + FV] || "";
    data.applyTo = inv["_crf9c_apply_to_invoice_value" + FV] || "";
    data.lines = lines.map(function (l) { var t = String(l.crf9c_description || "").split(/\r?\n/); return { desc: t[0], subs: t.slice(1).filter(function (x) { return x.trim(); }), qty: l.crf9c_qty, rate: l.crf9c_unitprice, amount: l.crf9c_extprice }; });
    data.applyLines = [];
    if (inv._crf9c_apply_to_invoice_value) {
      var t = await J("crf9c_invoiceses(" + inv._crf9c_apply_to_invoice_value + ")?$select=crf9c_newcolumn,crf9c_invoicetotal");
      var rows = (await J("crf9c_invoicepayments?$select=crf9c_name,crf9c_amountreceived,crf9c_entrytype&$filter=_crf9c_invoice_value eq " + inv._crf9c_apply_to_invoice_value + " and statecode eq 0")).value || [];
      var other = 0; rows.forEach(function (r) { var a = Number(r.crf9c_amountreceived || 0); if (r.crf9c_name === inv.crf9c_newcolumn || (r.crf9c_entrytype === 241490001 && Math.abs(a - amt) < 0.005)) return; other += a; });
      other = Math.round(other * 100) / 100;
      data.applyLines.push(["Invoice " + t.crf9c_newcolumn + " total", m2(t.crf9c_invoicetotal)]);
      if (other) data.applyLines.push(["Less payments already received", m2(-other)]);
      data.applyLines.push(["Less this credit memo", m2(-amt)]);
      data.applyLines.push(["Amount now due on invoice " + t.crf9c_newcolumn, m2(Number(t.crf9c_invoicetotal || 0) - other - amt)]);
    }
  }

  /* PDFs on a record's timeline: attached documents and files inside rich-text notes */
  async function pdfsOn(objectId) {
    var out = [], notes = (await J("annotations?$select=annotationid,filename,mimetype,isdocument,notetext&$filter=_objectid_value eq " + objectId)).value || [];
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      if (n.isdocument && /\.pdf$/i.test(n.filename || "")) {
        var full = await J("annotations(" + n.annotationid + ")?$select=documentbody");
        out.push({ name: n.filename, bytes: b64(full.documentbody) });
      }
      var re = /<a[^>]*rte_attachment[^>]*href="([^"]+)"[^>]*>([^<]+)</g, m;
      while ((m = re.exec(n.notetext || ""))) {
        var nm = m[2].replace(/&nbsp;/g, " ").trim(); if (!/\.pdf$/i.test(nm)) continue;
        var rsp = await fetch(m[1].replace(/&amp;/g, "&")); if (!rsp.ok) throw new Error("Could not read " + nm + " (" + rsp.status + ")");
        out.push({ name: nm, bytes: new Uint8Array(await rsp.arrayBuffer()) });
      }
    }
    return out;
  }
  function byName(a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }); }

  async function buildSheet(c) { var A = await loadAssets(); return root.APEXInvoiceSheet.build(c.data, A); }
  async function buildPackage(id, c) {
    var A = await loadAssets(), sheet = await root.APEXInvoiceSheet.build(c.data, A);
    var parts = [], mcc = [];
    for (var i = 0; i < c.msIds.length; i++) mcc = mcc.concat((await pdfsOn(c.msIds[i])).filter(function (p) { return !/^(INV|CM) #/i.test(p.name); }).sort(byName));
    var seenN = {}; mcc.forEach(function (p) { seenN[p.name.toLowerCase()] = 1; });
    var mine = (await pdfsOn(id)).filter(function (p) { return !/^(INV|CM) #/i.test(p.name) && !seenN[p.name.toLowerCase()]; }).sort(byName);
    parts = mcc.concat(mine); try { var ivo = await J("crf9c_invoiceses(" + id + ")?$select=crf9c_packageorder"); var ord = JSON.parse(ivo.crf9c_packageorder || "[]"); if (ord.length) { var ixp = function (p) { var q = ord.indexOf(String(p.name || "").toLowerCase()); return q < 0 ? 1e6 : q; }; parts = parts.map(function (p, i) { return { p: p, i: i }; }).sort(function (a, b) { return ixp(a.p) - ixp(b.p) || a.i - b.i; }).map(function (x) { return x.p; }); } } catch (e) { }
    var P = A.pdfLib, out = await P.PDFDocument.load(sheet);
    for (var k = 0; k < parts.length; k++) {
      var d = await P.PDFDocument.load(parts[k].bytes, { ignoreEncryption: true });
      (await out.copyPages(d, d.getPageIndices())).forEach(function (pg) { out.addPage(pg); });
    }
    var bytes = await out.save();
    if (bytes.length > MAXB) {
      var sizes = parts.map(function (p) { return p.name + " (" + (p.bytes.length / 1048576).toFixed(1) + " MB)"; }).join("; ");
      throw new Error("The package is " + (bytes.length / 1048576).toFixed(1) + " MB; the limit is 25 MB. Attached files: " + sizes + ". Make the largest file smaller and submit again.");
    }
    return { bytes: bytes, count: parts.length, names: parts.map(function (p) { return p.name; }) };
  }
  function downloadPdf(bytes, name) { try { var n = String(name || "Invoice"); if (!/\.pdf$/i.test(n)) n += ".pdf"; var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); a.download = n; document.body.appendChild(a); a.click(); setTimeout(function () { document.body.removeChild(a); }, 1000); } catch (e) { openPdf(bytes); } } function openPdf(bytes) { window.open(URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })), "_blank"); }

  async function file(id, name, bytes) {
    var up = await fetch(API + "crf9c_invoiceses(" + id + ")/crf9c_invoicefile", { method: "PATCH", headers: { "Content-Type": "application/octet-stream", "x-ms-file-name": name }, body: bytes });
    if (!up.ok) throw new Error("Could not save the PDF on the invoice (" + up.status + ").");
    /* keep each revision: a copy on the timeline, replaced if the same name already exists */
    try {
      var ex = await J("annotations?$select=annotationid&$filter=" + encodeURIComponent("_objectid_value eq " + id + " and isdocument eq true and filename eq '" + name.replace(/'/g, "''") + "'"));
      var body = { documentbody: toB64(bytes), filename: name, mimetype: "application/pdf", isdocument: true, subject: name };
      if (ex.value && ex.value.length) await J("annotations(" + ex.value[0].annotationid + ")", { method: "PATCH", body: JSON.stringify(body) });
      else { body["objectid_crf9c_invoices@odata.bind"] = "/crf9c_invoiceses(" + id + ")"; await J("annotations", { method: "POST", body: JSON.stringify(body) }); }
      return true;
    } catch (e) { return false; }
  }

  async function wrapRun(fn) { try { await fn(); } catch (e) { try { Xrm.Utility.closeProgressIndicator(); } catch (x) { } await say("Invoice action stopped", String(e.message || e)); } }

  /* ------------------------------------------------------------ commands */
  function preview(fc) { return wrapRun(async function () {
    Xrm.Utility.showProgressIndicator("Building preview...");
    var c = await collect(idOf(fc)); openPdf(await buildSheet(c)); Xrm.Utility.closeProgressIndicator(); }); }


  function sigHtml(name) { var n = String(name || ""); if (!/annie/i.test(n)) return n; var f = "font-family:Arial,Helvetica,sans-serif;font-size:8pt;color:#000;margin:0;line-height:1.45"; return '<div style="margin-top:6px"><div style="font-family:\'Brush Script MT\',\'Segoe Script\',cursive;font-style:italic;font-size:20pt;color:#2E4A7D;margin:0 0 4px">Annie Mauldin</div><div style="' + f + '"><b>Operations Manager</b></div><div style="' + f + '"><b style="color:#2E4A7D">Mobile:</b> <b>281-705-7330</b></div><div style="' + f + '"><b style="color:#2E4A7D">Fax:</b> <b>832-346-3453</b></div><div style="' + f + '"><b style="color:#2E4A7D">Email:</b> <a href="mailto:annie.mauldin@apexskids.com">annie.mauldin@apexskids.com</a></div><div style="' + f + ';color:#2E4A7D">13720 FM529 BLDG 500</div><div style="' + f + ';color:#2E4A7D">Houston, TX 77041</div><div style="' + f + '"><a href="http://www.apexskids.com/"><b>www.apexskids.com</b></a></div></div>'; }
async function draftApproval(id, c, name, bytes) {
    var u = me(), tu = await J("systemusers?$select=systemuserid,fullname&$filter=" + encodeURIComponent("internalemailaddress eq 'tiago.salies@apexskids.com' and isdisabled eq false"));
    var t = tu.value && tu.value[0]; if (!t || t.systemuserid.toLowerCase() === u.id) return;
    var QA = "/queues(0d0a8e64-e2c7-f111-aaaf-6045bd019b4c)";
    var num = c.inv.crf9c_newcolumn, rev = Number(c.rev || 0), cust = "";
    try { var jb = await J("crf9c_jobs(" + c.inv._crf9c_job_value + ")?$select=_crf9c_customer_value", { headers: ANN }); cust = jb["_crf9c_customer_value@OData.Community.Display.V1.FormattedValue"] || ""; } catch (e) { }
    var amt = c.cm ? m2(c.inv.crf9c_invoicetotal) : "$" + Number(c.inv.crf9c_invoicetotal || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    var link = location.origin + "/main.aspx?appid=64a277e0-6e9e-f111-b8dc-6045bd0192d6&pagetype=webresource&webresourceName=crf9c_%2Fapexinvoice.html&data=" + id;
    var DOC = c.cm ? "CREDIT MEMO" : "INVOICE", Doc = c.cm ? "Credit memo" : "Invoice";
    var subject = DOC + " FOR APPROVAL - " + num + (rev > 0 ? " REV " + rev : "") + " - Job " + c.job.crf9c_jobnumber + (cust ? " - " + cust : "") + " - " + amt;
    var body = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:12pt;color:#000">' + "Hello " + String(t.fullname || "Tiago").split(" ")[0] + ",<br><br>" + Doc + " " + num + (rev > 0 ? " (Revision " + rev + ")" : "") + " for Job " + c.job.crf9c_jobnumber + (c.job.crf9c_ponumber ? ", Customer PO " + c.job.crf9c_ponumber : "") + (cust ? " (" + cust + ")" : "") + " is ready for your approval.<br><br>" + (c.cm ? "Credit amount: " + m2(c.inv.crf9c_invoicetotal) + (c.data.credits ? "<br>Credits invoice: " + c.data.credits : "") + (c.data.applyTo ? "<br>To be applied to invoice: " + c.data.applyTo : "") + "<br>The credit memo is attached as a PDF." : "Amount: " + amt + "<br>The invoice and its backup are attached as one PDF.") + "<br><br>Open it in SiteLap to approve or return it with a comment:<br><a href=\"" + link + "\">" + Doc + " " + num + "</a><br><br>Thank you,<br>" + sigHtml(u.name) + "</div>";
    var r = await fetch(API + "emails", { method: "POST", headers: { "Content-Type": "application/json", Prefer: "return=representation" }, body: JSON.stringify({ subject: subject, description: body, directioncode: true, email_activity_parties: [
      { "partyid_queue@odata.bind": QA, participationtypemask: 1 },
      { "partyid_systemuser@odata.bind": "/systemusers(" + t.systemuserid + ")", participationtypemask: 2 },
      { "partyid_queue@odata.bind": QA, participationtypemask: 4 } ] }) });
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 200));
    var emailId = (await r.json()).activityid;
    var b64 = "", CH = 0x8000; for (var k = 0; k < bytes.length; k += CH) b64 += String.fromCharCode.apply(null, bytes.subarray(k, k + CH));
    var ar = await fetch(API + "activitymimeattachments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ "objectid_email@odata.bind": "/emails(" + emailId + ")", objecttypecode: "email", filename: name, mimetype: "application/pdf", body: btoa(b64) }) });
    if (!ar.ok) throw new Error("The email was drafted but the PDF could not be attached (" + ar.status + ").");
    Xrm.Navigation.openForm({ entityName: "email", entityId: emailId });
  }

  function submit(fc) { return wrapRun(async function () {
    var id = idOf(fc), c = await collect(id), inv = c.inv, rev = c.rev, sent = inv.crf9c_deliverystatus >= DL.sent;
    if (inv.crf9c_approvalstatus === AP.pending && !(await yes("Already waiting", "This invoice is already waiting on Tiago. Submit it again and restart the approval round?", "Submit again"))) return;
    if (sent) {
      if (!inv.crf9c_reasonforchange) return say("Reason for Change needed", "Invoice " + inv.crf9c_newcolumn + " was already sent. Fill in Reason for Change on the invoice, save, and submit again - it will go out as REV " + (Number(rev) + 1) + ".");
      if (!(await yes("Revise this invoice", "Invoice " + inv.crf9c_newcolumn + " was already sent. Submitting raises it from REV " + rev + " to REV " + (Number(rev) + 1) + " and restarts approval.", "Revise"))) return;
      rev = String(Number(rev) + 1); c.data.rev = rev; c.rev = rev;
      c.data.revNote = "Revision " + rev + ": " + inv.crf9c_reasonforchange; c.data.lines.forEach(function (l) { l.changed = !l.ms; }); await addNote(id, "Revision " + rev + ": " + String(inv.crf9c_reasonforchange).slice(0, 60), inv.crf9c_reasonforchange);
    }
    Xrm.Utility.showProgressIndicator("Building package...");
    var pk = await buildPackage(id, c), name = root.APEXInvoiceSheet.fileName(inv.crf9c_newcolumn, rev, c.job.crf9c_ponumber, c.kind || "FINAL");
    var kept = await file(id, name, pk.bytes), u = me(), t = iso(new Date());
    var upd = { crf9c_approvalstatus: AP.pending, crf9c_submittedon: t, "crf9c_SubmittedBy@odata.bind": "/systemusers(" + u.id + ")", crf9c_rejectioncomment: null };
    if (sent) { upd.crf9c_rev = rev; upd.crf9c_revdate = t; upd.crf9c_deliverystatus = DL.notSent; upd.crf9c_senton = null; upd.crf9c_confirmedon = null; upd.crf9c_customerapprovedon = null; upd.crf9c_internalapprovedon = null; upd["crf9c_InternalApprovedBy@odata.bind"] = null; }
    await patch(id, upd); Xrm.Utility.closeProgressIndicator(); downloadPdf(pk.bytes, name);
    await say("Submitted for approval", name + " - " + pk.count + " attached PDF(s) behind the invoice, " + (pk.bytes.length / 1048576).toFixed(1) + " MB." + (kept ? "" : " (A copy could not be kept on the timeline - the file on the invoice is current.)"));
    try { await draftApproval(id, c, name, pk.bytes); } catch (e2) { await say("Submitted, but the approval email could not be drafted", String(e2.message || e2)); }
    fc.data.refresh(false); }); }

  function approve(fc) { return wrapRun(async function () {
    var id = idOf(fc), inv = await patchless(id);
    if (inv.crf9c_approvalstatus !== AP.pending) return say("Not waiting on approval", "Only an invoice that has been submitted for approval can be approved.");
    /*approverOnly*/ var em = ""; try { var su = await J("systemusers(" + me().id + ")?$select=internalemailaddress"); em = String(su.internalemailaddress || "").toLowerCase(); } catch (e) { } if (em !== "tiago.salies@apexskids.com" && em !== "annie.mauldin@apexskids.com") return say("Approval limited", "Only Tiago or Annie can approve an invoice."); var u = me(); await patch(id, { crf9c_approvalstatus: AP.approved, crf9c_internalapprovedon: iso(new Date()), "crf9c_InternalApprovedBy@odata.bind": "/systemusers(" + u.id + ")" });
    fc.data.refresh(false); }); }
  function patchless(id) { return J("crf9c_invoiceses(" + id + ")?$select=crf9c_approvalstatus,crf9c_deliverystatus,crf9c_newcolumn"); }

  async function addNote(id, subject, text) {
    var u = me(); await J("annotations", { method: "POST", body: JSON.stringify({ subject: subject, notetext: text + "\n\n- " + u.name + ", " + new Date().toLocaleString(), "objectid_crf9c_invoices@odata.bind": "/crf9c_invoiceses(" + id + ")" }) });
  }
  function returnWithComment(fc) { return wrapRun(async function () {
    var id = idOf(fc), inv = await patchless(id);
    if ([AP.pending, AP.approved, AP.customer, AP.toSend].indexOf(inv.crf9c_approvalstatus) < 0 || inv.crf9c_deliverystatus >= DL.sent) return say("Cannot return this invoice", inv.crf9c_deliverystatus >= DL.sent ? "This invoice has already been sent. To change it, fill in Reason for Change and use Submit for Approval to issue a new revision." : "Only an invoice that is waiting on approval or approved (not yet sent) can be returned.");
    var t = await promptText("Return invoice " + inv.crf9c_newcolumn, "What needs to change? This goes on the invoice Timeline and back to the sender.", true); if (!t) return;
    await addNote(id, "Returned: " + t.slice(0, 60), t); await patch(id, { crf9c_approvalstatus: AP.rejected, crf9c_rejectioncomment: t });
    fc.data.refresh(false); }); }
  function comment(fc) { return wrapRun(async function () {
    var id = idOf(fc), inv = await patchless(id), t = await promptText("Comment on invoice " + inv.crf9c_newcolumn, "Saved on the invoice Timeline. The approval status does not change.", true); if (!t) return;
    await addNote(id, "Comment: " + t.slice(0, 60), t); fc.data.refresh(false); }); }

  function markSent(fc) { return wrapRun(async function () {
    var id = idOf(fc), inv = await patchless(id);
    if (inv.crf9c_approvalstatus !== AP.approved && inv.crf9c_approvalstatus !== AP.toSend) return say("Not approved yet", "An invoice has to be approved before it is marked as sent.");
    if (!(await yes("Mark as sent", "Record invoice " + inv.crf9c_newcolumn + " as sent today? (SiteLap does not send it - you do.)", "Mark sent"))) return;
    await patch(id, { crf9c_approvalstatus: AP.toSend, crf9c_deliverystatus: DL.sent, crf9c_senton: iso(new Date()) }); fc.data.refresh(false); }); }
  function markConfirmed(fc) { return wrapRun(async function () {
    var id = idOf(fc), inv = await patchless(id);
    if (inv.crf9c_deliverystatus !== DL.sent && inv.crf9c_deliverystatus !== DL.pendingConf) return say("Not sent yet", "Only a sent invoice can be marked as confirmed by the customer.");
    await patch(id, { crf9c_deliverystatus: DL.confirmed, crf9c_confirmedon: iso(new Date()) }); fc.data.refresh(false); }); }

  root.APEXInvoiceIssue = { preview: preview, submit: submit, approve: approve, returnWithComment: returnWithComment, comment: comment, markSent: markSent, markConfirmed: markConfirmed };
})(window);

//v1792244060577