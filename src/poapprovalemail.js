/* SiteLap - PO approval request email. Raised when a PO is issued for approval.
 * Builds a DRAFT email activity. Never sends. Called by issuepo.js.  30 Sep 2026.
 *
 * Routing follows APEX-PSCM-REF-0003 (Procurement Guide) and APEX-MGMT-REF-0004
 * (Authority Limit Matrix), both Rev B:
 *   Job-Related (job 10XX/11XX)  1st level Project Manager, $5,000; above that President/CEO
 *   Overhead (job OH*)           approver differs by charge code and the two documents
 *                                conflict, so no auto-routing - To is left empty
 * Authority attaches to the person, not the slot, so approvers are DEDUPLICATED:
 * Tiago is both Project Manager and President/CEO and must never be asked twice. */
var APEXPOApproval = (function () {
  "use strict";
  var API = location.origin + "/api/data/v9.2/";
  var H  = { Accept: "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" };
  var HJ = { "Content-Type": "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" };

  var QUEUE_PURCHASING = "63ac3681-e2bc-f111-aaae-6045bd019bba";
  var PURCHASING_EMAIL = "purchasing@apexskids.com";
  var ANNIE            = "cb95df98-dd8b-f111-ab0f-70a8a5b2d5ff";
  var PRESIDENT        = "0e21b046-f4b2-f111-aaac-6045bd0192d6";   /* Tiago Salies */
  var PM_LIMIT_JOB     = 5000;
  var STAGE_ISSUED     = 241490001;
  var MAX_ROWS         = 12;

  function esc(s) { return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
  function flat(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }
  function money(n) { return "$" + (Number(n)||0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function dmy(d) {
    if (!d) return "";
    var M = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    var x = new Date(d);
    return x.getUTCDate() + " " + M[x.getUTCMonth()] + " " + x.getUTCFullYear();
  }
  async function get(u) { var r = await fetch(API + u, { headers: H }); if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0,200)); return r.json(); }
  async function post(u, b) {
    var r = await fetch(API + u, { method: "POST", headers: HJ, body: JSON.stringify(b) });
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0,300));
    var m = (r.headers.get("OData-EntityId")||"").match(/\(([0-9a-f-]{36})\)/i);
    return m ? m[1] : null;
  }

  /* A modern command's JavaScript does not necessarily run against the document on screen, so a
   * popup appended to the script's own document is built perfectly and never seen. Resolve the host
   * document once (same fix as transmittalemail.js). */
  var DOC = null;
  function D() {
    if (DOC) return DOC;
    try { if (window.top && window.top.document && window.top.document.body) return (DOC = window.top.document); } catch (e) {}
    try { if (window.parent && window.parent.document && window.parent.document.body) return (DOC = window.parent.document); } catch (e2) {}
    return (DOC = document);
  }

  function box(title, html, tone, goTo) {
    var old = D().getElementById("apexpodlg"); if (old) old.remove();
    var w = D().createElement("div"); w.id = "apexpodlg";
    var bar = tone === "warn" ? "#a8620a" : tone === "bad" ? "#b3261e" : "#1b2a4a";
    w.style.cssText = "position:fixed;inset:0;z-index:2147483600;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif";
    w.innerHTML = '<div style="background:#fff;border-radius:10px;max-width:560px;width:90%;box-shadow:0 18px 50px rgba(0,0,0,.3);overflow:hidden">' +
      '<div style="background:' + bar + ';color:#fff;padding:14px 20px;font-size:15px;font-weight:600">' + esc(title) + '</div>' +
      '<div style="padding:18px 20px;font-size:14px;color:#222;line-height:1.5">' + html + '</div>' +
      '<div style="padding:0 20px 18px;text-align:right">' +
      (goTo ? '<a id="apexpogo" href="' + goTo + '" target="_blank" style="display:inline-block;background:' + bar + ';color:#fff;border-radius:6px;padding:8px 18px;font-size:14px;font-weight:600;text-decoration:none;margin-right:10px">Go to the Draft</a>' : '') +
      '<button id="apexpook" style="background:#fff;color:' + bar + ';border:1px solid ' + bar + ';border-radius:6px;padding:7px 18px;font-size:14px;cursor:pointer">Close</button></div></div>';
    D().body.appendChild(w);
    D().getElementById("apexpook").onclick = function () { w.remove(); };
    var go = D().getElementById("apexpogo");
    if (go) go.onclick = function () { setTimeout(function () { w.remove(); }, 0); };
  }

  async function gather(poId) {
    var po = await get("crf9c_purchases(" + poId + ")?$select=crf9c_newcolumn,crf9c_quotenumber,crf9c_pototalcalc," +
      "crf9c_rev,crf9c_postage,crf9c_terms,crf9c_termsother,crf9c_shipmethod,crf9c_podate," +
      "_crf9c_job_value,_crf9c_vendor_value,_crf9c_requested_by_value,crf9c_requested_by_other");
    var job = po._crf9c_job_value ? await get("crf9c_jobs(" + po._crf9c_job_value + ")?$select=crf9c_jobnumber,crf9c_jobname,_crf9c_projectmanager_value") : null;
    var vendor = po._crf9c_vendor_value ? await get("crf9c_vendors(" + po._crf9c_vendor_value + ")?$select=crf9c_newcolumn") : null;
    var requestor = po._crf9c_requested_by_value ? await get("systemusers(" + po._crf9c_requested_by_value + ")?$select=fullname,internalemailaddress") : null;
    var lines = (await get("crf9c_purchaselineitems?$select=crf9c_newcolumn,crf9c_partnumber,crf9c_description," +
      "crf9c_qty,crf9c_uom,crf9c_unitprice,crf9c_extpricecalc,crf9c_estdeliverydate,crf9c_purchasingreference" +
      "&$filter=_crf9c_po_value eq " + poId + "&$orderby=crf9c_newcolumn")).value;
    return { po: po, job: job, vendor: vendor, requestor: requestor, lines: lines };
  }

  /* Summary slot = Purchasing Reference. Empty when blank OR when the lines disagree. */
  function summaryOf(lines) {
    var seen = {}, list = [];
    lines.forEach(function (l) {
      var r = flat(l.crf9c_purchasingreference);
      if (r && !seen[r]) { seen[r] = 1; list.push(r); }
    });
    return list.length === 1 ? list[0] : "";
  }

  function subjectOf(d) {
    var parts = ["PLEASE APPROVE", "PO # " + flat(d.po.crf9c_newcolumn)];
    var v = flat(d.vendor && d.vendor.crf9c_newcolumn); if (v) parts.push(v);
    var q = flat(d.po.crf9c_quotenumber);               if (q) parts.push(q);
    var s = summaryOf(d.lines);                          if (s) parts.push(s);
    return parts.join(" - ");
  }

  /* latest line delivery date; and whether the lines disagree */
  function delivery(lines) {
    var ds = lines.map(function (l) { return l.crf9c_estdeliverydate; }).filter(Boolean);
    if (!ds.length) return { latest: null, varies: false };
    var sorted = ds.slice().sort();
    return { latest: sorted[sorted.length - 1], varies: sorted[0] !== sorted[sorted.length - 1] };
  }

  function body(d, auth, dlv) {
    var cell = "padding:6px 12px 6px 0;border-bottom:1px solid #e6e6e6";
    var th   = "padding:0 12px 6px 0;border-bottom:2px solid #1b2a4a";
    var rows = d.lines.slice(0, MAX_ROWS).map(function (l) {
      var desc = flat(String(l.crf9c_description||"").split(/\r?\n/)[0]);
      var uom = l["crf9c_uom@OData.Community.Display.V1.FormattedValue"] || "";
      return '<tr><td style="' + cell + '"><b>' + esc(l.crf9c_newcolumn) + '</b></td>' +
        '<td style="' + cell + '">' + esc(flat(l.crf9c_partnumber)) + '</td>' +
        '<td style="' + cell + '">' + esc(desc) + '</td>' +
        '<td style="' + cell + ';text-align:right;white-space:nowrap">' + (Number(l.crf9c_qty)||0) + " " + esc(uom) + '</td>' +
        '<td style="' + cell + ';text-align:right;white-space:nowrap">' + money(l.crf9c_extpricecalc) + '</td>' +
        (dlv.varies ? '<td style="' + cell + ';white-space:nowrap">' + esc(dmy(l.crf9c_estdeliverydate)) + '</td>' : "") + '</tr>';
    }).join("");
    var more = d.lines.length > MAX_ROWS
      ? '<p style="font-size:12px;color:#666">\u2026and ' + (d.lines.length - MAX_ROWS) + ' more lines. Full detail on the attached PDF.</p>' : "";

    var terms = d.po["crf9c_terms@OData.Community.Display.V1.FormattedValue"] || "";
    var ship  = d.po["crf9c_shipmethod@OData.Community.Display.V1.FormattedValue"] || "";
    var sum   = summaryOf(d.lines);
    var reqName = d.requestor ? d.requestor.fullname : flat(d.po.crf9c_requested_by_other);

    function row(k, v) { return v ? '<tr><td style="padding:5px 16px 5px 0;color:#666;white-space:nowrap;border-bottom:1px solid #e6e6e6;vertical-align:top">' + k + '</td><td style="padding:5px 0;border-bottom:1px solid #e6e6e6">' + v + '</td></tr>' : ""; }

    return '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222">' +
      auth.banner +
      '<p>Please review and approve the purchase order below. The PDF is attached.</p>' +
      '<table style="border-collapse:collapse;width:100%;font-size:13px;margin:0 0 18px">' +
        row("Purchase order", "<b>" + esc(d.po.crf9c_newcolumn) + "</b>" + (d.po.crf9c_rev ? " &nbsp;Rev " + esc(d.po.crf9c_rev) : "")) +
        row("Job", d.job ? esc(d.job.crf9c_jobnumber) + " &mdash; " + esc(d.job.crf9c_jobname || "") : "") +
        row("Vendor", esc(flat(d.vendor && d.vendor.crf9c_newcolumn))) +
        row("Quote", esc(flat(d.po.crf9c_quotenumber))) +
        row("Requested by", esc(reqName)) +
        row("For", esc(sum)) +
        row("Terms", esc([terms, ship].filter(Boolean).join(" \u00b7 "))) +
        row("Estimated delivery", dlv.latest ? '<b>' + esc(dmy(dlv.latest)) + '</b>' : "") +
        row("PO total", '<span style="font-size:22px;font-weight:700">' + money((d.lines || []).reduce(function (a, l) { return a + Number(l.crf9c_extpricecalc || 0); }, 0)) + '</span>' +
            (d.lines.length > 1 ? ' <span style="font-size:12px;color:#666">across ' + d.lines.length + ' lines</span>' : "")) +
      '</table>' +
      '<table style="border-collapse:collapse;width:100%;font-size:12px;margin:0 0 8px">' +
      '<tr><th align="left" style="' + th + '">#</th><th align="left" style="' + th + '">Part</th>' +
      '<th align="left" style="' + th + '">Description</th>' +
      '<th align="right" style="' + th + '">Qty</th><th align="right" style="' + th + '">Ext</th>' +
      (dlv.varies ? '<th align="left" style="' + th + '">Delivery</th>' : "") + '</tr>' + rows + '</table>' + more +
      '<p style="margin-top:16px;color:#666;font-size:12px">To approve, reply confirming the PO number and value.<br>' +
      'If anything needs changing, reply with your comments and it will be revised and reissued.<br>' +
      'Raised from SiteLap when the PO was issued for approval.</p></div>';
  }

  /* Who must approve, given value and purchase type. Deduplicated. */
  function authority(d) {
    var jobNo = flat(d.job && d.job.crf9c_jobnumber);
    var total = (d.lines || []).reduce(function (a, l) { return a + Number(l.crf9c_extpricecalc || 0); }, 0);
    var overhead = /^OH/i.test(jobNo);
    var pm = d.job && d.job._crf9c_projectmanager_value;
    var to = [], notes = [];

    if (overhead) {
      return { to: [], overhead: true, banner:
        '<div style="border:1px solid #a8620a;border-radius:6px;padding:12px 14px;margin:0 0 16px">' +
        '<b style="display:block;margin-bottom:2px">Overhead purchase &mdash; approver not set automatically.</b>' +
        'Job ' + esc(jobNo) + ' is an overhead charge code. The Procurement Guide routes these by ' +
        'category rather than to the Project Manager, so please add the correct approver before sending.</div>' };
    }

    if (pm) to.push(pm);
    var over = total > PM_LIMIT_JOB;
    if (over && to.indexOf(PRESIDENT) === -1) to.push(PRESIDENT);
    var dedup = to.filter(function (v, i, a) { return v && a.indexOf(v) === i; });

    var banner;
    if (!over) {
      banner = '<div style="border:1px solid #2e7d32;border-radius:6px;padding:12px 14px;margin:0 0 16px">' +
        '<b style="display:block;margin-bottom:2px">Your approval is all that is needed.</b>' +
        money(total) + ' is within the ' + money(PM_LIMIT_JOB) + ' Project Manager limit for Job-Related purchases.</div>';
    } else if (dedup.length === 1) {
      banner = '<div style="border:1px solid #a8620a;border-radius:6px;padding:12px 14px;margin:0 0 16px">' +
        '<b style="display:block;margin-bottom:2px">This exceeds the Project Manager limit &mdash; approving under President/CEO authority.</b>' +
        money(total) + ' is over the ' + money(PM_LIMIT_JOB) + ' Project Manager limit for Job-Related purchases. ' +
        'You hold President/CEO authority, which is unlimited, so your single approval covers both levels. ' +
        'Please confirm the value in your reply so the record shows the authority relied on.</div>';
    } else {
      banner = '<div style="border:1px solid #a8620a;border-radius:6px;padding:12px 14px;margin:0 0 16px">' +
        '<b style="display:block;margin-bottom:2px">Two approvals are required.</b>' +
        money(total) + ' is over the ' + money(PM_LIMIT_JOB) + ' Project Manager limit for Job-Related purchases, ' +
        'so President/CEO approval is also required. Please both confirm the value in your replies.</div>';
    }
    return { to: dedup, overhead: false, over: over, banner: banner };
  }

  async function build(poId, opts) {
    opts = opts || {};
    var d = await gather(poId);
    if (!opts.force && d.po.crf9c_postage !== STAGE_ISSUED) {
      return { created: false, reason: "not at Issued for Approval" };
    }

    /* do not stack unsent drafts for the same PO */
    var open = (await get("emails?$select=activityid,subject&$filter=_regardingobjectid_value eq " + poId + " and statecode eq 0")).value;
    if (open.length && !opts.force) return { created: false, reason: "a draft is already waiting", emailId: open[0].activityid };

    var auth = authority(d);
    var dlv  = delivery(d.lines);
    var parties = [{ "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 1 }];
    var reqId = d.po._crf9c_requested_by_value;
    var toIds = auth.to.slice();
    if (reqId && toIds.indexOf(reqId) === -1) toIds.unshift(reqId);
    toIds.forEach(function (u) { parties.push({ "partyid_systemuser@odata.bind": "/systemusers(" + u + ")", participationtypemask: 2 }); });
    parties.push({ "partyid_systemuser@odata.bind": "/systemusers(" + ANNIE + ")", participationtypemask: 4 });
    parties.push({ "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 4 });

    var emailId = await post("emails", {
      subject: subjectOf(d),
      description: body(d, auth, dlv),
      directioncode: true,
      "regardingobjectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + poId + ")",
      email_activity_parties: parties
    });

    /* attach the newest PO package PDF filed on the PO */
    var notes = (await get("annotations?$select=annotationid,filename,createdon&$filter=_objectid_value eq " + poId +
      " and isdocument eq true&$orderby=createdon desc")).value;
    /* newest PO PACKAGE only ("PO # n ... _REVx.pdf"), never a later quote or other PDF (7 Oct 2026) */
var pdf = notes.filter(function (n) { return /^PO\s*#?\s*\S.*_REV\d+\.pdf$/i.test(n.filename || ""); })[0];
    var attached = null;
    if (pdf) {
      var full = await get("annotations(" + pdf.annotationid + ")?$select=documentbody,filename,mimetype");
      try {
        await post("activitymimeattachments", {
          "objectid_email@odata.bind": "/emails(" + emailId + ")", objecttypecode: "email",
          filename: flat(full.filename), mimetype: "application/pdf", body: full.documentbody });
        attached = flat(full.filename);
      } catch (e) { attached = null; }
    }

    return { created: true, emailId: emailId, subject: subjectOf(d), to: toIds.length,
             overhead: auth.overhead, over: !!auth.over, attached: attached, lines: d.lines.length };
  }

  async function issueHook(poId) {
    await new Promise(function (r) { setTimeout(r, 2600); });   /* let the issue finish and its dialog render */
    try {
      var r = await build(poId);
      if (!r.created) {
        if (r.reason === "a draft is already waiting") {
          box("Approval email not raised", "<p>A draft approval email for this PO is already waiting to be sent.</p>" , "warn", location.origin + "/main.aspx?pagetype=entityrecord&etn=email&id=" + r.emailId);
        }
        return;   /* not issued - stay quiet, the issue command said its piece */
      }
      var link = location.origin + "/main.aspx?pagetype=entityrecord&etn=email&id=" + r.emailId;
      var warn = r.overhead
        ? '<p style="color:#a8620a"><b>Overhead PO</b> &mdash; no approver was set. Add one before sending.</p>'
        : (r.over ? '<p style="color:#a8620a">Over the $5,000 Project Manager limit &mdash; the email names the President/CEO authority being relied on.</p>' : "");
      box("Approval email drafted",
        "<p>A <b>draft</b> is waiting from purchasing@apexskids.com &mdash; nothing has been sent.</p>" +
        "<p>" + r.to + " recipient" + (r.to === 1 ? "" : "s") + " on To, purchasing and Annie on Cc." +
        (r.attached ? " PO PDF attached." : " <span style=\"color:#a8620a\">No PO PDF found to attach.</span>") + "</p>" + warn, null, link);
    } catch (e) {
      box("Approval email could not be drafted", "<p>The PO was issued normally. Only the email step failed.</p>" +
        '<p style="color:#666;font-size:12px">' + esc(e && e.message ? e.message : e) + "</p>", "bad");
    }
  }

  return { build: build, issueHook: issueHook, gather: gather, authority: authority, subjectOf: subjectOf };
})();
