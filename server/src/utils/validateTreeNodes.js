import MenuItem from '../models/MenuItem.js';

/**
 * Validates a tree of nodes with rootChildren.
 * Returns { valid: true } or { valid: false, error: 'message' }.
 */
export async function validateTreeNodes(nodes, rootChildren, restaurantId) {
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { valid: false, error: 'nodes must be a non-empty array' };
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  for (const node of nodes) {
    if (!node.id || !node.label) {
      return { valid: false, error: `Node "${node.id || '?'}" must have id and label` };
    }
    const isBranch = Array.isArray(node.children) && node.children.length > 0;
    const isLeaf = Array.isArray(node.menuItemIds) && node.menuItemIds.length > 0;
    if (isBranch && isLeaf) {
      return { valid: false, error: `Node "${node.label}" cannot be both branch and leaf` };
    }
    if (!isBranch && !isLeaf) {
      return { valid: false, error: `Node "${node.label}" must have children or menuItemIds` };
    }
    if (isBranch) {
      for (const childId of node.children) {
        if (!nodeMap.has(childId)) {
          return { valid: false, error: `Node "${node.label}" references missing child "${childId}"` };
        }
      }
    }
  }

  if (!Array.isArray(rootChildren) || rootChildren.length === 0) {
    return { valid: false, error: 'rootChildren must have at least 1 entry' };
  }
  for (const rc of rootChildren) {
    if (!nodeMap.has(rc)) {
      return { valid: false, error: `rootChildren references missing node "${rc}"` };
    }
  }

  const getDepth = (nodeId, visited) => {
    if (visited.has(nodeId)) return 0;
    visited.add(nodeId);
    const nd = nodeMap.get(nodeId);
    if (!nd || !nd.children?.length) return 1;
    let max = 0;
    for (const cid of nd.children) max = Math.max(max, getDepth(cid, visited));
    return 1 + max;
  };
  for (const rc of rootChildren) {
    if (getDepth(rc, new Set()) > 4) {
      return { valid: false, error: 'Tree exceeds maximum depth of 4 levels' };
    }
  }

  const reachable = new Set();
  const stack = [...rootChildren];
  while (stack.length > 0) {
    const id = stack.pop();
    if (reachable.has(id)) continue;
    reachable.add(id);
    const nd = nodeMap.get(id);
    if (nd?.children) stack.push(...nd.children);
  }
  const orphans = nodes.filter((n) => !reachable.has(n.id));
  if (orphans.length > 0) {
    return { valid: false, error: `Unreachable nodes: ${orphans.map((n) => n.label).join(', ')}` };
  }

  const allItemIds = nodes.flatMap((n) => n.menuItemIds || []);
  if (allItemIds.length > 0) {
    const existingCount = await MenuItem.countDocuments({
      _id: { $in: allItemIds },
      restaurantId,
    });
    if (existingCount !== allItemIds.length) {
      return { valid: false, error: 'Some menu item IDs do not exist in your menu' };
    }
  }

  return { valid: true };
}
