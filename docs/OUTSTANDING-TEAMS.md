# Outstanding Items in Teams

The Restockulator saves each approved message with its inventory update. A Power Automate worker collects the messages, posts them to **The Hub / Restock** and sends each returned Teams ID back to the app. An original report, a reply and a standalone follow-up each have a separate receipt.

With the worker configured, the existing report webhook stays idle. Without the worker settings, original reports still use the existing webhook. Follow-ups recorded in that mode are visibly marked failed. Enabling the worker does not send historical reports or replay old updates.

## Prepare a separate worker

Keep the existing webhook and Pullsmith workflows intact. Use an isolated test app, desk and Teams destination for the first verification. This procedure creates a new scheduled flow. It requires the ability to use HTTP actions and the Teams connector in that environment.

| Server variable | Use |
| --- | --- |
| `RESTOCKULATOR_TEAMS_TEAM_ID` | Team ID for this desk. Use the configured ID from the outgoing card action. |
| `RESTOCKULATOR_TEAMS_CHANNEL_ID` | Channel ID from that same action. |
| `RESTOCKULATOR_TEAMS_SECRET` | Random worker credential with at least 32 characters. Set it in the worker's **Configure** action and on the server. |
| `RESTOCKULATOR_TEAMS_RECOVERY_SECRET` | A different random credential with at least 32 characters, shared only between the server and an authorized operator. Keep it out of the flow. |

The first three variables together select worker mode. Activate them together on the target server when the worker is ready. Keep the existing `RESTOCKULATOR_TEAMS_WEBHOOK_URL` available for legacy operation. A partially configured worker leaves that legacy path active.

### Generate a disabled template

Run from the repository root with dependencies installed. Replace the example origin with the HTTPS origin of the intended app. The script binds all API calls to that origin. It refuses to overwrite existing files.

For a definition preview with a placeholder Teams connection, run

```powershell
node scripts/build-outstanding-teams-worker.mjs https://restock.example.org "$env:TEMP\restock-worker.json"
```

For a native import ZIP, export a clean single-flow package using the intended Teams connection. Its only connection should be Teams. The builder keeps that package's connector bindings, replaces the trigger and actions, and assigns new flow and asset IDs. Keep both packages private because they include tenant metadata.

```powershell
node scripts/build-outstanding-teams-worker.mjs https://restock.example.org "$env:TEMP\restock-worker.zip" "$env:TEMP\teams-example.zip"
```

1. Import the ZIP in Power Automate as a **new** flow. Select a Teams connection that can post to the intended channel. Check the imported API origin before adding a credential.
2. Leave **Configure → enabled** false. Enter the matching `teamId`, `channelId` and worker `secret`. Keep Secure Inputs enabled on this action. People who can edit a configured flow can see the credential. Do not commit or share configured exports.
3. Confirm the report action posts an Adaptive Card, the reply action uses **Begin → parentMessageId**, and the standalone action posts a new channel message. All three use the destination from **Begin**. Leave the retry settings in the generated template intact.
4. Save and check the designer. Set the matching server variables and redeploy the intended environment. Change **Configure → enabled** to the Boolean `true` and turn on the worker. No original webhook run needs to be resubmitted.
5. Check the first scheduled run for a successful **Reserve**. An empty queue returns an empty jobs array. If an eligible message remains Pending, check the latest run, the enabled flag, the server origin and the destination IDs.

### What the worker does

The worker runs every five minutes, one run at a time. Calls are JSON POSTs to `/api/checklists?teams=ACTION` with the `x-restock-teams-secret` header and configured Team and Channel IDs in the body.

| Action | Delivery contract |
| --- | --- |
| `reserve` | Select up to ten eligible messages. A reply waits for its exact report ID. A token binds the approved content, product events and destination. It gives no permission to post. An unused token expires. The worker can reserve again after 5 and 10 minutes. After the third reservation expires at 20 minutes, the failure stays visible. |
| `begin` | Atomically consume a valid token once. Verify the job ID, kind, token, Team, Channel and parent in the response. Post only when the returned permit says to send. A corrected or cancelled payload cannot use its old token. From this point an unconfirmed result stays held for review. |
| Teams action | Send the returned card or escaped message exactly once per permit. Connector retries are disabled. A reply must use the registered parent. An independently approved standalone message uses no parent. |
| `complete` | Save the actual returned message ID and optional Teams link. The callback can be repeated safely with the same IDs. It has two bounded retries at five-second intervals. A conflicting ID is rejected. |

**Posted** requires a saved Teams ID. A delayed receipt can resolve a hold even after the report queue has been cleared. The worker never automatically retries an uncertain send. Oversize and invalid content fail visibly. A failed destination does not invalidate the inventory change or authorize any repeat of an already successful message.

### Verify in an authorized test destination

- Finish one synthetic miss. Check the original report and the saved link. Clearing or reprinting the packet must produce no second card.
- Submit a partial find against that product. Compare the preview, registered parent, actual thread and stored reply ID. Confirm a second worker pass creates no additional reply.
- Submit a batch covering two reports. Check each thread independently. Keep a private note private, then explicitly share a different note.
- Exercise the lost-callback and competing-worker paths locally with `npm test -- server/outstanding-teams.test.mjs server/outstanding-teams-api.test.mjs`. The synthetic tests use local SQLite and simulated workflow outputs. Validate the tenant connection and channel separately.
- Before a production cutover, compare a read-only reconstruction with saved report history. Check the unresolved quantities and the date, source and full contents of each historical post that will receive a link.

To pause delivery, turn off the scheduled worker and leave worker mode configured. New jobs then stay Pending. Check any in-flight work before changing destinations or credentials. Reverting to the legacy webhook affects future report creation. It does not drain pending deliveries or recover missing receipts.

## Historical links before the first release

While the older app still accepts checklist edits, leave the Outstanding Items ledger uninitialized. The Redis importer reads an optional private `teamsLink:<runId>` field alongside each current packet and its original `teams:<runId>` receipt. These links can be saved before release without changing the checklist revision or freezing the set of packets.

On the first reconstruction, an accepted receipt must match the reviewed original card, time, checklist ID and Teams destination. The importer checks for duplicate message IDs across batches. A failed check leaves the report available for review. A verified match appears as **Posted** with the original thread link. Reconstruction sends no messages. Clearing a packet before the first import removes it from consideration.

Once the ledger has been saved, it is authoritative. Use the operator actions below for any remaining links. Do not resubmit the original report.

## Recover a receipt or an old report

The private CLI uses `RESTOCKULATOR_ORIGIN`, the Team and Channel variables above and `RESTOCKULATOR_TEAMS_RECOVERY_SECRET` from the operator's environment. Use the exact HTTPS origin and protect the tool output and evidence files. Never put credentials in an evidence file. Keep evidence outside the web root.

```powershell
node scripts/restock-teams-recovery.mjs list
node scripts/restock-teams-recovery.mjs list 100
node scripts/restock-teams-recovery.mjs inspect "delivery-id"
```

**List** returns up to 100 entries from the given offset. **Inspect** returns the saved destination, approved source, status and a version identifying the current record. Changes are scoped to one delivery. For a missing callback, first examine the original workflow run and the actual thread. The worker's **Receipt** action captures the job ID, kind, parent, Teams message ID and link. Never rerun a historical posting action to obtain its ID.

### Register an existing Teams post

Use the successful connector output. Verify its channel, originating workflow, exact report contents and time. A similar name or the latest message in the channel is insufficient. For a historical report, the source is the original Adaptive Card object sent to the Teams action. For a reply or standalone post, use the exact HTML supplied to the Teams action. Use the actual new message ID. The reply's parent ID belongs only in `parentMessageId`.

Example evidence for an original card, with the example source replaced by the entire original card before use

```json
{
  "kind": "report",
  "parentMessageId": "",
  "messageId": "123456789",
  "sourceAt": "2026-12-22T16:05:10.000Z",
  "source": {"type": "AdaptiveCard", "version": "1.2", "body": []},
  "reviewed": true,
  "evidence": "Successful original report action verified against the channel and saved product lines."
}
```

```powershell
node scripts/restock-teams-recovery.mjs register "delivery-id" "$env:TEMP\verified-post.json"
```

An optional `link` may contain the matching HTTPS Teams message link. The server compares the full source and the workflow timestamp against the saved send or finish time, allowing 15 minutes for workflow processing. Missing evidence, content mismatches and reused IDs prevent registration. When two candidates still look alike, leave them unlinked until their source can be verified. Registration itself posts nothing. It makes previously approved replies to that report eligible at the next worker pass.

### Handle a genuinely missing original

When the original cannot be verified or recovered, inspect the report and provide its current version with the review evidence. Keep uncertain in-flight sends on hold. An unconfirmed send is never automatically converted into a new channel post.

```json
{
  "version": "version-from-inspect",
  "reviewed": true,
  "evidence": "Checked the original workflow history and Restock thread. No recoverable original report."
}
```

```powershell
node scripts/restock-teams-recovery.mjs unrecoverable "report-id" "$env:TEMP\review.json"
```

Staff will see a standalone destination for future updates to that report. An existing unsent reply still needs a fresh review before its destination changes. Inspect the reply and copy its exact `standalonePreview` to `approvedStandalone` in a new evidence file. Include the reply's own version, `reviewed` and evidence. Only this explicit confirmation queues the standalone text with the original date.

```powershell
node scripts/restock-teams-recovery.mjs standalone "reply-delivery-id" "$env:TEMP\standalone.json"
```

### Deliberate retry

If a message may have posted, leave it held. Check the terminal workflow result and the original channel thread. If it did post, use **register**. Only after confirming that no send occurred, add `"confirmedNotSent": true` to a review file containing the delivery's current version and evidence. The server enforces a five-minute minimum hold after a permit. Elapsed time alone is never permission to retry.

```powershell
node scripts/restock-teams-recovery.mjs retry "delivery-id" "$env:TEMP\retry.json"
```

A reviewed retry queues that single delivery for the next worker pass. Legacy originals stay protected from reposting. If the app rejects a stale review, inspect the latest saved receipt before taking another action.
