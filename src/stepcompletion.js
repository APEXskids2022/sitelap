/* APEX Step Completion - Chris Pinto logs router step completion; rolls up to router and job % complete (weighted by schedule task days). */
var APEXStep = (function () {
  var S = { NS: 241490000, IP: 241490001, C: 241490002 };
  var LBL = {}; LBL[S.NS] = "Not Started"; LBL[S.IP] = "In Progress"; LBL[S.C] = "Completed";
  function clean(id) { return String(id || "").replace(/[{}]/g, "").toLowerCase(); }
  function today() { var d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0); }
  function ymd(v) { if (!v) return null; var d = new Date(v); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function fmt(d) { return d ? (d.getMonth() + 1) + "/" + d.getDate() + "/" + d.getFullYear() : ""; }

  /* Command: Log Completion (on a router step form) */
  function openEntry(pc) {
    var fc = (pc && pc.data) ? pc : (pc && pc.getFormContext ? pc.getFormContext() : null);
    if (!fc) { Xrm.Navigation.openAlertDialog({ text: "Open the step first, then press Log Completion." }); return; }
    var id = clean(fc.data.entity.getId());
    var nameAttr = fc.getAttribute("crf9c_newcolumn");
    var stAttr = fc.getAttribute("crf9c_step_status");
    var cur = stAttr ? stAttr.getValue() : null;
    var params = { crf9c_router_step: id, crf9c_router_stepname: nameAttr ? nameAttr.getValue() : "", crf9c_router_steptype: "crf9c_shoprouteractivities",
      crf9c_date_complete: today(), crf9c_entry_status: cur === S.NS || cur == null ? S.IP : cur };
    Xrm.Navigation.openForm({ entityName: "crf9c_routerstepentry", useQuickCreateForm: false }, params);
  }
  /* Command from a subgrid / list: selected item ids */
  function openEntryFromGrid(ids) {
    var id = ids && ids.length ? clean(ids[0]) : null;
    if (!id) { Xrm.Navigation.openAlertDialog({ text: "Select a router step first." }); return; }
    Xrm.WebApi.retrieveRecord("crf9c_shoprouteractivities", id, "?$select=crf9c_newcolumn,crf9c_step_status").then(function (r) {
      var cur = r.crf9c_step_status;
      Xrm.Navigation.openForm({ entityName: "crf9c_routerstepentry" }, { crf9c_router_step: id, crf9c_router_stepname: r.crf9c_newcolumn || "", crf9c_router_steptype: "crf9c_shoprouteractivities",
        crf9c_date_complete: today(), crf9c_entry_status: cur === S.NS || cur == null ? S.IP : cur });
    });
  }

  /* Entry form events */
  function onLoad(ctx) {
    var fc = ctx.getFormContext();
    fc.data.entity.addOnPostSave(function () { afterSave(fc); });
  }
  function onSave(ctx) {
    var fc = ctx.getFormContext();
    var step = fc.getAttribute("crf9c_router_step").getValue();
    var st = fc.getAttribute("crf9c_entry_status").getValue();
    var dt = fc.getAttribute("crf9c_date_complete").getValue();
    if (st === S.C && !dt) { fc.getAttribute("crf9c_date_complete").setValue(today()); dt = today(); }
    var nm = (step && step[0] ? String(step[0].name || "Step").substring(0, 55) : "Step") + " - " + (LBL[st] || "") + (dt ? " - " + fmt(dt) : "");
    fc.getAttribute("crf9c_name").setValue(nm.substring(0, 95));
  }
  function afterSave(fc) {
    var step = fc.getAttribute("crf9c_router_step").getValue();
    if (step && step[0]) { propagate(clean(step[0].id)).then(function () { try { fc.ui.setFormNotification("Step, router and job % complete updated.", "INFO", "apexstep"); setTimeout(function () { fc.ui.clearFormNotification("apexstep"); }, 5000); } catch (e) {} }, function (e) { try { fc.ui.setFormNotification("Saved, but % complete could not update: " + (e.message || e), "WARNING", "apexstep"); } catch (x) {} }); }
  }

  /* Set the step to its latest entry, then roll up. */
  function propagate(stepId) {
    return Xrm.WebApi.retrieveMultipleRecords("crf9c_routerstepentry", "?$select=crf9c_entry_status,crf9c_date_complete&$filter=_crf9c_router_step_value eq " + stepId + " and statecode eq 0&$orderby=createdon desc&$top=1").then(function (r) {
      var e = r.entities[0]; if (!e) return null;
      var upd = { crf9c_step_status: e.crf9c_entry_status, crf9c_completeddate: e.crf9c_entry_status === S.C ? ymd(e.crf9c_date_complete) : null };
      return Xrm.WebApi.updateRecord("crf9c_shoprouteractivities", stepId, upd);
    }).then(function () {
      return Xrm.WebApi.retrieveRecord("crf9c_shoprouteractivities", stepId, "?$select=_crf9c_router_value");
    }).then(function (a) { return recalcRouter(a._crf9c_router_value); });
  }

  function pct(acts) {
    var tot = 0, done = 0;
    acts.forEach(function (a) { var w = a.crf9c_weight_days || 0; tot += w; if (a.crf9c_step_status === S.C) done += w; });
    return tot ? Math.round(done / tot * 1000) / 10 : 0;
  }
  function recalcRouter(routerId) {
    routerId = clean(routerId);
    return Xrm.WebApi.retrieveMultipleRecords("crf9c_shoprouteractivities", "?$select=crf9c_weight_days,crf9c_step_status&$filter=_crf9c_router_value eq " + routerId + " and statecode eq 0&$top=5000").then(function (r) {
      return Xrm.WebApi.updateRecord("crf9c_shoprouters", routerId, { crf9c_percent_complete: pct(r.entities) });
    }).then(function () { return Xrm.WebApi.retrieveRecord("crf9c_shoprouters", routerId, "?$select=_crf9c_job_value"); })
      .then(function (rt) { return rt._crf9c_job_value ? recalcJob(rt._crf9c_job_value) : null; });
  }
  function recalcJob(jobId) {
    jobId = clean(jobId);
    return Xrm.WebApi.retrieveMultipleRecords("crf9c_shoprouters", "?$select=crf9c_shoproutersid&$filter=_crf9c_job_value eq " + jobId + " and statecode eq 0").then(function (rs) {
      var all = [];
      return rs.entities.reduce(function (p, rt) {
        return p.then(function () { return Xrm.WebApi.retrieveMultipleRecords("crf9c_shoprouteractivities", "?$select=crf9c_weight_days,crf9c_step_status&$filter=_crf9c_router_value eq " + rt.crf9c_shoproutersid + " and statecode eq 0&$top=5000").then(function (r) { all = all.concat(r.entities); }); });
      }, Promise.resolve()).then(function () { return Xrm.WebApi.updateRecord("crf9c_job", jobId, { crf9c_shop_percent_complete: pct(all) }); });
    });
  }
  return { openEntry: openEntry, openEntryFromGrid: openEntryFromGrid, onLoad: onLoad, onSave: onSave, propagate: propagate, recalcRouter: recalcRouter, recalcJob: recalcJob };
})();
