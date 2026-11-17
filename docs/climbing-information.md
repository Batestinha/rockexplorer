# Qualified climbing information

The canonical characteristic registry is `rockexplorer.characteristics.v1`,
version 3. The historical `topomare.characteristics.registry.v1` document and
digest remain unchanged. Existing serialized records require no data rewrite.
The shared package, owner service and consumers must be upgraded before a
producer delivers the additions. Generated schemas and their manifest are the
producer's versioned validation boundary; source files alone are not a release.

## Characteristics

The definitions in `src/climbing/characteristic-details.ts` are authoritative
for values and enums. `src/climbing/characteristic-registry.ts` owns applicability.
Each new value has `{observations: [...]}` (1–32 entries), each with required
`text` containing the statement and its qualifications. Optional `sourceId`,
`evidenceIds`, `sourceDate` (printed date text) and `observedAt` (actual ISO
observation time) retain provenance. Never substitute ingestion time for an
unknown observation date. Multiple conflicting observations stay separate;
numeric bounds on a single estimate do not combine different sources.

| Key | Canonical owners | Optional structured values on each observation |
| --- | --- | --- |
| DRYING_TIME | AREA, SECTOR, BOULDER, CLIFF | minimumHours, maximumHours (0–8760), conditions |
| WET_SENSITIVE | AREA, SECTOR, BOULDER, CLIFF | sensitive (boolean) |
| WALL_ANGLE | AREA, SECTOR, BOULDER, CLIFF, PROBLEM, ROUTE, PITCH | types: SLAB, VERTICAL, OVERHANG, ROOF |
| HOLD_TYPES | Same as WALL_ANGLE | types: CRIMP, EDGE, SLOPER, POCKET, JUG, PINCH, CRACK, HUECO |
| MOVEMENT_STYLE | Same as WALL_ANGLE | types: COMPRESSION, DYNAMIC, POWERFUL, TECHNICAL, BALANCE, ENDURANCE, MANTLE, LAYBACK, JAMMING |
| MORPHO | PROBLEM, ROUTE, PITCH | text only; no inferred height requirement |
| ROCK_STABILITY | Same as WALL_ANGLE | types: SOLID, FRIABLE, LOOSE, FRAGILE |
| SEA_EXPOSURE | Same as WALL_ANGLE plus PARKING, APPROACH, PATH_SEGMENT | types: WAVES, SWELL, SEA_SPRAY, CALM_SEA_REQUIRED |
| SUN_EXPOSURE | AREA, SECTOR, BOULDER, CLIFF | types: MORNING_SUN, AFTERNOON_SUN, ALL_DAY_SUN, SHADE, MIXED |
| WIND_EXPOSURE | AREA, SECTOR, BOULDER, CLIFF | types: EXPOSED, SHELTERED, WIND_CORRIDOR; direction text |
| SEASONAL_SUITABILITY | AREA, SECTOR, BOULDER, CLIFF | months: unique integers 1–12 |
| START_POSITION | PROBLEM | position: SIT, CROUCH, STAND, HANG, LYING; holds text; relatedClimbId |
| FINISH_RULE | PROBLEM | kind: TOP_OUT, DROP_OFF, MATCH, JOIN_CLIMB, ELIMINATE; relatedClimbId |

ROCK_TYPE additionally applies to AREA, SECTOR, BOULDER and CLIFF. Everything is
DIRECT_ONLY: collective sector descriptions are not ratings of every child.
Only set a classification when supported. Narrative alone is valid. Start and
finish references are canonical IDs of other problems on the same physical
rock. Source characteristic claims use `relatedSourceSubjectId` instead, never
`relatedClimbId`. Resolve same-source identities against approved problems on
that rock before delivery; unresolved references retain narrative only.
Keep existing SIT_START/TRAVERSE presence semantics and explicit variant links.
Do not encode sport/trad disciplines as MOVEMENT_STYLE.

```json
{"key":"DRYING_TIME","valueSchemaVersion":1,"value":{"observations":[
  {"text":"2 or 3 days.","minimumHours":48,"maximumHours":72}
]}}
```

There is no FALL_EXPOSURE or ASCENT_STATUS. LANDING remains the existing 1–3 star
schema. Do not infer those stars from narrative. Project is the existing `Proj`
grade, normalized through the shared grade parser.

## Structured record information

`ClimbingRecord.information` is optional and uses
`src/climbing/record-information.ts`: `{schemaVersion:1, accessRules?, history?,
equipment?, descents?}`. Each list has at most 64 entries with distinct stable
`id`s plus the observation provenance fields above. IDs identify a source entry
across retries. The source claim field is `record_information`; its value is
this same object. The assembled delivery puts it on the affected record, never
on an unrelated parent for convenience.

* `accessRules`: REGION, AREA, SECTOR, BOULDER, CLIFF, PROBLEM, ROUTE, PITCH,
  PARKING, APPROACH, PATH_SEGMENT, CLIMBING_FACILITY. Kinds CLOSURE,
  CAPACITY_LIMIT, PERMISSION, SITE_PRACTICE. Optional mandatory boolean,
  recurrence `{start:"MM-DD",end:"MM-DD"}` (inclusive, may cross New Year),
  validFrom/validUntil real ISO dates, capacity `{maximum,unit}` where unit is
  CLIMBERS_PER_SECTOR, CLIMBERS_PER_PLACE, PEOPLE_PER_GROUP or VEHICLES, reason.
  Keep exceptions and qualifications in text. A local practice is distinct
  from a formal requirement. Four and ten climbers in different periods are
  separate entries. Preserve scope on the affected entity.
* `history`: PROBLEM, ROUTE, PITCH. Kinds FIRST_ASCENT, OPENED, EQUIPPED,
  FIRST_FREE_ASCENT, REBOLTED, DEVELOPMENT. Optional people array, dateText,
  from/until real ISO dates, material, belayId. Preserve approximate dates in
  dateText (e.g. `2021–25`); do not turn a year into an invented exact day.
  Opening/equipping does not imply first ascent.
* `equipment`: ROUTE, PITCH. Optional component BOLTS, BELAY, ANCHOR, OTHER; optional
  condition GOOD, WORN, CORRODED, MISSING, UNSAFE, UNKNOWN, material, belayId.
  Omit component when a general equipment note does not identify it; OTHER
  means an identified component outside the named types, not an unknown one.
  A condition observation is separate from an installation/rebolting event.
  “Not rebolted” does not imply unsafe. belayId must identify a belay on the
  route (or pitch's owning route).
* `descents`: BOULDER, CLIFF, PROBLEM, ROUTE, PITCH. Optional kind DOWNCLIMB, WALK,
  RAPPEL, LOWER_OFF; optional positive lengthMetres. Omit kind when the source
  gives directions without identifying the mode. Shared descent belongs to
  the rock; a finish-specific exit belongs to its climb. Existing route descent
  geometry and steps remain supported and should not be duplicated.

```json
{"schemaVersion":1,"accessRules":[
  {"id":"source-rule-jan-jul","kind":"CAPACITY_LIMIT",
   "text":"Maximum four climbers per sector, 1 January–14 July.",
   "recurrence":{"start":"01-01","end":"07-14"},
   "capacity":{"maximum":4,"unit":"CLIMBERS_PER_SECTOR"}}
]}
```

## Presentation and corrections

The five sections are Overview; Topos / Croquis; Parking and Approach /
Estacionamento e Aproximação; History; Sources. Descent / Downclimb (Descida /
Destrepe) belongs in Topos / Croquis. Access rules and conditions belong in Parking
and Approach. First ascents and installation events belong in History;
current equipment observations belong in Topos / Croquis. Sources retain attribution,
evidence and conflicting statements. The same shared language supports manual
corrections and offline records; retained source contributions stay unchanged.
