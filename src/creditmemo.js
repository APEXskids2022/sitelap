/*  APEX SiteLap Blue - Credit memos
 *  Web resource: crf9c_/creditmemo.js    Called from the Invoice page (apexinvoice.html):
 *    APEXCreditMemo.issue(fc)  - on an invoice: create a Draft credit memo against it (1084-CM01, 1084-CM02 ...)
 *    APEXCreditMemo.apply(fc)  - on an approved credit memo: apply it to an open invoice on the same job
 *  A credit memo is a row in Invoices with Type = Credit Memo and a NEGATIVE total, so job billing totals net out.
 *  It goes through the same Preview / Submit for Approval / Approve / Draft Email / Mark Sent steps as an invoice
 *  (crf9c_/invoiceissue.js and crf9c_/invoiceemail.js recognise it).
 *  Applying writes two Invoice Payment rows (entry type Credit Memo): +amount on the invoice it is applied to and
 *  -amount on the credit memo itself, then recalculates both (crf9c_/invoicepay.js), so both show their true balance.
 *  Added 1 Nov 2026 (first use: Job 1084, credit for duplicate billing on INV 1084-008, applied to INV 1084-010).
 */
(function (root) {
  "use strict";
  var API = "/api/data/v9.2/", OFF = 241490000, CM_TYPE = 241490004;
  var ANN = { Prefer: 'odata.include-annotations="*"' }, FV = "@OData.Community.Display.V1.FormattedValue";
  var AP = { draft: OFF, pending: OFF + 1, approved: OFF + 2, customer: OFF + 3, toSend: OFF + 4, rejected: OFF + 5 };
  var ENTRY_CM = OFF + 1, METHOD_OTHER = OFF + 4;

  function J(url, opt) {
    opt = opt || {};
    var h = Object.assign({ "Content-Type": "application/json", "OData-Version": "4.0" }, opt.headers || {});
    return fetch(API + url, Object.assign({}, opt, { headers: h })).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(r.status + " " + t.slice(0, 300)); });
      return r.status === 204 ? null : r.text().then(function (t) { return t ? JSON.parse(t) : null; });
    });
  }
  function iso(d) { function p(n) { return (n < 10 ? "0" : "") + n; } return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); }
  function idOf(fc) { return fc.data.entity.getId().replace(/[{}]/g, "").toLowerCase(); }
  function say(t, m) { return Xrm.Navigation.openAlertDialog({ title: t, text: m }); }
  function yes(t, m, label) { return Xrm.Navigation.openConfirmDialog({ title: t, text: m, confirmButtonLabel: label }).then(function (r) { return r.confirmed; }); }
  function me() { var g = Xrm.Utility.getGlobalContext().userSettings; return { id: g.userId.replace(/[{}]/g, "").toLowerCase(), name: g.userName }; }
  function r2(n) { return Math.round(Number(n || 0) * 100) / 100; }
  function money(n) { n = Number(n || 0); return (n < 0 ? "-" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  /* navigation-property names of the two self-lookups, read from metadata once (used for @odata.bind) */
  var NAV = null;
  async function nav() {
    if (NAV) return NAV;
    var r = (await J("EntityDefinitions(LogicalName='crf9c_invoices')/ManyToOneRelationships?$select=ReferencingAttribute,ReferencingEntityNavigationPropertyName&$filter=ReferencedEntity eq 'crf9c_invoices'")).value || [];
    var m = {}; r.forEach(function (x) { m[x.ReferencingAttribute] = x.ReferencingEntityNavigationPropertyName; });
    if (!m.crf9c_credited_invoice || !m.crf9c_apply_to_invoice) throw new Error("The Credited Invoice / Apply To Invoice columns were not found on Invoices.");
    NAV = { credited: m.crf9c_credited_invoice + "@odata.bind", apply: m.crf9c_apply_to_invoice + "@odata.bind" }; return NAV;
  }
  function isCM(inv) { return inv.crf9c_type === CM_TYPE || /-CM\d+$/i.test(String(inv.crf9c_newcolumn || "")); }
  function balOf(i) { return i.crf9c_balance != null ? Number(i.crf9c_balance) : Number(i.crf9c_invoicetotal || 0) - Number(i.crf9c_amountpaid || 0); }
  async function note(id, subject, text) {
    var u = me(); await J("annotations", { method: "POST", body: JSON.stringify({ subject: subject, notetext: text + "\n\n- " + u.name + ", " + new Date().toLocaleString(), "objectid_crf9c_invoices@odata.bind": "/crf9c_invoiceses(" + id + ")" }) });
  }
  async function pay() {
    if (!root.APEXInvoicePay) await new Promise(function (ok, no) { var s = document.createElement("script"); s.src = "/WebResources/crf9c_/invoicepay.js"; s.onload = ok; s.onerror = function () { no(new Error("invoicepay.js did not load")); }; document.head.appendChild(s); });
    return root.APEXInvoicePay;
  }
  /* open invoices on the job a credit can be applied to (not credit memos, balance above zero) */
  async function openInvoices(jobId, exceptId) {
    var rows = (await J("crf9c_invoiceses?$select=crf9c_invoicesid,crf9c_newcolumn,crf9c_invoicetotal,crf9c_amountpaid,crf9c_balance,crf9c_type,crf9c_paymentstatus&$filter=_crf9c_job_value eq " + jobId + " and statecode eq 0&$orderby=crf9c_newcolumn asc")).value || [];
    return rows.filter(function (r) { return r.crf9c_invoicesid !== exceptId && !isCM(r) && balOf(r) > 0.005; });
  }

  /* ---- the Issue Credit Memo form ---- */
  function form(src, open) {
    return new Promise(function (resolve) {
      var o = document.createElement("div");
      o.style.cssText = "position:fixed;inset:0;background:rgba(23,38,74,.45);z-index:2147483000;display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif";
      var f = "width:100%;box-sizing:border-box;border:1px solid #E2DED4;border-radius:4px;padding:7px;font:14px Segoe UI,Arial;margin-bottom:10px";
      var opts = '<option value="">Do not apply yet</option>' + open.map(function (r) { return '<option value="' + r.crf9c_invoicesid + '">' + esc(r.crf9c_newcolumn) + " - open balance " + esc(money(balOf(r))) + "</option>"; }).join("");
      o.innerHTML = '<div style="background:#fff;border-radius:8px;width:520px;max-width:94vw;padding:20px;box-shadow:0 8px 30px rgba(0,0,0,.3)">' +
        '<div style="font-size:18px;font-weight:600;color:#17264A;margin-bottom:4px">Issue credit memo</div>' +
        '<div style="font-size:13px;color:#555;margin-bottom:12px">Credits invoice ' + esc(src.crf9c_newcolumn) + ' (' + esc(money(src.crf9c_invoicetotal)) + '). It is saved as a Draft for approval, like an invoice.</div>' +
        '<label>Credit amount (positive number)</label><input data-a type="number" step="0.01" min="0" style="' + f + '">' +
        '<label>Line description (prints in bold on the credit memo)</label><input data-t style="' + f + '" value="Credit - ' + esc("INV " + src.crf9c_newcolumn) + '">' +
        '<label>Reason / detail (prints under the line; Enter for a new line)</label><textarea data-r style="' + f + ';height:90px;resize:vertical"></textarea>' +
        '<label>Apply the credit to</label><select data-p style="' + f + '">' + opts + "</select>" +
        '<div data-e style="color:#C0392B;font-size:13px;min-height:16px;margin-bottom:6px"></div>' +
        '<div style="text-align:right"><button data-c style="margin-right:8px;padding:7px 16px;border:1px solid #E2DED4;background:#fff;border-radius:4px;cursor:pointer">Cancel</button><button data-o style="padding:7px 16px;border:0;background:#4A86E0;color:#fff;border-radius:4px;cursor:pointer">Create credit memo</button></div></div>';
      document.body.appendChild(o);
      if (open.length === 1) o.querySelector("[data-p]").value = open[0].crf9c_invoicesid;
      function done(v) { document.body.removeChild(o); resolve(v); }
      o.querySelector("[data-c]").onclick = function () { done(null); };
      o.querySelector("[data-o]").onclick = function () {
        var a = r2(parseFloat(o.querySelector("[data-a]").value)), t = o.querySelector("[data-t]").value.trim(), r = o.querySelector("[data-r]").value.trim(), p = o.querySelector("[data-p]").value, e = o.querySelector("[data-e]");
        if (!(a > 0)) { e.textContent = "Enter the credit amount as a positive number."; return; }
        if (!t) { e.textContent = "Type a line description."; return; }
        if (!r) { e.textContent = "Explain the reason for the credit - it prints on the credit memo."; return; }
        var tgt = open.filter(function (x) { return x.crf9c_invoicesid === p; })[0];
        if (tgt && a > balOf(tgt) + 0.005) { e.textContent = "The credit is more than the open balance on " + tgt.crf9c_newcolumn + " (" + money(balOf(tgt)) + ")."; return; }
        done({ amount: a, title: t, reason: r, apply: tgt || null });
      };
    });
  }

  async function issue(fc) {
    try {
      var id = idOf(fc);
      var src = await J("crf9c_invoiceses(" + id + ")?$select=crf9c_newcolumn,crf9c_invoicetotal,crf9c_type,crf9c_approvalstatus,crf9c_deliverystatus,_crf9c_job_value", { headers: ANN });
      if (isCM(src)) return say("This is a credit memo", "Open the invoice being credited and issue the credit memo from there.");
      if (!src._crf9c_job_value) return say("No job", "Invoice " + src.crf9c_newcolumn + " is not linked to a job, so the credit memo cannot be numbered.");
      if (!(src.crf9c_deliverystatus >= OFF + 1) && !(await yes("Invoice not sent yet", "Invoice " + src.crf9c_newcolumn + " has not been sent to the customer. If it is wrong, it is usually better to return and fix it. Issue a credit memo anyway?", "Issue credit memo"))) return;
      var job = await J("crf9c_jobs(" + src._crf9c_job_value + ")?$select=crf9c_jobnumber");
      var open = await openInvoices(src._crf9c_job_value, null);
      var v = await form(src, open); if (!v) return;
      Xrm.Utility.showProgressIndicator("Creating credit memo...");
      var ex = (await J("crf9c_invoiceses?$select=crf9c_newcolumn&$filter=startswith(crf9c_newcolumn,'" + job.crf9c_jobnumber + "-CM')")).value || [];
      var mx = 0; ex.forEach(function (r) { var m = /-CM(\d+)$/i.exec(r.crf9c_newcolumn || ""); if (m) mx = Math.max(mx, +m[1]); });
      var num = job.crf9c_jobnumber + "-CM" + ("0" + (mx + 1)).slice(-2), today = iso(new Date());
      var body = { crf9c_newcolumn: num, crf9c_invoicedate: today, crf9c_invoicetotal: -v.amount, crf9c_type: CM_TYPE, crf9c_rev: "0", crf9c_revdate: today,
        crf9c_approvalstatus: AP.draft, crf9c_deliverystatus: OFF, crf9c_paymentstatus: OFF, crf9c_customerapprovalrequired: false,
        crf9c_description: "Credit memo against INV " + src.crf9c_newcolumn + (v.apply ? ", applied to INV " + v.apply.crf9c_newcolumn : ""),
        "crf9c_Job@odata.bind": "/crf9c_jobs(" + src._crf9c_job_value + ")" };
      var N = await nav(); body[N.credited] = "/crf9c_invoiceses(" + id + ")";
      if (v.apply) body[N.apply] = "/crf9c_invoiceses(" + v.apply.crf9c_invoicesid + ")";
      var cm = await J("crf9c_invoiceses", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(body) });
      await J("crf9c_invoicelineitemses", { method: "POST", body: JSON.stringify({ crf9c_description: v.title + "\n" + v.reason, crf9c_qty: 1, crf9c_unitprice: -v.amount, crf9c_extprice: -v.amount,
        crf9c_billingitemtype: OFF, "crf9c_Invoice@odata.bind": "/crf9c_invoiceses(" + cm.crf9c_invoicesid + ")" }) });
      await note(id, "Credit memo " + num + " issued: " + money(-v.amount), "Credit memo " + num + " for " + money(-v.amount) + " was created against this invoice" + (v.apply ? " and will be applied to INV " + v.apply.crf9c_newcolumn : "") + ".\nReason: " + v.reason);
      Xrm.Utility.closeProgressIndicator();
      await say("Credit memo " + num + " created", "Saved as a Draft for " + money(-v.amount) + ". Next: Preview it, then Submit for Approval. Once Tiago approves it, use Apply Credit to apply it to " + (v.apply ? "INV " + v.apply.crf9c_newcolumn : "an open invoice") + ".");
      var url = location.origin + "/main.aspx?appid=64a277e0-6e9e-f111-b8dc-6045bd0192d6&pagetype=webresource&webresourceName=crf9c_%2Fapexinvoice.html&data=" + cm.crf9c_invoicesid;
      try { window.top.location.href = url; } catch (e) { location.href = url; }
    } catch (e) { try { Xrm.Utility.closeProgressIndicator(); } catch (x) { } await say("Could not create the credit memo", String(e.message || e)); }
  }

  /* ---- Apply Credit (on an approved credit memo) ---- */
  function pick(open, amt) {
    return new Promise(function (resolve) {
      var o = document.createElement("div");
      o.style.cssText = "position:fixed;inset:0;background:rgba(23,38,74,.45);z-index:2147483000;display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif";
      o.innerHTML = '<div style="background:#fff;border-radius:8px;width:460px;max-width:92vw;padding:20px;box-shadow:0 8px 30px rgba(0,0,0,.3)"><div style="font-size:18px;font-weight:600;color:#17264A;margin-bottom:12px">Apply ' + esc(money(amt)) + ' credit to</div><select style="width:100%;box-sizing:border-box;border:1px solid #E2DED4;border-radius:4px;padding:7px;font:14px Segoe UI,Arial">' +
        open.map(function (r) { return '<option value="' + r.crf9c_invoicesid + '">' + esc(r.crf9c_newcolumn) + " - open balance " + esc(money(balOf(r))) + "</option>"; }).join("") +
        '</select><div style="text-align:right;margin-top:14px"><button data-c style="margin-right:8px;padding:7px 16px;border:1px solid #E2DED4;background:#fff;border-radius:4px;cursor:pointer">Cancel</button><button data-o style="padding:7px 16px;border:0;background:#4A86E0;color:#fff;border-radius:4px;cursor:pointer">Apply</button></div></div>';
      document.body.appendChild(o);
      function done(v) { document.body.removeChild(o); resolve(v); }
      o.querySelector("[data-c]").onclick = function () { done(null); };
      o.querySelector("[data-o]").onclick = function () { var id = o.querySelector("select").value; done(open.filter(function (x) { return x.crf9c_invoicesid === id; })[0] || null); };
    });
  }

  async function apply(fc) {
    try {
      var id = idOf(fc);
      var cm = await J("crf9c_invoiceses(" + id + ")?$select=crf9c_newcolumn,crf9c_invoicetotal,crf9c_type,crf9c_approvalstatus,_crf9c_job_value,_crf9c_apply_to_invoice_value,_crf9c_credited_invoice_value", { headers: ANN });
      if (!isCM(cm)) return say("Not a credit memo", "Apply Credit is for credit memos. To record money received on an invoice, use Record Payment.");
      if ([AP.approved, AP.customer, AP.toSend].indexOf(cm.crf9c_approvalstatus) < 0) return say("Not approved yet", "Credit memo " + cm.crf9c_newcolumn + " has to be approved before it is applied.");
      var amt = r2(-Number(cm.crf9c_invoicetotal || 0));
      if (!(amt > 0)) return say("No credit amount", "The credit memo total is " + money(cm.crf9c_invoicetotal) + ". It should be a negative amount.");
      var mine = (await J("crf9c_invoicepayments?$select=crf9c_invoicepaymentid&$filter=_crf9c_invoice_value eq " + id + " and statecode eq 0")).value || [];
      if (mine.length) return say("Already applied", "Credit memo " + cm.crf9c_newcolumn + " already has an application recorded. See its Payments section.");
      await nav(); var open = await openInvoices(cm._crf9c_job_value, id), tgt = null;
      if (cm._crf9c_apply_to_invoice_value) tgt = open.filter(function (r) { return r.crf9c_invoicesid === cm._crf9c_apply_to_invoice_value; })[0] || null;
      if (!tgt) { if (!open.length) return say("Nothing to apply to", "There is no invoice with an open balance on this job."); tgt = await pick(open, amt); if (!tgt) return; }
      if (amt > balOf(tgt) + 0.005) return say("Credit is larger than the balance", "Invoice " + tgt.crf9c_newcolumn + " has " + money(balOf(tgt)) + " open; this credit is " + money(amt) + ".");

      /* a credit entered by hand before this credit memo existed: reuse it instead of crediting twice */
      var rows = (await J("crf9c_invoicepayments?$select=crf9c_invoicepaymentid,crf9c_name,crf9c_amountreceived,crf9c_paymentnotes&$filter=_crf9c_invoice_value eq " + tgt.crf9c_invoicesid + " and statecode eq 0 and crf9c_entrytype eq " + ENTRY_CM)).value || [];
      var hand = rows.filter(function (r) { return Math.abs(Number(r.crf9c_amountreceived) - amt) < 0.005 && String(r.crf9c_name || "") !== cm.crf9c_newcolumn; })[0];
      var today = iso(new Date()), what = "Credit memo " + cm.crf9c_newcolumn + " applied" + (cm["_crf9c_credited_invoice_value" + FV] ? " (credits INV " + cm["_crf9c_credited_invoice_value" + FV] + ")" : "");
      if (hand) {
        if (!(await yes("Credit already entered by hand", "Invoice " + tgt.crf9c_newcolumn + " already has a " + money(amt) + " credit memo entry (\"" + hand.crf9c_name + "\"). Link that entry to " + cm.crf9c_newcolumn + " instead of adding a second credit?", "Link it"))) return;
        await J("crf9c_invoicepayments(" + hand.crf9c_invoicepaymentid + ")", { method: "PATCH", body: JSON.stringify({ crf9c_name: cm.crf9c_newcolumn, crf9c_paymentnotes: what + ". " + (hand.crf9c_paymentnotes || "") }) });
      } else {
        if (!(await yes("Apply credit", "Apply " + money(amt) + " from credit memo " + cm.crf9c_newcolumn + " to invoice " + tgt.crf9c_newcolumn + "? Its balance goes from " + money(balOf(tgt)) + " to " + money(balOf(tgt) - amt) + ".", "Apply"))) return;
        await J("crf9c_invoicepayments", { method: "POST", body: JSON.stringify({ crf9c_name: cm.crf9c_newcolumn, crf9c_amountreceived: amt, crf9c_datereceived: today, crf9c_entrytype: ENTRY_CM, crf9c_paymentmethod: METHOD_OTHER, crf9c_paymentnotes: what + ".", "crf9c_Invoice@odata.bind": "/crf9c_invoiceses(" + tgt.crf9c_invoicesid + ")" }) });
      }
      await J("crf9c_invoicepayments", { method: "POST", body: JSON.stringify({ crf9c_name: "Applied to " + tgt.crf9c_newcolumn, crf9c_amountreceived: -amt, crf9c_datereceived: today, crf9c_entrytype: ENTRY_CM, crf9c_paymentmethod: METHOD_OTHER, crf9c_paymentnotes: "Credit applied to INV " + tgt.crf9c_newcolumn + ".", "crf9c_Invoice@odata.bind": "/crf9c_invoiceses(" + id + ")" }) });
      if (cm._crf9c_apply_to_invoice_value !== tgt.crf9c_invoicesid) await J("crf9c_invoiceses(" + id + ")", { method: "PATCH", body: JSON.stringify((function () { var b = {}; b[NAV.apply] = "/crf9c_invoiceses(" + tgt.crf9c_invoicesid + ")"; return b; })()) });
      var P = await pay(), a = await P.recalcInvoice(tgt.crf9c_invoicesid); await P.recalcInvoice(id);
      await note(tgt.crf9c_invoicesid, "Credit memo " + cm.crf9c_newcolumn + " applied: " + money(-amt), what + " for " + money(amt) + ". Balance now " + money(a.bal) + ".");
      await note(id, "Applied to INV " + tgt.crf9c_newcolumn, "Applied " + money(amt) + " to invoice " + tgt.crf9c_newcolumn + ". Its balance is now " + money(a.bal) + ".");
      fc.data.refresh(false);
      await say("Credit applied", "Invoice " + tgt.crf9c_newcolumn + " balance is now " + money(a.bal) + ". Credit memo " + cm.crf9c_newcolumn + " is fully applied.");
    } catch (e) { await say("Could not apply the credit", String(e.message || e)); }
  }

  root.APEXCreditMemo = { issue: issue, apply: apply, isCM: isCM, CM_TYPE: CM_TYPE };
})(window);
