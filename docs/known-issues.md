# Known issues

Defects the reviewer found that the change did not introduce. Append only. The
reviewer adds a row when it marks a finding `pre-existing`. The writer does not edit
this file.

| Found | Defect | Where | Evidence | Status |
|---|---|---|---|---|
| | | `file:line` | <!-- review report link or eval case --> | open, fixed in <PR>, or accepted |

## Rules

- A pre-existing finding never blocks a merge. It lands here instead.
- A row leaves the open set when a change fixes it, and that change links the row.
- An empty table is normal for a project with no review history yet.
- A defect that repeats here is a candidate for the eval set: it is a real miss the
  reviewer can be scored against.
