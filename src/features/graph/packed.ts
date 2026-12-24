// The whole graph model as it goes to the webview. A catalogue of 5,000 objects has some 39,000 edges,
// 10 MB of JSON as objects: every edge repeats its two ends, once more in its id, and one of a few
// combinations of kind, relation and field. Packed they are 0.5 MB of numbers. vscode-free and DOM-free:
// the webview unpacks with unpackModel.
import { EdgeIds, type GraphEdge, type GraphModel, type GraphNode } from "./model";

/** What the edges of one kind of reference share. */
type EdgeType = Omit<GraphEdge, "id" | "source" | "target">;

export interface PackedModel {
  readonly nodes: readonly GraphNode[];
  readonly edgeTypes: readonly EdgeType[];
  /** Three numbers for each edge, in the model's order: its source and target in `nodes`, its type in `edgeTypes`. */
  readonly edges: readonly number[];
}

/** `model` for the webview. Both ends of every edge are nodes of the model, as buildModel makes them. */
export function packModel(model: GraphModel): PackedModel {
  const at = new Map(model.nodes.map((node, index) => [node.id, index]));
  const types = new Map<string, number>();
  const edgeTypes: EdgeType[] = [];
  const edges: number[] = [];
  for (const { source, target, kind, relation, fieldPath, missing } of model.edges) {
    const from = at.get(source);
    const to = at.get(target);
    if (from === undefined || to === undefined) continue;
    const key = `${kind}\u0000${relation ?? ""}\u0000${fieldPath}\u0000${missing}`;
    let type = types.get(key);
    if (type === undefined) {
      type = edgeTypes.length;
      types.set(key, type);
      edgeTypes.push({ kind, relation, fieldPath, missing });
    }
    edges.push(from, to, type);
  }
  return { nodes: model.nodes, edgeTypes, edges };
}

/** The model `packed` was made from: the same nodes and edges, in the same order, with the same ids. */
export function unpackModel(packed: PackedModel): GraphModel {
  const ids = new EdgeIds();
  const edges: GraphEdge[] = [];
  for (let i = 0; i + 2 < packed.edges.length; i += 3) {
    const source = packed.nodes[packed.edges[i] ?? -1]?.id;
    const target = packed.nodes[packed.edges[i + 1] ?? -1]?.id;
    const type = packed.edgeTypes[packed.edges[i + 2] ?? -1];
    if (source === undefined || target === undefined || !type) continue;
    edges.push({ id: ids.next(type.kind, source, target), source, target, ...type });
  }
  return { nodes: packed.nodes, edges };
}
