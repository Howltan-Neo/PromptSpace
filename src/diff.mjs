function sourceLines(value) {
  const text = String(value ?? '');
  if (text === '') return [];
  return text.split(/\r\n|\n|\r/u);
}

function operationsFor(before, after) {
  const left = sourceLines(before);
  const right = sourceLines(after);
  const n = left.length;
  const m = right.length;
  const editLimit = 600;
  if (Math.abs(n - m) > editLimit || n + m > 2 * editLimit) {
    let prefix = 0;
    while (prefix < n && prefix < m && left[prefix] === right[prefix]) prefix += 1;
    let suffix = 0;
    while (suffix < n - prefix && suffix < m - prefix && left[n - suffix - 1] === right[m - suffix - 1]) suffix += 1;
    return [
      ...left.slice(0, prefix).map((line) => ({ type: 'equal', line })),
      ...left.slice(prefix, n - suffix).map((line) => ({ type: 'delete', line })),
      ...right.slice(prefix, m - suffix).map((line) => ({ type: 'insert', line })),
      ...left.slice(n - suffix).map((line) => ({ type: 'equal', line })),
    ];
  }
  const vector = new Map([[1, 0]]);
  const trace = [];
  for (let distance = 0; distance <= Math.min(n + m, editLimit); distance += 1) {
    trace.push(new Map(vector));
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      let x;
      if (diagonal === -distance || (diagonal !== distance && (vector.get(diagonal - 1) ?? -Infinity) < (vector.get(diagonal + 1) ?? -Infinity))) {
        x = vector.get(diagonal + 1) ?? 0;
      } else {
        x = (vector.get(diagonal - 1) ?? 0) + 1;
      }
      let y = x - diagonal;
      while (x < n && y < m && left[x] === right[y]) {
        x += 1;
        y += 1;
      }
      vector.set(diagonal, x);
      if (x >= n && y >= m) return backtrack(trace, left, right, n, m);
    }
  }
  let prefix = 0;
  while (prefix < n && prefix < m && left[prefix] === right[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && left[n - suffix - 1] === right[m - suffix - 1]) suffix += 1;
  return [
    ...left.slice(0, prefix).map((line) => ({ type: 'equal', line })),
    ...left.slice(prefix, n - suffix).map((line) => ({ type: 'delete', line })),
    ...right.slice(prefix, m - suffix).map((line) => ({ type: 'insert', line })),
    ...left.slice(n - suffix).map((line) => ({ type: 'equal', line })),
  ];
}

function backtrack(trace, left, right, n, m) {
  const edits = [];
  let x = n;
  let y = m;
  for (let distance = trace.length - 1; distance >= 0; distance -= 1) {
    const vector = trace[distance];
    const diagonal = x - y;
    const previousDiagonal = diagonal === -distance || (diagonal !== distance && (vector.get(diagonal - 1) ?? -Infinity) < (vector.get(diagonal + 1) ?? -Infinity))
      ? diagonal + 1
      : diagonal - 1;
    const previousX = vector.get(previousDiagonal) ?? 0;
    const previousY = previousX - previousDiagonal;
    while (x > previousX && y > previousY) {
      edits.push({ type: 'equal', line: left[x - 1] });
      x -= 1;
      y -= 1;
    }
    if (distance === 0) break;
    if (x === previousX) {
      edits.push({ type: 'insert', line: right[y - 1] });
      y -= 1;
    } else {
      edits.push({ type: 'delete', line: left[x - 1] });
      x -= 1;
    }
  }
  return edits.reverse();
}

function hash(value) {
  let state = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    state ^= value.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }
  return (state >>> 0).toString(36);
}

export function diffLines(before, after) {
  const operations = operationsFor(before, after);
  const blocks = [];
  let oldLine = 1;
  let newLine = 1;
  let current = null;

  const finishBlock = () => {
    if (!current) return;
    const fingerprint = `${current.oldStart}:${current.newStart}:${current.removed.join('\n')}:${current.added.join('\n')}`;
    blocks.push({ ...current, id: `change-${blocks.length + 1}-${hash(fingerprint)}` });
    current = null;
  };

  for (const operation of operations) {
    if (operation.type === 'equal') {
      finishBlock();
      oldLine += 1;
      newLine += 1;
      continue;
    }
    if (!current) current = { oldStart: oldLine, newStart: newLine, removed: [], added: [] };
    if (operation.type === 'delete') {
      current.removed.push(operation.line);
      oldLine += 1;
    } else {
      current.added.push(operation.line);
      newLine += 1;
    }
  }
  finishBlock();
  return blocks;
}

function accepted(value) {
  if (typeof value === 'boolean') return value;
  if (value === undefined || value === null) return true;
  if (value === 'accept') return true;
  if (value === 'reject') return false;
  throw new TypeError(`Invalid change decision: ${String(value)}`);
}

export function validateDiffDecisions(blocks, decisions = {}) {
  const knownIds = new Set((blocks ?? []).map((block) => block.id));
  const unknown = Object.keys(decisions ?? {}).filter((id) => !knownIds.has(id));
  if (unknown.length) throw new RangeError(`Unknown change block: ${unknown.join(', ')}`);
  const normalized = {};
  for (const block of blocks ?? []) normalized[block.id] = accepted(decisions?.[block.id]);
  return normalized;
}

export function applyDiff(before, after, decisions = {}) {
  const oldLines = sourceLines(before);
  const newLines = sourceLines(after);
  const blocks = diffLines(before, after);
  const normalizedDecisions = validateDiffDecisions(blocks, decisions);
  const result = [];
  let oldCursor = 1;
  let added = 0;
  let removed = 0;
  let acceptedBlocks = 0;
  let rejectedBlocks = 0;

  for (const block of blocks) {
    result.push(...oldLines.slice(oldCursor - 1, block.oldStart - 1));
    if (normalizedDecisions[block.id]) {
      result.push(...block.added);
      added += block.added.length;
      removed += block.removed.length;
      acceptedBlocks += 1;
    } else {
      result.push(...block.removed);
      rejectedBlocks += 1;
    }
    oldCursor = block.oldStart + block.removed.length;
  }
  result.push(...oldLines.slice(oldCursor - 1));

  return {
    body: result.join('\n'),
    decisions: normalizedDecisions,
    stats: {
      changedBlocks: blocks.length,
      acceptedBlocks,
      rejectedBlocks,
      additions: added,
      deletions: removed,
      totalAdditions: blocks.reduce((sum, block) => sum + block.added.length, 0),
      totalDeletions: blocks.reduce((sum, block) => sum + block.removed.length, 0),
    },
  };
}
