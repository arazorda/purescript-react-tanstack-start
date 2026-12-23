export const SERVER_FN_MODULE_RE = /TanStack\.Start\.ServerFn\/index\.js$/;
export const MIDDLEWARE_MODULE_RE = /TanStack\.Start\.Middleware\/index\.js$/;

export const SERVER_RPC_NAMES = new Set([
  "createServerFn",
  "createFormServerFn",
  "createRawServerFn",
  "createPublicGetFn",
]);

// Both Babel transforms must agree on curried calls and surviving references.
export function unwrapCurriedCalls(node) {
  const args = [];
  let current = node;
  while (current && current.type === "CallExpression") {
    for (let i = current.arguments.length - 1; i >= 0; i--) {
      args.unshift(current.arguments[i]);
    }
    current = current.callee;
  }
  return { rootCallee: current, args };
}

export function getMemberName(node) {
  if (!node || node.type !== "MemberExpression") return null;
  if (node.object.type !== "Identifier") return null;
  if (!node.computed && node.property.type === "Identifier") {
    return { obj: node.object.name, prop: node.property.name };
  }
  return null;
}


function isIdentifierReference(node, parent) {
  if (!parent) return true;
  if (parent.type === "MemberExpression" && !parent.computed && parent.property === node) {
    return false;
  }
  if (parent.type === "ObjectProperty" && !parent.computed && parent.key === node && !parent.shorthand) {
    return false;
  }
  if (
    (parent.type === "FunctionDeclaration" ||
      parent.type === "FunctionExpression" ||
      parent.type === "ClassDeclaration" ||
      parent.type === "ClassExpression") &&
    parent.id === node
  ) {
    return false;
  }
  if (parent.type === "VariableDeclarator" && parent.id === node) {
    return false;
  }
  if (
    (parent.type === "LabeledStatement" ||
      parent.type === "BreakStatement" ||
      parent.type === "ContinueStatement") &&
    parent.label === node
  ) {
    return false;
  }
  if (
    parent.type === "ImportSpecifier" ||
    parent.type === "ImportDefaultSpecifier" ||
    parent.type === "ImportNamespaceSpecifier" ||
    parent.type === "ExportSpecifier"
  ) {
    return false;
  }
  return true;
}

export function collectReferencedIds(rootNode, { clientSurvivingOverride = null, excludeNodes = null } = {}) {
  const refs = new Set();
  if (!rootNode) return refs;
  const visit = (node, parent) => {
    if (!node || typeof node !== "object") return;
    if (excludeNodes?.has(node)) return;
    if (clientSurvivingOverride?.has(node)) {
      for (const surviving of clientSurvivingOverride.get(node)) {
        visit(surviving, node);
      }
      return;
    }
    if (node.type === "Identifier") {
      if (isIdentifierReference(node, parent)) {
        refs.add(node.name);
      }
      return;
    }
    for (const key of Object.keys(node)) {
      if (key === "loc" || key === "start" || key === "end") continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item && typeof item.type === "string") visit(item, node);
        }
      } else if (val && typeof val.type === "string") {
        visit(val, node);
      }
    }
  };
  visit(rootNode, null);
  return refs;
}
