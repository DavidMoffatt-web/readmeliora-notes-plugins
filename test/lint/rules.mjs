// Our own lint rules: each one refuses a way of writing code that has broken ReadMeliora before.
const rule = (message, create) => ({
	meta: { type: 'problem', messages: { fault: message }, schema: [] },
	create: (context) => create(context, (node, data) => context.report({ node, messageId: 'fault', data }))
});
const isFunction = (node) => /^(?:ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(node?.type);
const calledName = ({ callee }) => callee.name ?? callee.property?.name ?? '';

function variableOf(context, identifier) {
	for (let scope = context.sourceCode.getScope(identifier); scope; scope = scope.upper)
		if (scope.set.has(identifier.name)) return scope.set.get(identifier.name);
	return undefined;
}

/** `value` without `as const`, `satisfies` and `Object.freeze()`. */
function written(value) {
	if (/^TS(?:As|Satisfies)Expression$/.test(value?.type)) return written(value.expression);
	if (value?.type === 'CallExpression' && calledName(value) === 'freeze') return written(value.arguments[0]);
	return value;
}

export const rules = {
	'no-silent-catch': rule(
		'This hides every error, our own mistakes too. Handle it, or say in a comment inside the function why it does not matter.',
		(context, report) => ({
			CallExpression(node) {
				const handler = node.arguments[calledName(node) === 'then' ? 1 : 0];
				if (!/^(?:catch|then)$/.test(calledName(node)) || !isFunction(handler)) return;
				const { body } = handler;
				const nothing = body.type === 'BlockStatement' ? !body.body.length : body.name === 'undefined';
				if (nothing && !context.sourceCode.getCommentsInside(handler).length) report(handler);
			}
		})
	),
	'own-key-lookup': rule(
		'A key from outside can name something every object has ("constructor"). Ask `Object.hasOwn({{table}}, key)` first, or use a Map.',
		(context, report) => ({
			'MemberExpression[computed=true][object.type="Identifier"]'(node) {
				const { object, property, parent } = node;
				if (property.type === 'Literal' || (parent.type === 'AssignmentExpression' && parent.left === node)) return;
				// A key whose type lists the names can't be another one.
				const services = context.sourceCode.parserServices;
				if (services?.program) {
					const type = services.getTypeAtLocation(property);
					const parts = type.isUnion() ? type.types : [type];
					if (parts.every((part) => part.isStringLiteral() || part.isNumberLiteral() || services.program.getTypeChecker().typeToString(part) === 'number')) return;
				}
				const table = variableOf(context, object)?.defs[0]?.node;
				const value = table?.type === 'VariableDeclarator' && written(table.init);
				if (value?.type !== 'ObjectExpression' || !value.properties.some((each) => each.type === 'Property' && !each.computed)) return;
				// Asked for in the same function, or a key that comes from the table itself.
				let around = parent;
				while (around.parent && !isFunction(around)) around = around.parent;
				const text = context.sourceCode.getText(around);
				const key = context.sourceCode.getText(property);
				if (text.includes(`Object.hasOwn(${object.name}, ${key})`)) return;
				if (text.includes(` ${key} of Object.keys(${object.name}))`) || text.includes(` ${key} in ${object.name})`)) return;
				report(node, { table: object.name });
			}
		})
	)
};
