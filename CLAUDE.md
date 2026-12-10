@AGENTS.md

<!-- agent-basis:start version=6 sha256=8f143647147574a8d95016280b4bed28b023185d2cecc3362be07f929719b73c -->
## Claude only

- **Brief a sub-agent with the facts it needs:** A sub-agent starts without this project's rules, its notes and your conversation. Put the facts its task depends on into its brief. Check a sub-agent's finding that contradicts a project rule before acting on it.
- **Pick the model by the work:** Use Fable for architecture, correctness-critical design and final re-audits, and only on purpose. Use Opus by default, for implementation and review. Use Sonnet for routine implementation once the direction is clear, exploration and docs, never for judgment calls. Don't use Haiku. Run every Claude session at effort xhigh. A model not named here has no default role: ask.
<!-- agent-basis:end -->
