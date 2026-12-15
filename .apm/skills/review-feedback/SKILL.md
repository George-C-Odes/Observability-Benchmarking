---
name: review-feedback
description: "Work through review feedback on an open pull request: verify each comment, fix confirmed findings together with their siblings, reply on every open thread, and propose guards for finding classes that could recur. Use when asked to address, answer, or go through comments from people or review bots (CodeRabbit, Copilot, Codex, Greptile, Claude, Sonar, code scanning)."
---

# Review Feedback

This skill handles one round of feedback that others left on a pull request. To review a diff yourself, use `change-review` instead.

## 1. Collect every source

Feedback for the current head arrives in four places. Read all of them:

- unresolved review threads, including outdated ones;
- review bodies, where some bots put findings that have no line anchor;
- conversation comments on the pull request;
- failed checks, and new code-scanning or Sonar issues on the changed lines.

Skip resolved threads and threads whose latest reply already records a resolution, so nothing is answered twice. Group comments that share a root cause, also when different bots raised them.

Without `--paginate`, each call returns only its first page: 30 items for REST, the `first` count for GraphQL. `gh` follows one cursor per query, so the thread query pages through the threads and reads the first 100 comments of each, the API's page maximum.

```bash
# Set PR to the pull request number first, for example: PR=687
gh api graphql --paginate -F owner='{owner}' -F name='{repo}' -F pr="$PR" -f query='
  query($owner: String!, $name: String!, $pr: Int!, $endCursor: String) {
    repository(owner: $owner, name: $name) { pullRequest(number: $pr) {
      reviewThreads(first: 100, after: $endCursor) {
        pageInfo { hasNextPage endCursor }
        nodes { id isResolved isOutdated path line
          comments(first: 100) { totalCount nodes { databaseId author { login } body } } } } } } }' \
  --jq '.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not)'
gh api --paginate "repos/{owner}/{repo}/pulls/$PR/reviews" --jq '.[] | select(.body != "") | {id, by: .user.login, state, body}'
gh api --paginate "repos/{owner}/{repo}/issues/$PR/comments" --jq '.[] | {id, by: .user.login, body}'
gh pr checks "$PR"
```

A thread whose `totalCount` is over 100 has later comments, its latest reply among them. Read all of its comments by the thread's `id`:

```bash
gh api graphql --paginate -F id="$THREAD_ID" -f query='
  query($id: ID!, $endCursor: String) {
    node(id: $id) { ... on PullRequestReviewThread {
      comments(first: 100, after: $endCursor) {
        pageInfo { hasNextPage endCursor }
        nodes { databaseId author { login } body } } } } }' \
  --jq '.data.node.comments.nodes[]'
```

## 2. Verify before changing anything

Handle every item as evidence under `ci-report-safety` reference 06: confirm it on the latest head, then sort it into a confirmed defect, optional robustness, a false positive, or a question. A suggested patch shows what the reviewer means; write the fix that fits the surrounding code.

## 3. Fix the confirmed defects

- Give each fix a test or check that fails without it, using the mutation and planted-input practice in `focused-validation`.
- Run the sibling search that `AGENTS.md` requires before committing, and note where you searched.
- Run every check that covers the touched files, not only the one that reported the finding.
- Validate with `focused-validation`, then push.

## 4. Reply on every open thread

After the push, answer each thread you collected, including the ones you decline:

- the commit SHA that addresses it, or that no change was made;
- what changed, or the evidence that the comment does not apply;
- how the fix was verified: the command and its result.

Answer findings from review bodies and conversation comments in one pull request comment that lists each of them. Resolving threads and dismissing reviews or alerts is the user's decision; reference 06 sets the conditions for alert dismissals.

```bash
# COMMENT_ID is the databaseId of the thread's first comment; BODY holds the reply text.
gh api --method POST "repos/{owner}/{repo}/pulls/$PR/comments/$COMMENT_ID/replies" -f body="$BODY"
```

CodeRabbit stores what it learns from replies in its own service, which no other tool reads. A lesson that should guide every agent belongs in the repository, through the next step.

## 5. Prevent recurrence

For each finding class that could come back, propose the cheapest guard that would have caught it: a test or policy assertion first, then a lint or gate rule, and guidance in its owning file (the ownership table in `docs/AGENT_KIT.md`) only when the class cannot be checked mechanically. Add a guard once the user agrees.

## Report

End the round with the threads answered per reviewer, the commits pushed, the validation that ran, the items declined or still open and why, and the proposed guards.
