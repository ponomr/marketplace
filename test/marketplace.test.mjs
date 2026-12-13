import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkRequiredCategories,
  compareV1EntryBytes,
  fetchMarketplaceText,
  fillEmptyCollections,
  orderCategories,
  parseEntryAddedDates,
  projectV1Entry,
  projectV1Manifest,
  pullRequestEntryFiles,
  readEntryAddedDates,
  reservedPluginIdProblem,
  v1GateDisposition,
} from "../scripts/marketplace-lib.mjs";

const testRoot = dirname(fileURLToPath(import.meta.url));
const fixtureRoot = join(testRoot, "fixtures");

function readText(relativePath) {
  return readFileSync(join(fixtureRoot, relativePath), "utf8");
}

function readJson(relativePath) {
  return JSON.parse(readText(relativePath));
}

function runGit(root, args, options = {}) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    ...options,
  }).trim();
}

test("the v1 projection stays unchanged when a v2 entry has dates", () => {
  const source = readJson("projection/source-entry.json");
  const expected = readJson("projection/v1-entry.json");
  assert.deepEqual(projectV1Entry(source), expected);

  const manifest = projectV1Manifest(
    {
      schemaVersion: 1,
      name: "test",
      displayName: "Test",
      description: "A test marketplace.",
      categories: [{ id: "utilities" }],
      collections: [],
    },
    [source],
  );
  assert.deepEqual(Object.keys(manifest), [
    "$schema",
    "schemaVersion",
    "name",
    "displayName",
    "description",
    "plugins",
  ]);
  assert.deepEqual(manifest.plugins, [expected]);
});

test("the v1 gate permits additions", () => {
  const result = compareV1EntryBytes(
    readText("gate/live.json"),
    readText("gate/added.json"),
  );
  assert.deepEqual(result, { added: ["gamma"], changed: [], removed: [] });
});

test("the v1 gate finds a changed entry", () => {
  const result = compareV1EntryBytes(
    readText("gate/live.json"),
    readText("gate/changed.json"),
  );
  assert.deepEqual(result.changed, ["alpha"]);
  assert.deepEqual(result.removed, []);
});

test("the v1 gate finds a removed entry", () => {
  const result = compareV1EntryBytes(
    readText("gate/live.json"),
    readText("gate/removed.json"),
  );
  assert.deepEqual(result.changed, []);
  assert.deepEqual(result.removed, ["beta"]);
});

test("the v1 gate finds a byte format change", () => {
  const result = compareV1EntryBytes(
    readText("gate/live.json"),
    readText("gate/reformatted.json"),
  );
  assert.deepEqual(result.changed, ["alpha", "beta"]);
});

test("the v1-change label permits v1 entry changes", () => {
  const event = {
    pull_request: { labels: [{ name: "v1-change" }] },
  };
  assert.equal(
    v1GateDisposition(event, { eventName: "pull_request" }),
    "label-override",
  );
});

test("a push to main uses the warning policy", () => {
  const event = { ref: "refs/heads/main" };
  assert.equal(
    v1GateDisposition(event, { eventName: "push" }),
    "push-warning",
  );
});

test("the marketplace fetch retries twice", async () => {
  let calls = 0;
  const text = await fetchMarketplaceText("https://getbb.app/test.json", {
    timeoutMs: 100,
    fetchImpl: async (_url, options) => {
      calls += 1;
      assert.ok(options.signal instanceof AbortSignal);
      if (calls < 3) return { ok: false, status: 503 };
      return { ok: true, text: async () => "ready" };
    },
  });
  assert.equal(text, "ready");
  assert.equal(calls, 3);
});

test("the category rule fails only changed files", () => {
  const records = readJson("categories/entries.json");
  const result = checkRequiredCategories(records, [
    "entries/changed.json",
    "entries/ready.json",
  ]);
  assert.deepEqual(result.errors, ["entries/changed.json"]);
  assert.deepEqual(result.warnings, ["entries/old.json"]);
});

test("the pull request diff returns added and modified entry files", () => {
  const root = mkdtempSync(join(tmpdir(), "marketplace-git-test-"));
  try {
    runGit(root, ["init", "--quiet"]);
    runGit(root, ["config", "user.email", "test@example.com"]);
    runGit(root, ["config", "user.name", "Test User"]);
    mkdirSync(join(root, "entries"));
    writeFileSync(join(root, "entries", "changed.json"), "{}\n");
    writeFileSync(join(root, "entries", "removed.json"), "{}\n");
    writeFileSync(join(root, "entries", "unchanged.json"), "{}\n");
    runGit(root, ["add", "entries"]);
    runGit(root, ["commit", "--quiet", "-m", "Add entries"]);
    const base = runGit(root, ["rev-parse", "HEAD"]);

    writeFileSync(join(root, "entries", "changed.json"), '{"changed":true}\n');
    writeFileSync(join(root, "entries", "added.json"), "{}\n");
    rmSync(join(root, "entries", "removed.json"));
    runGit(root, ["add", "entries"]);
    runGit(root, ["commit", "--quiet", "-m", "Change entries"]);
    const head = runGit(root, ["rev-parse", "HEAD"]);

    const files = pullRequestEntryFiles(root, {
      pull_request: { base: { sha: base }, head: { sha: head } },
    });
    assert.deepEqual(files, ["entries/added.json", "entries/changed.json"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an empty collection gets eight newest entries", () => {
  const plugins = Array.from({ length: 10 }, (_, index) => ({
    id: `plugin-${index}`,
    publishedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
  }));
  const result = fillEmptyCollections(
    [{ id: "new", displayName: "New", pluginIds: [] }],
    plugins,
  );
  assert.deepEqual(result[0].pluginIds, [
    "plugin-9",
    "plugin-8",
    "plugin-7",
    "plugin-6",
    "plugin-5",
    "plugin-4",
    "plugin-3",
    "plugin-2",
  ]);
});

test("the collection fallback uses publishedAt and an id tie-break", () => {
  const plugins = [
    { id: "alpha", publishedAt: "2026-03-01T00:00:00Z" },
    { id: "beta", publishedAt: "2026-04-01T00:00:00Z" },
    { id: "charlie", publishedAt: "2026-04-01T00:00:00Z" },
    { id: "delta", publishedAt: "2026-01-01T00:00:00Z" },
  ];
  const result = fillEmptyCollections(
    [{ id: "new", displayName: "New", pluginIds: [] }],
    plugins,
  );
  assert.deepEqual(result[0].pluginIds, ["beta", "charlie", "alpha", "delta"]);
});

const NOW = Date.parse("2026-10-01T00:00:00Z");
const daysAgo = (days) => new Date(NOW - days * 86_400_000).toISOString();
const rankingOf = (counts) => ({
  plugins: Object.fromEntries(
    Object.entries(counts).map(([id, [installs14d, installs30d]]) => [
      id,
      { installs14d, installs30d },
    ]),
  ),
});

test("an empty collection ranks by trend, then fills newest", () => {
  const plugins = [
    { id: "old-quiet", publishedAt: daysAgo(300) },
    { id: "hot-new", publishedAt: daysAgo(3) },
    { id: "big-old", publishedAt: daysAgo(90) },
    { id: "too-few", publishedAt: daysAgo(1) },
    { id: "viral", publishedAt: daysAgo(2) },
    ...Array.from({ length: 6 }, (_, index) => ({
      id: `newest-${index}`,
      publishedAt: daysAgo(10 + index),
    })),
  ];
  const ranking = rankingOf({
    "hot-new": [8, 8],
    "big-old": [120, 300],
    "too-few": [4, 4],
    viral: [50, 50],
  });
  const [collection] = fillEmptyCollections(
    [{ id: "new-and-notable", displayName: "New & notable", pluginIds: [] }],
    plugins,
    ranking,
    NOW,
  );
  assert.deepEqual(collection, {
    id: "new-and-notable",
    displayName: "New & notable",
    pluginIds: [
      "viral",
      "hot-new",
      "big-old",
      "too-few",
      "newest-0",
      "newest-1",
      "newest-2",
      "newest-3",
    ],
  });
});

test("categories order by 30-day installs, then base order", () => {
  const categories = ["alpha", "beta", "gamma", "delta"].map((id) => ({
    id,
    displayName: id,
    description: id,
  }));
  const plugins = [
    { id: "a", category: "alpha" },
    { id: "b1", category: "beta" },
    { id: "b2", category: "beta" },
    { id: "g", category: "gamma" },
  ];
  const ranking = rankingOf({ a: [0, 5], b1: [0, 3], b2: [0, 4], g: [0, 1] });
  assert.deepEqual(
    orderCategories(categories, plugins, ranking).map(({ id }) => id),
    ["beta", "alpha", "gamma", "delta"],
  );
  assert.deepEqual(
    orderCategories(categories, plugins, null).map(({ id }) => id),
    ["alpha", "beta", "gamma", "delta"],
  );
});

test("the Git log parser keeps the first addition date", () => {
  const dates = parseEntryAddedDates([
    "date:2026-04-02T00:00:00Z",
    "",
    "entries/example.json",
    "date:2026-04-01T00:00:00Z",
    "",
    "entries/example.json",
  ].join("\n"));
  assert.equal(dates.get("example"), "2026-04-01T00:00:00Z");
});

test("the entry date parser preserves the Git UTC offset", () => {
  const dates = parseEntryAddedDates("date:2026-01-02T03:04:05+00:00\nentries/example.json");
  assert.equal(dates.get("example"), "2026-01-02T03:04:05+00:00");
});

test("a later entry edit does not change its first addition date", () => {
  const root = mkdtempSync(join(tmpdir(), "marketplace-date-test-"));
  try {
    runGit(root, ["init", "--quiet"]);
    runGit(root, ["config", "user.email", "test@example.com"]);
    runGit(root, ["config", "user.name", "Test User"]);
    mkdirSync(join(root, "entries"));
    writeFileSync(join(root, "entries", "example.json"), '{"version":1}\n');
    runGit(root, ["add", "entries/example.json"]);
    runGit(root, ["commit", "--quiet", "-m", "Add entry"], {
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: "2026-01-02T03:04:05+00:00",
        GIT_COMMITTER_DATE: "2026-01-02T03:04:05+00:00",
      },
    });

    writeFileSync(join(root, "entries", "example.json"), '{"version":2}\n');
    runGit(root, ["add", "entries/example.json"]);
    runGit(root, ["commit", "--quiet", "-m", "Edit entry"], {
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: "2026-02-03T04:05:06+00:00",
        GIT_COMMITTER_DATE: "2026-02-03T04:05:06+00:00",
      },
    });

    const dates = readEntryAddedDates(root);
    assert.match(dates.get("example"), /^2026-01-02T03:04:05(?:Z|\+00:00)$/);

    runGit(root, ["mv", "entries/example.json", "entries/renamed.json"]);
    runGit(root, ["commit", "--quiet", "-m", "Rename entry"], {
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: "2026-03-04T05:06:07+00:00",
        GIT_COMMITTER_DATE: "2026-03-04T05:06:07+00:00",
      },
    });
    const renamedDates = readEntryAddedDates(root);
    assert.match(renamedDates.get("renamed"), /^2026-03-04T05:06:07(?:Z|\+00:00)$/);
    assert.match(renamedDates.get("example"), /^2026-01-02T03:04:05(?:Z|\+00:00)$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("reserved plugin ids reject the bb-- prefix and bundled plugin ids", () => {
  const reserved = JSON.parse(
    readFileSync(join(testRoot, "..", "reserved-plugin-ids.json"), "utf8"),
  );
  assert.match(
    reservedPluginIdProblem("bb--notes", reserved),
    /reserved for plugins bundled with BB/,
  );
  assert.match(
    reservedPluginIdProblem("memory", reserved),
    /belongs to a plugin bundled with BB/,
  );
  assert.equal(reservedPluginIdProblem("bb-office", reserved), undefined);
  assert.equal(reservedPluginIdProblem("provider-usage", reserved), undefined);
  assert.match(
    reservedPluginIdProblem("docs", reserved),
    /belongs to a plugin bundled with BB/,
  );
  assert.equal(reservedPluginIdProblem(undefined, reserved), undefined);
  assert.equal(reservedPluginIdProblem(42, reserved), undefined);
});
