# Fusion Task Lens

**Assess → collect evidence → reassess. Decide what happens next.**

A dedicated **Assessment** tab in Fusion. A real assessor explains the task, proposes the next decision, and can request a bounded source check. The check saves an evidence receipt and passes it into one new assessment. Results, evidence, next actions and model advice stay together; settings have a separate view.

**Manual assessment · automatic selection unavailable/off · Fusion 0.77.0 only**

![Working assessment card inside Fusion](assets/screenshots/assessment-loop.jpg)

*Actual disposable Fusion UI with a real assessor result. The engine-disabled banner is intentional: assessment is explicit, and native task execution is disabled.*

## Development performance

Task Lens also provides a read-only development dashboard. A scheduled reporting agent supplies the current snapshot and measured history in the `development-kpis/v1` document format. The dashboard compares project and programme scope, presents measured card time by stage, and links waits and report provenance to Fusion cards.

For a managed Fusion installation, serve the contents of [ui/development](ui/development/) under `/development/` on the existing authenticated Fusion origin. Expose `GET /api/development/report` as a read-only proxy to the operator-selected native task document. Serve it with `Cache-Control: private, no-store` and `Vary: *`. Apply the same headers to the original `/development/report` route for existing clients. The dashboard uses the existing Fusion login session and removes the original report entry from browser Cache Storage on load. Project data and credentials stay in the installation. The included Kustomization produces the static-asset ConfigMap for a Kubernetes deployment.

## What improves the Fusion workflow

- **A useful check before work starts.** The assessor identifies independently verifiable outcomes, uncertainty, an acceptance check and anticipated pitfalls. Large or uncertain tasks can prompt a split or discovery suggestion.
- **Model facts kept separate.** The card shows a policy suggestion, native executor resolution, and whether a session has been checked. A recommendation is never silently applied.
- **Prices with context.** Expand local context/output limits, public provider prices with timestamps, subscription uncertainty and measured assessor token usage.
- **Small controls, accessible defaults.** An optional note and per-call assessor choice sit behind a disclosure. Project defaults persist in Fusion's plugin settings; advanced limits stay folded away.
- **Honest operational insight.** Six synthetic lifecycle scenarios distinguish CI queue delays, slow jobs, missing capacity, repeated outcomes and lost liveness. Live lifecycle collection is still future work.

There is no measured productivity, quality or cost improvement claim. The current model suggestion follows configured preferences and estimated limits; capability fit, executor authentication, quota and availability remain unverified. No historical outcome calibration is used by the live card.

## Try the code without model calls

Node.js 22.12 or newer; no dependencies or credentials required for these commands:

```sh
git clone https://github.com/sekistner/fusion-task-lens.git
cd fusion-task-lens
npm test
npm run demo
```

The tests cover policy, local routes, settings, cancellation, stale input and OTLP transport. The demo prints six synthetic scenario reports.

## Try the real Fusion card

For an existing running instance, the [native adapter](live/README.md) uses Fusion’s signed-in AI session without requiring the task engine to pause. The Assessment tab still requires a reviewed dashboard image update.


Follow the [disposable setup instructions](local/README.md). You need the pinned Fusion package, a private local PostgreSQL database and an already signed-in Codex CLI. A version-checked local dashboard patch mounts the card; this is not a generic drop-in dashboard plugin or a production release.

1. Open a task’s **Assessment** tab, beside Definition.
2. Click **Assess task**. One real assessor call reads saved text and labels what remains unknown.
3. If it requests supported source evidence, click **Check source & reassess**. This performs one fixed read-only check, saves the receipt, then calls the assessor once with that evidence.
4. Read the updated conclusion, **What changed**, **Next action**, and **Evidence used**. Other evidence can be added as explicitly unverified operator reports.
5. Open **Assessment settings** for project defaults. Native **Model** and **Workflow** remain the places to change execution decisions.

The supported check observes bound Git checkout identity, root cleanliness (excluding submodules), base ancestry and recorded review identity. It does not execute tests, inspect file contents, probe services or dispatch agents. Missing/negative evidence is retained and can lead to a different next action. Reassessment failure preserves evidence for reuse without collecting it again. Source drift invalidates advice; no retry loop runs automatically.

Discovery is bounded to two attempts per task definition/source scope by default. Review-result changes alone do not replenish that budget. Each attempt shares a 10-second source collection/validation budget; the separately configured assessor deadline and post-generation output target still apply.

The package stays `private: true` to prevent accidental npm publication. No engine dispatch hook or automatic-selection switch exists.

## Settings that actually work

![Project defaults saved in Fusion](assets/screenshots/assessment-settings.jpg)

Default assessor, project guidance, task-data size, deadline and output target flow into the real assessor request. Baseline, fallback order, scope threshold, context headroom, output reserve and paid-request estimate ceiling control advisory calculations. The two historical calibration settings are explicitly **scenario-only** until verified outcomes exist.

Save validates settings. Discard restores saved values. A detected external change offers **Reload saved defaults**. Editing settings does not change Fusion's native executor configuration. Conflict detection is optimistic; it is not a database transaction shared with Fusion's native settings editor.

## Prices, limits and measured usage

![Live price drawer and actual assessor usage](assets/screenshots/assessment-prices.jpg)

Public DeepInfra prices are fetched separately from task data. Local configured limits and provider-advertised context are distinct. Subscription cost/quota is unknown rather than zero. Discounts have freshness and expiry handling.

The CLI enforces the configured wall-clock deadline. Its output-token target is checked **after generation**, because this adapter has no supported hard provider-side generation cap. A failed call may still consume tokens; known failure usage is retained. Task-data character limits do not cap total harness input tokens.

## What is implemented

| Capability | Status |
| --- | --- |
| Dedicated Assessment tab | Native task navigation, compact Definition link, result-first layout |
| Discovery → evidence → reassessment | Fixed source/review check, immutable receipts, one explicit reassessment |
| Real structured assessor | Local signed-in Codex CLI, explicit call, cancellation and deadline |
| Saved project defaults | Native plugin settings, validation, stale-result detection and conflict UI |
| Task/source/setting change during inference | Outcome retained as invalidated history; current advice is not replaced |
| Assessment persistence | Private atomic journal, durable operation IDs, historical status and evidence provenance |
| Native model comparison | Read-only executor resolver; assigned-agent routes shown as unchecked |
| Price/limit drawer | Public DeepInfra refresh, example local limits, actual assessor usage |
| Lifecycle/OTLP helpers | Synthetic scenarios and local transport tests; no live event stream |
| Session confirmation / automatic routing | Not implemented; card never launches an executor |

## Review and evidence

GPT-6 Astra reviewed the concept, implementation and settings. The review led to settings wiring, clearer preference-only advice, cancellation fixes, request ordering, retained failed usage and portable installation files. See the [review and verification record](docs/astra-review.md).

The [initial local trial](docs/local-trial.md) deliberately compared a Terra suggestion with a Sol native resolution while paused. Subsequent UI trials exercised the actual card. Screenshots show the local experiment, not a production deployment. See [current loop and UI acceptance evidence](docs/assessment-loop-verification.md).

## Design foundations and next steps

The concept draws on [MetaCogAgent](https://arxiv.org/abs/2605.17292): task-capability assessment, delegation and feedback. This project adapts that idea to a Fusion user workflow; it does not reproduce the paper's benchmark results or claim calibrated model intelligence.

[Process and UI design](docs/user-experience.md) · [Architecture](docs/architecture.md) · [Roadmap](docs/roadmap.md) · [Contributing](CONTRIBUTING.md)

Independent community project, MIT licensed. Fusion and model names belong to their owners; no affiliation or endorsement is implied. Feedback from Fusion users is welcome through synthetic examples without private task content or credentials.

Managed installations can set `zuulBuildsetBase` in the view's `links.json` to their Zuul tenant's `/t/<tenant>/buildset/` URL. Recorded buildset IDs then open their native CI records. An installation that reports a production deployment can also set `protectedCommitBase` to its HTTPS commit directory and `imageWorkflowUrl` to its Forgejo Actions view. The deployment panel links a ready image to its reported digest and compares its source directory with protected Git history.
