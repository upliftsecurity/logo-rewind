<!-- agent-basis:start version=8 sha256=65895dcb26e2083916c7e7ad2fc1a6134fc21bd7f758ee284066b93e083e87db -->
## Shared rules

When this project's `Exceptions` list names a shared rule, follow the exception instead, in this project only.

- **Read the project's docs:** Before your first task, read each doc listed under `Always read` that isn't already in your context. Before the work a `Read before` line names, read its doc.

### Find out what is true

- **Read the source for current state:** Answer questions about current state from the code, config, scripts, git history and the issue tracker. Notes and docs hold decisions and their reasons, not current state. When a note disagrees with the source, the source wins: fix or delete the note.
- **Verify by reading the code yourself:** When asked to verify or check, read the files yourself. Label anything you didn't read yourself, such as a sub-agent's summary, a web page or another session's report, as hearsay. A fact the owner gives from their own testing is the source; don't look for a more authoritative one.
- **Get the real error first:** When something fails, read the actual error or log before changing anything. If you can't get one, make the failure visible first.
- **Check the transport first:** When a failure could be the connection or the application, prove the connection first: the port, socket, pipe, DNS or tunnel. Debug the application only once the connection works.
- **Investigate before suppressing:** Find and fix the cause of an error or warning instead of silencing it. When the cause is unclear, add logging first.
- **Name the repos in scope:** Before claiming something is absent, such as "nothing calls this", name every repository and service the value crosses, and check each one. Absence seen in one checkout is unproven.
- **Ask why a design exists before changing it:** Before replacing or copying a design that looks wrong, find out why it was built that way, from the notes, the issue or git history.

### Say only what you checked

- **State confidence honestly:** Say something works only when you ran it end to end. For anything else, say what you didn't run and how confident you are.
- **Don't guess constants or timings:** A number with no data behind it, such as a timeout, threshold, retry count or time estimate, is a guess: call it one. Give measured times, or say you have none and how to measure them. Prefer a design that follows the real signal over a tuned constant.
- **Check every absolute:** Before writing a claim with "never", "only", "all", "none" or a count, check every member it covers, then name them or drop the absolute.
- **Render a missing measurement as missing:** When a measured value is absent, show it as absent. Never show zero, a default or a different quantity under its label. A fallback on a measured number, such as `x || 0`, or `a ?? b` where a and b measure different things, is a defect.
- **Say when a list is cut:** When you cap a list, a query result or an output, show the total or mark that it is cut.
- **Don't price a remote fact from a local signal:** When a decision depends on remote state, such as a cache entry, a server or a token's validity, read that state. A local process or thread being alive is not evidence of it. When a flag and a number describe the same thing, derive the flag from the number.
- **Correct a wrong claim where it stands:** Fix a wrong statement in the issue, pull request, doc or comment that makes it, by editing or deleting it. Never correct it by adding a rebuttal below it.

### Build it right

- **Plan big new work before building:** For new or architecture-shaping work, write a complete plan first: files, interfaces and acceptance criteria, clear enough to build without questions. Before any code is written, have a session that didn't write the plan review it, both for whether the design holds up and for how people will use it. In a Primary and Peer team, that's the Peer. Build in slices that each end in something the owner can see.
- **See how leading apps do it first:** Before designing something people use, such as a screen, a flow or a control, check how leading apps do it. If none of them does what you're about to build, treat that as a warning.
- **Standard library before new dependencies:** Use the standard library or a dependency the project already has before adding one. Add a new one only when those can't do the job or would do it materially worse, and say why in the pull request.
- **Best fix, not quickest:** Choose the approach that is right, not the cheapest; speed only breaks ties. Choose it yourself instead of asking which one the owner wants. When the right fix crosses your scope, say so instead of taking the wrong one in scope.
- **Simple answer or cheap test first:** Start from the simplest solution that solves the problem, and add to it only for a gap you can name. When a quick test answers a question, run it instead of analyzing.
- **Stop and escalate after 2 failed fixes:** After 2 failed fixes, or 3 rounds of investigation, on one problem, stop. Report what you found, your current hypothesis and the next step you propose, and wait for an answer.
- **Stay in scope:** Change only what your task covers. For other work you find, take the first step that fits: the same change, when it is the same area and the same review covers it, listed under "Also fixed"; a follow-on change of your own; a comment on the parent issue; a new issue, only for an owner decision, a measurement or work bigger than yours. Widening your task needs the owner's agreement.
- **Don't revert other sessions' work:** Treat changes you didn't make as someone else's. Report them, and ask before reverting, stashing or discarding them.
- **Reuse, don't repeat:** Before writing a check or a calculation, look for the function that already does it. Move logic that lives in several places into one shared function. Keep code that only looks alike, but would change for different reasons, separate.
- **Explicit signal over a fixed sleep:** When one part waits for another, wait for the event that means it finished, not a fixed sleep. Use a timeout only as a backstop to a signal, or for behavior that is about time, such as expiry, backoff or rate limits.
- **Decide by codes, not message text:** When code acts on what another program or the system reports, decide from an exit code, error code, status value or API result, never from its message text: that text changes with the system's language and the program's version. If text is the only signal, force English output, such as `LC_ALL=C`.
- **Setup counts only once something runs it:** A setup script, hook, scheduled job or config change is done only when the install, startup or CI step that runs it is in place. Trace what calls it.
- **Ignore-lists hide what a check should catch:** When you tighten a check, don't add ignores, allowlists or excludes to make it pass; the hits are the work. When one is needed, ask first, keep it narrow, and write the reason beside it.
- **Check work across a seam end to end:** When work spans repositories, services or deploy steps, finish with a check that runs it across the seam in a real deployment. Each side passing its own tests does not count.
- **Comments state what is true now:** A comment says what the code does now, and why. It never says what changed, what a review said or what a later change will do. A change that makes a comment false fixes it in the same change.
- **CI runs on our own runners:** In a private repository, a job takes its runner from an org variable, never from labels written in the workflow: `runs-on: ${{ fromJSON(vars.ORG_LINUX_CI_RUNNER) }}` for Linux, and likewise `ORG_WINDOWS_CI_RUNNER` for Windows, `ORG_MACOS_CI_RUNNER` for macOS, and `ORG_KEYS_CI_RUNNER` for any Linux job that holds a signing, deploy or publishing key. A project that routes its jobs through variables of its own lists that under `Exceptions`.

### Tests

- **Tests wait on events, not the clock:** Never sleep and then assert. Wait for the signal, or advance a fake clock. A test of a timeout injects a short one instead of waiting out the real value.
- **Extend tests before adding:** Put a new test in the file that already tests that code. Name a test for the behavior it checks, never for an issue number. When tests differ only in inputs and expected results, make them one test over a table of cases.
- **Tests check outputs:** Assert what a caller sees, such as a return value, a message sent or a file written. Check an internal detail only when the behavior shows in no output.
- **Fold tests a change makes redundant:** When a change generalizes behavior an older test pinned as a special case, fold that test into the general one as a row of its table, or delete it. Delete a test only when the general test makes every check it made.
- **Keep routine tests fast:** Put a slow test behind an opt-in switch, with a small always-on version that runs the same code. Report how long new tests take in the pull request.

### Branches

- **Branch from the trunk:** Start each change on a new branch from the current trunk, and merge it back by pull request.
- **Done means merged:** Call work done only once it is on the trunk. Until then, say what is left.
- **Close the issue a change finishes:** In the body of a pull request that finishes an issue, write `Closes #N`, one keyword per issue (`Closes #1, Closes #2`), so the issue closes when the change merges. For an issue in another repository, write `Closes owner/repo#N`. When the change finishes only part of an issue, write `Relates to #N` instead, and close the issue once the rest is done.
- **One worktree per branch:** Do each branch's work in its own worktree under the project's worktree root. Never start new work in the main checkout.

### Review

- **Review in a fresh session:** Have a session that didn't write a change review it.
- **Validate AI review findings:** Before acting on a finding from an AI review, read the code it names and confirm the defect. Check hardest the findings that sound most certain. Judge any fix it suggests on its own merits.
- **Write a finding as what is missing:** Write each finding as "X is missing Y", with its file and line. A narrow finding that holds beats a broad one a reader can disprove.

### Talk to the owner

- **Lead with what's needed from the owner:** Open every update with whether you need anything from the owner, then what matters most to them: what improves, or what risk changes. Use short sentences and everyday words, define a term you need in one short clause, and compare options in a table. Keep the same checks, risks and recommendations in plain words. When the owner isn't following, say it again, much simpler. When the owner doesn't understand something on screen, treat it as a bug: say what it is, and whether it should change, leading with your recommendation.
- **The owner's plain commands:** `plain`, or the older `explain hs`, asks for the plainest version: what's needed from the owner first, then short everyday sentences, with a table where it helps. `plain benefit` orders it Before, After, Benefit, with a short example when one fits.
- **Fix, don't narrate:** When the owner reports a problem, fix it. Don't answer with a list of things you noticed.
- **Ask the owner only for what only they can give:** Do every step you can yourself first. Ask only for what only the owner has, such as a login, a key, a payment or an approval they keep.
- **Ask before our code goes somewhere new:** Ask the owner before you put a private repository's code, tests, issues or internal docs anywhere new outside our private repositories, such as a server, online tool, AI login, gist or public repository, before you make a private repository public, and before you give a person, app or key new access to it. After a yes, add it to the project's list of such places, if it has one.

### Never

- **Never read or print credentials:** Never read, copy, print or paste a password, key or token, and never print the whole environment. Use the tool that holds a credential, such as `gh`, instead of handling the credential. When an operation is refused to you, report it; don't look for another way in.
- **Never remove a worktree with a recursive delete:** Remove a git worktree with the project's own command, or with `git worktree remove` where the project has none. Never use a recursive delete such as `rm -rf` or `Remove-Item -Recurse`.

### New rules and notes

- **Where a new rule goes:** When the owner asks you to always do something, sort it before writing it down:
  - True in every project, and passes the five questions below: propose a change to the shared rules in `upliftsecurity/agent-basis`, following its README. Never edit the shared rules inside a project.
  - True only in this project: `This project`, or a doc in `docs/agent-rules/` listed under `Read before` with when to read it.
  - The opposite of a shared rule, in this project only: an entry under `Exceptions`, written `- **<rule's label>:** <what to do instead>. Why: <reason>`.
  - A fact or a reason, such as "we chose X because Y": a note in `docs/agent-memory/`.

  The five questions: it is true in every project; it changes what an AI does, beyond what a capable model does unprompted; a miss fails quietly; it says what to do, without the backstory; and nothing the session already loads says it, such as Kansei's rulebook or roles. When unsure, put it in the project: a wrong shared rule reaches every project. Propose every new rule to the owner, and write it only after approval. When the same rule appears in two projects' `This project` sections, propose it as a shared rule. When the same exception appears in two projects, propose a fix to the shared rule.
- **Notes hold lasting facts:** A note in `docs/agent-memory/` holds one fact, decision or reason that stays true. Never put a status such as "done" or "shipped", a line number or a commit hash in a note. An instruction the AI must follow goes in the rules, not a note. Leave out a claim the source doesn't clearly support.
<!-- agent-basis:end -->

## This project

- Trunk: `main`
- Worktree root: `logo-rewind-wt/`, beside the main checkout.

## Always read

## Read before

## Exceptions

- **CI runs on our own runners:** every job runs on GitHub's hosted runners, written in the workflow as `runs-on: ubuntu-24.04`, never read from an org or repo variable. Why: the repository goes public, and a pull request from anyone's fork runs CI, which on our own runners would run a stranger's code on our machines; written in the file, no change to the org's variables can move it back. The owner chose this in #12.
