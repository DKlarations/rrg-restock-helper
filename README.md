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

The first Soft print saves a dated packet with its printable rows, source filenames and print settings. Each printed line has a number. A split packet starts at 01 in each part. In **Checklist Confirmation**, choose the matching part and search by item name or printed line number. Results show 25 lines per page. Mark the items missing from the shelf **Not found**, or open **Notes** on any line to record a comment. Notes can be saved before choosing a result.

After entering the exceptions, **Mark remaining found** records the full requested quantity on every unanswered pull in that part, across all search results and pages. It preserves notes, previous results and quantities already entered. **Undo bulk found** reopens lines whose result was last set by that bulk action. Notes entered afterward stay attached.

In **Verify Stock**, record any exceptions first. **Mark remaining Confirmed out** records zero copies for the remaining unchecked verification lines across all printed parts. Existing results, counts, and notes are preserved. **Undo bulk Confirmed out** reopens lines still marked by the latest batch. When all lines have a result, use **Finish checklist** to close the run and send any confirmed misses to Teams.

Use Tab and Shift+Tab on row titles to move between lines. On pull rows, press **1** for Found, **2** for Not found, or **3** for Couldn’t check. Choosing Found with an empty count records the full requested pull. In Verify Stock, press **1** for Confirmed out, **2** for Found stock, or **3** for Still needs checking. Found stock requires the number of copies found.

Use **Print Restock List** for a new Soft report. When the print dialog closes, the app brings the open checklist into view. **Open Checklist Confirmation** stays available when the queue is empty. To print a saved checklist, select its run in **Checklist Confirmation** and use **Reprint**. When viewing a saved checklist, the browser’s Print command also prints the saved packet. An open prior checklist must be finished or explicitly carried forward before the next regular print. Same-day Additional restocks contribute their misses to the next regular list.

Use the trash icon beside **Reprint** to manage the shared Soft report queue. **Undo newest report** removes the last report issued, even when an older report is selected. Undoing a regular print returns the earlier reports it carried forward to the queue. **Clear all reports** removes every saved Soft report, including results, notes and pending follow-ups. Both choices ask for confirmation. Uploaded CSVs and the local already-handled sales history stay available.

Ignore-list and Misc./Singles settings apply to fresh demand. A previously printed item that staff still need to find or verify stays on the follow-up list even if those settings change. Hidey Hole and permanently excluded non-stock items stay off the sheet. Qty Sold shows fresh sales, and a line carried solely from an earlier sheet shows zero. Printed times and dated handoff notes use the store’s Central time zone.

Open the regular Restockulator URL on any computer to see the same saved Soft checklists. Anyone who can reach that deployment can view the packets, record results and edit notes on an open checklist. Report and print preferences are local to each browser.

- **Development and preview** use Node.js 22.13 or newer for local SQLite storage. On Windows the default file is `%LOCALAPPDATA%\Red Raccoon Games\Restockulator\checklists.sqlite`. Set `RESTOCKULATOR_DATA_DIR` on the server to choose another private directory outside the served project. The database persists across server restarts.
- **Hosted Vercel** serves `/api/checklists` using Upstash Redis REST. Configure the server-side `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` variables, then redeploy. A complete `RESTOCKULATOR_REDIS_REST_URL` / `RESTOCKULATOR_REDIS_REST_TOKEN` or `KV_REST_API_URL` / `KV_REST_API_TOKEN` pair is also supported. The service requires a writable token.

Checklist saves use a desk revision. A concurrent edit is checked against the latest saved version before the app accepts the next write. Shared data includes checklist rows, notes, results and print metadata. Source CSV contents stay in the browser.

### Inventory Not Found posts in Teams

**Finish checklist** sends one card to **Restock** when a regular or Additional Soft run has confirmed misses. The card covers all parts and groups items by category. **Not found** contributes the requested pull quantity. For **Confirmed no more stock**, only the missing remainder counts. A **Confirmed out** verification contributes its outstanding pull quantity if it has one. Runs with no confirmed misses finish silently. **Couldn't check**, **Still need to verify**, reprints and carry-forward actions do not trigger posts. The heading uses the Central date the checklist was finished.

**Check again** lists products marked **Not found** on one or two distinct Central checklist dates. Each line shows the missing quantity and **Day 1** or **Day 2**. On the third date the product moves to **Action needed** at the top of the card. Each later miss stays highlighted until staff record a find or the follow-up ends. Multiple prints on one date count once. Skipped and unchecked lines add no days. A full or partial find, including stock found in **Verify Stock**, resets the count. Restockulator uses the saved checklists' print dates, so clearing the queue also clears this history.

**Confirmed shortages** lists missing units without an active day count. **Partial find** shows the remainder after staff found some copies and confirmed no more stock. **Confirmed out** shows the outstanding quantity from Verify Stock.

The notice shows the missing quantity and the stock listed on the checklist separately. Check the sales floor and backstock before setting a positive Grindless count to zero. Restockulator never changes inventory.

The production destination is **The Hub → Restock**. Derek Knabenbauer manages **Restockulator - Restock Channel Reports** under his Red Raccoon Games account. [Manage the workflow in Power Automate](https://make.powerautomate.com/environments/Default-b76f36c9-cb4c-48d2-864c-eb1a6617b718/flows/86ca4677-4ace-415b-952a-17d8a183fc02/details) · [Open the Restock channel](https://teams.cloud.microsoft/l/channel/19%3A2f088eb25421433ab8cd83083398c777%40thread.tacv2/Restock?groupId=11b0973c-d0e5-4263-a468-20c733868c15&tenantId=b76f36c9-cb4c-48d2-864c-eb1a6617b718)

This custom copy of Microsoft’s **Send webhook alerts to a channel** workflow posts cards without the **Get template** footer. The server sends a `message` envelope containing one Adaptive Card attachment to the private workflow URL. [Teams webhook payload reference](https://learn.microsoft.com/en-us/connectors/teams/#when-a-teams-webhook-request-is-received)

If the workflow URL changes, update the server-side **Production** secret `RESTOCKULATOR_TEAMS_WEBHOOK_URL` and redeploy the Restockulator. [Vercel project environment settings](https://vercel.com/dklarations-projects/rrg-restock-helper/settings/environment-variables)

To verify delivery, check the next finished run with a confirmed miss against the workflow run history and the card in **Restock**. A successful webhook response means the workflow accepted the request. If delivery is uncertain, check both places before posting manually. Checklist results remain saved if the workflow is unavailable.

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

Use the existing **Clear all** action to reset sales, handled history, and inventory when changing the sales starting date or correcting a mistaken handled run. Midnight does not reset anything. Files, repeat mode, and history exist only in the current page session: refreshing or closing the page clears them. Report settings remain saved as before.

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
- Quantity to Pull is the lesser of Quantity Sold and available Current Stock.
- Processing is shown first; other categories retain their first-seen sales order.
- Board Games alphabetical filing segments are removed from printed category headings.
- Zero, negative, and genuinely unmatched inventory records appear under **Verify Stock**.
- Every Soft packet ends its item list with **Verify Stock**, after any regular pulls and follow-ups. A packet with no verification rows says so on the sheet. Each coworker packet includes its assigned rows.
- Items or categories containing the words Misc. or Singles can be included or excluded with a setting.
- Exact items, categories, paths, and wildcard prefixes can be added to the ignore list.

Permanent exclusions include Events, Tickets, Rentals, Club Membership discounts, and all Hidey Hole (`HH`) inventory. HH stock never contributes to the report, including when an item also has ordinary inventory.

## Duplicate inventory names

The inventory exports contain some unexpected duplicate product names whose upstream meaning is not yet clear. Soft combines the balances of matching ordinary inventory records. Hard retains each inventory entry separately. In both modes, the warning panel includes a collapsible plain-text list showing every duplicated product name so the behavior remains visible and reviewable.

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

The private store CSV samples used for local validation are intentionally excluded from Git.
