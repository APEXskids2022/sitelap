/*  APEX SiteLap Blue - Draft Email to Customer (invoice)
 *  Web resource: crf9c_/invoiceemail.js   APEXInvoiceEmail.draft(fc)
 *  Nothing is sent. Press Send in the email, then press Mark Sent on the invoice.
 *  Credit memos (Type = Credit Memo) get a CREDIT MEMO subject and a body naming the invoice credited and applied to. 1 Nov 2026.
 */
(function (root) {
  "use strict";
  var API = "/api/data/v9.2/", OFF = 241490000, EMAIL_RE = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
  var ANN = { Prefer: 'odata.include-annotations="*"' }, FV = "@OData.Community.Display.V1.FormattedValue";
  function J(url, opt) {
    opt = opt || {};
    var h = Object.assign({ "Content-Type": "application/json", "OData-Version": "4.0" }, opt.headers || {});
    return fetch(API + url, Object.assign({}, opt, { headers: h })).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(r.status + " " + t.slice(0, 300)); });
      if (r.status === 204) return { id: (r.headers.get("OData-EntityId") || "").replace(/^.*\(|\).*$/g, "") };
      return r.text().then(function (t) { return t ? JSON.parse(t) : null; });
    });
  }
  function say(t, m) { return Xrm.Navigation.openAlertDialog({ title: t, text: m }); }
  function money(n) { return "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function dUS(v) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || ""); return m ? m[2] + "/" + m[3] + "/" + m[1] : ""; }
  function me() { var g = Xrm.Utility.getGlobalContext().userSettings; return { id: g.userId.replace(/[{}]/g, "").toLowerCase(), name: g.userName }; }
  async function contactsFor(filter) {
    var rows = (await J("crf9c_contact_persons?$select=crf9c_name,crf9c_email,crf9c_roles,crf9c_status&$filter=" + filter, { headers: ANN })).value || [];
    return rows.filter(function (c) { return /Accounts Payable/i.test(c["crf9c_roles@OData.Community.Display.V1.FormattedValue"] || "") && EMAIL_RE.test(String(c.crf9c_email || "").trim()); });
  }
  function signature(u) {
    var P = { "annie mauldin": { title: "Operations Manager", mobile: "281-705-7330", fax: "832-346-3453", email: "annie.mauldin@apexskids.com" } }[String(u.name || "").toLowerCase()] || {};
    var L = function (a, b) { return b ? a + ": " + b + "<br>" : ""; };
    return "<br><br><div style='font-family:Calibri,Arial,sans-serif;font-size:11pt'><div style='font-family:\"Segoe Script\",\"Brush Script MT\",cursive;font-size:20pt'>" + u.name + "</div>" + (P.title ? P.title + "<br>" : "") + L("Mobile", P.mobile) + L("Fax", P.fax) + L("Email", P.email) + "13720 FM529 BLDG 500<br>Houston, TX 77041<br><a href='http://www.apexskids.com'>www.apexskids.com</a><br><b>APEX Manufactured Solutions</b></div>";
  }
  async function draft(fc) {
    try {
      var id = fc.data.entity.getId().replace(/[{}]/g, "").toLowerCase();
      var inv = (await J("crf9c_invoiceses(" + id + ")?$select=crf9c_newcolumn,crf9c_approvalstatus,crf9c_deliverystatus,crf9c_invoicetotal,crf9c_balance,crf9c_duedate,crf9c_rev,crf9c_type,crf9c_paymentstatus,_crf9c_job_value,_crf9c_credited_invoice_value,_crf9c_apply_to_invoice_value", { headers: ANN }));
      var cm = inv.crf9c_type === OFF + 4 || /-CM\d+$/i.test(String(inv.crf9c_newcolumn || ""));
      var ap = inv.crf9c_approvalstatus;
      if (ap !== OFF + 2 && ap !== OFF + 3 && ap !== OFF + 4) return say("Not approved yet", "The email can be drafted once the " + (cm ? "credit memo" : "invoice") + " is approved.");
      var job = await J("crf9c_jobs(" + inv._crf9c_job_value + ")?$select=crf9c_jobnumber,crf9c_ponumber,crf9c_poprojectname,_crf9c_customer_value,_crf9c_projectmanager_value");
      var fname = (await J("crf9c_invoiceses(" + id + ")?$select=crf9c_invoicefile_name")).crf9c_invoicefile_name;
      if (!fname) return say("No PDF yet", "No PDF is saved on this " + (cm ? "credit memo" : "invoice") + " yet. Press Submit for Approval (or Preview Invoice) so it is built, then draft the email.");
      var rev = String(inv.crf9c_rev || "0"), num = inv.crf9c_newcolumn;
      var subject = (cm ? "CREDIT MEMO " : "INVOICE ") + num + (Number(rev) > 0 ? " REV " + rev : "") + (job.crf9c_ponumber ? " - PO " + job.crf9c_ponumber : "") + (job.crf9c_poprojectname ? " - " + job.crf9c_poprojectname : "");
      var dup = (await J("emails?$select=activityid&$top=1&$filter=" + encodeURIComponent("statecode eq 0 and subject eq '" + subject.replace(/'/g, "''") + "'"))).value || [];
      if (dup.length) { await say("Draft already open", "There is already an unsent email for this invoice. Opening it."); Xrm.Navigation.openForm({ entityName: "email", entityId: dup[0].activityid }); return; }
      var to = [], src = "";
      var dist = (await J("crf9c_jobdistributions?$select=_crf9c_contact_person_value&$filter=_crf9c_job_value eq " + inv._crf9c_job_value + " and crf9c_active eq true")).value || [];
      var cids = dist.map(function (d) { return d._crf9c_contact_person_value; }).filter(Boolean);
      if (cids.length) { to = await contactsFor("(" + cids.map(function (c) { return "crf9c_contact_personid eq " + c; }).join(" or ") + ")"); if (to.length) src = "the job's distribution list"; }
      if (!to.length && job._crf9c_customer_value) { to = await contactsFor("_crf9c_customer_value eq " + job._crf9c_customer_value); if (to.length) src = "the customer's contacts"; }
      var u = me();
      var cmText = "";
      if (cm) {
        var amt = Math.round(-Number(inv.crf9c_invoicetotal || 0) * 100) / 100, cr = inv["_crf9c_credited_invoice_value" + FV] || "", ap2 = inv["_crf9c_apply_to_invoice_value" + FV] || "";
        cmText = "Please find attached credit memo " + num + (Number(rev) > 0 ? " (Revision " + rev + ")" : "") + " for Job " + job.crf9c_jobnumber + (job.crf9c_ponumber ? ", Customer PO " + job.crf9c_ponumber : "") + ".\n\nCredit amount: " + money(amt) + (cr ? "\nCredits invoice: " + cr : "");
        if (inv._crf9c_apply_to_invoice_value) {
          var t = await J("crf9c_invoiceses(" + inv._crf9c_apply_to_invoice_value + ")?$select=crf9c_invoicetotal");
          var pr = (await J("crf9c_invoicepayments?$select=crf9c_name,crf9c_amountreceived,crf9c_entrytype&$filter=_crf9c_invoice_value eq " + inv._crf9c_apply_to_invoice_value + " and statecode eq 0")).value || [];
          var other = 0; pr.forEach(function (r) { var a = Number(r.crf9c_amountreceived || 0); if (r.crf9c_name === num || (r.crf9c_entrytype === OFF + 1 && Math.abs(a - amt) < 0.005)) return; other += a; });
          cmText += "\nApplied to invoice: " + ap2 + "\nAmount now due on invoice " + ap2 + ": " + money(Number(t.crf9c_invoicetotal || 0) - other - amt);
        }
        cmText += "\n\nNo payment is due on this credit memo. Please contact us with any questions.\n\nThank you,";
      }
      var body = cm ? "Hello -\n\n" + cmText : "Hello -\n\nPlease find attached invoice " + num + (Number(rev) > 0 ? " (Revision " + rev + ")" : "") + " for Job " + job.crf9c_jobnumber + (job.crf9c_ponumber ? ", Customer PO " + job.crf9c_ponumber : "") + ".\n\nAmount due: " + money(inv.crf9c_balance != null ? inv.crf9c_balance : inv.crf9c_invoicetotal) + (inv.crf9c_duedate ? "\nDue date: " + dUS(inv.crf9c_duedate) : "") + "\n\nPayment instructions are on the invoice. Please contact us with any questions.\n\nThank you,";
      var sig = signature(u);
      var QA = "/queues(0d0a8e64-e2c7-f111-aaaf-6045bd019b4c)"; var parties = [{ "partyid_queue@odata.bind": QA, participationtypemask: 1 }, { "partyid_queue@odata.bind": QA, participationtypemask: 3 }, { "partyid_systemuser@odata.bind": "/systemusers(" + u.id + ")", participationtypemask: 3 }]; if (job._crf9c_projectmanager_value) parties.push({ "partyid_systemuser@odata.bind": "/systemusers(" + job._crf9c_projectmanager_value + ")", participationtypemask: 3 });
      to.forEach(function (c) { parties.push({ addressused: String(c.crf9c_email).trim(), participationtypemask: 2 }); });
      var made = await J("emails", { method: "POST", body: JSON.stringify({ subject: subject, description: body.replace(/\n/g, "<br>") + sig, directioncode: true, email_activity_parties: parties }) });
      var emailId = made.id || made.activityid;
      var bin = await fetch(API + "crf9c_invoiceses(" + id + ")/crf9c_invoicefile/$value"); if (!bin.ok) throw new Error("Could not read the invoice PDF (" + bin.status + ")."); var bytes = new Uint8Array(await bin.arrayBuffer()), b64 = "", CH = 0x8000; for (var k = 0; k < bytes.length; k += CH) b64 += String.fromCharCode.apply(null, bytes.subarray(k, k + CH)); var full = { documentbody: btoa(b64), filename: fname, mimetype: "application/pdf" };
      await J("activitymimeattachments", { method: "POST", body: JSON.stringify({ subject: full.filename, filename: full.filename, mimetype: full.mimetype || "application/pdf", body: full.documentbody, "objectid_email@odata.bind": "/emails(" + emailId + ")", objecttypecode: "email" }) });
      if (!to.length) await say("No customer email found", "No Accounts Payable contact was found for this job or customer, so the To line is empty. Type the address from the customer PO. Tip: add the contact on the job's distribution list with the Accounts Payable role and it fills in next time.");
      Xrm.Navigation.openForm({ entityName: "email", entityId: emailId });
    } catch (e) { await say("Could not draft the email", String(e.message || e)); }
  }
  root.APEXInvoiceEmail = { draft: draft };
})(window);

//v1792282453075