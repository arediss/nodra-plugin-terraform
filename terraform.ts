import dagre from '@dagrejs/dagre';
import { nanoid } from 'nanoid';
import type { AppNode, AppEdge, DiagramFile, IconNodeData } from './nodra-plugin-sdk';
import { iconForTfType, isHiddenTfType, type TfIcon, type IconSearch } from './tf-icons';

/**
 * terraform.ts — convert a raw Terraform state file (`.tfstate`, JSON v4) into a
 * Nodra `DiagramFile`, already laid out. Mirrors `drawio.ts`: a pure, defensive
 * function that never throws and degrades to an empty (valid) diagram on bad input.
 *
 * - one node per *resource* (instances collapse; count shown as "name ×N"),
 * - edges from `instances[].dependencies` (dependent → dependency), de-noised,
 * - "plumbing" types (IAM, policy attachments…) hidden by default,
 * - resources grouped into container nodes by top-level Terraform module,
 * - layout: dagre per module → bounding box → dagre packing of the module boxes.
 */

export type TfImportResult = {
  diagram: DiagramFile;
  resourceCount: number;
  hiddenCount: number;
};

const NODE_W = 130;
const NODE_H = 76;
const GROUP_PAD = 22;
const GROUP_HEADER = 40;
const GROUP_GAP = 60;

type ParsedResource = {
  addr: string;
  type: string;
  label: string;
  module: string | null; // top-level module name, or null for the root module
  deps: string[];
  icon: TfIcon;
};

const emptyDiagram = (name: string): DiagramFile => ({
  version: 1,
  name,
  nodes: [],
  edges: [],
});

/** "module.network.module.inner" -> "network" (we group at the first level). */
function topLevelModule(moduleStr: string): string | null {
  if (!moduleStr) return null;
  const parts = moduleStr.split('.');
  const i = parts.indexOf('module');
  return i >= 0 && parts[i + 1] ? parts[i + 1] : null;
}

function iconNode(
  p: ParsedResource,
  pos: { x: number; y: number },
  parentId?: string,
): AppNode {
  const data: IconNodeData = {
    label: p.label,
    sublabel: p.type,
    iconRef: p.icon.ref,
    iconSource: p.icon.source,
    ...(p.icon.provider ? { provider: p.icon.provider } : {}),
    // keep the source IaC address for round-tripping / drift work later
    tfAddr: p.addr,
  };
  const node = {
    id: p.addr,
    type: 'icon' as const,
    position: pos,
    data,
    ...(parentId ? { parentId, extent: 'parent' as const } : {}),
  };
  return node as AppNode;
}

export function fromTfState(
  json: unknown,
  search: IconSearch,
  name = 'Import Terraform',
): TfImportResult {
  const empty: TfImportResult = {
    diagram: emptyDiagram(name),
    resourceCount: 0,
    hiddenCount: 0,
  };

  try {
    if (typeof json !== 'object' || json === null) return empty;
    const resources = (json as Record<string, unknown>).resources;
    if (!Array.isArray(resources)) return empty;

    let hiddenCount = 0;
    const parsed: ParsedResource[] = [];
    const seenAddr = new Set<string>();

    for (const r of resources) {
      if (typeof r !== 'object' || r === null) continue;
      const res = r as Record<string, unknown>;
      if (res.mode === 'data') continue;
      const type = typeof res.type === 'string' ? res.type : '';
      const rname = typeof res.name === 'string' ? res.name : '';
      if (!type || !rname) continue;
      if (isHiddenTfType(type)) {
        hiddenCount++;
        continue;
      }
      const moduleStr = typeof res.module === 'string' ? res.module : '';
      const addr = (moduleStr ? moduleStr + '.' : '') + type + '.' + rname;
      // Defensive: a malformed/hand-edited state could repeat an address; keep
      // the first so node ids stay unique (real Terraform enforces uniqueness).
      if (seenAddr.has(addr)) continue;
      seenAddr.add(addr);

      const instances = Array.isArray(res.instances) ? res.instances : [];
      const deps = new Set<string>();
      for (const inst of instances) {
        if (typeof inst !== 'object' || inst === null) continue;
        const d = (inst as Record<string, unknown>).dependencies;
        if (Array.isArray(d))
          for (const dep of d) if (typeof dep === 'string') deps.add(dep);
      }
      const count = instances.length || 1;

      parsed.push({
        addr,
        type,
        label: count > 1 ? `${rname} ×${count}` : rname,
        module: topLevelModule(moduleStr),
        deps: [...deps],
        icon: iconForTfType(type, search),
      });
    }

    if (parsed.length === 0) {
      return { diagram: emptyDiagram(name), resourceCount: 0, hiddenCount };
    }

    const byAddr = new Map(parsed.map((p) => [p.addr, p]));
    const visible = new Set(byAddr.keys());

    // De-noised edges: dependent -> dependency, only between visible resources.
    const seen = new Set<string>();
    const rawEdges: { source: string; target: string }[] = [];
    for (const p of parsed) {
      for (const dep of p.deps) {
        if (dep === p.addr || !visible.has(dep)) continue;
        const key = `${p.addr}->${dep}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rawEdges.push({ source: p.addr, target: dep });
      }
    }

    const { nodes, edges } = layout(parsed, byAddr, rawEdges);
    return {
      diagram: { version: 1, name, nodes, edges },
      resourceCount: parsed.length,
      hiddenCount,
    };
  } catch {
    return empty;
  }
}

function newGraph(nodesep: number, ranksep: number): dagre.graphlib.Graph {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep, ranksep, marginx: 12, marginy: 12 });
  g.setDefaultEdgeLabel(() => ({}));
  return g;
}

function layout(
  parsed: ParsedResource[],
  byAddr: Map<string, ParsedResource>,
  rawEdges: { source: string; target: string }[],
): { nodes: AppNode[]; edges: AppEdge[] } {
  // Partition by top-level module (null = root).
  const byModule = new Map<string | null, ParsedResource[]>();
  for (const p of parsed) {
    const arr = byModule.get(p.module);
    if (arr) arr.push(p);
    else byModule.set(p.module, [p]);
  }

  // 1) Lay out each module's resources relative to the group's top-left.
  type ModuleBox = {
    name: string;
    w: number;
    h: number;
    children: { addr: string; x: number; y: number }[];
  };
  const moduleBoxes: ModuleBox[] = [];
  for (const [mod, list] of byModule) {
    if (mod === null) continue;
    const ids = new Set(list.map((p) => p.addr));
    const g = newGraph(40, 70);
    for (const p of list) g.setNode(p.addr, { width: NODE_W, height: NODE_H });
    for (const e of rawEdges)
      if (ids.has(e.source) && ids.has(e.target)) g.setEdge(e.source, e.target);
    dagre.layout(g);

    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    const placed = list.map((p) => {
      const n = g.node(p.addr);
      const x = n.x - NODE_W / 2;
      const y = n.y - NODE_H / 2;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + NODE_W);
      maxY = Math.max(maxY, y + NODE_H);
      return { addr: p.addr, x, y };
    });
    const children = placed.map((c) => ({
      addr: c.addr,
      x: c.x - minX + GROUP_PAD,
      y: c.y - minY + GROUP_HEADER,
    }));
    moduleBoxes.push({
      name: mod,
      w: maxX - minX + GROUP_PAD * 2,
      h: maxY - minY + GROUP_HEADER + GROUP_PAD,
      children,
    });
  }

  const rootResources = byModule.get(null) ?? [];

  // 2) Pack module boxes + root resources at the top level.
  const topId = (addr: string): string => {
    const m = byAddr.get(addr)?.module;
    return m ? `group:${m}` : addr;
  };
  const top = newGraph(GROUP_GAP, GROUP_GAP + 40);
  for (const mb of moduleBoxes) top.setNode(`group:${mb.name}`, { width: mb.w, height: mb.h });
  for (const p of rootResources) top.setNode(p.addr, { width: NODE_W, height: NODE_H });
  const topSeen = new Set<string>();
  for (const e of rawEdges) {
    const s = topId(e.source);
    const t = topId(e.target);
    if (s === t) continue;
    const key = `${s}->${t}`;
    if (topSeen.has(key)) continue;
    topSeen.add(key);
    top.setEdge(s, t);
  }
  dagre.layout(top);

  // 3) Assemble — parent group nodes BEFORE their children (ReactFlow ordering).
  const nodes: AppNode[] = [];
  for (const mb of moduleBoxes) {
    const tn = top.node(`group:${mb.name}`);
    nodes.push({
      id: `group:${mb.name}`,
      type: 'group',
      position: { x: tn.x - mb.w / 2, y: tn.y - mb.h / 2 },
      style: { width: mb.w, height: mb.h },
      data: { label: mb.name, variant: 'plain' },
    } as AppNode);
    for (const c of mb.children) {
      const p = byAddr.get(c.addr);
      if (p) nodes.push(iconNode(p, { x: c.x, y: c.y }, `group:${mb.name}`));
    }
  }
  for (const p of rootResources) {
    const tn = top.node(p.addr);
    nodes.push(iconNode(p, { x: tn.x - NODE_W / 2, y: tn.y - NODE_H / 2 }));
  }

  const edges: AppEdge[] = rawEdges.map((e) => ({
    id: nanoid(8),
    type: 'labeled',
    source: e.source,
    target: e.target,
    data: { label: '' },
  }));

  return { nodes, edges };
}
