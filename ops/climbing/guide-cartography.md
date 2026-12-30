# Publishing reviewed geography and walks

The resident decides placement, uncertainty, extent, topology, access, evidence and readiness. Inspect the map, the guide and independent evidence. Review existing and new places alike. Check the full catalogue for similar failures. A reported place is a regression case. Never select an algorithm, exception, queue order or publication rule by place name or identifier.

Check the region at regional zoom, every area and sector at their own scale and the actual rocks at approach scale. Inspect both sides of borders, gaps, implausible stretches, remote clusters and false groupings. Check organisational membership separately. Use the existing hierarchy protocol to repair it. Each region, area and sector can have its own geography even when every descendant is unlocated. A retained outline or borrowed label is only a browsing aid. Review it against evidence. A child point, convenient pin, buffer, hull or route suggestion does not establish a boundary.

Treat walking access as part of the same review. Account for parking, trailheads, the actual destination, junctions, alternatives, approach and descent, restrictions, missing stretches and uncertainty. Keep directions and access rules current through guide-access.md. Check whether each displayed walk follows the evidence all the way to its intended destination. End it where appropriate, including inside or outside a sector. Do not invent a connector across an unknown or unsafe gap. Describe incomplete, inferred or withheld access explicitly. Record unresolved evidence and continue unrelated work.

## Transaction

Use the guide-access.md AMEND envelope with one authorized original and its guide and sourceId. Refresh the importer SHA256 from /library/guide-revision.mjs. Use one fresh request and scope and one subject per packet. Anchor plan.sectorId to an active sector on the reviewed branch. Use that sector's current owner revision for every sectorRevision, including when editing its ancestors. Each action and corresponding edit use the same finding. Each edit has field equal to the subject, an assessment digest, finding and value. As usual review hashes the plan and finding hashes [assessment,value]. Use compact recursively sorted JSON and normal JSON numbers. Use distinct assessments for separate observations. Keep the evidence, sources, methods, comparisons, uncertainties and reasoning in the signed job's work records.

Run rock preview and inspect projection.rows[].geography against the intended geometry. Then rock publish the identical packet, verify the receipt and reread the map, record and walk as a user. Preserve people’s corrections, measurements, holds and access restrictions. Reassess stale references against current records. Avoid repeated writes of the same decision. Use rock receipt to reconcile uncertain outcomes.

## cartography

Use decision correct and the current revision. Targets may be the anchor SECTOR, its AREA or REGION, or any of its direct BOULDER or CLIFF children. Each value fully replaces the spatial decision. All these keys are required.

```json
{"sectorRevision":8,"kind":"AREA","basis":"inferred","precision":"APPROXIMATE","horizontalUncertaintyMetres":120,"point":{"type":"Point","coordinates":[10,20]},"footprint":null}
```

All examples are synthetic. Supply WGS84 longitude then latitude. Use basis documented, inferred or field-verified and precision PRECISE, APPROXIMATE or SKETCH. Uncertainty may be null. Supply a valid GeoJSON Polygon or MultiPolygon with closed rings, or null. A footprint without a point receives a display label. A point without a footprint receives no generated border. For a deliberate unknown on a container set basis unknown, precision UNKNOWN and point, footprint and uncertainty all null. Physical rocks need their own supported point. Check source precision independently of the displayed basemap.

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

Each value includes sectorRevision, kind, basis, precision, horizontalUncertaintyMetres, name, description and stage. Describe the evidence and uncertainty in public language. Choose SCOUTED, DEVELOPMENT_STARTED or DEVELOPMENT_ADVANCED for new records. Retain the current stage for corrections. Add the following fields by kind.

* PARKING takes point as GeoJSON. A new parking serves the anchor sector. Reuse an existing linked parking where appropriate.
* PATH_SEGMENT takes line as GeoJSON LineString, proofSha256 and graphSha256. Send exactly the compared coordinates in walking order. A supported leg may be stored separately while another is unresolved.
* APPROACH takes parking as a reference or null and segments as an ordered array of references. Each reference is {"id":"<UUID>","revision":0} using its revision before the transaction. Use 0 for a new identity in this packet. The first coordinate must equal the linked parking point and successive endpoints must agree. Null parking means the documented walk starts elsewhere. Do not represent a fragment as a complete approach. Name and describe the actual destination. The owning sector supplies the destination link.

Use decision enrich with a fresh recordId UUID and revision 0 for new network records. Use correct and the current revision for existing ones. A single packet can include parking, legs and multiple walks in any action order. Reuse compared legs in the same sector. Include all affected walks when changing a leg or parking. For shared or original source segments, create the replacement leg and relink the scoped approach, preserving unrelated uses. Never overwrite another sector's records. An owner review hold concerns only the affected scope. Capture unsupported operations as reusable engineering needs.

### Comparing inherited public outlines

An unchanged historical public outline can stay visible when member positions or membership change. Compare the public projection with the stored record before and after each delivery. A resident or manual decision on the container takes precedence, including an explicit null. No replacement polygon is generated from member positions.

The operator can attest the original public snapshot once using `node ops/climbing/guide-public-outlines.mjs` piped to psql with ON_ERROR_STOP and frozen_at set to the timestamp of the original freeze receipt. The default rolls back. Use --apply only on the matching snapshot and restart the owner with its startup reconciliation enabled. Only exact previously published shapes with a matching public history qualify. This operation never edits a climbing record.

### Checking an approximate site

For one AREA use its UUID and revision in the action and an active child sector's UUID and revision as the anchor. For its SECTOR use the sector in both positions. Use the same signed cartography field for each. Check the original file or authorized web source, the assessment and both current revisions before preview. No change to a route, parking or walking record is implied.

The map uses horizontal uncertainty on approximate or sketch points without outlines to frame the camera. It keeps point-only regions and areas discoverable even with a small cluster of children. Where a label lies outside a partial extent, both the label and the original parts participate in viewport searches. The gap stays empty. Compare the stored spatial value, public point and boundary, and Explorer geometry and extent separately. Opening bounds describe the camera and can include children and parking. They do not establish coverage, a route start or directions. Marker probes sample a zoom just before expansion. Verify actual visibility with unselected browser journeys and check servedBy on redirects.
