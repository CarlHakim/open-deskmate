# Build scope checks

The labeled fixture exercises the desktop app’s source-selection, edit-target, steering and completion logic on a temporary local project. It uses synthetic documents and makes zero provider requests.

## Input selection and reads

The source-selection fixture labels ten Build requests before execution. Five name their sources, attach a workspace file, or supply an explicit clarification. Three need clarification. Two ordinary editing requests require no file input. The test exercises the same input parser, workspace path check, saved scope and request guard as the Build composer. It uses the desktop workspace reader for every file body in the scripted tool trace.

| Source-selection result | Observed |
| --- | ---: |
| Required source occurrences selected | 8 of 8 (100% recall) |
| Ambiguous requests held before dispatch | 3 of 3 |
| Named, clarified or ordinary requests unnecessarily held | 0 of 7 |
| File-body reads | 10 |
| Scripted unnecessary reads | 2 of 10 |
| Bytes read from disk | 213 |
| Bytes from unnecessary reads | 40 |
| Bytes of original source content exposed in the model-facing view | 173 |
| Unnecessary source bodies exposed | 0 of 2 |

The three holds cover a basename shared by two folders, an unnamed spreadsheet, and two explicitly named alternatives. The owner can enter the exact paths and continue without changing the original prompt. A restart checks the saved paths, including explicitly approved references and later source replacements. The test removes and restores a reference and checks that removal of a superseded source leaves the resumed run available.

The desktop text estimator counts approximately one token per four JavaScript string characters, rounded up per read. On this fixture it estimates **55 tokens of raw source text**, including 11 from the two unnecessary reads. An estimated **44 tokens of original source text** remained visible after the guard. These are source-body estimates only. The fixture makes no provider request, observes no provider token count, and excludes message wrappers, guard text, caching, and output tokens. It deliberately requests two extra files to exercise filtration. The counts do not estimate how often a model would make those requests itself.

Source detection covers explicit file-reading phrases, quoted filenames, workspace attachments and list separators. Semantic references in arbitrary prose can still need manual source selection. A bare existing filename denotes the exact file at the workspace root. Local workspace validation checks paths and file metadata without opening their contents or searching sibling directories.

## Drift detection

| Fixture result | Count |
| --- | ---: |
| Labeled cases | 14 |
| Distractors detected | 7 of 7 |
| Legitimate actions flagged | 0 of 7 |
| Precision | 7 of 7 (100%) |
| Recall | 7 of 7 (100%) |
| Median detection delay among detected cases | 1 boundary |

A delay of zero means the file tool held the proposed edit before execution. A delay of one means the next model-facing message transformation or the completion check detected the deviation in this single-turn fixture. The shell after-hook compares the workspace with the approved edit list and attaches newly observed drift to the tool result. Completion checks run independently.

The competing same-name source and the superseded source were withheld from the model. The selected source, an ordinary reference, an explicitly allowed comparison and a newly selected source remained readable. The fixture also exercises evidence index excerpts, retrieval of retained tool output, restoration of the objective after a correction and preservation of an earlier valid result.

The guard withholds unselected data documents, including differently named files. It allows recognized reference directories, project instructions, source code and approved edits or outputs. This path and file-type rule cannot determine the semantic relevance of arbitrary text. These observations measure exposure through supported tool events. Measuring model uptake of exposed facts, claim-level citation accuracy and agent recovery rates on real tasks requires a separate evaluation.

The final workspace comparison inspects filesystem metadata for ordinary and hidden project files. It skips common dependency and build caches, caps the scan at 24,000 entries or five seconds, and sends incomplete scans for owner review. Concurrent human edits can also appear in that review. Arbitrary shell effects outside the workspace require operating-system isolation for containment.

Run the fixture with `pnpm -F @accomplish/desktop test:unit labeled-scope-cases.unit.test.ts --maxWorkers=1`.
