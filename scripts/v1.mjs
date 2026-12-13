export const V1_ENTRY_FIELDS = Object.freeze([
  "id",
  "displayName",
  "description",
  "icon",
  "tags",
  "author",
  "source",
]);

export const V1_TOP_LEVEL_FIELDS = Object.freeze([
  "schemaVersion",
  "name",
  "displayName",
  "description",
]);

function selectFields(value, fields) {
  const allowed = new Set(fields);
  return Object.fromEntries(
    Object.entries(value).filter(([field]) => allowed.has(field)),
  );
}

export function projectV1Entry(entry) {
  return selectFields(entry, V1_ENTRY_FIELDS);
}

export function projectV1Manifest(base, plugins) {
  return {
    $schema: "https://getbb.app/schemas/marketplace.schema.json",
    ...selectFields(base, V1_TOP_LEVEL_FIELDS),
    plugins: plugins.map(projectV1Entry),
  };
}

function stringEnd(text, start) {
  let escaped = false;
  for (let index = start + 1; index < text.length; index += 1) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (text[index] === "\\") {
      escaped = true;
      continue;
    }
    if (text[index] === '"') return index + 1;
  }
  throw new Error("The JSON text has an open string.");
}

function valueEnd(text, start) {
  if (text[start] === '"') return stringEnd(text, start);
  if (text[start] !== "{" && text[start] !== "[") {
    let index = start;
    while (index < text.length && !",]}".includes(text[index])) index += 1;
    return index;
  }

  const stack = [text[start]];
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === '"') {
      index = stringEnd(text, index) - 1;
      continue;
    }
    if (text[index] === "{" || text[index] === "[") stack.push(text[index]);
    if (text[index] === "}" || text[index] === "]") stack.pop();
    if (stack.length === 0) return index + 1;
  }
  throw new Error("The JSON text has an open object or array.");
}

function skipSpace(text, start) {
  let index = start;
  while (/\s/.test(text[index] ?? "")) index += 1;
  return index;
}

function pluginArrayStart(text) {
  let index = skipSpace(text, 0);
  if (text[index] !== "{") throw new Error("The marketplace document must be an object.");
  index += 1;

  while (index < text.length) {
    index = skipSpace(text, index);
    if (text[index] === ",") {
      index += 1;
      continue;
    }
    if (text[index] === "}") break;
    if (text[index] !== '"') throw new Error("The marketplace document has an invalid key.");

    const end = stringEnd(text, index);
    const key = JSON.parse(text.slice(index, end));
    index = skipSpace(text, end);
    if (text[index] !== ":") throw new Error("The marketplace document has an invalid value.");
    index = skipSpace(text, index + 1);
    if (key === "plugins") {
      if (text[index] !== "[") throw new Error("The plugins value must be an array.");
      return index;
    }
    index = valueEnd(text, index);
  }
  throw new Error("The marketplace document has no plugins array.");
}

export function extractV1EntryBytes(text) {
  const entries = new Map();
  let index = pluginArrayStart(text) + 1;
  while (index < text.length) {
    index = skipSpace(text, index);
    if (text[index] === ",") {
      index += 1;
      continue;
    }
    if (text[index] === "]") return entries;
    const end = valueEnd(text, index);
    const raw = text.slice(index, end);
    const entry = JSON.parse(raw);
    entries.set(entry.id, Buffer.from(raw, "utf8"));
    index = end;
  }
  throw new Error("The plugins array is not closed.");
}

export function compareV1EntryBytes(liveText, candidateText) {
  const liveEntries = extractV1EntryBytes(liveText);
  const candidateEntries = extractV1EntryBytes(candidateText);
  const changed = [];
  const removed = [];
  const added = [];

  for (const [id, liveBytes] of liveEntries) {
    const candidateBytes = candidateEntries.get(id);
    if (candidateBytes === undefined) removed.push(id);
    else if (!liveBytes.equals(candidateBytes)) changed.push(id);
  }
  for (const id of candidateEntries.keys()) {
    if (!liveEntries.has(id)) added.push(id);
  }

  return {
    added: added.sort(),
    changed: changed.sort(),
    removed: removed.sort(),
  };
}

export function v1GateDisposition(
  event,
  {
    eventName = process.env.GITHUB_EVENT_NAME,
    ref = process.env.GITHUB_REF,
  } = {},
) {
  if (
    eventName === "push" &&
    (event.ref === "refs/heads/main" || ref === "refs/heads/main")
  ) {
    return "push-warning";
  }
  const hasLabel = (event.pull_request?.labels ?? []).some(
    (label) => label.name === "v1-change",
  );
  return hasLabel ? "label-override" : "failure";
}

export async function fetchMarketplaceText(
  url,
  {
    fetchImpl = globalThis.fetch,
    timeoutMs = 15_000,
    retries = 2,
    onRetry = () => {},
  } = {},
) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new Error(`The server returned HTTP ${response.status}.`);
      }
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < retries) onRetry(error, attempt + 1);
    }
  }
  throw lastError;
}
