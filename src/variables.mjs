const PLACEHOLDER = /\{\{\s*([\p{L}_][\p{L}\p{N}_.-]*)(\?)?(?:\|([^{}]*))?\s*\}\}/gu;

export function parseVariables(template) {
  const variables = new Map();
  for (const match of String(template ?? '').matchAll(PLACEHOLDER)) {
    const name = match[1];
    const defaultValue = match[3]?.trim();
    const required = match[2] !== '?' && match[3] === undefined;
    if (!variables.has(name)) variables.set(name, { name, defaultValue, required });
  }
  return [...variables.values()];
}

export function renderTemplate(template, values = {}, { strict = false } = {}) {
  const variables = parseVariables(template);
  const normalizedValues = values instanceof Map ? Object.fromEntries(values) : (values ?? {});
  const missing = variables.filter((variable) => {
    if (!variable.required) return false;
    const value = Object.hasOwn(normalizedValues, variable.name) ? normalizedValues[variable.name] : undefined;
    return value === null || value === undefined || String(value).trim() === '';
  }).map((variable) => variable.name);

  if (strict && missing.length) {
    throw new TypeError(`Required template values are missing: ${missing.join(', ')}`);
  }

  const text = String(template ?? '').replace(PLACEHOLDER, (whole, name, optionalMark, defaultText) => {
    const provided = Object.hasOwn(normalizedValues, name) ? normalizedValues[name] : undefined;
    if (provided !== undefined && provided !== null && String(provided).trim() !== '') return String(provided);
    if (defaultText !== undefined) return defaultText.trim();
    if (optionalMark === '?') return '';
    return whole;
  });

  return { text, missing, variables };
}
