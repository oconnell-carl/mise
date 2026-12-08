import path from 'node:path';

function normalizePath(filePath) {
  return filePath.replace(/\\/g, '/');
}

function detectLayer(normalizedFilePath) {
  if (normalizedFilePath.includes('/src/shared/')) return 'shared';
  if (normalizedFilePath.includes('/src/client/')) return 'client';
  if (normalizedFilePath.includes('/src/server/')) return 'server';
  return null;
}

const FORBIDDEN_TARGET_LAYERS = {
  shared: new Set(['client', 'server']),
  client: new Set(['server']),
  server: new Set(['client']),
};

const BANNED_TIMERS = new Set([
  'setTimeout',
  'setInterval',
  'requestAnimationFrame',
  'requestIdleCallback',
]);

function getTimerCallName(node) {
  if (node.callee.type === 'Identifier' && BANNED_TIMERS.has(node.callee.name)) {
    return node.callee.name;
  }
  if (
    node.callee.type === 'MemberExpression' &&
    !node.callee.computed &&
    node.callee.property.type === 'Identifier' &&
    BANNED_TIMERS.has(node.callee.property.name) &&
    node.callee.object.type === 'Identifier' &&
    (node.callee.object.name === 'window' || node.callee.object.name === 'globalThis')
  ) {
    return `${node.callee.object.name}.${node.callee.property.name}`;
  }
  return null;
}

export const miseGuardrailsPlugin = {
  rules: {
    'no-comments': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Disallow comments so code stays self-documenting and workarounds cannot hide behind prose.',
        },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            const comments = context.sourceCode.getAllComments();
            for (const comment of comments) {
              context.report({
                loc: comment.loc,
                message:
                  'Comments go stale and hide workarounds. Remove this comment and express intent through clear names, types, or deterministic checks.',
              });
            }
          },
        };
      },
    },

    'no-cross-layer-imports': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Enforce strict directory layer boundaries between src/shared, src/client, and src/server.',
        },
        schema: [],
      },
      create(context) {
        const filename = normalizePath(context.filename);
        const fromLayer = detectLayer(filename);
        if (!fromLayer) return {};
        const forbidden = FORBIDDEN_TARGET_LAYERS[fromLayer];

        function checkSource(sourceNode) {
          if (!sourceNode || sourceNode.type !== 'Literal' || typeof sourceNode.value !== 'string') {
            return;
          }
          const specifier = sourceNode.value;
          if (!specifier.startsWith('.')) return;
          const resolved = normalizePath(path.resolve(path.dirname(filename), specifier));
          const toLayer = detectLayer(resolved);
          if (toLayer && forbidden.has(toLayer)) {
            context.report({
              node: sourceNode,
              message: `Cross-layer import from '${fromLayer}' into '${toLayer}' is forbidden. Move shared types or pure logic into src/shared/ instead.`,
            });
          }
        }

        return {
          ImportDeclaration(node) {
            checkSource(node.source);
          },
          ExportNamedDeclaration(node) {
            checkSource(node.source);
          },
          ExportAllDeclaration(node) {
            checkSource(node.source);
          },
          ImportExpression(node) {
            checkSource(node.source);
          },
        };
      },
    },

    'no-product-use-effect': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Disallow direct useEffect in product components; confine effects to src/client/hooks/.',
        },
        schema: [],
      },
      create(context) {
        return {
          ImportSpecifier(node) {
            if (
              node.parent.type === 'ImportDeclaration' &&
              node.parent.source.value === 'react' &&
              node.imported.type === 'Identifier' &&
              node.imported.name === 'useEffect'
            ) {
              context.report({
                node,
                message:
                  'Direct useEffect in product components is forbidden. Derive state during render, run side effects in event handlers, or extract a reusable primitive hook into src/client/hooks/.',
              });
            }
          },
          CallExpression(node) {
            const isDirect = node.callee.type === 'Identifier' && node.callee.name === 'useEffect';
            const isMember =
              node.callee.type === 'MemberExpression' &&
              !node.callee.computed &&
              node.callee.property.type === 'Identifier' &&
              node.callee.property.name === 'useEffect';
            if (isDirect || isMember) {
              context.report({
                node,
                message:
                  'Direct useEffect in product components is forbidden. Derive state during render, run side effects in event handlers, or extract a reusable primitive hook into src/client/hooks/.',
              });
            }
          },
        };
      },
    },

    'no-raw-timers': {
      meta: {
        type: 'problem',
        docs: {
          description: 'Disallow raw imperative timers outside dedicated lifecycle-safe primitives.',
        },
        schema: [],
      },
      create(context) {
        return {
          CallExpression(node) {
            const timerName = getTimerCallName(node);
            if (!timerName) return;
            context.report({
              node,
              message: `Raw imperative timer '${timerName}' is forbidden here. Use AbortSignal.timeout or node:timers/promises on the server, or a lifecycle-safe primitive in src/client/hooks/ on the client.`,
            });
          },
        };
      },
    },
  },
};
