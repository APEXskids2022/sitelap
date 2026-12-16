/* SiteLap - Code 2 rework email, raised when an incoming package is closed.
 * Builds a DRAFT email activity. Never sends. Called by closeincomingpackage.js.
 * Created 30 Sep 2026.  Nav properties on the line item table are capitalised:
 * crf9c_Project_Document, crf9c_Incoming_Transmittal, crf9c_ClosedCycle. */
var APEXCode2Email = (function () {
  "use strict";
  var API = location.origin + "/api/data/v9.2/";
  var CODE2 = 241490001, CODE3 = 241490002;
  /* Document control sends as one identity, not as whoever closed the package. */
  var QUEUE_DC = "9773298c-b4bd-f111-aaae-6045bd0192d6";
  var ANNIE    = "cb95df98-dd8b-f111-ab0f-70a8a5b2d5ff";
  var MAX_MAIL = 20 * 1024 * 1024;   /* keep the message under most Exchange limits */
  var H = { Accept: "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" };
  var HJ = { "Content-Type": "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" };

  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  async function get(u) { var r = await fetch(API + u, { headers: H }); if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 200)); return r.json(); }
  async function post(u, b) {
    var r = await fetch(API + u, { method: "POST", headers: HJ, body: JSON.stringify(b) });
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 300));
    var m = (r.headers.get("OData-EntityId") || "").match(/\(([0-9a-f-]{36})\)/i);
    return m ? m[1] : null;
  }

  /* Same trap as the APEXDialog commands: a modern command's JavaScript does
   * not necessarily run against the document on screen, so a panel appended to
   * the script's own document is built perfectly and never seen. Resolve the
   * host document once. No-op where the script already runs in the top one. */
  var DOC = null;
  function D() {
    if (DOC) return DOC;
    try { if (window.top && window.top.document && window.top.document.body) return (DOC = window.top.document); } catch (e) {}
    try { if (window.parent && window.parent.document && window.parent.document.body) return (DOC = window.parent.document); } catch (e2) {}
    return (DOC = document);
  }

  function box(title, html) {
    var old = D().getElementById("apexc2dlg"); if (old) old.remove();
    var w = D().createElement("div"); w.id = "apexc2dlg";
    w.style.cssText = "position:fixed;inset:0;z-index:2147483600;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;font-family:Segoe UI,Arial,sans-serif";
    w.innerHTML = '<div style="background:#fff;border-radius:10px;max-width:560px;width:90%;box-shadow:0 18px 50px rgba(0,0,0,.3);overflow:hidden">' +
      '<div style="background:#1b2a4a;color:#fff;padding:14px 20px;font-size:15px;font-weight:600">' + esc(title) + '</div>' +
      '<div style="padding:18px 20px;font-size:14px;color:#222;line-height:1.5">' + html + '</div>' +
      '<div style="padding:0 20px 18px;text-align:right"><button id="apexc2ok" style="background:#1b2a4a;color:#fff;border:0;border-radius:6px;padding:8px 18px;font-size:14px;cursor:pointer">Close</button></div></div>';
    D().body.appendChild(w);
    D().getElementById("apexc2ok").onclick = function () { w.remove(); };
  }

  async function gather(pkgId) {
    var pkg = await get("crf9c_incomingtransmittals(" + pkgId + ")?$select=crf9c_name,crf9c_incoming_transmittal_number,crf9c_received_date,crf9c_from_company,_crf9c_job_value");
    var job = pkg._crf9c_job_value ? await get("crf9c_jobs(" + pkg._crf9c_job_value + ")?$select=crf9c_jobnumber,crf9c_jobname,_crf9c_projectmanager_value") : null;
    var lines = (await get("crf9c_incomingtransmittallineitems?$select=crf9c_incomingtransmittallineitemid,crf9c_review_code,crf9c_revision_received&$filter=_crf9c_incoming_transmittal_value eq " + pkgId + "&$expand=crf9c_Project_Document($select=crf9c_newcolumn,crf9c_description)")).value;
    var rework = lines.filter(function (l) { return l.crf9c_review_code === CODE2 || l.crf9c_review_code === CODE3; });
    rework.sort(function (a, b) {
      var an = (a.crf9c_Project_Document || {}).crf9c_newcolumn || "", bn = (b.crf9c_Project_Document || {}).crf9c_newcolumn || "";
      return an < bn ? -1 : an > bn ? 1 : 0;
    });
    return { pkg: pkg, job: job, lines: lines, rework: rework };
  }

  function body(d) {
    var cell = "padding:6px 12px 6px 0;border-bottom:1px solid #e6e6e6", th = "padding:0 12px 6px 0;border-bottom:2px solid #1b2a4a";
    var rows = d.rework.map(function (l) {
      var pd = l.crf9c_Project_Document || {};
      var code = l.crf9c_review_code === CODE3 ? "Code 3 &mdash; Rejected" : "Code 2 &mdash; Revise and Resubmit";
      return '<tr><td style="' + cell + ';white-space:nowrap"><strong>' + esc(pd.crf9c_newcolumn) + '</strong></td>' +
        '<td style="' + cell + '">' + esc(String(pd.crf9c_description || "").split("\n")[0]) + '</td>' +
        '<td style="' + cell + ';white-space:nowrap">Rev ' + esc(l.crf9c_revision_received) + '</td>' +
        '<td style="padding:6px 0;border-bottom:1px solid #e6e6e6;white-space:nowrap;color:#a8620a">' + code + '</td></tr>';
    }).join("");
    return '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222">' +
      '<p>' + esc(d.pkg.crf9c_from_company || "The customer") + ' has returned the documents below marked up. ' +
      d.rework.length + ' of ' + d.lines.length + ' document' + (d.lines.length === 1 ? "" : "s") + ' in this package need' + (d.rework.length === 1 ? "s" : "") + ' revising and resubmitting.</p>' +
      '<p style="margin:16px 0 4px"><strong>Job ' + esc(d.job ? d.job.crf9c_jobnumber : "") + '</strong>' + (d.job && d.job.crf9c_jobname ? ' &mdash; ' + esc(d.job.crf9c_jobname) : "") + '<br>' +
      'Incoming package ' + esc(d.pkg.crf9c_incoming_transmittal_number || d.pkg.crf9c_name) + (d.pkg.crf9c_received_date ? ' &middot; received ' + esc(d.pkg.crf9c_received_date) : "") + '</p>' +
      '<table style="border-collapse:collapse;margin-top:12px;font-size:13px">' +
      '<tr><th align="left" style="' + th + '">Document</th><th align="left" style="' + th + '">Title</th>' +
      '<th align="left" style="' + th + '">Rev</th><th align="left" style="padding:0 0 6px;border-bottom:2px solid #1b2a4a">Review code</th></tr>' +
      rows + '</table><p style="margin-top:16px;color:#666;font-size:12px">Raised from SiteLap when the incoming package was closed.</p></div>';
  }

  var CODE_LABEL = {};
  CODE_LABEL[241490000] = "Code 1 \u2014 Approved";
  CODE_LABEL[241490001] = "Code 2 \u2014 Revise and Resubmit";
  CODE_LABEL[241490002] = "Code 3 \u2014 Rejected";
  CODE_LABEL[241490003] = "Code 4 \u2014 Information Only";

  /* The all-approved note. Same shape as the rework table so the two read as one
   * family, but every line is listed and the colour is green rather than amber.
   * No attachments: nothing came back marked up. */
  function bodyApproved(d) {
    var cell = "padding:6px 12px 6px 0;border-bottom:1px solid #e6e6e6", th = "padding:0 12px 6px 0;border-bottom:2px solid #1b2a4a";
    var rows = d.lines.map(function (l) {
      var pd = l.crf9c_Project_Document || {};
      return '<tr><td style="' + cell + ';white-space:nowrap"><strong>' + esc(pd.crf9c_newcolumn) + '</strong></td>' +
        '<td style="' + cell + '">' + esc(String(pd.crf9c_description || "").split("\n")[0]) + '</td>' +
        '<td style="' + cell + ';white-space:nowrap">Rev ' + esc(l.crf9c_revision_received) + '</td>' +
        '<td style="padding:6px 0;border-bottom:1px solid #e6e6e6;white-space:nowrap;color:#157347">' +
        (CODE_LABEL[l.crf9c_review_code] || "") + '</td></tr>';
    }).join("");
    return '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222">' +
      '<p>' + esc(d.pkg.crf9c_from_company || "The customer") + ' has returned this package with ' +
      '<strong>no comments</strong>. All ' + d.lines.length + ' document' + (d.lines.length === 1 ? "" : "s") +
      ' came back approved or information only &mdash; nothing to revise or resubmit.</p>' +
      '<p style="margin:16px 0 4px"><strong>Job ' + esc(d.job ? d.job.crf9c_jobnumber : "") + '</strong>' +
      (d.job && d.job.crf9c_jobname ? ' &mdash; ' + esc(d.job.crf9c_jobname) : "") + '<br>' +
      'Incoming package ' + esc(d.pkg.crf9c_incoming_transmittal_number || d.pkg.crf9c_name) +
      (d.pkg.crf9c_received_date ? ' &middot; received ' + esc(d.pkg.crf9c_received_date) : "") + '</p>' +
      '<table style="border-collapse:collapse;margin-top:12px;font-size:13px">' +
      '<tr><th align="left" style="' + th + '">Document</th><th align="left" style="' + th + '">Title</th>' +
      '<th align="left" style="' + th + '">Rev</th><th align="left" style="padding:0 0 6px;border-bottom:2px solid #1b2a4a">Review code</th></tr>' +
      rows + '</table><p style="margin-top:16px;color:#666;font-size:12px">Raised from SiteLap when the incoming package was closed.</p></div>';
  }

  async function build(pkgId, opts) {
    opts = opts || {};
    var d = await gather(pkgId);
    /* Annie, 1 Oct: the PM hears about every closed package, not only the ones
     * with rework. An all-approved package gets a short note instead of silence. */
    var allApproved = !d.rework.length;

    var me = null;
    try { me = Xrm.Utility.getGlobalContext().userSettings.userId.replace(/[{}]/g, ""); } catch (e) {}
    var to = (d.job && d.job._crf9c_projectmanager_value) || me;
    var parties = [];
    /* Annie, 1 Oct: these go out From Document Control rather than from whoever
     * happened to close the package, with DC and Annie on BCC. */
    parties.push({ "partyid_queue@odata.bind": "/queues(" + QUEUE_DC + ")", participationtypemask: 1 });
    if (to) parties.push({ "partyid_systemuser@odata.bind": "/systemusers(" + to + ")", participationtypemask: 2 });
    parties.push({ "partyid_queue@odata.bind": "/queues(" + QUEUE_DC + ")", participationtypemask: 4 });
    parties.push({ "partyid_systemuser@odata.bind": "/systemusers(" + ANNIE + ")", participationtypemask: 4 });

    var subject = allApproved
      ? "Job " + (d.job ? d.job.crf9c_jobnumber : "") + " \u2014 " + d.lines.length + " document" +
        (d.lines.length === 1 ? "" : "s") + " approved, no action needed (" + (d.pkg.crf9c_incoming_transmittal_number || d.pkg.crf9c_name) + ")"
      : "Job " + (d.job ? d.job.crf9c_jobnumber : "") + " \u2014 " + d.rework.length + " document" +
      (d.rework.length === 1 ? "" : "s") + " to revise and resubmit (" + (d.pkg.crf9c_incoming_transmittal_number || d.pkg.crf9c_name) + ")";
    var emailId = await post("emails", {
      subject: subject, description: allApproved ? bodyApproved(d) : body(d), directioncode: true,
      "regardingobjectid_crf9c_incomingtransmittal@odata.bind": "/crf9c_incomingtransmittals(" + pkgId + ")",
      email_activity_parties: parties
    });

    var filed = 0, tooBig = [], bytes = 0;
    for (var i = 0; i < d.rework.length; i++) {
      var notes = (await get("annotations?$select=annotationid,filename,filesize&$filter=_objectid_value eq " + d.rework[i].crf9c_incomingtransmittallineitemid + " and isdocument eq true")).value;
      for (var j = 0; j < notes.length; j++) {
        if (bytes + (notes[j].filesize || 0) > MAX_MAIL) { tooBig.push(notes[j].filename); continue; }
        var full = await get("annotations(" + notes[j].annotationid + ")?$select=documentbody,filename,mimetype");
        try {
          await post("activitymimeattachments", { "objectid_email@odata.bind": "/emails(" + emailId + ")", objecttypecode: "email", filename: full.filename, mimetype: full.mimetype || "application/pdf", body: full.documentbody });
          filed++; bytes += (notes[j].filesize || 0);
        } catch (e2) { tooBig.push(notes[j].filename); }
      }
    }
    return { created: true, emailId: emailId, allApproved: allApproved, rework: d.rework.length, lines: d.lines.length, attached: filed, omitted: tooBig, bytes: bytes };
  }

  /* called by closeincomingpackage.js after the package is closed */
  async function closeHook(pkgId) {
    await new Promise(function (r) { setTimeout(r, 1400); });   /* let the Closed dialog render first */
    try {
      var r = await build(pkgId);
      if (!r.created) {
        box("No rework email needed", "<p>All <strong>" + r.lines + "</strong> document" + (r.lines === 1 ? "" : "s") +
          " in this package came back approved or information only.</p><p style=\"color:#666\">Nothing to revise, so no email was drafted.</p>");
        return;
      }
      var link = location.origin + "/main.aspx?pagetype=entityrecord&etn=email&id=" + r.emailId;
      if (r.allApproved) {
        box("Approval note drafted",
          "<p>All <strong>" + r.lines + "</strong> document" + (r.lines === 1 ? "" : "s") +
          " came back approved or information only. A <strong>draft</strong> note to the project manager is waiting &mdash; nothing has been sent.</p>" +
          '<p><a href="' + link + '" target="_blank" style="color:#1b2a4a;font-weight:600">Open the draft</a></p>');
        return;
      }
      var warn = r.omitted.length ? '<p style="color:#a8620a">' + r.omitted.length + ' file' + (r.omitted.length === 1 ? " was" : "s were") +
        ' left off to keep the message under 20 MB: ' + esc(r.omitted.join(", ")) + '</p>' : "";
      box("Rework email drafted",
        "<p><strong>" + r.rework + "</strong> of " + r.lines + " document" + (r.lines === 1 ? "" : "s") + " need revising. A <strong>draft</strong> email is waiting &mdash; nothing has been sent.</p>" +
        "<p>" + r.attached + " marked-up file" + (r.attached === 1 ? "" : "s") + " attached (" + Math.round(r.bytes / 1024 / 1024 * 10) / 10 + " MB).</p>" + warn +
        '<p><a href="' + link + '" target="_blank" style="color:#1b2a4a;font-weight:600">Open the draft</a></p>');
    } catch (e) {
      box("Rework email could not be drafted", "<p>The package closed normally. Only the email step failed.</p><p style=\"color:#666;font-size:12px\">" + esc(e && e.message ? e.message : e) + "</p>");
    }
  }

  return { build: build, closeHook: closeHook, gather: gather };
})();
