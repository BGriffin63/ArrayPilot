# Development preview distribution

ArrayPilot's public repository is [BGriffin63/ArrayPilot](https://github.com/BGriffin63/ArrayPilot). The original Unraid-PWA Git history and MIT license are retained. The `upstream` Git remote points to the original project.

## Release pipeline

Push reviewed commits to `main`. The [Deploy Docker Image workflow](https://github.com/BGriffin63/ArrayPilot/actions) validates the TypeScript code, backend and simulator tests, browser smoke test, runtime dependency audit and Linux container before publishing `ghcr.io/bgriffin63/arraypilot:edge`. Tagged releases also receive version tags. Unraid's update check can pull a newer `edge` image using the same existing template and data directory.

The first GHCR package may be private even though the code repository is public. The repository owner must make the container package public once, then verify anonymous image pulling before submitting the Community Applications listing. Existing users should retain their `/app/data` volume when updating.

## Community Applications

The repository includes the required `LICENSE`, `ca_profile.xml`, and `templates/arraypilot.xml`. Once the public container is available, use the [Community Apps submission portal](https://ca.unraid.net/submit) to validate and scan this repository. Submit for review after the checks pass. The official [repository XML guidance](https://ca.unraid.net/submit/help/repository-xml) explains the template format.

## Preview scope

The release provides the existing Unraid resource views and lifecycle commands, encrypted credential persistence, administrator sign-in, and a bounded recent-activity view. The prototype uses a single administrator and process-local sessions that expire or reset on restart. Runbooks, a durable operation queue, roles, historical monitoring, and verified server reboot remain roadmap work. Development authentication is optional only when the backend binds to loopback. Production requires a strong administrator password; use HTTPS through a trusted reverse proxy for network deployments.

The dependency gate blocks high and critical backend runtime advisories. Remaining development-tool advisories and moderate runtime findings require review before a stable release. The simulator is separate from the production container.
