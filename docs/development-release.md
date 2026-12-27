# ArrayPilot release distribution

ArrayPilot's public repository is [BGriffin63/ArrayPilot](https://github.com/BGriffin63/ArrayPilot). The original Unraid-PWA Git history and MIT license are retained. The `upstream` Git remote points to the original project.

## Release pipeline

Push reviewed commits to `main`. The [Deploy Docker Image workflow](https://github.com/BGriffin63/ArrayPilot/actions) validates the TypeScript code, backend and simulator tests, browser smoke test, runtime dependency audit and Linux container before publishing `ghcr.io/bgriffin63/arraypilot:edge`. Tagged releases also receive version tags. Unraid's update check can pull a newer `edge` image using the same existing template and data directory.

The first GHCR package may be private even though the code repository is public. The repository owner must make the container package public once, then verify anonymous image pulling before submitting the Community Applications listing. Existing users should retain their `/app/data` volume when updating.

## Community Applications

ArrayPilot is available in [Community Applications](https://ca.unraid.net/apps/arraypilot-12gjui608a5pzm). The catalog uses `templates/arraypilot.xml`. Existing installs can check for updates from the Unraid Docker tab and keep the same app data and password.

## Version 0.3.0

The release adds Startup Readiness and Storage Health checks and an opt-in full reboot workflow for an independent Linux controller. See [maintenance setup, limitations, and QA](maintenance.md). The app still uses a single administrator and process-local sessions that expire or reset on restart. Use HTTPS through a trusted reverse proxy for network deployments.

The dependency gate blocks high and critical backend runtime advisories. The simulator is separate from the production container.
