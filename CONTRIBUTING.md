# Contributing to Nogy

This repository is source-available under the [nogy Community License](LICENSE.md).
NogyLabs Ltd currently accepts contributions only from approved collaborators.
We are not accepting outside contributions at this time.

## Workflow for approved collaborators

1. Start from `main`. Use a `feature/*` branch for new work or a `bugfix/*`
   branch for a fix. Keep each branch focused on one change.
2. Follow the repository’s formatting and lint rules. Use conventional commit
   messages such as `feat:`, `fix:` or `chore:`.
3. Sign off every commit under the Developer Certificate of Origin (DCO).
   Use `git commit -s` to add a `Signed-off-by:` line confirming you have
   the right to submit the change.
4. Open a pull request targeting `main`. Describe the change and how you
   tested it. Wait for the required checks to pass and a maintainer to
   approve the change before merging.

Release automation manages `release/*` branches and version tags.

## Reporting security issues

Report vulnerabilities privately to [security@nogylabs.com](mailto:security@nogylabs.com).
Do not include vulnerability details in public issues or pull requests.
