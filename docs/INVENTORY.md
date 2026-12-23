# Whole-store inventory

Open **Inventory** from the Restockulator homepage or go directly to `/inventory`. The link opens a new tab to preserve existing Soft and Hard uploads. Each new sign-in starts in **Official**. Staff and managers can switch modes under **Settings → Inventory mode**. Check the badge beside your initials before counting.

Switching affects only your signed-in tab. Refreshing keeps the selected mode. Practice and Official have separate catalogs, counts, histories, and reset actions. To switch during a count, reconnect if necessary, wait for zero pending changes, then select **Finish device**. Switch back to **Official inventory** in Settings when practice is complete.

## Rehearsal

1. Sign in as a manager and select **Settings → Practice**. Confirm the **Practice** badge appears before loading files. Pick the full InventoryReport and ReorderList CSVs from the same snapshot. In Grindless, open **Tasks → Reorder List**, check **Show All**, clear all filters and select **Download**.
2. Select **Compare files** and complete **Import review** on this device. If the dates differ or unusually many products disagree, check the export filters and consider exporting both files again. **Replace files** discards the current draft and decisions after confirmation.
3. In **Counting locations**, use the pencil to rename a location or the × to remove it before counting. While a location is named **Hidey Hole**, only Hidey Hole products can be counted there, including those identified by a leading `[HH]`. Rename or remove it to count those products anywhere. Each ProductID keeps its own combined total. Keep at least one ordinary location. Locations with count history keep their names.
4. Start counting. On each computer or tablet, sign in, choose **Settings → Practice**, select a location and choose **Start scanning** while connected. In **Settings**, test the actual scanner, listen to each sound and adjust this device's volume. Test a manufacturer's UPC, a store label, a QR label, repeated identical units and a product without a barcode. Check the scanner sends Enter or Tab and preserves leading zeroes. The test field never adds stock.
5. Count a known set on two devices. On one workstation, disconnect, count several more and reconnect. Confirm both devices agree after pending changes reach zero. Check **My activity**, verify the employee contributions under **Management**, and test a missing item, a negative balance and a manual correction.
6. Complete the practice count and review all three reports. Practice CSVs use deliberately different headings and prefixed IDs to prevent an accidental stock update. Verify the actual importer separately with an authorized test record before using an official file for a full store update.

## Import review

If **ReorderList looks filtered** appears, download the full list with **Show All** checked. Select **Replace ReorderList** to compare the replacement automatically with the InventoryReport already selected. If stock has changed, select fresh copies of both files. For a saved comparison reopened later, **Replace files** asks before discarding any decisions and **Resume review** keeps them.

The warning is an estimate. After non-stock exclusions, the ProductID shortfall and the number of inventory rows without a matching ID must each reach at least 20 rows and 10% of the inventory. Different file dates or quantities alone cannot trigger it. **Review anyway** keeps the usual requirement to account for every row before saving.

The comparison keeps each ProductID and its barcodes separate. A unique category and product name with equal stock matches automatically. If the category changed, the exact product name must occur once in each file and the stock quantities must agree. Hidey Hole stays separate. Open the duplicate name list to see IDs retained when both files contain the same quantities, prices and costs within a group, including repeated values.

- For matching products with different quantities, compare the unit totals and choose **Use InventoryReport balance** or **Use ReorderList stock**. The choice covers all pages, even during a search. Individual choices you already made stay in place.
- For unclear matches, search by ProductID, name, SKU or barcode. Check the product before choosing a quantity. Exclude a row only if it is outside the physical inventory.
- After the inventory rows are resolved, you can include unique products found only in ReorderList together at their **In Stock** quantities. Other unmatched IDs still require individual decisions.
- **Undo bulk choice** reverses the last group choice before the next manual edit. Clear **Unresolved only** to adjust earlier decisions. The draft survives a reload on the same device. Once every row is accounted for, select **Review catalog**, check the totals and exclusions, then **Save catalog**.

## Scanner sounds

**Item added** and **Expected count reached** use the original single and double tones. The four warnings are short audio clips bundled with the scanner for offline use. **Settings** previews the same sounds used while counting. Master volume defaults to 100% and each sound defaults to 90%. Older sound settings at the original 65% move to 90%. Other levels and mute switches stay as set.

| Warning | Sound | Source |
| --- | --- | --- |
| Over expected | Double buzzer | [Breviceps, Buzzer sounds](https://freesound.org/people/Breviceps/sounds/493163/), third buzzer |
| Shared code | Question chime | [Kenney, Interface Sounds](https://kenney.nl/assets/interface-sounds), `question_001.ogg` |
| Unknown code | Single buzzer | [Breviceps, Buzzer sounds](https://freesound.org/people/Breviceps/sounds/493163/), fourth buzzer |
| Offline | Descending three-note alert | [Kenney, Digital Audio](https://kenney.nl/assets/digital-audio), `zapThreeToneDown.ogg` |

The original clips are [CC0](https://creativecommons.org/publicdomain/zero/1.0/). The files in `src/inventory/sounds` are trimmed, peak-normalized 24 kHz mono WAVs.

## Counting

- Keep sales, receipts and other stock movements paused from the snapshot through the final upload. One scan adds one unit. **Change Quantity** replaces the most recent addition. Entering 36 after one scan gives 36 for that entry. **Undo Last Scan** reverses the most recent active addition on this workstation.
- The 50 ms duplicate window applies to identical consecutive inputs on one device. Use 0 to disable it. A warning about excess stock still means the item was counted.
- A shared code always requires a product selection. For an unknown code, search and choose **Link & add 1** or cancel. Learned links apply only to this inventory. Free searches add stock without teaching a new barcode. QR matching uses the raw code or recognized product identifiers. It never follows a scanned link.
- Choose the location where you are counting, then select **Start scanning**. Use the top dropdown when moving between locations. Count physical merchandise held for customers that still belongs to the store once. Reserved quantities are informational. Avoid subtracting them again.
- The latest scan is blue below the expected total, green at the expected total, and amber above it. The total includes scans from other workstations as they sync. **My activity** shows how many units each undo removed.
- **Management → Employees** shows initials. When someone uses multiple devices, their rows show **Device 1**, **Device 2**, and so on in join order. Totals cover all of that employee’s devices.
- Each successful addition is written to this browser's IndexedDB before acknowledgement. The client retries pending scans with the same unique IDs. While offline, other employees' totals may be stale. Keep browser data intact. If an overnight restart closes the tab, reconnect and sign in with the original login in the same browser profile and mode. Opening a new session needs connectivity. Wait for **0 pending** before leaving the device.
- **Finish device** checks out this workstation. You can rejoin during Counting. Each participating device must finish before reconciliation. If a workstation is permanently unavailable, management can review its last activity in **Employees**, recount the affected area, record the results, acknowledge the risk of unsent scans and retire it. Retired devices cannot send late changes.

## Reconciliation and completion

Filter discrepancies by category, product, location, employee or status. A product may have contributions from more than one person. Open its name for history and **Correct count** to set an absolute location total. Other locations remain unchanged. Changes invalidate an earlier approval.

Approve the selected products or all eligible products across filtered pages. **Confirm zero stock** is separate for positive expected quantities with no stock found. Review negative balances, even if the physical count is zero. Zero expected and zero counted match automatically. No quantity or dollar threshold bypasses review.

Final Review is available after all devices finish and every discrepancy is resolved. Reopen a previous stage to make corrections before completion. **Lock and complete** makes the inventory read-only. Download complete results under **Management → Exports**.

| File | Use |
| --- | --- |
| Grindless CSV | All included ProductIDs once, original category and name, and final absolute Stock including unchanged quantities and zeroes. Import directly without saving through Excel. |
| Excel workbook | Filterable details, locations, employee activity, financial effects and barcode corrections. Use a desktop with sufficient memory for large inventories. |
| PDF summary | Counts, financial totals and outstanding reviews. |

The app never uploads to Grindless. An official CSV is valid only for the frozen snapshot used to create it. Avoid importing a stale file after the store reopens. Save the reports before resetting. A reset requires reviewing the affected records, typing `RESET INVENTORY`, reentering the same manager login and holding the final button for five seconds. It starts a new session identity and prevents old devices from replaying pending scans into the next session. It preserves the other inventory session, sound preferences and existing Soft and Hard data.

## Configuration and storage

Set `RESTOCKULATOR_INVENTORY_PIN` on the server. For development, put it in a private `.env.local` and restart Vite. Never use a client-exposed variable for this setting. Staff use two or three initials followed by the shared digits. DK, JM, CS and RG append their own initials again to enter management. Tokens last 24 hours. The shared pattern is intended for trusted staff and anyone able to reproduce a manager login can use its permissions.

Vite development and preview use `inventory.sqlite` in the existing local Restockulator data directory. Set `RESTOCKULATOR_DATA_DIR` to select an isolated private directory. Hosted deployments use the existing writable Redis REST configuration and distinct inventory keys. Set the inventory PIN in the target environment before deploying. The route rewrite serves `/inventory` directly. The production build caches only the inventory application assets for offline reloads, with no API responses in that cache.

CSV parsing and draft decisions happen locally. After review, the structured catalog, quantities, learned codes and activity log are shared with the server. Staff receive catalog prices with costs masked. Use trusted browser profiles, since the working data is cached locally for offline use.

Some exported products unexpectedly share names. The upstream reason is uncertain. Soft combines matching balances and displays the full duplicate list beneath its processing warning. Hard keeps individual inventory rows. Inventory preserves distinct ProductIDs and requires a decision for ambiguous matches. The existing restock reports still exclude Hidey Hole.

Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` and `npm run test:inventory-browser` from the project root. Run `npm run test:inventory-browser -- --preview` after building to exercise offline page reloads on the production bundle. Both browser tests use disposable local SQLite storage, a temporary credential and synthetic data. They need Chrome or Chromium. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if needed.
