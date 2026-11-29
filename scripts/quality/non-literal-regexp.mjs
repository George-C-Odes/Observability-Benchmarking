// Local mirror of Semgrep's javascript.lang.security.audit.detect-non-literal-regexp
// so `npm run check --prefix scripts/quality` fails before CI does. Semgrep reports
// RegExp() whose pattern expression uses a function parameter; this rule reports the
// same shape, including destructured and default parameters. A justified `nosemgrep`
// pragma on the line directly above (the layout scripts/quality/suppressions.mjs
// enforces) is the only accepted acknowledgement, so the two gates agree.
const semgrepRule = 'javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp';

function isRegExpCall(node) {
  return node.callee.type === 'Identifier' && node.callee.name === 'RegExp' && node.arguments.length > 0;
}

function* identifiers(node) {
  if (!node || typeof node.type !== 'string') return;
  if (node.type === 'Identifier') yield node;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'parent') continue;
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (child && typeof child.type === 'string') yield* identifiers(child);
    }
  }
}

function resolve(scope, name) {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable) return variable;
  }
  return null;
}

function parameterIn(sourceCode, node) {
  const scope = sourceCode.getScope(node);
  for (const identifier of identifiers(node.arguments[0])) {
    const variable = resolve(scope, identifier.name);
    if (variable?.defs.some((definition) => definition.type === 'Parameter')) return identifier.name;
  }
  return null;
}

function acknowledged(sourceCode, node) {
  const previous = sourceCode.lines[node.loc.start.line - 2]?.trim() ?? '';
  if (!previous.startsWith('//')) return false;
  const body = previous.slice(2).trim();
  if (body === 'nosemgrep') return true;
  if (!body.startsWith('nosemgrep:')) return false;
  return body.slice('nosemgrep:'.length).split(',').map((id) => id.trim()).includes(semgrepRule);
}

export const noParameterRegExp = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow RegExp patterns built from function parameters (Semgrep detect-non-literal-regexp).' },
    schema: [],
    messages: {
      parameter: "RegExp() pattern uses the parameter '{{name}}'. Use a literal regex and select results in code, or a string matcher (see ci-report-safety section 8).",
    },
  },
  create(context) {
    const { sourceCode } = context;
    const check = (node) => {
      if (!isRegExpCall(node)) return;
      const name = parameterIn(sourceCode, node);
      if (name && !acknowledged(sourceCode, node)) context.report({ node, messageId: 'parameter', data: { name } });
    };
    return { NewExpression: check, CallExpression: check };
  },
};

export const localPlugin = { rules: { 'no-parameter-regexp': noParameterRegExp } };
