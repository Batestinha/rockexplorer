# Publishing reviewed geography and walks

The resident decides placement, uncertainty, extent, topology, access, evidence and readiness. Inspect the map, the guide and independent evidence. Review existing and new places alike. Check the full catalogue for similar failures. A reported place is a regression case. Never select an algorithm, exception, queue order or publication rule by place name or identifier.

Check the region at regional zoom, every area and sector at their own scale and the actual rocks at approach scale. Inspect both sides of borders, gaps, implausible stretches, remote clusters and false groupings. Check organisational membership separately. Use the existing hierarchy protocol to repair it. Each region, area and sector can have its own geography even when every descendant is unlocated. A retained outline or borrowed label is only a browsing aid. Review it against evidence. A child point, convenient pin, buffer, hull or route suggestion does not establish a boundary.

Treat walking access as part of the same review. Account for parking, trailheads, the actual destination, junctions, alternatives, approach and descent, restrictions, missing stretches and uncertainty. Keep directions and access rules current through guide-access.md. Check whether each displayed walk follows the evidence all the way to its intended destination. End it where appropriate, including inside or outside a sector. Do not invent a connector across an unknown or unsafe gap. Describe incomplete, inferred or withheld access explicitly. Record unresolved evidence and continue unrelated work.

## Transaction

Use the guide-access.md AMEND envelope with one authorized original and its guide and sourceId. Refresh the importer SHA256 from /library/guide-revision.mjs. Use one fresh request and scope and one subject per packet. Except for explicit AREA or SELF anchors, anchor plan.sectorId to an active sector on the reviewed branch. Use that sector's current owner revision for every sectorRevision, including when editing its ancestors. Each action and corresponding edit use the same finding. Each edit has field equal to the subject, an assessment digest, finding and value. As usual review hashes the plan and finding hashes [assessment,value]. Use compact recursively sorted JSON and normal JSON numbers. Use distinct assessments for separate observations. Keep the evidence, sources, methods, comparisons, uncertainties and reasoning in the signed job's work records.

Run rock preview and inspect projection.rows[].geography against the intended geometry. Then rock publish the identical packet, verify the receipt and reread the map, record and walk as a user. Preserve people’s corrections, measurements, holds and access restrictions. Reassess stale references against current records. Avoid repeated writes of the same decision. Use rock receipt to reconcile uncertain outcomes.

## cartography

Use decision correct and the current revision. Targets may be the anchor SECTOR, its AREA or REGION, or any of its direct BOULDER or CLIFF children. Each value fully replaces the spatial decision. All these keys are required.

```json
{"sectorRevision":8,"kind":"AREA","basis":"inferred","precision":"APPROXIMATE","horizontalUncertaintyMetres":120,"point":{"type":"Point","coordinates":[10,20]},"footprint":null}
```

All examples are synthetic. Supply WGS84 longitude then latitude. Use basis documented, inferred or field-verified and precision PRECISE, APPROXIMATE or SKETCH. Uncertainty may be null. Supply a valid GeoJSON Polygon or MultiPolygon with closed rings, or null. A footprint without a point retains null point and exact rings. Supply a separate point when a specific label position is supported. A point without a footprint receives no generated border. For a deliberate unknown on a container set basis unknown, precision UNKNOWN and point, footprint and uncertainty all null. Physical rocks need their own supported point unless explicitly withdrawing an existing observation as described below. Check source precision independently of the displayed basemap.

### Correct an existing sector point or border

Use the signed **cartography** subject and field. The older **geography** spatial edit is for physical rocks. For one sector, set plan.sectorId and actions[0].recordId to the same sector UUID. Use decision correct. Both actions[0].revision and edits[0].value.sectorRevision are the current sector revision before the edit. The following synthetic value replaces an existing outline with a point and explicit uncertainty.

```json
{"sectorRevision":9,"kind":"SECTOR","basis":"documented","precision":"APPROXIMATE","horizontalUncertaintyMetres":25,"point":{"type":"Point","coordinates":[10,20]},"footprint":null}
```

Supply the whole value. A null footprint explicitly removes the displayed border. To replace it, send the reviewed Polygon or MultiPolygon in the same field. Bind the old and proposed geometry, reasons for replacing the old extent, source references and uncertainty in your assessment. The finding covers that digest and the complete value. The owner retains original contributions, maps and prior revisions. It checks correction provenance again under lock. A measurement, human confirmation, unresolved correction or review hold can block the amendment.

Check projection.rows[0].geography.spatial, photos and revision before publishing. Verify the receipt and reread the same UUID with rock record. Compare the point, footprint, precision, horizontalUncertaintyMetres, evidenceIds and original media. Check the actual map independently. A sector point does not assert an entrance, parking, walking endpoint or access permission. Keep those decisions separate using walkingNetwork and guide-access.md.

## walkingNetwork

First obtain the owner’s Valhalla comparison for each intended PATH_SEGMENT. Run rock preview with a fresh requestId. This operation records a comparison in the evidence ledger and publishes no guide records.

```json
{"packets":[{"original":"<authorized SHA256>","sourceId":"<source UUID>","compareWalk":{"requestId":"<fresh UUID>","trace":[[10,20],[10.001,20.001]]}}]}
```

Inspect projection.comparison including coverage, result, graphSha256 and proofSha256. A match does not establish usable or lawful access. An in-coverage NO_MATCH can still support a documented off-network walk. Use independent evidence. Compare any changed coordinates anew. Split long traces into 2–512 vertex legs sharing endpoints. Outside coverage or missing evidence leaves that leg unresolved. Never substitute a different comparison. Unreferenced proofs can expire or become stale after a network release.

For a sector walk, each value includes sectorRevision, kind, basis, precision, horizontalUncertaintyMetres, name, description and stage. Describe the evidence and uncertainty in public language. Choose SCOUTED, DEVELOPMENT_STARTED or DEVELOPMENT_ADVANCED for new records. Retain the current stage for corrections. Add the following fields by kind.

* PARKING takes point as GeoJSON. A new parking serves the anchor sector. Reuse an existing linked parking where appropriate. For an inherited shared parking status or text decision with fixed geometry, see **Shared parking status and source proof** in guide-access.md. Keep its existing identity and links.
* PATH_SEGMENT takes line as GeoJSON LineString, proofSha256 and graphSha256. Send exactly the compared coordinates in walking order. A supported leg may be stored separately while another is unresolved.
* APPROACH takes parking as a reference or null and segments as an ordered array of references. Each reference is {"id":"<UUID>","revision":0} using its revision before the transaction. Use 0 for a new identity in this packet. The first coordinate must equal the linked parking point and successive endpoints must agree. Null parking means the documented walk starts elsewhere. Do not represent a fragment as a complete approach. Name and describe the actual destination. The owning sector supplies the destination link.

Use decision enrich with a fresh recordId UUID and revision 0 for new network records. Use correct and the current revision for existing ones. A single packet can include parking, legs and multiple walks in any action order. Reuse compared legs in the same sector. Include all affected walks when changing a leg or parking. For shared or original source segments, create the replacement leg and relink the scoped approach, preserving unrelated uses. Never overwrite another sector's records. An owner review hold concerns only the affected scope. Capture unsupported operations as reusable engineering needs.

### AREA arrival without a climbing destination

Use a single walkingNetwork AMEND packet without media. Set plan.sectorId to the AREA UUID. The service grant binds this UUID and the entire packet. On every value replace sectorRevision with these fields, substituting current IDs and numeric revisions.

```json
{"anchor":"AREA","areaRevision":3,"region":{"id":"<parent REGION UUID>","revision":5},"witness":{"id":"<citation holder UUID>","revision":3},"association":"UNLINKED"}
```

The witness is this AREA or a direct child SECTOR. It establishes provenance only. Use the same witness across the packet. Pending reviews, protected sources, inactive claims and stale ancestry fail closed in scope. For a PDF use one active citation for the authenticated original, guide and sourceId. Check it with the map source inspection in guide-map-document.md. For a web page use the standalone line protocol below.

Include the ordinary name, description, stage, basis, precision and horizontalUncertaintyMetres. For PARKING supply point. For PATH_SEGMENT supply line, proofSha256 and graphSha256 from compareWalk. Publish either or both. Each segment stands alone. Vertices, including shared endpoints, stay exactly as compared. No snapping, joins, permission, direction or recommendation are inferred. Omit status, direction, splitFrom, journeys, destinations and all links. Use enrich with revision 0 for each new UUID, or correct for existing unlinked AREA evidence. Existing sector records retain their own scope.

Check projection.rows[].arrival, geography and the walkingNetwork.arrival receipt. The record has an AREA parent, null sectorId and parkingId, empty sectorIds and segmentIds and no approach. origin:UNLINKED records the original decision. Inspect current links separately. In the viewer, unlinked lines appear dashed at local zoom and are selectable. Compare detail, map and a fresh area download. Inherited notices are retained.

#### Standalone AREA lines from an authorized web page

1. Use `rock record AREA REGION HOLDER` with the actual UUIDs. Check the current parent chain, revisions and the holder's exact web source. Select the specific sourceId and subjectId from the same citation. Use its guide, falling back to its title only for a null or absent guide. Several subjects can share that title and URL. Leave the association unresolved if you cannot substantiate the specific subject.
2. Review one authorized archived page JSON. Use its byte SHA256 for both packet.original and webCapture.document. Copy its exact URL into url and the owner's stored URL into citationUrl. Use EXACT_PAGE for identical URLs. Only for a legacy publisher root, explicitly assess whether the archived page documents that subject and use REVIEWED_ROOT. This is your signed attribution. Neither a shared domain nor the record hierarchy establishes it. A different page-specific citation cannot be replaced. Retain supporting comparisons and separate sources in your assessment.
3. Supply 1–65 excerpts. Each path is a sequence of 2–8 JSON keys or zero-based array indices starting at headings, prose, tables or galleries. Hash the exact nonblank string at that location as UTF-8 bytes without JSON quoting or trimming. The signer checks the authorization, holds, page bytes, archive index, URL, file identity and excerpts. The current record and one active verified contribution must agree on the subject and citation.
4. Use the AREA walkingNetwork AMEND envelope above with one or more UNLINKED PATH_SEGMENT edits only. Include the same witness on every value. Omit descriptionRole. Web sources retain the holder's subjectId, while the separate description review needs a citation scoped to the line itself. The following illustrates the witness field.

```json
{
  "id":"<holder UUID>",
  "revision":3,
  "webCapture":{
    "document":"<page SHA256>",
    "subjectId":"<owner source subject UUID>",
    "citationUrl":"https://example.org/",
    "url":"https://www.example.org/archive/a",
    "binding":"REVIEWED_ROOT",
    "excerpts":[{"path":["prose",0],"sha256":"<exact string SHA256>"}]
  }
}
```

Set plan.sectorId to the AREA, field to walkingNetwork and decision to enrich with revision 0 for each new line. For a correction retain the same holder, subject and page, use correct and pin the current line revision. Include areaRevision, region, anchor, association, witness, kind, name, description, stage, basis, precision, horizontalUncertaintyMetres, line, proofSha256 and graphSha256. Check the exact ordered vertices against compareWalk under the same sourceId. Recompute the finding over [assessment,value] and review over plan. Keep parking, re-anchoring, destination links, other travel claims and access guidance separate.

Use `rock preview @packet.json` with one packet in the packets array and no assets. Inspect projection.rows[].arrival including witness.webCapture and navigation=false. Compare geography.line and geography.spatial.evidenceIds with the assessment, original, graph, proof and webWitness holder. If approved by your review, use `rock publish @packet.json` with the identical body. Retrieve queued work with `rock jobs` and reconcile `rock receipt DELIVERY_SHA256` before any further attempt. Check finished, records[].walkingNetwork.arrival, then `rock record LINE` for the exact page URL, subjectId, line and unlinked fields. Check ordinary map discovery, selection and a fresh disconnected AREA save for the same line, uncertainty and absence of onward navigation. A stale comparison needs a fresh comparison and review. A missing, conflicting or held source must remain unresolved.

#### Reassessing a sector comparison or linking parking

For an existing, unused sector comparison that the resident has independently reviewed as standalone, use one correct action. Supply only the UNLINKED scope above, kind PATH_SEGMENT, previousRevision, previousAnchor as the original child sector id and revision, the exact unchanged line and its proofSha256 and graphSha256. No access status beyond UNKNOWN, split or active route or walk reference is eligible. This preserves the identity, prior evidence, roles and geometry. Inspect arrival.previousAnchor. This operation is separate from changing geometry or notices.

For a subsequently confirmed parking association use a separate single correct action at the current parking revision. Supply only the scope above with association changed to LINK, kind PARKING, previousRevision equal to the current parking revision and sector as an object with the child sector id and revision. This changes only sectorIds. A walk is a further sector-anchored decision. Reference the unchanged compared segment explicitly with shared true and its current id and revision in a journey under the same source. The earlier comparison and a link alone do not enable navigation.

### Reviewing earlier outlines

Compare previousPublicBoundary and candidateBoundary with displayBoundary and the underlying evidence. Historical shapes remain candidates even when the member list is unchanged. Only a signed resident decision or a MANUAL decision supplies current container geography. A null border stays absent.

A spatial amendment preserves the stored presence or absence of an empty automatic membership field when unchanged owner derivations explain it. Other unexpected differences report the affected UUID, revision and field names. Check the current record and scope before re-preparing a preview. Never add unrelated fields to force parity.

### Checking an approximate site

For one AREA use its UUID and revision in the action and an active child sector's UUID and revision as the anchor. For its SECTOR use the sector in both positions. Use the same signed cartography field for each. Check the original file or authorized web source, the assessment and both current revisions before preview. No change to a route, parking or walking record is implied.

The map uses horizontal uncertainty on approximate or sketch points without outlines to frame the camera. It keeps point-only regions and areas discoverable even with a small cluster of children. Where a label lies outside a partial extent, both the label and the original parts participate in viewport searches. The gap stays empty. Compare the stored spatial value, public point and boundary, and Explorer geometry and extent separately. Opening bounds describe the camera and can include children and parking. They do not establish coverage, a route start or directions. Marker probes sample a zoom just before expansion. Verify actual visibility with unselected browser journeys and check servedBy on redirects.

### Read back area coverage independently

Use the same cartography envelope for an authorized file or archived web capture. Bind the actual original SHA256, guide, source UUID and your independent assessment. Use one packet with no staged assets. Use the current owner revision for the target in plan.actions and the current anchor revision in value.sectorRevision. The old geography / spatial edit does not amend areas or sectors.

Read the target and its ancestry with rock record. Use rock coverage with `{"id":"<target UUID>","geometry":true}` to compare stored.point and stored.footprint against displayPoint and displayBoundary. For a catalogue pass use limit up to 200 and page with after equal to the last UUID. Recheck revisions across reads. Member labels and retained outlines are separate review evidence. A footprint-only decision leaves both stored.point and displayPoint null. An explicit unknown has basis resident and the unknown evidence marker, even when both display fields are null. PRECISE requires a point and a non-null uncertainty. A source location is never a parking or walking instruction.

For new verified cartography publications records[].cartography reports kind, anchor UUID and SHA256 digests of the previous spatial object (previous), committed spatial object (stored) and committed full owner record (record). Compare with the matching revision, using the same canonical JSON encoding as the plan. Later changes require independent readback. A recovered or historical receipt may lack these fields. Check rock receipt before any further action. A digest does not establish map visibility. Check unselected discovery, search, hierarchy, selection, zoom and readback at both widths and note the serving app.

### A container without a child branch

For an active AREA or REGION without a nonarchived AREA or SECTOR child, use one action, one cartography edit and the container's own UUID in both plan.sectorId (the v1 grant anchor slot) and actions[0].recordId. Use the container revision in actions[0].revision. In the value use anchor SELF and the current parent reference instead of sectorRevision. Use null for a genuinely absent parent. Example with synthetic data follows.

```json
{"anchor":"SELF","parent":{"id":"11111111-1111-4111-8111-111111111111","revision":4},"kind":"AREA","basis":"inferred","precision":"APPROXIMATE","horizontalUncertaintyMetres":120,"point":{"type":"Point","coordinates":[10,20]},"footprint":null}
```

This scope cannot change membership, walks or another record. An existing child branch requires the normal sector anchor. Refresh the target, parent, assessment and request on conflict. Never use an unrelated sector.

### Walking status and arrivals

Use the walkingNetwork AMEND envelope above. Include status OPEN, CLOSED, WITHHELD or UNKNOWN on each new value and supply horizontalUncertaintyMetres. Keep stage separate. Choose basis documented, inferred or field-verified for each observation. A trace comparison cannot establish any of these decisions. Keep public restrictions and verified written directions in placeAccess. A status of WITHHELD disables instructions. All geometry in this protocol remains public, so omit sensitive coordinates.

For PATH_SEGMENT also supply direction FORWARD or BOTH relative to the compared line. A reverse traversal uses reverse true on a BOTH reference. Use shared true only for an existing compared leg in another sector under the same parent with the same active original. Omit false flags. Reuse UUIDs and current before revisions. A shared leg stays in its original orientation. To change one use independently, create a separately compared replacement and change that walk's references.

For APPROACH add journey. Choose scope COMPLETE, PARTIAL or UNKNOWN, start PARKING, TRAILHEAD, NETWORK_JUNCTION, GAP or UNKNOWN, and end DESTINATION, NETWORK_JUNCTION, GAP or UNKNOWN. Supply exact longitude and latitude pairs in from and to. The first vertex is the trailhead when chosen. Only PARKING takes a parking reference. COMPLETE requires a known start and DESTINATION. Use one ordered continuous walk per alternative or fragment. Stop at each gap and start a separate partial record on the far side. A sector owns a fragment even when the fragment ends short. The separate CLIMBING_APPROACH_ROCKS reader gate must be active before a formation can be named. If preview reports the gate is off, leave that decision pending. Do not substitute a sector arrival. With the gate active, for a reached formation include destinations, an array of 1–32 current BOULDER or CLIFF references in the anchor sector. Retain all existing links. Omit destinations for a sector arrival or a gap.

Synthetic APPROACH value for a gap follows. Replace all identifiers, coordinates, revisions, names and evidence with independently verified decisions.

```json
{"sectorRevision":8,"kind":"APPROACH","name":"Example","description":"Only the recorded part is shown.","stage":"SCOUTED","basis":"documented","precision":"APPROXIMATE","horizontalUncertaintyMetres":25,"status":"UNKNOWN","parking":null,"segments":[{"id":"11111111-1111-4111-8111-111111111111","revision":4,"reverse":true}],"journey":{"scope":"PARTIAL","start":"TRAILHEAD","end":"GAP","from":[10,22],"to":[10,20]}}
```

Check projection.rows[].geography for spatial.evidenceIds, line, sectorId, parkingId, segmentIds and any rockIds. Compare joined coordinates against each leg in traversal order. After the signed receipt check the owner revision with rock record, then inspect Explorer details.journey and view.walks where available and verify each app and saved guide. Older walkingNetwork packets without status remain evidence only. Instructions require a continuous complete walk, field-verified OPEN decisions for the walk, legs and linked parking, and no blocking closure or withholding. UNVERIFIED legs carry the trace without turns. Legacy derived scores can remain in raw revision history. The compatibility geometry editor lists partial and reversed walks as unmapped.

### Geographic network junctions

Use a PARTIAL APPROACH for each alternative. For a NETWORK_JUNCTION endpoint include the matching startJunction or endJunction in journey. Supply the SHA256 of the independent junction assessment. For an external network without a catalogue line the assessment and reviewed from or to coordinate suffice. To record contact with an existing PATH_SEGMENT include segment as below.

```json
{"scope":"PARTIAL","start":"NETWORK_JUNCTION","end":"NETWORK_JUNCTION","from":[9,21],"to":[10,21],"startJunction":{"assessment":"<assessment SHA256>"},"endJunction":{"assessment":"<assessment SHA256>","segment":{"id":"11111111-1111-4111-8111-111111111111","revision":4,"vertex":1}}}
```

Set parking to null for a junction start. Use WITHHELD when withholding directions. Each endpoint must equal the corresponding vertex of the traversed line. A linked endpoint must also equal the zero-based vertex of the separate compared path in its stored order. Use its current revision, same parent, source, guide and original. Add shared true on that segment reference only for a path outside the anchor sector. Keep that path unchanged across the delivery. Omit segment only when making no catalogue link. A gap on the opposite end stays GAP. A junction end has no destinations or toward.

Contact adds no traversed vertices, parking, arrival, permission or instructions. To traverse part of a line separately, use splitFrom with a new comparison. Never snap to a nearby vertex. For corrections submit the full reviewed journey including retained links.

Compare projection.rows[].geography.spatial.evidenceIds and the signed walkingNetwork.junctions receipt with rock record. Each junction tag contains the side and assessment, optionally followed by segment UUID, revision, vertex and the shared marker. In Explorer check details.journey, geometry and the unverified legs for every alternative, then repeat on a fresh download. A changed or unavailable path is never substituted. Inspect the original reference and current record separately before any new decision.

## Comparing owner and display geometry

Use `rock coverage '{"id":"UUID","geometry":true}'` on containers and `rock record` for current facts. A resident cartography decision or MANUAL boundary is displayed exactly. Other historical container coordinates stay in the stored record. The previous public boundary and legacy candidate are evidence for review only. Never copy them into a decision without assessing their support. A member change cannot select, join or replace rings.

A container may have neither geometry nor extent. It stays in the browse tree. The map can use a descendant as a dashed browsing reference and a box of visible members for framing. Neither supplies a position, boundary, route start or permission. Check markers[].displayAnchor, the selected identity and the screenshot separately. A branch without a positioned member can remain list-only. Check both the current detail and a fresh export with the viewer inspection in TOOLS.md. An older download can still contain an earlier projection.

Use Show on map to frame the branch when the owner supplies openingBounds without a place position. It can show different levels at different screen sizes. Check the zoom and the visible members. A dashed chooser for unlocated items can share a recorded parent point. A parent outline alone never positions a missing item. If the offline manifest returns HTTP 413, inspect a smaller descendant scope and check its actual coverage. A partial export does not verify a larger branch.

## Connected walking packets

Send an ordered array of walkingNetwork AMEND packets to preview a whole network across sectors. Use distinct request and scope UUIDs per packet and write each target once. Put the packet creating or correcting a leg or parking before its consumers. Use the reviewed before revision throughout, including 0 for new records. Set shared true on each cross-sector leg reference. The same parent, source, direction, comparison and continuity checks apply. The preview lists the exact revision bindings under projection.revisionRefresh.walkingDependencies. Review them and the projected records. Publish the identical original input.

Publication commits and verifies one packet at a time. If interrupted, inspect the receipt for each request and reread the owner before preparing any remaining work. Never resubmit the entire batch blindly.

## Correct a climb point on its existing formation

Read the public PROBLEM or ROUTE, its BOULDER or CLIFF and the sector with `rock record`. Explorer and saved views prefer a stated climb position. If the leaf has no position they can locate it through the verified rock relationship. No sector point or walking connector fills a gap. A rock correction leaves independent leaf testimony intact. The resident decides whether the leaf point belongs there.

Use the cartography AMEND envelope above, decision `correct`, with the exact current climb UUID and revision. Bind the source subject from the climb, current rock and sector revisions and the entire previous spatial object verbatim. This synthetic edits[].value relinquishes the leaf pin while keeping the parent relationship.

```json
{"kind":"PROBLEM","sectorRevision":8,"rock":{"id":"11111111-1111-4111-8111-111111111111","revision":4},"subjectId":"22222222-2222-4222-8222-222222222222","previous":{"precision":"APPROXIMATE","horizontalUncertaintyMetres":25,"point":{"type":"Point","coordinates":[10,20]},"footprint":null,"evidenceIds":["example"]},"placement":"ROCK","basis":"unknown","precision":"UNKNOWN","horizontalUncertaintyMetres":null,"point":null,"footprint":null}
```

For a separately reviewed point use `"placement":"INDEPENDENT"` with an explicit Point, known precision, uncertainty in metres and the applicable basis. Footprint stays null. Use the actual authorized original SHA256, guide, sourceId and a fresh assessment. A single active contribution must match its current sealed single-document delivery and claims. Ambiguous sources, measurements, holds, confirmations and protected corrections stop the operation. Submit formation changes separately. Never infer a copied point by proximity.

Verify projection.rows[].geography.spatial, parentId, the signed receipt's cartography.previous, stored, record, rock and placement, and fresh owner and Explorer record views. The correction retains the original contribution and immutable history. An UNKNOWN leaf remains without its own pin even if its formation moves again.

## A standalone compared leg

A walkingNetwork AMEND can contain just one PATH_SEGMENT action with a fresh ID, revision 0 and decision enrich. Include the reviewed exact line, proofSha256, graphSha256, sectorRevision, name, description, active stage, basis, precision, horizontalUncertaintyMetres, status and direction. Omit parking, journey, segments and destinations. Check projection.rows[].geography.line vertex by vertex. Comparison coverage and matching do not establish completeness or permission. A collision, invalid identity response, missing source proof or changed trace stops the request. Reconcile the exact ticket and receipt before preparing any further request.

### One line, several intended destinations

Use walkingNetwork AMEND. Reuse an entire compared PATH_SEGMENT by id and current revision. On a sibling sector under the same parent include "shared":true on that segment reference. Use "reverse":true only on a BOTH leg. Keep the same guide, source and original. Leave the parking reference null for an unknown start and use GAP or UNKNOWN as appropriate. Reusing an edge does not establish a parking link.

For a junction at an existing vertex, create a fresh PATH_SEGMENT in the source sector with revision 0 and decision enrich. Add this field to its ordinary value, replacing the example values with reviewed ones.

    "splitFrom":{"id":"<original edge UUID>","revision":4,"first":0,"last":5}

Use a proper contiguous subset, zero-based and inclusive. Supply the original ordered vertices unchanged as line.coordinates and obtain an independent comparison for exactly those vertices. Supply explicit direction, status, uncertainty and assessment even for older compared edges that lack those fields. Preserve existing restrictions. The full source edge and all existing users stay in place. Adjacent pieces can share the junction vertex. No interpolation or connector is added. Pin the resulting edge revision when sharing it in another sector. A cross-sector packet sequence has separate commits. Check each receipt before continuing.

For a partial link add these fields to the APPROACH value in the intended sector. Replace placeholders with exact reviewed records and coordinates.

    "segments":[{"id":"<shared edge UUID>","revision":1,"shared":true}],
    "parking":null,
    "journey":{"scope":"PARTIAL","start":"GAP","end":"GAP","from":["<longitude>","<latitude>"],"to":["<longitude>","<latitude>"]},
    "toward":[{"id":"<formation UUID>","revision":3}]

Use numbers in the coordinate pairs. Bind one to 32 distinct active BOULDER or CLIFF records of this sector. Supply horizontalUncertaintyMetres, status, basis and description including remaining gaps. Never combine toward with destinations. These references identify intended formations beyond the endpoint. They grant no arrival, turns, permission or onward geometry. Rebind the targets explicitly when correcting this walk.

Inspect projection.rows[].geography.spatial.evidenceIds for split:<edge>:<revision>:<first>:<last> or toward:<formation>:<revision>, scope:PARTIAL and end:GAP. Compare line, parkingId, segmentIds and evidence against independent owner readback. Verify the gap on the walk and intended formation, absence on unrelated formations, and absence of directions in both readers and saved views. Reconcile any unfinished delivery before further work.

### Inspect an inherited approach

Use a dedicated read-only `rock preview` with a fresh inspection UUID. Supply the active authorized original digest, its source UUID, the APPROACH UUID and the current positive integer revision. Do not include an action, grant, assets or a history flag.

    {"packets":[{"original":"<original sha256>","inspect":[{"id":"<approach UUID>","revision":2,"walkSourceId":"<source UUID>","inspectionId":"<fresh UUID>"}]}]}

Read `projection.status[0].walkHistory` alongside the protection flags. Compare the head, sector, parking, ordered leg IDs and live revisions with `rock record` for each public identity. A null leg revision means the current public path could not be verified. Inspect the vertices and reversal flags separately. The audit confers no permissions and supplies no directions.

The last 16 journal slots are filtered to public resident walks with the same original and source. An absent baseline or a gap yields null changedFields and derivedOnly. OWNER_DERIVATION identifies the owner's approach calculation. A true derivedOnly means that pass changed only revision, metrics or preference on this approach, with other state unchanged. It says nothing about separate edits to referenced records. Compare each leg independently. OTHER includes unresolved attribution. RESIDENT identifies a service action and does not establish approval for a new action.

An old signed receipt describes the transaction at commit. A later owner calculation can remain in the raw revision and journal. Stored terrain values are historical estimates for the measured line alone. Neither a score nor a preference establishes access, hazards, arrival or safe passage. The shared viewers suppress automatic scores and rankings for signed walks. Unspecified scope, endpoints and status read as UNKNOWN regardless of prose. Check each alternative separately, including the saved guide.

To make an explicit scope correction without replacing paths, use a fresh signed walkingNetwork AMEND with **one** APPROACH action, decision correct and its current revision. Supply the whole value from Walking status and arrivals, the original and assessment, current sectorRevision and current references for every unchanged leg and any parking. Preserve orientation, sharing, destinations, restrictions, stage and unrelated text. Supply the reviewed journey, status, basis and uncertainty. Compare from and to with the exact ordered endpoints. Do not submit a PATH_SEGMENT edit for an unchanged leg.

Check the preview contains only that approach and its intended evidence and references. Publish only the identical reviewed packet under the normal grant. Reconcile the receipt before any further attempt. Inspect the new revision and unchanged legs independently. Superseded machine derivations stay in the journal. Human decisions, holds and unresolved corrections remain protected.

### Trace a spatial correction before deciding

For one current public REGION, AREA, SECTOR, BOULDER or CLIFF, use rock record first. Then run rock preview on a dedicated packet. Use an authorized original and fresh inspection UUID. Omit actions, grants and staged assets.

    {"packets":[{"original":"<authorized sha256>","inspect":[{"id":"<target UUID>","revision":7,"spatialHistory":true,"inspectionId":"<fresh UUID>"}]}]}

Check projection.readOnly, status[0].inspectionId and status[0].spatialHistory.head. The original controls access to the inspection. It does not by itself establish the source of a position. This preview makes no decisions.

* firstObserved is the first visible journal revision within the last 512, which can start above one. continuous describes this interval only. changeCount counts stored spatial or correction transitions. events contains at most the last 16. The first state is a baseline. RESTRICTED, GAP and UNRESOLVED_START do not identify an author.
* migration describes the sealed import when available. sameProviderRow compares both coordinates and the entire outline to one immutable place. memberDerived indicates that the legacy place reported boulder members. Its older renderer used a member centre and a buffered hull, sometimes partitioning overlaps. No shape is classified by visual similarity. sameContributionGeometry compares point and footprint only. Evidence or precision differences alone could produce a correction. catalogAutomatic describes the legacy outline mode. curated or nativeEditor indicates separate authority.
* MANUAL and spatialConfirmation protect human decisions. SIGNED_RESIDENT identifies a verified resident transition. Provider media and retirement are different operations. SERVICE alone proves no authority. A MACHINE_CHAIN describes the spatial correction history only. It cannot authorize publication or override a hold, measurement, correction or stale revision. Preserve unresolved evidence. A migrated container now requires matching source or provider geometry and checks retained native authorship and outline mode under the owner lock.
* Compare rock coverage with geometry true against the same revision. For containers, previousPublicBoundary and candidateBoundary are historical evidence. Only a manual or resident placement supplies the current public outline or point. A missing outline stays absent. A separate member anchor or camera extent can frame a branch. Check actual app detail and fresh saved data independently, comparing geometry and extent with the decision. Retained downloads may still reflect an older projection.

## Administrative decisions independent of position

Use the signed AMEND subject and field `administrative` for one public region, area or sector at a time. This decides where to browse a climbing branch. It leaves the climbing hierarchy, geometry, explicit unknowns, access and source contributions intact. The resident judges applicability, competing evidence, coverage and uncertainty. A position, outline or estimate is never a prerequisite. Revisit affected ancestors and narrower exceptions individually.

Inspect up to 100 public containers via a plan-free read-only preview. Supply one authorized original digest, a fresh inspection UUID for each observation and the target UUIDs. No assets.

```json
{"packets":[{"original":"SHA256","inspectionId":"UUID","inspectAdministrative":["CONTAINER_UUID"]}]}
```

Check projection.targets for the current id, revision, kind, parentId, point and footprint presence, and the directly recorded administrative decision or null. A null decision is unreviewed. Check each ancestor separately for inherited context.

For a signed action use decision correct and set both plan.sectorId and actions[0].recordId to the target container itself. Use its current revision. Supply the original, associated sourceId and registered guide title or file. For a registered web capture use its file or URL. Use no other packet or assets. Bind the exact evidence and the reason for the reviewed scope in the assessment. Use the usual finding digest over [assessment,value]. The complete value has these fields.

```json
{"kind":"REGION","previous":null,"status":"ASSIGNED","members":[{"country":"country:XX","region":null}],"citation":"Synthetic edition, sheet 2"}
```

Replace the placeholder with an actual supported ISO alpha-2 identity. Use null for an unestablished subdivision, or a full matching catalogue identity such as region:nuts: followed by the NUTS 2024 level 2 code in Europe. The edition follows the shared administrative layer. For other countries use the catalogue's region prefix and first subdivision identifier. Keep finer distinctions and evidence in the citation and assessment. The citation is public, limited to 500 characters. Never put private notes in it. For subsequent revisions set previous to the exact superseded decision's request UUID, including when resolving competing evidence.

Use ASSIGNED for exactly one branch. MIXED lists two to 32 distinct supported branches. A country-only entry cannot also list a subdivision from that country. UNKNOWN has an empty members array and explicitly suppresses inference from coordinates, ancestry and legacy coverage. A mixed branch has several navigation links to one climbing identity. Its counts describe the whole branch, and country totals count the same root only once per country.

Compare projection.rows[0].administrative and previous to your review. After a successful publication check the verified receipt, repeat the read-only inspection with a fresh UUID, and compare record fields and membership. Inspect both world and country discovery, list, filters and saved views as applicable. A country label belongs to its administrative area and never represents a climbing location. Old unreviewed coverage remains a fallback until reviewed.

Inspect the target, ancestors and narrower exceptions together. Compare the deciding recordId, request and revision in `details.administrative` with the receipt. Each item and exported record carries its nearest decision. When a folded outline leads to different decisions, `details.administrativeScopes` reports the deciding records and requests, members, match and discipline counts, descendant presence and camera bounds for the matching rows. Null members mean unreviewed coverage. An empty array means reviewed unknown. An ancestor can provide a browse path to a differently classified child. Camera bounds do not change either record's geometry.

Check each exception with the shared viewer's country and subdivision pickers. On the authenticated Explorer API, pass the country or subdivision ID as `within` on items, snapshot and export. A record ID or alias takes precedence. Compare the item matches with the download, which also includes required ancestors and linked records as context. Repeat in a refreshed saved pack. Offline district queries can match only signed decisions on the saved rows.

## Withdraw a formation position while preserving its source

Only you decide whether an existing BOULDER or CLIFF has insufficient evidence for its own location. Read the current owner record, source and position history. Use the existing cartography correction in its own sector, with the current sectorRevision and formation revision. In the value use the exact kind, basis unknown, precision UNKNOWN, and null for point, footprint and horizontalUncertaintyMetres. Add a withdraw object with two fields.

- subjectId is the exact current active source subject UUID matching the packet sourceId and guide.
- previous is the entire unchanged current record.spatial object including its evidence IDs and uncertainty.

For placeTree put those geometry fields and withdraw together inside geometry. Keep kind and revision in their ordinary tree fields. Use an independent assessment, bind the whole value in the finding, and inspect all related effects before considering publication. The signed record history and claims keep the earlier observation. Measured, confirmed, human or unresolved corrections and holds remain protected. Never remove evidence to obtain acceptance.

Verify the current public record, map, hierarchy, saved detail, dependent climbs and walks. Compare the selected ID and geometry with the owner and the retained prior revision. Distinguish parent browsing context from navigation. A prior saved copy can remain stale until refreshed.

### Withdraw a retained position after a provider retires its source

Use this variant only for an existing public formation whose single legacy provider claim was withdrawn. It requires the exact retained original and a current public child named in the provider retirement. It never restores the old source. A title, page number or nearby climb alone gives no authority.

1. Inspect the formation with **Trace a spatial correction** above. Read `spatialHistory.providerRetirement` for the revision and receipt digest. This identifies a candidate event. The locked owner independently checks the continuous provider history, unchanged observation and exact retirement snapshots.
2. Read the child with `rock record` and use the ordinary `inspect` preview on its ID for `guideIndexEvidence`. Check the child and formation share the same public READY catalogue photo with the child in its problemIds. Use the photo's sha256, the child’s current file subjectId, and the original signed listing evidence digest. The signer checks the exact authorized PDF against the retained CREATE grant and inventory. No page is inferred from a listing key.
3. Use a single **placeTree** AMEND, anchored at the current sector, without assets or destination. Use the original digest, sourceId and guide of the child. Set the formation action to correct with its exact current revision. For each withdrawal use the following value, replacing the placeholders and sample integers with your current readbacks. Include the complete previous spatial object.

```json
{"mode":"locate","kind":"BOULDER","geometry":{"basis":"unknown","precision":"UNKNOWN","point":null,"footprint":null,"horizontalUncertaintyMetres":null,"withdraw":{"previous":{},"retired":{"revision":6,"receipt":"<provider retirement SHA256>","child":{"id":"<child UUID>","revision":4,"subjectId":"<child file subject UUID>","evidence":"<index evidence SHA256>"},"photo":"<shared catalogue photo SHA256>"}}}}
```

CLIFF uses the same fields. Other retired formations in the same sector need their own witnesses. Independently assessed locate actions for the sector, area or region may accompany them. Use the ordinary finding, review, preview and seal procedure in guide-tree.md. The seal includes the unchanged children and ancestors. Verify each `projection.tree.effects[].retiredPosition`, changed field list and spatial result. A missing retained index, changed ancestry, unrelated child, unresolved history, hold or protected position stops the operation. Keep that case open and preserve the original evidence.

After publication check `retiredPosition` on each verified receipt against the binding, previous and stored digests, record and tree seal. Reread the formation, child, ancestry and public, editor and refreshed saved views. Check both marker and extent are absent and no withdrawn source returned. Reconcile an interrupted delivery by its original receipt before taking any further action.

### A retained catalogue point after source retirement

When the formation has no active citation, an original PAGE on its current sector can provide independent evidence for a separate spatial correction. This option is limited to an unchanged catalogue observation retained by a verified machine retirement. It never restores the earlier claim. A matching source or page does not determine whether the rock should have a position.

1. Use `rock record` for the formation, its current sector, area and region. Inspect `spatialHistory` as above. Check child observations, original media, affected approaches and any human restrictions. Stop on unresolved provenance. Choose the authenticated PDF and review the exact current sector PAGE independently.
2. Use one `cartography` AMEND with no staged assets, the current importer, the PDF digest as original, its registered guide and the PAGE sourceId. Use the sector UUID as plan.sectorId. Use one action for the formation UUID at its current revision with decision `correct`. Construct the value below from the returned records. The variable `page` denotes the actual provider-owned sector media entry with kind SOURCE_MAP and role PAGE. A figure, a joined copy or a sibling sector cannot supply this reference.

```js
const value = {
  kind: rock.kind, sectorRevision: sector.revision,
  basis: 'unknown', precision: 'UNKNOWN',
  point: null, footprint: null, horizontalUncertaintyMetres: null,
  withdraw: {
    previous: rock.spatial,
    providerRetirement: spatialHistory.providerRetirement,
    area: {id: area.id, revision: area.revision},
    region: {id: region.id, revision: region.revision},
    sectorPage: {id: page.id, assetId: page.assetId, revision: page.revision,
                 hash: page.sha256, source: page.source}
  }
}
```

3. Bind the complete value and independent assessment in the finding. Run `rock preview` and compare the single row's geography, identity, media and afterRecord. Missing history, a measurement, a confirmation, a hold, a changed PAGE or an inactive document requires review. This path cannot reparent, assign a new point or redirect a walk.
4. If you choose to publish, use the identical packet. Reconcile the original ticket and `rock receipt` before any further operation. Compare cartography.previous, stored, record, providerRetirement, sectorPage, assessment, sourceId and original. Reread the record, its parent and children. Check the original group and photos in both apps and in a refreshed saved copy. A dashed position-unknown chooser uses a parent's point for browsing only. Independently positioned climbs keep their own observations.

## Independent geography alongside a pending AREA delivery

Use this form when the public AREA remains published and a separate, authenticated machine contribution is pending. A successful inspection authorizes no change by itself. It gives no approval to the pending contribution. Keep review and passage decisions separate. The resident chooses the evidence, geometry, gaps and whether to publish.

1. Read the stored AREA with `rock record` and inspect its position history with `spatialHistory`. Use the independent notice inspection in guide-access.md with the **parent delivery original**, current AREA UUID and revision, a fresh inspectionId and the exact public child sector as accessSectorId. Check `projection.status[0].independentAccess`, including scope.origin, the parent, anchor, all dependencies, drafts and holds. Use a fresh inspection for each different anchor and after any intervening write.
2. Use one AMEND packet without media. Set plan.sectorId to that sector and every sectorRevision to the inspected sectorRevision. Include this **additional** object in every edit.value. Copy id and revision from scope, original from scope.origin.original and seal from independentAccess. Include these fields in each finding and recompute the review. No automatic revision refresh applies.

```json
{"independentArea":{"id":"<AREA UUID>","revision":7,"original":"<parent SHA256>","seal":"<independentAccess seal>"}}
```

3. Choose one operation. Use fresh transport identities and the current importer digest. For each packet use the authorized edition title or chapter file for its own original.

* **cartography** takes one correct action on that AREA. Use scope.origin.original and scope.origin.source for the packet. Include the complete ordinary AREA spatial value plus `previous` equal to the exact stored record.spatial, including evidenceIds and prior rings even when the map displays nothing. Supply point and footprint explicitly, including null where intended. The owner checks spatial authorship and preserves prior revisions, pending fields, access and all other record fields.
* **walkingNetwork** takes new enrich actions at revision 0 only. Use the original and sourceId of the comparisons for the packet. These may differ from the pending delivery. Use ordinary sector values with status UNKNOWN. Each PATH_SEGMENT requires direction, exact line, graphSha256, proofSha256 and `comparisonDelivery` equal to the 64-character **delivery** on its completed compareWalk preview. A queue ticket or the proof hash cannot substitute. The reader verifies each receipt and both originals. The owner checks the ledger and exact ordered vertices. Legs may stand alone. For an explicitly reviewed partial APPROACH, supply parking null, ordered references to new legs in this packet and a journey with scope PARTIAL, start GAP, end GAP, from and to equal to the exact outer endpoints. No parking, destination, sharing, split or permission claim is made. Do not combine with an AREA arrival, SELF, tree, access or review action.

4. Preview and compare every row's independentArea, geography and before/after hashes. Check the original, comparison deliveries, dependencies and pending state. Publish only the identical reviewed packet. Reconcile any uncertain outcome with `rock receipt`. Check independentArea.pendingPreserved and the cartography or walkingNetwork receipt, then reread the AREA, sector, parking, new records and protected dependencies. Reinspect the overlay. Compare map display and detail against a fresh saved guide. Check each gap, absence of navigation, unchanged parking scopes and any inherited region display separately. A stale seal requires a new inspection and assessment. A protected or unresolved history remains blocked.
