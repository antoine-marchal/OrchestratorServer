import type { Node } from '../types/xyflow';
import dagre from 'dagre';

const NODE_WIDTH = 320;
const NODE_HEIGHT = 150;
const NODE_MARGIN = 100;

// React Flow v12 stores rendered sizes on `node.measured`; `node.width` /
// `node.height` are only set for explicitly sized nodes. Reading the latter
// alone handed dagre `undefined` sizes and every position came back NaN.
const sizeOf = (node: Node) => ({
  width: node.measured?.width ?? node.width ?? NODE_WIDTH,
  height: node.measured?.height ?? node.height ?? NODE_HEIGHT,
});

export const getLayoutedElements = (nodes: Node[], edges: any[], direction = 'LR') => {
  // A fresh graph per call: a module-level graph kept nodes from earlier
  // layouts (and from other flows) and fed them back into this one.
  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({
    rankdir: direction,
    nodesep: NODE_MARGIN,
    ranksep: NODE_MARGIN * 1.5,
    marginx: NODE_MARGIN,
    marginy: NODE_MARGIN,
    acyclicer: 'greedy',
    ranker: 'network-simplex',
  });

  const ids = new Set(nodes.map((n) => n.id));
  nodes.forEach((node) => graph.setNode(node.id, sizeOf(node)));
  // Edges to nodes left out of the layout (comments) would make dagre invent
  // size-less nodes.
  edges.forEach((edge) => {
    if (ids.has(edge.source) && ids.has(edge.target)) graph.setEdge(edge.source, edge.target);
  });

  dagre.layout(graph);

  return nodes.map((node) => {
    const laid = graph.node(node.id);
    const { width, height } = sizeOf(node);
    const x = laid?.x - width / 2;
    const y = laid?.y - height / 2;
    // Never persist a non-finite position: keep the node where it was.
    if (!Number.isFinite(x) || !Number.isFinite(y)) return node;
    return { ...node, position: { x, y } };
  });
};
