/*  APEX SiteLap Blue — PO approval queue actions
 *  Web resource: crf9c_/poqueue.js        Used by: crf9c_/apexlap.html (POs Awaiting Approval)
 *
 *    APEXPOQueue.preview(poId, poNumber)   open the filed package PDF (sheet + attachments)
 *    APEXPOQueue.approve(poId, poNumber)   Mark Approved + auto-send "approved, ready to issue"
 *    APEXPOQueue.reject(poId, poNumber)    dialog -> auto-send comments / annotated PDF -> Draft
 *
 *  Emails go From the Purchasing queue, To Annie + the Purchasing queue, regarding the PO, so they
 *  sit on the PO's Timeline. Pass {dryRun:true} to approve/reject to build everything and send
 *  nothing (returns the plan).
 */
(function () {
  "use strict";
  var API = "/api/data/v9.2/";
  var QUEUE_PURCHASING = "63ac3681-e2bc-f111-aaae-6045bd019bba";
  var ANNIE = "cb95df98-dd8b-f111-ab0f-70a8a5b2d5ff";
  var STAGE = { DRAFT: 241490000, ISSUED: 241490001, APPROVED: 241490002 };
  var STATUS_PENDING = 241490000;
  var RECEIVING = [241490002, 241490003, 241490006];
  var MAX_PDF = 25 * 1024 * 1024;

  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function flat(s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); }

  function call(method, url, body, extra) {
    var h = { "Content-Type": "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0", Accept: "application/json" };
    if (extra) for (var k in extra) h[k] = extra[k];
    return fetch(API + url, { method: method, headers: h, body: body == null ? undefined : JSON.stringify(body) })
      .then(function (r) {
        if (!r.ok) {
          return r.text().then(function (t) {
            var m = t; try { m = JSON.parse(t).error.message; } catch (e) { /* keep text */ }
            throw new Error(flat(m).slice(0, 300) || ("HTTP " + r.status));
          });
        }
        if (r.status === 204) return { id: (r.headers.get("OData-EntityId") || "").replace(/^.*\(|\).*$/g, "") };
        return r.json();
      });
  }
  var get = function (u) { return call("GET", u); };

  function loadScript(src, test) {
    if (test()) return Promise.resolve();
    return new Promise(function (ok, bad) {
      var s = document.createElement("script");
      s.src = src; s.onload = ok; s.onerror = function () { bad(new Error("Could not load " + src)); };
      document.head.appendChild(s);
    });
  }
  function needIssue() {
    return loadScript("/WebResources/crf9c_/issuepo.js", function () { return window.APEXIssuePO && window.APEXIssuePO.approveQueue; })
      .then(function () {
        if (!window.APEXIssuePO || !window.APEXIssuePO.approveQueue) throw new Error("The approval tools are out of date. Refresh SiteLap and try again.");
      });
  }

  function isPackage(name, number) {
    var n = String(name || "").toUpperCase();
    return n.indexOf("PO ") === 0 && (!number || n.indexOf(String(number).toUpperCase()) >= 0) && /_REV\d+\.PDF$/.test(n);
  }
  function toBlob(b64, type) {
    var bin = atob(b64), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return new Blob([a], { type: type || "application/pdf" });
  }

  /* ---------- Preview ---------- */
  function preview(poId, number) {
    var w = window.open("", "_blank");        /* open now, inside the click, so it is not blocked */
    return get("annotations?$select=annotationid,filename,createdon&$filter=_objectid_value eq " + poId +
               " and isdocument eq true&$orderby=createdon desc")
      .then(function (r) {
        var pk = (r.value || []).filter(function (n) { return isPackage(n.filename, number); })[0];
        if (!pk) throw new Error("No PO package is filed on this PO yet. Issue it for approval first.");
        return get("annotations(" + pk.annotationid + ")?$select=documentbody,filename");
      })
      .then(function (full) {
        var url = URL.createObjectURL(toBlob(full.documentbody));
        if (w) { w.location.href = url; }
        else {
          var a = document.createElement("a"); a.href = url; a.target = "_blank"; a.download = full.filename;
          document.body.appendChild(a); a.click(); a.remove();
        }
        return { filename: full.filename };
      })
      .catch(function (e) { try { if (w) w.close(); } catch (x) { /* ignore */ } throw e; });
  }

  /* ---------- Email ---------- */
  function me() {
    return get("WhoAmI").then(function (w) {
      return get("systemusers(" + w.UserId + ")?$select=fullname").then(function (u) { return u.fullname || "Tiago"; });
    });
  }
  function parties(cc) {
    var base = [
      { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 1 },
      { "partyid_systemuser@odata.bind": "/systemusers(" + ANNIE + ")", participationtypemask: 2 },
      { "partyid_queue@odata.bind": "/queues(" + QUEUE_PURCHASING + ")", participationtypemask: 2 }
    ];
    (cc || []).forEach(function (u) {
      base.push({ "partyid_systemuser@odata.bind": "/systemusers(" + u + ")", participationtypemask: 3 });
    });
    return base;
  }
  /* Cc: the approver (whoever clicked) and the job's Project Manager. Annie is already on To; duplicates dropped. */
  function ccFor(poId) {
    return Promise.all([get("WhoAmI"), get("crf9c_purchases(" + poId + ")?$select=_crf9c_job_value")])
      .then(function (x) {
        var ids = [x[0].UserId], job = x[1]._crf9c_job_value;
        if (!job) return ids;
        return get("crf9c_jobs(" + job + ")?$select=_crf9c_projectmanager_value").then(function (j) {
          if (j._crf9c_projectmanager_value) ids.push(j._crf9c_projectmanager_value);
          return ids;
        });
      })
      .then(function (ids) {
        return ids.filter(function (id, i) { return id && id !== ANNIE && ids.indexOf(id) === i; });
      });
  }
  function sendMail(o) {
    return ccFor(o.poId).then(function (cc) { return sendMail2(o, cc); });
  }
  function sendMail2(o, cc) {
    var payload = {
      subject: o.subject, description: o.html, directioncode: true,
      "regardingobjectid_crf9c_purchase@odata.bind": "/crf9c_purchases(" + o.poId + ")",
      email_activity_parties: parties(cc)
    };
    if (o.dryRun) return Promise.resolve({ dryRun: true, cc: cc, subject: o.subject, html: o.html, attachment: o.attach ? o.attach.filename : null });
    var emailId;
    return call("POST", "emails", payload).then(function (r) {
      emailId = r.id;
      if (!o.attach) return null;
      return call("POST", "activitymimeattachments", {
        "objectid_email@odata.bind": "/emails(" + emailId + ")", objecttypecode: "email",
        filename: o.attach.filename, mimetype: "application/pdf", body: o.attach.b64 });
    }).then(function () {
      return call("POST", "emails(" + emailId + ")/Microsoft.Dynamics.CRM.SendEmail", { IssueSend: true });
    }).then(function () { return { sent: true, emailId: emailId }; })
      .catch(function (e) { e.emailId = emailId; throw e; });
  }

  /* ---------- Approve ---------- */
  function approve(poId, number, opts) {
    opts = opts || {};
    var subject = "PO # " + number + " APPROVED - Ready to issue";
    var html = "<p>PO # " + esc(number) + " has been approved. Ready to issue</p>";
    if (opts.dryRun) {
      return get("crf9c_purchases(" + poId + ")?$select=crf9c_postage").then(function (p) {
        if (p.crf9c_postage !== STAGE.ISSUED) throw new Error("PO " + number + " is not awaiting approval.");
        return sendMail({ poId: poId, subject: subject, html: html, dryRun: true }).then(function (m) { return { dryRun: true, mail: m }; });
      });
    }
    return needIssue()
      .then(function () { return window.APEXIssuePO.approveQueue(poId); })
      .then(function (pkg) {
        return sendMail({ poId: poId, subject: subject, html: html })
          .then(function (m) { return { pkg: pkg, mail: m }; })
          .catch(function (e) { return { pkg: pkg, mailError: e.message, emailId: e.emailId }; });
      });
  }

  /* ---------- Reject ---------- */
  function ask(number) {
    return new Promise(function (resolve) {
      var ov = document.createElement("div");
      ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", "Reject PO " + number);
      ov.style.cssText = "position:fixed;inset:0;background:rgba(23,38,74,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px";
      ov.innerHTML =
        '<div style="background:#fff;border-radius:12px;max-width:520px;width:100%;padding:22px 22px 18px;box-shadow:0 12px 40px rgba(0,0,0,.3);font:14px/1.45 Inter,Segoe UI,Arial,sans-serif;color:#17264A">' +
        '<h2 style="margin:0 0 4px;font-size:20px">Reject PO ' + esc(number) + '</h2>' +
        '<p style="margin:0 0 14px;color:#4a5570">It goes back to Draft and Purchasing is emailed. Add comments, an annotated PDF, or both.</p>' +
        '<label style="font-weight:600;display:block;margin-bottom:4px" for="pqc">Comments</label>' +
        '<textarea id="pqc" rows="5" style="width:100%;box-sizing:border-box;border:1px solid #b9c0d0;border-radius:8px;padding:8px;font:inherit;resize:vertical"></textarea>' +
        '<label style="font-weight:600;display:block;margin:12px 0 4px" for="pqf">Annotated PDF (optional)</label>' +
        '<input id="pqf" type="file" accept="application/pdf,.pdf" style="width:100%">' +
        '<p id="pqe" role="alert" style="color:#b3261e;margin:10px 0 0;min-height:18px"></p>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:8px">' +
        '<button id="pqx" type="button" style="padding:9px 18px;border-radius:8px;border:1px solid #b9c0d0;background:#fff;font:inherit;cursor:pointer">Cancel</button>' +
        '<button id="pqo" type="button" style="padding:9px 22px;border-radius:8px;border:0;background:#17264A;color:#fff;font:inherit;font-weight:600;cursor:pointer">OK</button></div></div>';
      document.body.appendChild(ov);
      var c = ov.querySelector("#pqc"), f = ov.querySelector("#pqf"), er = ov.querySelector("#pqe");
      function done(v) { document.removeEventListener("keydown", key, true); ov.remove(); resolve(v); }
      function key(e) { if (e.key === "Escape") { e.stopPropagation(); done(null); } }
      document.addEventListener("keydown", key, true);
      ov.querySelector("#pqx").onclick = function () { done(null); };
      ov.querySelector("#pqo").onclick = function () {
        var txt = c.value.trim(), file = f.files && f.files[0];
        if (!txt && !file) { er.textContent = "Add comments or attach an annotated PDF (or both)."; return; }
        if (file && !/\.pdf$/i.test(file.name) && file.type !== "application/pdf") { er.textContent = "The annotated copy has to be a PDF."; return; }
        if (file && file.size > MAX_PDF) { er.textContent = "That PDF is over 25 MB. Save a smaller copy."; return; }
        done({ comments: txt, file: file || null });
      };
      c.focus();
    });
  }
  function readB64(file) {
    return new Promise(function (ok, bad) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).replace(/^data:[^,]*,/, "")); };
      r.onerror = function () { bad(new Error("Could not read the PDF.")); };
      r.readAsDataURL(file);
    });
  }
  function reject(poId, number, opts) {
    opts = opts || {};
    return get("crf9c_purchases(" + poId + ")?$select=crf9c_postage,crf9c_status").then(function (p) {
      if (p.crf9c_postage !== STAGE.ISSUED) throw new Error("PO " + number + " is not awaiting approval any more.");
      return (opts.answer ? Promise.resolve(opts.answer) : ask(number)).then(function (ans) {
        if (!ans) return null;
        return Promise.all([me(), ans.file ? readB64(ans.file) : Promise.resolve(null)]).then(function (x) {
          var who = x[0], b64 = x[1];
          var html = "<p><b>PO # " + esc(number) + " has been rejected and returned to Draft.</b></p>" +
            "<p>Rejected by " + esc(who) + ".</p>" +
            (ans.comments ? "<p><b>Comments</b></p><p>" + esc(ans.comments).replace(/\r?\n/g, "<br>") + "</p>" : "") +
            (b64 ? "<p>Annotated copy attached: PO # " + esc(number) + " - REJECTED annotated.pdf</p>" : "");
          var fields = { crf9c_postage: STAGE.DRAFT, crf9c_approved: false };
          if (RECEIVING.indexOf(p.crf9c_status) === -1) fields.crf9c_status = STATUS_PENDING;
          return sendMail({ poId: poId, subject: "PO # " + number + " REJECTED - Returned to Draft", html: html,
                            attach: b64 ? { filename: "PO # " + number + " - REJECTED annotated.pdf", b64: b64 } : null,
                            dryRun: opts.dryRun })
            .then(function (m) {
              if (opts.dryRun) return { dryRun: true, mail: m, fields: fields };
              return call("PATCH", "crf9c_purchases(" + poId + ")", fields).then(function () { return { mail: m, fields: fields }; });
            });
        });
      });
    });
  }

  /* Confirm a batch approval: lists the POs and the combined value. */
  function askAll(rows) {
    return new Promise(function (resolve) {
      var sum = rows.reduce(function (t, r) { return t + (Number(r.total) || 0); }, 0);
      var usd = function (n) { return "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
      var list = rows.map(function (r) {
        return '<tr><td style="padding:3px 10px 3px 0;font-family:monospace">' + esc(r.po) + '</td><td style="padding:3px 10px 3px 0">' + esc(r.vendor) +
               '</td><td style="padding:3px 0;text-align:right">' + usd(r.total) + '</td></tr>';
      }).join("");
      var ov = document.createElement("div");
      ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", "Approve " + rows.length + " POs");
      ov.style.cssText = "position:fixed;inset:0;background:rgba(23,38,74,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px";
      ov.innerHTML =
        '<div style="background:#fff;border-radius:12px;max-width:520px;width:100%;padding:22px 22px 18px;box-shadow:0 12px 40px rgba(0,0,0,.3);font:14px/1.45 Inter,Segoe UI,Arial,sans-serif;color:#17264A">' +
        '<h2 style="margin:0 0 4px;font-size:20px">Approve ' + rows.length + ' PO' + (rows.length === 1 ? "" : "s") + '</h2>' +
        '<p style="margin:0 0 12px;color:#4a5570">Each one is marked Approved and Purchasing gets a separate "approved, ready to issue" email for it.</p>' +
        '<div style="max-height:260px;overflow:auto;border:1px solid #dfe3ee;border-radius:8px;padding:8px 12px"><table style="width:100%;border-collapse:collapse;font-size:13.5px">' + list + '</table></div>' +
        '<p style="margin:10px 0 0;font-weight:600;text-align:right">Total ' + usd(sum) + '</p>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px">' +
        '<button id="paX" type="button" style="padding:9px 18px;border-radius:8px;border:1px solid #b9c0d0;background:#fff;font:inherit;cursor:pointer">Cancel</button>' +
        '<button id="paO" type="button" style="padding:9px 22px;border-radius:8px;border:0;background:#2e7d4f;color:#fff;font:inherit;font-weight:600;cursor:pointer">Approve ' + (rows.length === 1 ? 'PO' : 'all ' + rows.length) + '</button></div></div>';
      document.body.appendChild(ov);
      function done(v) { document.removeEventListener("keydown", key, true); ov.remove(); resolve(v); }
      function key(e) { if (e.key === "Escape") { e.stopPropagation(); done(false); } }
      document.addEventListener("keydown", key, true);
      ov.querySelector("#paX").onclick = function () { done(false); };
      ov.querySelector("#paO").onclick = function () { done(true); };
      ov.querySelector("#paO").focus();
    });
  }

  function markSent(poId, number) {
    if (!window.confirm("Mark PO " + number + " as sent to the vendor?\n\nThis only records that it was sent. It does not send anything.")) return Promise.resolve({ cancelled: true });
    var H = { "Content-Type": "application/json", Accept: "application/json", "OData-MaxVersion": "4.0", "OData-Version": "4.0" };
    return fetch(API + "crf9c_purchases(" + poId + ")?$select=crf9c_postage,crf9c_sent_to_vendor_on", { headers: H }).then(function (r) { return r.json(); }).then(function (po) {
      if (po.crf9c_postage !== STAGE.APPROVED) throw new Error("PO " + number + " is not in the Approved stage.");
      return fetch(API + "WhoAmI", { headers: H }).then(function (r) { return r.json(); }).then(function (me) {
        var body = { crf9c_sent_to_vendor_on: new Date().toISOString(), crf9c_sent_to_vendor_via: 241490001 };
        body["crf9c_Sent_to_Vendor_By@odata.bind"] = "/systemusers(" + me.UserId + ")";
        return fetch(API + "crf9c_purchases(" + poId + ")", { method: "PATCH", headers: H, body: JSON.stringify(body) });
      });
    }).then(function (r) { if (!r.ok) throw new Error("Could not save (" + r.status + ")."); return { ok: true }; });
  }
  window.APEXPOQueue = { askAll: askAll, preview: preview, approve: approve, reject: reject, ask: ask, markSent: markSent };
})();
