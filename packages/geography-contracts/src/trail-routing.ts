// Geographic contract extracted from the published Rockdev wire contract. Legacy identifiers remain compatible.
import { z } from "zod";
import { IsoDateTimeSchema, NonEmptyIdentifierSchema } from "./common.js";
export const ROCKDEV_TRAIL_ROUTING_GRAPH_CONTRACT =
  "topomare.rockdev.trail-routing-graph.v1" as const;

export const RockdevTrailClassSchema = z.enum([
  "PATH",
  "FOOTWAY",
  "TRACK",
  "BRIDLEWAY",
  "STEPS",
  "UNPAVED_ROAD",
]);

export type RockdevTrailClass = z.infer<typeof RockdevTrailClassSchema>;

export const RockdevTrailAccessClassSchema = z.enum([
  "PROHIBITED",
  "PRIVATE",
  "PERMISSIVE",
  "DESIGNATED",
  "ALLOWED",
  "UNKNOWN",
]);

export type RockdevTrailAccessClass = z.infer<typeof RockdevTrailAccessClassSchema>;

export const RockdevTrailRoutingNodeSchema = z.object({
  id: z.number().int().nonnegative().max(10_000_000),
  longitude: z.number().min(-180).max(180),
  latitude: z.number().min(-90).max(90),
}).strict();

export type RockdevTrailRoutingNode = z.infer<typeof RockdevTrailRoutingNodeSchema>;

export const RockdevTrailRoutingEdgeSchema = z.object({
  from: z.number().int().nonnegative().max(10_000_000),
  to: z.number().int().nonnegative().max(10_000_000),
  distanceMetres: z.number().int().positive().max(1_000_000),
  trailClass: RockdevTrailClassSchema,
  accessClass: RockdevTrailAccessClassSchema,
  osmWayId: z.string().regex(/^[0-9]{1,20}$/u),
  name: z.string().trim().min(1).max(240).optional(),
  ref: z.string().trim().min(1).max(80).optional(),
}).strict();

export type RockdevTrailRoutingEdge = z.infer<typeof RockdevTrailRoutingEdgeSchema>;

export const RockdevTrailRoutingGraphDocumentV1Schema = z.object({
  contract: z.literal(ROCKDEV_TRAIL_ROUTING_GRAPH_CONTRACT),
  graphVersion: NonEmptyIdentifierSchema,
  sourceSnapshot: IsoDateTimeSchema,
  nodes: z.array(RockdevTrailRoutingNodeSchema).max(10_000_000),
  edges: z.array(RockdevTrailRoutingEdgeSchema).max(20_000_000),
}).strict().superRefine((graph, context) => {
  const nodeIds = new Set<number>();
  for (const [index, node] of graph.nodes.entries()) {
    if (nodeIds.has(node.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["nodes", index, "id"],
        message: "routing node IDs must be unique",
      });
    }
    nodeIds.add(node.id);
  }
  for (const [index, edge] of graph.edges.entries()) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to) || edge.from === edge.to) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["edges", index],
        message: "routing edges must join two existing distinct nodes",
      });
    }
  }
});

export type RockdevTrailRoutingGraphDocumentV1 = z.infer<
  typeof RockdevTrailRoutingGraphDocumentV1Schema
>;

const textEncoder = new TextEncoder();

const trailClassValues = RockdevTrailClassSchema.options;

const accessClassValues = RockdevTrailAccessClassSchema.options;

function varint(value: number): number[] {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("protobuf value is out of range");
  const bytes: number[] = [];
  let remaining = value;
  do {
    let byte = remaining % 128;
    remaining = Math.floor(remaining / 128);
    if (remaining > 0) byte |= 0x80;
    bytes.push(byte);
  } while (remaining > 0);
  return bytes;
}

function zigzag(value: number): number {
  if (!Number.isSafeInteger(value) || value < -2_147_483_648 || value > 2_147_483_647) {
    throw new Error("signed protobuf value is out of range");
  }
  return value >= 0 ? value * 2 : (-value * 2) - 1;
}

function fieldVarint(field: number, value: number): number[] {
  return [...varint(field * 8), ...varint(value)];
}

function fieldBytes(field: number, value: Uint8Array): number[] {
  return [...varint(field * 8 + 2), ...varint(value.byteLength), ...value];
}

function fieldText(field: number, value: string): number[] {
  return fieldBytes(field, textEncoder.encode(value));
}

function encodeNode(node: RockdevTrailRoutingNode): Uint8Array {
  return Uint8Array.from([
    ...fieldVarint(1, node.id),
    ...fieldVarint(2, zigzag(Math.round(node.longitude * 10_000_000))),
    ...fieldVarint(3, zigzag(Math.round(node.latitude * 10_000_000))),
  ]);
}

function encodeEdge(edge: RockdevTrailRoutingEdge): Uint8Array {
  return Uint8Array.from([
    ...fieldVarint(1, edge.from),
    ...fieldVarint(2, edge.to),
    ...fieldVarint(3, edge.distanceMetres),
    ...fieldVarint(4, trailClassValues.indexOf(edge.trailClass)),
    ...fieldVarint(5, accessClassValues.indexOf(edge.accessClass)),
    ...fieldText(6, edge.osmWayId),
    ...(edge.name ? fieldText(7, edge.name) : []),
    ...(edge.ref ? fieldText(8, edge.ref) : []),
  ]);
}

export function encodeRockdevTrailRoutingGraph(
  input: RockdevTrailRoutingGraphDocumentV1,
): Uint8Array {
  const graph = RockdevTrailRoutingGraphDocumentV1Schema.parse(input);
  const output: number[] = [
    ...fieldText(1, graph.contract),
    ...fieldText(2, graph.graphVersion),
    ...fieldText(3, graph.sourceSnapshot),
  ];
  for (const node of graph.nodes) output.push(...fieldBytes(4, encodeNode(node)));
  for (const edge of graph.edges) output.push(...fieldBytes(5, encodeEdge(edge)));
  return Uint8Array.from(output);
}
