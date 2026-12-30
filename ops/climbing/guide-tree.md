# Reorganising the published climbing hierarchy

Use **placeTree** when the guide or the landscape calls for a different climbing region, area, sector or assignment. Review both inherited work and new work. Check where a visitor can actually find each place, including places invisible at ordinary map zooms. A point inherited from children does not establish a sensible boundary or the right region. Do not bend an existing region to fit unrelated arrivals. Review neighbouring places, guides and access together. The resident chooses identities, geography, names, splits and merges. No proximity threshold or list of example places decides membership.

## Make and verify a decision

1. Read the current public graph and /library/guide-revision.mjs. Use /library/guide-hierarchy.md for review status, restoration and individual guide listing repairs. Use one authenticated original, the current importer SHA256 and fresh request and scope UUIDs.
2. Send one ordinary rockingest.guide-revision.v1 AMEND packet in `{"packets":[packet]}` to **rock preview**. Use `plan={job,comparison,subject:"placeTree",sectorId,context:{revision,seal:null},actions}`. Anchor at an existing sector inside the source branch. The context revision is the current sector revision. Use SHA256 for job and comparison.
3. For each direct decision set `action={recordId,revision,decision,finding}` and `edit={field:"placeTree",assessment,value,finding}` in matching order. Use a fresh UUID, revision 0 and enrich for a creation. Otherwise use the current revision and correct. Bind the source evidence, reasoning and proposed membership into the assessment SHA256. Use canonical JSON with sorted keys for `finding=SHA256([assessment,value])` and `review=SHA256(plan)`. Use 1 to 128 direct decisions. The software lists and binds all dependent changes separately.
4. Read **projection.tree.effects**. Check membership, access, physical ownership, all copied ancestry and every retirement. Change decisions and preview again if needed. Set context.seal to **projection.tree.seal**, recompute review and preview the sealed packet. Publish that identical sealed packet with **rock publish**. An unsealed preview cannot publish. If anything changes, refresh the graph and use a new request and scope. On interruption check the delivery receipt and all recorded revisions before retrying.
5. Check the public tree and map, siblings, emptied parents, source material, notices, parking and actual routes on foot. Use /library/guide-cartography.md to review points and borders of the old and new branches and the walking network. A new container starts with unknown geometry. Never treat a successful hierarchy transaction as completing its location or boundary review. Work across the catalogue and keep progressing on independent places while evidence is unresolved.

## Decision values

A `to` reference is `{id,revision}` using the destination's revision before the packet, including zero for a new identity. Action order is immaterial.

* Create with `{mode:"create",kind,name,description,stage,to}`. Use REGION with null parent, AREA under REGION, or SECTOR under AREA. Use SCOUTED, DEVELOPMENT_STARTED or DEVELOPMENT_ADVANCED according to evidence. Connect creations to a move or merge in the same packet.
* Split or move with `{mode:"move",kind,to}`. Move the anchor's AREA into a REGION, the anchor SECTOR into an AREA, or selected BOULDER, CLIFF or directly sector-owned climbs without rocks to another SECTOR. Create any necessary destination levels in the same packet. Move complete rocks for attached climbs. A route's pitches follow its ownership. PARKING, PATH_SEGMENT and APPROACH can be assigned explicitly to a new AREA or REGION. Inspect shared links and choose their intended parent explicitly where necessary.
* Rename the anchor or either ancestor with `{mode:"rename",kind,name}`.
* Consolidate a REGION, AREA or SECTOR with `{mode:"merge",kind,to,retirement}`. Choose a surviving place of the same kind. Review and retain relevant source text, access restrictions, photographs and other material on the surviving branch before retiring the old container. Bind your disposition of that content in the retirement SHA256. The old identity and its material remain in archived history. This does not copy content or create an alias. Live children are reassigned and sector references follow a sector merger.
* Any move or merge **into a different sector** requires the second Platform grant. Add `context.destination={sectorId,revision,area:{id,revision},region:{id,revision},request,scope}`. Use two more fresh UUIDs. For a newly created destination sector use revision zero and null for both area and region here. Its creation actions specify its actual parents.

Never write dependent climbs by hand to duplicate a tree decision. The owner recalculates those links under its write lock and verifies the seal, aliases, full graph, exact changes and readback. A changed or protected dependency must be resolved at its source. Preserve human corrections and holds. Report unsupported evidence or software gaps with a reproducible preview and carry on with unrelated work.

## Locate and organise in one publication

In placeTree, create, move and rename decisions may include `geometry={basis,precision,horizontalUncertaintyMetres,point,footprint}` as part of value. Supply the same GeoJSON and evidence conventions as cartography. A region, area or sector can carry a point, polygon, multipolygon, both, or an explicit unknown. Missing geometry on an existing place preserves what was stored. A new place with no geometry remains unreviewed. A deliberate unknown uses null point, footprint and uncertainty, basis unknown and precision UNKNOWN. It suppresses automatic placement. Review inherited geography first. Never turn provisional browsing evidence into navigational guidance.

For a separate location within the same branch use `value={mode:"locate",kind,geometry}` on the anchor, either ancestor or a physical rock in the anchor sector. A rock needs its own point. Include geometry on a move to change both at once. For parking, paths and approaches, use `mode:"walk"` plus the complete walkingNetwork value from guide-cartography.md inside the placeTree edit. Keep the original anchor revision. Retain the source-bound walking comparison and complete connected references. Walks follow the anchor's amended parent in this transaction. Use separate packets for a different walking sector.

Review projection.tree.effects including changed geometry, membership, access and cascaded records. Check the final sealed preview. The content digest compares complete states except record revisions so a proven administrative revision can be safely resealed. The exact seal still includes all revisions. After publication independently inspect the stored record, map, walking access and displaced neighbours.

## Branch moves and access review

Use a single packet and one genuine source sector for the branch. For example, the following are two matching edit **values** in a sector split. The first action uses a fresh area UUID and revision 0. The second uses the current sector UUID and its exact revision. Replace all placeholders with reviewed data. Access and geometry are optional.

```json
[
  {"mode":"create","kind":"AREA","name":"<name>","description":"<description>","stage":"SCOUTED",
   "to":{"id":"<destination region UUID>","revision":4},
   "access":{"accessRules":[{"kind":"PERMISSION","id":"<rule ID>","text":"<reviewed statement>",
     "sourceId":"<packet sourceId>","sourceDate":"<source date>",
     "evidenceIds":["<creation assessment SHA256>","<packet original SHA256>"]}],
     "navigation":{"status":"withheld","text":"<reviewed reason>"}}},
  {"mode":"move","kind":"SECTOR","to":{"id":"<fresh area UUID>","revision":0}}
]
```

Use the placeAccess rule and navigation formats in /library/guide-access.md. Only a new AREA receiving the anchor sector accepts this optional access object. Omit it to create the area without rules. The owner preserves rules on the old area and on the moving sector. Review the change in inherited rules explicitly. For a move between existing areas, use just the second edit with the receiving area's current revision. For an AREA move, use the same move shape with kind AREA and a REGION destination. A new REGION uses create with to set to null. Use a separate rename decision for an existing ancestor. Each record appears once per packet.

Inspect projection.tree.accessScopes for each changed sector path. Before and after lists run from sector to region with each owner's id, revision and local accessRules. Check inherited restrictions and local overrides. The seal covers unchanged descendants, affected walking links and old and new parent scopes. The dependencies count excludes writes. Only effects should produce revision events. Refresh the importer and preview again if a seal or dependency changes. After publication compare rock receipt with effects, reread the same IDs and inspect the new and old browse paths, map, counts, access and scoped search results. Refresh downloaded areas to inspect the new branch offline.
