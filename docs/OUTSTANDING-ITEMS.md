# Outstanding Items

**Restockulator / Soft Restock** · Feature specification for review · December 22, 2026

When someone takes care of a product reported missing, everyone in **The Hub / Restock** should see what happened. Staff can mark **Found** on the daily checklist. After it closes, they can still mark **Found** in Outstanding Items. A location note is useful and optional.

### One product through four updates

| What happens | Still to pull | Unaccounted for | Staff see |
| --- | --- | --- | --- |
| Monday. Staff cannot locate 3 copies of Wingspan. | 3 | 3 | Check again. The finished report lists 3 missing. |
| Tuesday. Six copies arrive. Staff use 3 to fill the shelf. | 0 | 3 | New stock received. Check the original 3. |
| Wednesday. Someone finds 2 behind the expansions. | 0 | 1 | Found 2 of 3. One remains open. |
| Later that day. Staff verify 8 on hand and correct Grindless from 9 to 8. | 0 | 0 | Resolved. History shows both the find and the adjustment. |

Each update after Monday goes under the most recent missing-item post that listed Wingspan. The example assumes no other stock changes. Resolving a discrepancy never requires pulling the same copies twice.

### What changes for staff

- **During restock** the existing Restock Follow-Up section keeps open items visible. Only actual pulls and existing Verify Stock tasks need checklist results.
- **Between restocks** one shared Outstanding Items list supports individual and batch updates, notes, printing and searchable history.
- **In Teams** one reply per affected report summarizes the products handled in that submission. Staff can review the wording before submitting.

> **Scope** · This design covers regular and Additional Soft restocks. Hard restock and the whole-store Inventory workspace stay separate. Staff still make every stock correction in Grindless. This version collects no staff names or initials.

## Working with an open item

Place **Outstanding Items** beside **Open Checklist Confirmation** under the Soft upload heading. Show the number of open products, including inventory-only items, as in **Outstanding Items (18)**. Staff can open it on any shared desk without uploading files or selecting a report.

### Find the product

Open on **Outstanding**. Put **Action needed** first, followed by **Check again**. Show the reason for each priority, including “Restocked, inventory unresolved” where applicable. Offer product search and filters for category and status. **Resolved** opens searchable history.

Each product shows its name, category, outstanding quantity, any remaining pull, last listed balance and date, first and most recent reports, and distinct days missed. Expand it to see dated checklist results, notes, changes, Teams delivery status and a link to the original report when available.

### Mark something Found

1. Choose **Found** on any open item. Keep it available after a shipment, a confirmed shortage, or a partial resolution, even with zero left to pull.
2. Confirm how many previously missing copies turned up. Start with the open quantity. Allow a smaller positive quantity. Show the remaining count before saving.
3. Optionally add a location or explanation. For example, “Behind the expansions upstairs.” Preview the exact Teams wording and confirm the update.

A partial find keeps the remaining copies at their existing priority. Finding all missing copies moves that issue to Resolved. A later, unrelated miss begins a new entry. Earlier history stays available.

### Work through several items

Choose **Add** to stage a change on each product. **Submit Updates** shows totals by outcome, each product's before and after counts, adjustment details and the number of Teams replies or standalone posts. Expand **Preview Teams Replies** to inspect the groups. **Back** retains drafts. **Confirm Updates** saves the batch once.

> **Notes without a resolution** · Add a timestamped progress note such as “Checked upstairs. Receiving still needs a look.” **Share update in Teams** starts off. Saving a note alone leaves quantities and priority unchanged.

## The daily sheet and checklist

Keep **Restock Follow-Up** on the regular daily sheet. Put **Inventory Check Needed** inside it for discrepancies that no longer require a pull. There is no separate investigation checklist or fourth mandatory section. Keep the existing **Verify Stock** section and its normal completion rules.

### Example from a daily packet

| Restock Follow-Up | Qty to pull | Listed stock | Reason |
| --- | --- | --- | --- |
| Wingspan | 3 | 5 | Three copies still need locating |
| Catan | 1 | 4 | One copy carried forward |
| **Inventory Check Needed** |  |  |  |
| Azul | None | 6 | Shipment filled shelf. Two original copies unaccounted for. |
| Root | None | 3 | Confirmed out. Check listed balance. |

Combine fresh sales and a prior pull on the regular line. Keep unfilled pulls on the next regular print, including misses from Additional runs. Show any separate discrepancy as context once. Preserve split parts, line references, category grouping, print settings and original reprints. A check-only entry adds no pull units, sales, mandatory results or extra copies across parts.

### Checklist Confirmation

- Give check-only entries a direct, optional **Found** action and access to the same other outcomes as Outstanding Items. Exclude those entries from both bulk actions, finish progress and automatic carry of unchecked pulls.
- At **Finish checklist**, show **Previously Missing Items** only when earlier discrepancies have proposed updates. Include individual finds, **Found stock** and **Mark remaining found**, across all parts. Allow quantity changes, shipment classification, notes and a return to correct unverified results.
- Preview the replies and choose **Confirm & Finish** to save once. Keep ordinary finishes unchanged. Untouched check-only items stay open. Printing, reprinting or opening the review sends nothing.

### Standalone print

**Print Outstanding Items** offers Action needed only, all open items or selected products. Match the regular sheet’s layout and print settings. Keep the heading compact and omit any added footer. Group by category and include listed stock, open quantities, days missed, relevant dated notes and writing space. Printing creates no new checklist, miss day or Teams activity.

## What becomes outstanding

Maintain one open entry per Soft product. Track each original unmet quantity within it. Link later checks to those same copies so trying again tomorrow never creates another shortage by itself.

### How checklist results affect the list

| Recorded result | Effect on the product |
| --- | --- |
| **Not found** | Track the unfulfilled requested pull. Carry the remaining work. Add a miss day for an explicit positive-quantity miss. |
| **Found some, still need to verify** | Apply any confirmed recovery to the oldest missing copies first. Send the remainder to Verify Stock. Verification alone adds no new confirmed shortage. |
| **Found some, confirmed no more stock** | Account for the find. The missing remainder becomes a confirmed shortage. Stop requesting a pull for that remainder. |
| **Confirmed out** in Verify Stock | Track the outstanding requested quantity as a confirmed shortage. A zero-request verification creates no missing units. |
| **Couldn't check, still checking or left unchecked** | Preserve applicable carry-forward work and any open discrepancy. Add no confirmed miss, miss day or Teams report from this result. |
| **Found or Found stock** | Review any proposed recovery against the actual open balance. A physical count can exceed that balance. Apply only the confirmed overlap. |

### When priority changes

**Check again** covers one to three distinct dates marked Not found. **Action needed** begins on the fourth date, immediately for a confirmed shortage, or when a shipment fills the shelf while old stock remains unexplained. Show the reason, including any remaining quantity.

Count Central checklist print dates, including Additional runs. Multiple attempts on one date count once. Skipped dates do not break the sequence. Keep the full history beyond day four. A partial recovery preserves the outstanding balance's priority. Close the sequence when all copies are accounted for.

> **Timing** · A same-day find counts. Preserve explicit misses during a handoff. Only a finished report creates a normal missing-item post. Neither an untouched row nor an older checklist finished late can undo a later confirmed resolution.

## Accounting for each copy

Track three quantities. **Qty to pull** measures shelf work. **Outstanding** measures unaccounted copies. **Listed stock** is the last reported Grindless balance, which may be unknown or stale. The same copy can appear in the first two counts. Never add them together to infer a stock correction.

### Outcomes staff can combine

| Choice | Required information and effect |
| --- | --- |
| **Found** | Confirm the recovered quantity. Account for those copies once and clear the corresponding pull if still owed. Finding an inventory-only copy creates no new pull. |
| **Inventory adjusted** | Staff enter the actual Grindless balances before and after their manual correction. Preserve both values. Confirming marks inventory correct and resolves all copies still outstanding after any finds, even if the recorded balance changed by a different amount. |
| **Inventory already correct** | Staff confirm a physical check agrees with Grindless and identify the quantity accounted for. No adjustment is recorded. A new export by itself cannot do this. |
| **New stock received** | Default a reported find to **Found**. Staff can select the quantity supplied by a shipment instead. Reduce only the shelf work it satisfies. Keep the original discrepancy open. Never infer a shipment from balance changes. |

### Quantity examples

- **Oldest first.** Two old misses plus one new sale make a pull of three. Finding one covers one old copy. If both remaining copies are explicitly missed, the balance is one old and one new. A repeat check adds no extra copies.
- **Mixed resolution.** Five missing, three found, Grindless corrected from five to three. Account for three by finding them and two by adjustment. Show one resolved product in the reply.
- **Larger correction.** Two requested, eight listed, zero physically present. Record the full eight-to-zero adjustment. Close the two outstanding units without creating six more.

> **Review safeguard** · An adjustment or verified correct count clears only the matching pull. Any new sale still needs its own result. Never count a copy twice or allow a negative remainder. Preserve actual Grindless balances, even a negative starting balance.

## What appears in Teams

Keep the existing **Inventory Not Found** post in **The Hub / Restock** for finished Soft runs with confirmed misses. Use one report across all parts, grouped by category and dated by Central completion time. Preserve day counts, shortage details and the distinction between missing units and listed stock.

### Reply to the report staff saw

For each product, find the most recent missing-item post that listed it in the current sequence. Group one submission by those posts. Send one reply per post, with one entry per product. A product on four reports gets one update on the latest relevant thread. A later, unrelated channel post never becomes the target.

If today's finish both recovers old units and reports remaining misses, route the recovery to the preceding report. Use today's new report for subsequent updates to the remaining discrepancy. Finishing without new misses can still send recovery replies.

### Example of one consolidated reply

> **Inventory Follow-Up · December 22**
>
> **Wingspan | Resolved**
>
> Found 3 of 5. Grindless adjusted from 5 to 3. All copies accounted for.
>
> Behind the expansions upstairs.
>
> **Azul | Partially resolved**
>
> Found 2 of 3 in overstock. **1 still outstanding.**
>
> **Root | New stock received**
>
> Restocked from today's shipment. **2 original copies still unaccounted for.**

### Which messages go out

Send confirmed finds, partial finds, stock corrections, verified correct counts, shipments and reversals automatically after confirmation. Include the optional resolution note. Use clear text alongside green for resolved, amber for partial and orange for stock received with a discrepancy remaining.

Share an ordinary progress note only when staff opt in. Keep other progress notes, handoff notes and private checklist notes out of the reply. Omit staff attribution. A quiet finish with neither confirmed misses nor updates produces no all-clear message.

## Reliable Teams delivery

Use Pullsmith's registration and reply pattern for Restockulator's own reports. The current Restockulator receipt records whether the workflow accepted the request. It does not establish which Teams message appeared. Staff should never have to collect IDs during a normal restock.

### From report to reply

1. Associate a stable report ID with the exact products and quantities in the outgoing card. Preserve the submitted contents so the original can be identified even if the checklist is later cleared.
2. After posting, have Power Automate save the configured Team and Channel IDs and the returned message ID against that report. Save the link when available. Accept repeat registrations for the same message and reject conflicting ones.
3. Freeze the approved reply text and product events for each destination. Verify the registered parent before sending. Reserve each submission once, prevent competing sends and store the actual reply ID on success. Retry a lost receipt independently of sending the reply.
4. If a post is still being registered, keep the update pending. If delivery is uncertain, retain it for review. Only when the original genuinely cannot be recovered, use a consolidated standalone follow-up with the original report dates where known. Show the destination in the preview.

### Staff-visible delivery history

| Status | Evidence and next action |
| --- | --- |
| **Pending** | The update is saved and awaits processing or a confirmed destination. |
| **Posted** | Teams returned the message or reply ID and the app stored it. A webhook acceptance alone is insufficient. |
| **Failed** | Delivery definitely did not occur. Retry temporary failures automatically with bounded delays. Keep persistent errors visible. |
| **Needs review** | A send may have succeeded. Check the thread and workflow history before allowing a deliberate retry. Never blindly resend or redirect to a new post. |

> **Saved work stands** · Save updates and pending notifications together. A failed reply cannot roll back a find. Preserve delivery evidence across refreshes and computers. Retry only the affected destination. Show any size or formatting failure without silently dropping products.

## Shared history and corrections

### One shared record across computers

Keep open entries, resolved history and Teams links independently of the report queue. Save a dated sequence for each product with the source checklist, printed part and line, original quantities, outcomes, notes, corrections and delivery receipts. Keep an exact link to each original quantity across later reports, even when a printed row merges multiple demands.

**Clear all reports** and **Undo newest report** retain recorded inventory activity. Undo can still restore earlier checklist work. Reconcile restored work against the shared record before printing or submitting, so it cannot reintroduce a resolved quantity. Explain in the confirmation what survives.

### Someone else handled it after printing

| Moment | Staff experience |
| --- | --- |
| The morning packet prints. | Line 12 has two carried copies and one new sale. The sheet shows three to pull. |
| Another computer accounts for the two old copies. | The open checklist shows the linked update and one copy still requiring a result. The printed snapshot stays intact. |
| The first employee returns with the paper. | The employee records only the remaining copy. Neither bulk entry nor Finish can send a second recovery or miss for the other two. |

Check for newer saved results before applying a batch, bulk action, handoff or finish. Preserve unaffected drafts and show a changed item for review if its proposed numbers no longer fit. A repeated submission after a lost response returns the saved result without repeating its effects.

### Reopen a resolution

Choose **Reopen** on a resolved item or **Correct** on a partial find or shipment in an open item’s history. Require an explanation and preview the affected quantity. Keep the original action in history. If staff recorded two found but located only one, restore one outstanding copy, unless it was accounted for later. Restore the applicable priority.

Send a correction to the original conversation when the resolution was communicated. If it was never sent, prevent the obsolete message from going out. Check uncertain deliveries first. Reopening a record never changes stock in Grindless.

## Bringing existing reports forward

### One-time starting history

1. Replay available saved reports in checklist order. Use the recorded outcomes, including earlier bulk Found results, as the evidence. Apply results once, account for handoffs and Additional runs, and retain known dates and notes.
2. Carry forward unresolved quantities and known shortages. Preserve prior resolutions. A skipped check keeps the previous issue open. Do not infer that an absent record, a new export or a zero balance resolved a discrepancy.
3. Keep imports repeatable without duplicating units or changing original reports. Produce a reconciliation count of open products, resolved products and records that cannot be reconstructed. No new staff review queue is required.
4. Recover older Teams IDs where the original posting output and report can be verified. Compare the source, time and full product details. A shared date alone is insufficient. Never replay a posting workflow to recover an ID.

> **No launch messages** · Importing history sends nothing to Teams. Future confirmed updates are eligible for communication. Previously cleared data and the availability of older workflow outputs limit historical coverage. A missing Teams link never erases an outstanding product.

### Product identity and exclusions

Use the existing Soft product grouping and retain source references. Inventory exports contain unexpected duplicate product names. Their upstream meaning is uncertain. Restockulator currently combines their balances and shows the complete list under **View duplicate product names** beneath the processing warning. Preserve that visibility. Avoid guessing that similar names represent the same item.

Keep Hidey Hole categories and names starting with [HH] out of all stock totals, follow-ups and prints. Preserve the Club Memberships and permanent non-stock exclusions, including Level Up Discount, Teacher/Librarian Discount and Employee. Fresh-demand filters must not hide valid existing follow-ups.

### Release checks

Verify shared saves and concurrent edits in local SQLite and hosted Redis. Check accessibility, focus, draft retention, reduced motion and printed layouts. Compare historical reconstruction against a read-only snapshot before enabling writes. Verify original-post registration, threaded replies and duplicate protection separately from application tests, using an authorized test destination.

## Acceptance checks

These examples define expected behavior for implementation. Use synthetic products and reports for repeatable tests. Validate delivery separately against the actual Teams thread and saved receipt.

| Scenario | Expected result |
| --- | --- |
| **01** Same-day recovery | Miss at opening, find at noon. The original thread receives the update once, even without another checklist. |
| **02** Repeated miss | Miss the same two copies on four dates. Two remain open, four dates are visible and one reply targets the latest report. |
| **03** Additional and skipped checks | Two misses on one Central date count once. Skipping the next check adds nothing. A late finish cannot resurrect resolved units. |
| **04** Partial on day four | Find two of three. One stays under Action needed. The reply reports both quantities. |
| **05** Shipment, then Found | Fill the shelf from a shipment. The old copies remain in Inventory Check Needed with zero to pull. Mark Found there or in Outstanding Items. |
| **06** Bulk entry | Both bulk actions skip check-only rows. Previously missing pulls marked Found appear for confirmation. Untouched checks never block Finish. |
| **07** Verify Stock | Confirmed out with zero requested creates no shortage. With two still requested it opens a shortage for two. Finding one accounts for one. |
| **08** Mixed quantities | Apply older demand first. A combined find and correction cannot exceed the open quantity. Preserve larger real stock corrections in full. |
| **09** Split and concurrent work | Print each task once. Preserve daily line numbers and reprints. Another desk's partial update leaves only the remainder actionable. |
| **10** Review and notes | Back retains edits. A private note stays private. An opted-in note posts without changing quantities. Resolution messages send automatically. |
| **11** Multiple destinations | Four changes tied to two reports produce two replies. A failure in one cannot replay the successful one. Uncertain delivery stays held. |
| **12** History and correction | Import, Clear and Undo preserve recorded outcomes and send no messages. A deliberate reversal requires a reason and corrects a communicated resolution once. |
| **13** Historical trust | A miss followed by bulk Found stays closed. A miss followed by Couldn't check stays open. No retrospective notifications are generated. |
