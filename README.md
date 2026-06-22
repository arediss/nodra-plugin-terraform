# nodra-plugin-terraform

Import a Terraform state file (`.tfstate`) into Nodra as a laid-out architecture diagram.

It reads the resources from a `.tfstate` (JSON v4), collapses resource instances into one node each, draws dependency edges, hides low-signal "plumbing" types (IAM, policy attachments, security-group rules, route-table wiring…), groups resources by top-level Terraform module, resolves a provider icon (AWS / GCP / Azure) for each resource from the host icon catalog, and lays everything out with dagre.

A plugin for [Nodra](https://github.com/arediss/Nodra).

## Install

Open Nodra and go to **Settings → Plugins**, or install it from the plugin registry.

## Build

```sh
npm i
npm run build
```

This produces a self-contained `dist/` and a `plugin.zip` artifact (with its sha256 printed) ready to install.

## License

MIT — see [LICENSE](LICENSE).
