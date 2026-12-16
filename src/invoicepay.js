/*  APEX SiteLap Blue - Invoice payments
 *  Web resource: crf9c_/invoicepay.js   Commands on the Invoice table: APEXInvoicePay.record, APEXInvoicePay.recalc
 *  Each payment, credit memo or short-pay write-off is a row in Invoice Payments. Amount Paid / Balance / Payment Date /
 *  Payment Status on the invoice are recalculated from those rows.
 */
(function (root) {
  "use strict";
  var API = "/api/data/v9.2/";
  var PAID = 241490003;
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
  function money(n) { return "$" + Number(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

  /* total the rows, write the invoice */
  async function recalc(id) {
    var inv = await J("crf9c_invoiceses(" + id + ")?$select=crf9c_invoicetotal,crf9c_paymentstatus,crf9c_duedate");
    var rows = (await J("crf9c_invoicepayments?$select=crf9c_amountreceived,crf9c_datereceived&$filter=_crf9c_invoice_value eq " + id + " and statecode eq 0")).value || [];
    var paid = 0, last = null;
    rows.forEach(function (r) { paid += Number(r.crf9c_amountreceived || 0); if (r.crf9c_datereceived && (!last || r.crf9c_datereceived > last)) last = r.crf9c_datereceived; });
    paid = Math.round(paid * 100) / 100; var bal = Math.round((Number(inv.crf9c_invoicetotal || 0) - paid) * 100) / 100;
    var upd = { crf9c_amountpaid: paid, crf9c_balance: bal, crf9c_paymentdate: last };
    if (bal <= 0.005 && rows.length) upd.crf9c_paymentstatus = PAID;
    else if (inv.crf9c_paymentstatus === PAID) upd.crf9c_paymentstatus = (inv.crf9c_duedate && inv.crf9c_duedate.slice(0, 10) < iso(new Date())) ? 241490002 : 241490001;
    await J("crf9c_invoiceses(" + id + ")", { method: "PATCH", body: JSON.stringify(upd) });
    return { paid: paid, bal: bal };
  }

  function form(defAmt) {
    return new Promise(function (resolve) {
      var o = document.createElement("div");
      o.style.cssText = "position:fixed;inset:0;background:rgba(23,38,74,.45);z-index:2147483000;display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif";
      var f = "width:100%;box-sizing:border-box;border:1px solid #E2DED4;border-radius:4px;padding:7px;font:14px Segoe UI,Arial;margin-bottom:10px";
      o.innerHTML = '<div style="background:#fff;border-radius:8px;width:440px;max-width:92vw;padding:20px;box-shadow:0 8px 30px rgba(0,0,0,.3)"><div style="font-size:18px;font-weight:600;color:#17264A;margin-bottom:12px">Record payment</div>' +
        '<label>Date received</label><input data-d type="date" style="' + f + '"><label>Amount</label><input data-a type="number" step="0.01" style="' + f + '">' +
        '<label>Type</label><select data-t style="' + f + '"><option value="241490000">Payment</option><option value="241490001">Credit Memo</option><option value="241490002">Short-pay Write-off</option></select>' +
        '<label>Method</label><select data-m style="' + f + '"><option value="241490000">ACH</option><option value="241490001">Check</option><option value="241490002">Wire</option><option value="241490003">Credit Card</option><option value="241490004">Other</option></select>' +
        '<label>Remittance reference (check #, ACH trace, remittance advice #)</label><input data-r style="' + f + '"><label>Notes</label><input data-n style="' + f + '">' +
        '<div style="text-align:right"><button data-c style="margin-right:8px;padding:7px 16px;border:1px solid #E2DED4;background:#fff;border-radius:4px;cursor:pointer">Cancel</button><button data-o style="padding:7px 16px;border:0;background:#4A86E0;color:#fff;border-radius:4px;cursor:pointer">Save payment</button></div></div>';
      document.body.appendChild(o);
      o.querySelector("[data-d]").value = iso(new Date()); o.querySelector("[data-a]").value = Number(defAmt).toFixed(2);
      function done(v) { document.body.removeChild(o); resolve(v); }
      o.querySelector("[data-c]").onclick = function () { done(null); };
      o.querySelector("[data-o]").onclick = function () {
        var d = o.querySelector("[data-d]").value, a = parseFloat(o.querySelector("[data-a]").value), r = o.querySelector("[data-r]").value.trim();
        if (!d || !(a !== 0) || isNaN(a)) { return; }
        if (!r) { o.querySelector("[data-r]").style.borderColor = "#C0392B"; return; }
        done({ date: d, amount: a, type: +o.querySelector("[data-t]").value, method: +o.querySelector("[data-m]").value, ref: r, notes: o.querySelector("[data-n]").value.trim() });
      };
    });
  }

  async function record(fc) {
    try {
      var id = idOf(fc), inv = await J("crf9c_invoiceses(" + id + ")?$select=crf9c_newcolumn,crf9c_invoicetotal,crf9c_amountpaid,crf9c_balance");
      var bal = inv.crf9c_balance != null ? inv.crf9c_balance : inv.crf9c_invoicetotal;
      var v = await form(bal > 0 ? bal : 0); if (!v) return;
      if (v.type === 0 && v.amount > bal + 0.005 && !(await Xrm.Navigation.openConfirmDialog({ title: "More than the balance", text: "This payment (" + money(v.amount) + ") is more than the open balance (" + money(bal) + "). Save it anyway?", confirmButtonLabel: "Save anyway" })).confirmed) return;
      var body = { crf9c_name: v.ref, crf9c_amountreceived: v.type === 0 ? v.amount : v.amount, crf9c_datereceived: v.date, crf9c_entrytype: v.type, crf9c_paymentmethod: v.method, crf9c_paymentnotes: v.notes || null, "crf9c_Invoice@odata.bind": "/crf9c_invoiceses(" + id + ")" };
      await J("crf9c_invoicepayments", { method: "POST", body: JSON.stringify(body) });
      var t = await recalc(id); fc.data.refresh(false);
      await say("Payment recorded", "Invoice " + inv.crf9c_newcolumn + ": paid " + money(t.paid) + ", balance " + money(t.bal) + (t.bal <= 0.005 ? " - Paid in Full." : "."));
    } catch (e) { await say("Could not record payment", String(e.message || e)); }
  }
  async function recalcCmd(fc) { try { var t = await recalc(idOf(fc)); fc.data.refresh(false); await say("Recalculated", "Paid " + money(t.paid) + ", balance " + money(t.bal) + "."); } catch (e) { await say("Could not recalculate", String(e.message || e)); } }

  root.APEXInvoicePay = { record: record, recalc: recalcCmd, recalcInvoice: recalc };
})(window);
