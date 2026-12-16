/* Limit the BOM Line Item lookup to the BOM lines for this record's job.
 * Declarative related-rows filtering (DependentAttributeName/Type) is not honoured
 * by the Unified Interface here, so the filter is applied with addPreSearch, which
 * is. Re-read on every search so changing the Job takes effect immediately. */
var APEXBomLineFilter = (function () {
  "use strict";

  function jobId(formContext) {
    var a = formContext.getAttribute("crf9c_job");
    var v = a && a.getValue();
    if (!v || !v.length || !v[0].id) return null;
    return v[0].id.replace(/[{}]/g, "");
  }

  function apply(executionContext) {
    var fc = executionContext.getFormContext ? executionContext.getFormContext() : executionContext;
    var ctrl = fc.getControl("crf9c_bomlineitem");
    if (!ctrl || !ctrl.addPreSearch) return;
    ctrl.addPreSearch(function () {
      var id = jobId(fc);
      /* No job on the record: leave the lookup unfiltered rather than showing an
         empty list with no explanation. */
      if (!id) return;
      ctrl.addCustomFilter(
        "<filter type='and'><condition attribute='crf9c_job' operator='eq' value='" +
          id + "' /></filter>", "crf9c_bomlineitem");
    });
  }

  return { apply: apply };
})();
