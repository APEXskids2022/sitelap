"use strict";
/*  APEX Manufactured Solutions - SiteLap Blue
 *  Forecast Date guard on Project Document.
 *
 *  WHAT IT REPLACES
 *  Two identical business rules (26 Aug and 18 Sep, both scope Organization):
 *      IF Forecast Date contains data THEN Reason for Change is business required
 *
 *  That is not what anybody meant. It reads "contains data", not "changed", so
 *  it fires on every create and every update of every document that has a
 *  forecast date at all - which is 1,909 of 2,090. The cutover runbook has to
 *  deactivate it just to get the data in, and any bulk import of a new SDRL
 *  would be rejected the same way.
 *
 *  WHY NOT JUST FIX THE BUSINESS RULE
 *  A business rule cannot see the previous value. It evaluates the record as it
 *  stands, so "has this date moved" is not expressible in one, at any scope.
 *  That is the whole reason this is a script.
 *
 *  WHAT IT DOES INSTEAD
 *  Reason for Change becomes required only when a forecast date that already
 *  existed is changed to a different date. Specifically:
 *
 *    - first time a forecast date is set        -> not required. Planning a date
 *                                                  is not slipping one.
 *    - an existing date is moved                -> REQUIRED. This is the case
 *                                                  the rule exists for.
 *    - the date is put back to what it was      -> requirement lifts again.
 *    - an existing date is cleared              -> REQUIRED. Losing a forecast
 *                                                  is a change worth explaining.
 *    - anything not a person typing in the form -> untouched. Imports, flows
 *                                                  and the loader are not the
 *                                                  people this rule governs.
 *
 *  That last line is the real design point. The rule's purpose is to make a
 *  HUMAN account for a slipped date. A bulk import is not a human and has
 *  nothing to account for, so enforcing it server-side was always aiming at the
 *  wrong target.
 *
 *  REGISTERING IT
 *  Project Document -> Form -> Information (Main) -> Events -> Form Libraries,
 *  add crf9c_/forecastdateguard.js, then On Load -> add handler
 *  APEXForecastGuard.onLoad with "Pass execution context as first parameter"
 *  ticked. The OnChange hook is attached in code, so that is the only
 *  registration needed.
 */
var APEXForecastGuard = (function () {

    var DATE = "crf9c_forecastdate";
    var REASON = "crf9c_reason_for_change";

    /* Compared as day values. A DateOnly field still arrives as a Date object,
     * and two Dates for the same day are not === each other. */
    function dayOf(v) {
        if (!v) { return null; }
        try {
            return v.getFullYear() + "-" + (v.getMonth() + 1) + "-" + v.getDate();
        } catch (e) { return String(v); }
    }

    function setRequired(formContext, required) {
        var attr = formContext.getAttribute(REASON);
        if (!attr) { return; }
        attr.setRequiredLevel(required ? "required" : "none");
    }

    function onLoad(executionContext) {
        var formContext = executionContext.getFormContext();
        var dateAttr = formContext.getAttribute(DATE);
        if (!dateAttr) { return; }

        /* The value as it stood when the form opened. Everything is judged
         * against this, not against the last keystroke - so nudging the date
         * and putting it back leaves you where you started. */
        var opened = dayOf(dateAttr.getValue());

        /* A brand new record has no previous date by definition, so nothing on
         * it can have moved. */
        var isNew = formContext.ui.getFormType() === 1;

        setRequired(formContext, false);

        dateAttr.addOnChange(function () {
            var now = dayOf(dateAttr.getValue());
            var moved = !isNew && opened !== null && now !== opened;
            setRequired(formContext, moved);
        });
    }

    return { onLoad: onLoad };

})();
