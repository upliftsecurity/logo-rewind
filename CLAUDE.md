@AGENTS.md

<!-- agent-basis:start version=7 sha256=8cf24278de7edc98888cd8a476306d0e800b12ae505efcc501d689a39e49f808 -->
## Claude only

- **Brief a sub-agent with the facts it needs:** A sub-agent starts without this project's rules, its notes and your conversation. Put the facts its task depends on into its brief. Check a sub-agent's finding that contradicts a project rule before acting on it.
- **Pick the model by the work:** Use Opus by default, for building, review and design. Use Sonnet only in sub-agents that gather information, such as searching code, docs or the web, or running tests and reporting what they show; never for building or judgment calls. Use Fable only when the owner names it for that work; never choose it yourself. Don't use Haiku. Run every Claude session at effort xhigh. A model not named here has no default role: ask.
<!-- agent-basis:end -->
