# Marketplace registry

```mermaid
flowchart LR
  Validate --> Build
  Validate --> Gate
  Publish --> Build
  Publish --> Ranking
  Stats --> Upload
  Build --> Inputs["Base, entries, reserved IDs, official screenshots, schemas"]
  Build --> Lib["marketplace-lib · Git history, categories, shelves, IDs"]
  Build --> Output["dist v1 and v2"]
  Gate["check-v1-gate"] --> Output
  Gate --> Lib
  Gate --> Live["Live v1"]
  Lib --> V1["v1 · projection, byte comparison, retry policy"]
  Lib --> Assets["assets · images, icons, Markdown, orphans"]
  Assets --> Files["icons, screenshots, overview"]
  Publish --> Changed["changed-assets · compare MD5 and ETags"]
  Changed --> Files
  Publish --> Upload["r2-upload · bounded retries"]
  Stats["build-stats · install totals"] --> PostHog["posthog · query transport"]
  Ranking["build-ranking · recent installs"] --> PostHog
  Build --> RankingData["Optional ranking snapshot"]
  Ranking --> RankingData
```

The marketplace and asset suites exercise the existing library exports. Capacity tests run the build and validate both schemas. Changed-assets, PostHog and R2 tests cover their respective scripts with local substitutes.

## Five changes in implementation order

History counts use non-merge commits touching each path through fork main 115151a. The build changed 11 times and consumes both contracts below. The library and marketplace tests each changed eight times. Within this tie, start with small changes and isolate the largest responsibility last.

1. The Git integration test rejected a valid UTC spelling on Git 2.43. Accept the two exact UTC forms and pin preservation of the original offset.
2. Both orphan checks repeated missing-directory handling, filtering and sorting. Share that operation across the two callers.
3. Separate image and overview cases from Git, ranking and projection tests.
4. Move the frozen v1 byte scanner, projection and gate policy together.
5. Keep file reads, image parsing and Markdown validation together in assets.

Review against fork/main found no reverse imports or layer bypass. The build owns orchestration. Single-caller binary decoders and JSON scanners implement distinct formats. No new service or interface is needed. Both leaf modules re-export through the original library path.

## Evidence

| Metric | 115151a | After |
|---|---:|---:|
| Node tests passed / total | 46 / 47 | 49 / 49 |
| R2 retry suite run separately at baseline | pass | pass |
| Local module cycles by import inspection | 0 | 0 |
| Tracked text files over 500 lines | 3 | 1 |
| Largest text file in lines | 1111 | 1111 |
| Largest script or test in lines | 792 | 419 |
| Library exports | 26 | 26 |

Run npm ci, npm run build and npm test with full Git history. Both generated catalogs matched baseline SHA-256 hashes after each step. The remaining oversized file is package-lock.json. Splitting npm's generated dependency graph would break installation from the lock.

> [!WARNING]
> npm run gate:v1 returned the same failure before and after. The live registry includes changes and entries absent from the fork. No catalog changes or policy exceptions were applied. The subsequent remote source liveness sweep was not run locally.
