import { execFileSync } from "node:child_process";

export {
  SCREENSHOT_MAX_BYTES,
  SCREENSHOT_MIN_WIDTH,
  OVERVIEW_MAX_CHARS,
  inspectImage,
  validateScreenshotReference,
  findOrphanScreenshotFiles,
  checkOverviewMarkdown,
  normalizeOverviewText,
  validateOverviewReference,
  findOrphanOverviewFiles,
  validateAndRewriteIcon,
} from "./assets.mjs";

export {
  V1_ENTRY_FIELDS,
  V1_TOP_LEVEL_FIELDS,
  projectV1Entry,
  projectV1Manifest,
  extractV1EntryBytes,
  compareV1EntryBytes,
  v1GateDisposition,
  fetchMarketplaceText,
} from "./v1.mjs";

export function pullRequestEntryFiles(root, event, run = execFileSync) {
  if (event.pull_request === undefined) return [];
  const baseSha = event.pull_request.base?.sha;
  const headSha = event.pull_request.head?.sha;
  if (typeof baseSha !== "string" || typeof headSha !== "string") {
    throw new Error("The pull request event has no base or head commit.");
  }

  return run(
    "git",
    [
      "-C",
      root,
      "diff",
      "--name-only",
      "--diff-filter=AMR",
      `${baseSha}...${headSha}`,
      "--",
      ":(glob)entries/*.json",
    ],
    { encoding: "utf8", timeout: 30_000 },
  )
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function checkRequiredCategories(entryRecords, changedEntryFiles) {
  const changed = new Set(
    changedEntryFiles.map((file) => file.replaceAll("\\", "/")),
  );
  const errors = [];
  const warnings = [];

  for (const { entry, file } of entryRecords) {
    if (typeof entry.category === "string" && entry.category.length > 0) {
      continue;
    }
    const normalizedFile = `entries/${file}`;
    if (changed.has(normalizedFile)) errors.push(normalizedFile);
    else warnings.push(normalizedFile);
  }

  return { errors: errors.sort(), warnings: warnings.sort() };
}

function timeValue(value) {
  const time = Date.parse(value ?? "");
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

export function parseEntryAddedDates(output) {
  const dates = new Map();
  let commitDate;
  for (const rawLine of output.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("date:")) {
      commitDate = line.slice("date:".length);
      continue;
    }
    const match = line.match(/^entries\/([^/]+)\.json$/);
    if (match !== null && commitDate !== undefined) {
      dates.set(match[1], commitDate);
    }
  }
  return dates;
}

export function readEntryAddedDates(root) {
  const shallow = execFileSync(
    "git",
    ["-C", root, "rev-parse", "--is-shallow-repository"],
    { encoding: "utf8", timeout: 30_000 },
  ).trim();
  if (shallow === "true") {
    throw new Error(
      "The repository is shallow. The build needs full Git history for entry publication dates.",
    );
  }

  const output = execFileSync(
    "git",
    [
      "-C",
      root,
      "log",
      "--diff-filter=A",
      "--no-renames",
      "--format=date:%cI",
      "--name-only",
      "--",
      "entries/",
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
  return parseEntryAddedDates(output);
}

const COLLECTION_SIZE = 8;
const TRENDING_MIN_RECENT_INSTALLS = 5;
const TRENDING_GRAVITY = 1.5;
const DAY_MS = 86_400_000;

function newestFirst(left, right) {
  return (
    timeValue(right.publishedAt) - timeValue(left.publishedAt) ||
    left.id.localeCompare(right.id)
  );
}

/**
 * Fill each collection that has an empty `pluginIds` array with eight
 * entries: the top trending ones, then the newest.
 *
 * Trending is Hacker News style gravity: installs in the last 14 days divided
 * by a power of age, so a new plugin with a few installs can outrank an older
 * one with many, and every plugin fades out gradually instead of dropping off
 * at a cutoff. Without ranking data the fill is the eight newest entries.
 */
export function fillEmptyCollections(
  collections,
  plugins,
  ranking = null,
  now = Date.now(),
) {
  const trending = plugins
    .map((plugin) => {
      const recent = ranking?.plugins[plugin.id]?.installs14d ?? 0;
      const ageDays = Math.max(0, (now - timeValue(plugin.publishedAt)) / DAY_MS);
      return { plugin, recent, score: recent / (ageDays + 2) ** TRENDING_GRAVITY };
    })
    .filter(({ recent }) => recent >= TRENDING_MIN_RECENT_INSTALLS)
    .sort(
      (left, right) =>
        right.score - left.score || newestFirst(left.plugin, right.plugin),
    )
    .map(({ plugin }) => plugin);
  const fallbackIds = [
    ...new Set(
      [...trending, ...[...plugins].sort(newestFirst)].map((plugin) => plugin.id),
    ),
  ].slice(0, COLLECTION_SIZE);

  return collections.map((collection) =>
    Array.isArray(collection.pluginIds) && collection.pluginIds.length === 0
      ? { ...collection, pluginIds: fallbackIds }
      : collection,
  );
}

/**
 * Order categories by the summed 30-day installs of their entries. Ties and
 * missing ranking data keep the base order.
 */
export function orderCategories(categories, plugins, ranking) {
  const installs = new Map();
  for (const plugin of plugins) {
    if (plugin.category === undefined) continue;
    const recent = ranking?.plugins[plugin.id]?.installs30d ?? 0;
    installs.set(plugin.category, (installs.get(plugin.category) ?? 0) + recent);
  }
  return [...categories].sort(
    (left, right) => (installs.get(right.id) ?? 0) - (installs.get(left.id) ?? 0),
  );
}

export function reservedPluginIdProblem(id, reserved) {
  if (typeof id !== "string") return undefined;
  if (id.startsWith(reserved.reservedPrefix)) {
    return `The id "${id}" starts with "${reserved.reservedPrefix}", which is reserved for plugins bundled with BB.`;
  }
  if (reserved.bundledPluginIds.includes(id)) {
    return `The id "${id}" belongs to a plugin bundled with BB. Rename the package so the plugin gets a different id.`;
  }
  return undefined;
}
