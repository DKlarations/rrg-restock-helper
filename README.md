# The Restockulator

The Restockulator turns Red Raccoon Games sales and inventory CSV exports into a categorized, printable floor-restock list.

**Soft** is the default, sales-driven restock list. **Hard** produces inventory-only category checklists for physical stock counts. Both modes share the current inventory upload and keep their own settings.

## How it works

1. Drop in one or more `EmailProductSales` CSV files.
2. Drop in the current `InventoryReport` CSV file.
3. Process the reports and review the results.
4. Adjust the print settings and print the restock list.

Soft and Hard process their CSVs locally in the browser. The separate [Inventory workspace](docs/INVENTORY.md) at `/inventory` shares a reviewed product catalog and physical counts across devices. It has isolated Practice and Official sessions. Use Practice to verify your hardware and workflow before starting an official count.

## Shared Soft checklist desk

The first Soft print saves a dated packet with its printable rows, source filenames and print settings. Each pull and verification line has a number. A split packet starts at 01 in each part. In **Checklist Confirmation**, choose the matching part and search by item name or printed line number. Results show 25 lines per page. Mark the items missing from the shelf **Not found**, or open **Notes** on any line to record a comment. Notes can be saved before choosing a result.

After entering the exceptions, **Mark remaining found** records the full requested quantity on every unanswered pull in that part, across all search results and pages. It preserves notes, previous results and quantities already entered. **Undo bulk found** reopens lines whose result was last set by that bulk action. Notes entered afterward stay attached.

In **Verify Stock**, record any exceptions first. **Mark remaining Confirmed out** records zero copies for the remaining unchecked verification lines across all printed parts. Existing results, counts, and notes are preserved. **Undo bulk Confirmed out** reopens lines still marked by the latest batch. Once all required pulls and verification lines have results, choose **Finish checklist**.

If individual results, **Found stock** or **Mark remaining found** would account for earlier misses, **Previously Missing Items** brings those products together across all parts. Check quantities, identify any copies supplied by a new shipment and optionally add a Teams note. Use **Preview Teams Replies** to check the wording, then **Confirm & Finish**. Go back to correct an unverified result. A finish without proposed updates skips this review.

Use Tab and Shift+Tab on row titles to move between lines. On pull rows, press **1** for Found, **2** for Not found, or **3** for Couldn’t check. Choosing Found with an empty count records the full requested pull. In Verify Stock, press **1** for Confirmed out, **2** for Found stock, or **3** for Still needs checking. Found stock requires the number of copies found.

Use **Print Restock List** for a new Soft report. When the print dialog closes, the app brings the open checklist into view. **Open Checklist Confirmation** stays available when the queue is empty. To print a saved checklist, select its run in **Checklist Confirmation** and use **Reprint**. When viewing a saved checklist, the browser’s Print command also prints the saved packet. An open prior checklist must be finished or explicitly carried forward before the next regular print. Same-day Additional restocks contribute their misses to the next regular list.

Use the trash icon beside **Reprint** to manage the shared Soft report queue. **Undo newest report** removes the last report issued, even when an older report is selected. Undoing a regular print restores the earlier reports it carried forward. **Clear all reports** removes all saved packets and their checklist results, notes and pending work. Both actions require confirmation and preserve the separate **Outstanding Items** record, including open discrepancies, recorded resolutions, miss dates and Teams history. Uploaded CSVs and the browser's already-handled sales history stay available.

Ignore-list and Misc./Singles settings apply to fresh demand. A previously printed item that staff still need to find or verify stays on the follow-up list even if those settings change. Hidey Hole and permanently excluded non-stock items stay off the sheet. Qty Sold shows fresh sales, and a line carried solely from an earlier sheet shows zero. Printed times and dated handoff notes use the store’s Central time zone.

Open the regular Restockulator URL on any computer to see the same saved Soft checklists. Anyone who can reach that deployment can view the packets, record results and edit notes on an open checklist. Report and print preferences are local to each browser.

- **Development and preview** use Node.js 22.13 or newer for local SQLite storage. On Windows the default file is `%LOCALAPPDATA%\Red Raccoon Games\Restockulator\checklists.sqlite`. Set `RESTOCKULATOR_DATA_DIR` on the server to choose another private directory outside the served project. The database persists across server restarts.
- **Hosted Vercel** serves `/api/checklists` using Upstash Redis REST. Configure the server-side `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` variables, then redeploy. A complete `RESTOCKULATOR_REDIS_REST_URL` / `RESTOCKULATOR_REDIS_REST_TOKEN` or `KV_REST_API_URL` / `KV_REST_API_TOKEN` pair is also supported. The service requires a writable token.

Checklist saves use a desk revision. A concurrent edit is checked against the latest saved version before the app accepts the next write. Shared data includes checklist rows, notes, results, print metadata, outstanding quantities and delivery history. Source CSV contents stay in the browser.

### Outstanding Items

For an isolated walkthrough, run `npm run build`, then `npm run preview:outstanding`. Open [the sample desk](http://127.0.0.1:4389/#outstanding-items). This local server uses a separate temporary SQLite folder, synthetic reports and an inert delivery queue. The **Reset samples** button restores just the preview. Stop it with Ctrl+C.

Open **Outstanding Items** beside **Open Checklist Confirmation** on Soft, even without uploads or an active packet. The count shows open products across the shared desk. Search by product, filter by category or priority, or switch to **Resolved**. Expand **History** to see dated results, notes, corrections, Teams delivery status and links when available. See the [Outstanding Items specification](docs/OUTSTANDING-ITEMS.md) for examples and acceptance checks.

**Outstanding** counts copies still unaccounted for. **To pull** counts shelf work. **Listed** is the last recorded balance. For example, receiving three new copies can fill a three-copy pull while the three original missing copies remain outstanding. A new export alone cannot explain the difference.

- **Check again** covers explicit misses on one to three distinct Central print dates. Same-day attempts count once. Skips, unchecked lines and reprints add no days. Rechecking the same copies never multiplies the shortage.
- **Action needed** starts on the fourth distinct miss date. Confirmed shortages and shipments that filled the shelf while the old stock remains unexplained require immediate action. Partial finds retain priority on the remaining copies. Once the discrepancy closes, a later unrelated miss starts a new history.
- The regular daily sheet keeps unfilled pulls in **Restock Follow-Up** or combines them with fresh demand on the regular product line. **Inventory Check Needed** inside **Restock Follow-Up** shows discrepancies with no further pull. These entries are optional, add no pull units and are excluded from bulk actions and completion totals. Staff can still choose **Found** on them. If another computer accounts for carried copies after printing, the open checklist reflects the remaining work and reprints preserve the original sheet.
- **Print Outstanding Items** prints a separate list for all open products, Action needed only or the selected products. It creates no checklist, miss day or Teams message.

To record work between restocks, choose **Found** or **Update**, enter the quantities and choose **Add**. Finds cover the oldest outstanding copies first. Combine a partial find with **Inventory adjusted** when appropriate. Make the correction in Grindless first and enter the actual before and after balances. Confirming marks the inventory correct and resolves all remaining missing copies. The change in balance can differ from the outstanding quantity. **Inventory already correct** records a verified physical count. **New stock received** reduces the shelf work it fulfills and leaves the original discrepancy open.

Choose **Submit Updates**, check the quantities and destinations, then **Confirm Updates**. Resolution notes go with the update. For progress alone, choose **Note**. **Share update in Teams** starts off. Ordinary checklist notes and handoff notes stay internal. Use **Correct** or **Reopen** in history to restore eligible quantities with an explanation. Corrections preserve the original record. Check an uncertain delivery before correcting it. Restockulator never edits Grindless.

### Inventory Not Found posts in Teams

**Finish checklist** creates one **Inventory Not Found** card per regular or Additional run with confirmed misses. The card groups all parts by category and uses the Central finish date. **Not found** contributes the unfilled pull. **Confirmed shortages** includes the missing remainder after **Confirmed no more stock** and any outstanding pull from a **Confirmed out** verification. **Couldn't check** and **Still need to verify** create no new confirmed shortage. Reprinting and handing off a packet send nothing.

With the [Teams worker](docs/OUTSTANDING-TEAMS.md) enabled, each confirmed submission queues one reply per affected report. Products go to the most recent report that listed them in the current sequence. A finish can send recovery replies even if there are no new misses. If the same finish reports a remainder, the recovery goes to the preceding thread and future updates use the new report. A finish with neither misses nor updates stays quiet.

The worker polls every five minutes. A reply waits for the original Teams message ID. Only a confirmed receipt produces **Posted**. **Pending** means the update is saved, **Failed** indicates a known problem and **Needs review** means staff should check the thread and workflow history before retrying. Inventory updates remain saved through delivery failures. If an operator verifies that an older report cannot be recovered, review the standalone destination before sending. Never rerun an old posting workflow to get its ID.

The production destination is **The Hub → Restock**. Derek Knabenbauer manages **Restockulator - Restock Channel Reports** under his Red Raccoon Games account. [Manage the workflow in Power Automate](https://make.powerautomate.com/environments/Default-b76f36c9-cb4c-48d2-864c-eb1a6617b718/flows/86ca4677-4ace-415b-952a-17d8a183fc02/details) · [Open the Restock channel](https://teams.cloud.microsoft/l/channel/19%3A2f088eb25421433ab8cd83083398c777%40thread.tacv2/Restock?groupId=11b0973c-d0e5-4263-a468-20c733868c15&tenantId=b76f36c9-cb4c-48d2-864c-eb1a6617b718)

**Legacy webhook mode** uses that existing workflow for original cards only. The server sends a `message` envelope containing one Adaptive Card attachment to the private workflow URL. [Teams webhook payload reference](https://learn.microsoft.com/en-us/connectors/teams/#when-a-teams-webhook-request-is-received)

If the workflow URL changes, update the server-side **Production** secret `RESTOCKULATOR_TEAMS_WEBHOOK_URL` and redeploy the Restockulator. [Vercel project environment settings](https://vercel.com/dklarations-projects/rrg-restock-helper/settings/environment-variables)

Webhook acceptance alone cannot identify the original message or establish delivery. Without the scheduled worker, follow-ups are saved as failed. Enabling it later leaves historical messages untouched. The [worker setup and recovery guide](docs/OUTSTANDING-TEAMS.md) covers the separate disabled Power Automate template, server settings, registration and deliberate retries. Verify an authorized test thread and its saved receipt before production cutover.

## Additional Soft restocks

The optional **Subtract already-handled sales** control starts off. Leave it off to use the existing Soft upload, calculation, and printing workflow.

1. Enable subtraction and upload the opening inventory export from before the sales period began. Process it with the first sales report. Each run can combine multiple nonoverlapping sales files.
2. Once the run is covered, choose **Move to already handled** beneath Step 1. Its files move into the visible history under Step 3 with a **Handled** date/time. Their cumulative sales become the comparison point, current sales uploads clear, and inventory/settings stay in place. Previewing and printing never advance the handled totals or change that timestamp.
3. Upload the next cumulative sales report, covering the same starting date through a later cutoff, and process again. Qty Sold shows the additional sales since the last handled report. Current Stock shows the opening count minus all sales through the latest cutoff, with the opening count in parentheses. For example, with 20 at opening and 10 sales already handled, a report with 15 total sales shows **5 (20)** in Current Stock and **5** in Qty to Pull. After handling that report, 17 total sales gives **3 (20)** in stock and **2** to pull.

To begin partway through a day, upload an already-covered report to Step 1 and move it without needing to generate another preview. Alternatively, upload files from one previously handled run directly under **Already-handled sales**: the selected batch is validated and saved automatically once inventory is available, without clearing current sales uploads. Imported groups show an **Added** timestamp because their actual historical pull time is unknown. Failed moves/imports keep their files available for correction.

Handled filenames and timestamps are always visible while subtraction is enabled. The newest group is labeled **Current comparison**; earlier groups remain visible underneath it. Only item-level quantities are collapsed. Separate days within one run add together; overlapping cumulative snapshots belong in separate runs. The CSV cannot reliably identify reporting dates, so staff must choose matching coverage.

Decreased or missing sales are shown as errors, with no negative pulls. Valid items can still print. Marking a run handled retains each errored item's earlier handled quantity, preventing duplicate pulls if its sales total later rebounds. All sales in the input count as handled, including user-hidden categories, stock-limited quantities, and Verify Stock items. Enabling a hidden category later does not bring back its older sales.

Follow-up printouts say **Additional restock** and identify the run, generation time, and source files. The estimated balance caps Qty to Pull. Items with zero or negative estimated stock go to **Verify Stock**. Unmatched items show **Not found**. The same figures appear in the preview and in each printed packet. Comparison errors appear on screen and on the printout. The sales calculation and handled history are available on screen for review.

If you replace the opening inventory with a fresh export, pair it with a current sales report ending at the time of that export. The first report for that fresh export uses its uploaded balances. Later reports deduct only sales since that cutoff and show the fresh export's balance in parentheses.

Use the upload panel's **Clear all** action to reset sales, handled sales history and inventory when changing the sales starting date or correcting a mistaken handled run. Midnight does not reset anything. Refreshing or closing the page clears those files, repeat mode and the browser's handled sales history. Shared checklists, Outstanding Items and report preferences remain available.

## Hard restock checklists

1. Open **Hard** and upload an `InventoryReport` CSV, or use the inventory already uploaded in Soft. No sales report is needed.
2. Search the category tree and choose one or more categories. A parent includes its descendants. Detailed paths, including Board Games filing letters and numbers, are preserved.
3. Adjust the zero-stock, negative-stock-only, and exclusion toggles. The preview updates as the selection changes.
4. Print a portrait US Letter checklist, optionally divided into 2–5 packets or MAX25. Packets balance by item count and retain category groups where practical.

Each item occupies one line: item name, Current Stock, Upstairs checkbox and amount, Backstock checkbox and amount, and Unable to Locate checkbox. Upstairs is the sales floor; Backstock is the downstairs storage room. Staff write the physical quantities they find. Negative balances appear directly in Current Stock. Long names shrink within their column to stay complete on one line.

Zero-stock items start included. Negative stock only is an optional toggle. Paint and paint markers, dice, Deactivate, and Z Online Sales start excluded; those exclusions are configurable independently of Soft. Painting Accessories and D&D miniatures remain available. The ignore list also accepts exact items, categories, category paths, and item-name prefixes ending in `*`. Permanent Hidey Hole, event, and membership-discount exclusions still apply.

Hard preserves every valid inventory entry separately, including repeated names within the same category. It does not add duplicate balances together. A warning and complete duplicate-name list make repeated names visible for review.

Hard preferences are saved in the current browser, including category selections, exclusions, filters, and print choices. Switching modes keeps the working reports; reloading opens Soft and requires a fresh inventory upload. Checkmarks and amounts are completed on paper. Digital count tracking and follow-up lists based on staff findings are future work.

## Restock rules

- Sales quantities are combined across every selected sales report.
- Products are matched by normalized product name after inventory category paths are removed.
- For fresh demand, Quantity to Pull is the lesser of Quantity Sold and available Current Stock. Add any unfilled carried pulls once.
- Processing is shown first; other categories retain their first-seen sales order.
- Board Games alphabetical filing segments are removed from printed category headings.
- Zero, negative, and genuinely unmatched inventory records appear under **Verify Stock**.
- Every Soft packet ends its item list with **Verify Stock**, after any regular pulls and follow-ups. A packet with no verification rows says so on the sheet. Each coworker packet includes its assigned rows.
- Items or categories containing the words Misc. or Singles can be included or excluded with a setting.
- Exact items, categories, paths, and wildcard prefixes can be added to the ignore list.

Permanent exclusions include Events, Tickets, Rentals, Club Membership discounts, and all Hidey Hole (`HH`) inventory. HH stock never contributes to the report, including when an item also has ordinary inventory.

## Duplicate inventory names

The inventory exports contain some unexpected duplicate product names whose upstream meaning is not yet clear. Soft combines the balances of matching ordinary inventory records, including in Outstanding Items. Open **View duplicate product names** beneath the processing warning to see the complete list. Hard retains each inventory entry separately and shows its own duplicate-name list.

After Soft processing, a second disclosure beside the duplicate warning lists products with a negative combined inventory balance, with their Current Stock quantities. It includes unsold products and stays independent of optional report filters. Hidey Hole inventory and permanent non-stock exclusions remain excluded. The two readouts stack on narrow screens and do not print.

## Print settings

- Print category headings
- Include or exclude Misc. and Singles items
- Always print eligible Verify Stock rows
- Split the report into 2–5 balanced coworker packets, keeping categories intact when practical
- Count each Verify Stock row as three ordinary restock rows when balancing the work
- Allow oversized categories to continue across packets when needed to balance the workload
- Use MAX25 to choose an automatic number of useful packets averaging about 25 workload units each
- Text sizes from 6–14 pt
- Micro-Compact, Subcompact, Compact, Standard, and Roomy row spacing
- Locally saved ignore-list preferences

The Soft output is designed for US Letter paper and includes checkboxes, printed line numbers, item names, quantity to pull, quantity sold, and current stock.

## Development

```bash
npm install
npm run dev
```

Validation commands:

```bash
npm run test
npm run typecheck
npm run lint
npm run build
```

After building, exercise the Soft workflow in a local browser with synthetic files and an isolated temporary SQLite desk. Set `CHROME_PATH` if the browser is outside the script's default locations.

```bash
node scripts/check-outstanding-browser.mjs --preview
```

Before enabling writes to an existing desk, rehearse the one-time reconstruction against a consistent, read-only snapshot of its saved reports.

```bash
node scripts/check-outstanding-history.mjs https://rrg-restock-helper.vercel.app
```

This GET-only check replays available checklist results twice and prints aggregate counts. It sends no messages and cannot inspect private Teams receipts or recover previously cleared reports. The app preserves recorded results, including earlier bulk finds, when it reconstructs history. Verify older message links separately against the original posting output and full report details. Importing history sends no retrospective messages.

The private store CSV samples used for local validation are intentionally excluded from Git.
