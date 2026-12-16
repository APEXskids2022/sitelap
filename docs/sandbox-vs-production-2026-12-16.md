# Sandbox vs Production, 16 Dec 2026

Method: read-only. Sandbox (`org4289e219`) `crf9c_/` web resources pulled through a Sandbox Dataverse connector and compared **byte for byte** with `src/`, which is the Production baseline pulled earlier the same day. Nothing was written to either environment. Images and icons (`img/`, `ico/`) were not compared.

## Result
- Sandbox: 66 non-image resources read. 40 identical to Production, 26 different.
- 41 Production resources do not exist in Sandbox at all.
- Nothing exists only in Sandbox.
- **In every differing file, Sandbox is the older copy.** Sandbox is not safe to test against until it is synced.

## Differing files (Sandbox size as % of Production)
| File | Sandbox | Prod | % | Sandbox modified | Prod modified |
|---|---:|---:|---:|---|---|
| readytoship.html | 64,389 | 238,576 | 27% | 15 Nov | 7 Dec |
| apexpurchasing.html | 89,442 | 133,352 | 67% | 15 Nov | 10 Nov |
| invoiceemail.js | 6,558 | 9,480 | 69% | 13 Oct | 4 Nov |
| invoiceissue.js | 19,797 | 27,687 | 72% | 13 Oct | 1 Nov |
| apexprod.html | 78,376 | 107,356 | 73% | 13 Oct | 28 Oct |
| apexreceiving.html | 76,123 | 99,536 | 76% | 15 Nov | 10 Nov |
| apexnewpo.html | 110,355 | 139,671 | 79% | 24 Nov | 24 Nov |
| apexbilling.html | 75,421 | 96,282 | 78% | 13 Oct | 15 Oct |
| apexjob.html | 93,542 | 115,355 | 81% | 15 Nov | 10 Nov |
| issuepo.js | 27,048 | 31,925 | 85% | 7 Oct | 28 Oct |
| apexlap.html | 120,984 | 138,863 | 87% | 24 Nov | 24 Nov |
| apexinvoice.html | 84,886 | 93,557 | 91% | 13 Oct | 1 Nov |
| sendtovendor.js | 30,673 | 33,566 | 91% | 24 Nov | 24 Nov |
| invoicesheet.js | 19,157 | 20,835 | 92% | 13 Oct | 1 Nov |
| noi.js | 13,543 | 14,733 | 92% | 7 Oct | 21 Oct |
| apexdash.html | 57,530 | 59,994 | 96% | 13 Oct | 28 Oct |
| transmittalemail.js | 28,249 | 29,606 | 95% | 4 Oct | 4 Nov |
| issuetransmittal.js, previewpo.js, apexquarantine.html, apexpm.html, apexsales.html, apexcustomer.html, apexjobs.html | within ~2% | | 98-100% | | |
| chasevendor.js, notifyvendor.js | +9 bytes | | | 12 Oct | 17 Oct |

Notes:
- `chasevendor.js` / `notifyvendor.js` (line 225): Sandbox formats the date with UTC (`getUTCDate`, `getUTCMonth`, `getUTCFullYear`); Production uses local time (`getDate`...). Production was changed later (17 Oct), so this is a Production fix that never reached Sandbox, not a Sandbox-only edit.
- 24 Nov files (`apexlap`, `apexnewpo`, `sendtovendor`): both sides were modified the same day, but Production has far more lines (45, 110 and 204 lines only in Production vs 3, 14 and 33 only in Sandbox). Sandbox carries part of that release, or a version of it that was later extended in Production.
- Resource ids differ between the two orgs for `apexqform`, `apexquarantine`, `apexreceiverentry` and `redirectquarantine`: they were created separately in each org, not imported. Keep that in mind before importing a solution between them (risk of duplicates).

## Missing from Sandbox (41, non-image)
Pages: apexalldocs, apexallpos, apexbom, apexcar, apexdoccontrol, apexdocwork, apexengineering, apexitp, apexjobsettings, apexmilestone, apexmoc, apexmtr, apexncr, apexnde, apexnoi, apexphotoinbox, apexpmi, apexqform_test, apexqform_test2, apexqrecord, apexquality, apexrentals, apexrepair, apexscaninbox, apexshop, apexvendors, apexweld, onpace.
Scripts and libs: apexqms.js, cancelpo.js, creditmemo.js, mccsheet.js, redirectmilestone.js, redirectnoi.js, redirectreceiver.js, lib/apexlabels.js, lib/jsqr.js, lib/jszip.min.js, lib/pdf.min.js, lib/pdf.worker.min.js, lib/zxing_reader.js.

## What it means
- Anything built under the Normal lane and tested in Sandbox is tested against old copies of 26 files. Sandbox test results will not predict Production behaviour until it is synced.
- Step 3 of the change process (Sandbox copy must match Production) fails today for 26 files plus 41 missing ones.
- Test pages `apexqform_test*.html` exist only in Production.

## Proposed next step (needs Annie's approval, nothing done yet)
Draft a sync plan to bring Sandbox up to date with Production, in this order: files that are about to be changed, then the rest. Sandbox writes would be backed up first and use the same backup naming as Production.
