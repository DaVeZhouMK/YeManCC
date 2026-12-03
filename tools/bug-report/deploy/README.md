# Deploy the YeManCC bug report relay

**Archived prototype.** YMCC does not ship or use this service; these instructions are retained for isolated testing only.

This bundle contains source only. It needs Node.js 24 and a reverse proxy with a trusted public HTTPS certificate. Do not expose loopback port 8788 or run multiple replicas. The Windows client needs no GitHub account or credential.

The update download mirrors (`cdn.gh-proxy.org` and `v6.gh-proxy.org`) are not report receivers. Do not send reports or credentials through them. A project-controlled HTTPS edge can serve `/v1/bug-reports` if it forwards POST and OPTIONS to the relay without caching or logging the request body. Check that endpoint from a network that needs acceleration before distributing a build.

## Configure

1. Install a GitHub App on `DaVeZhouMK/YeManCC` only, granting repository **Issues: Read and write**. Keep the App key out of this bundle, the web root, the product repository, and the client. The relay requires the App ID, installation ID, PEM file path and a comma-separated allowlist of builds.
2. Extract the bundle into a dedicated, non-public application directory. Set `YMCC_GITHUB_APP_ID`, `YMCC_GITHUB_INSTALLATION_ID`, `YMCC_GITHUB_KEY_FILE`, and `YMCC_REPORT_ALLOWED_BUILDS` on the host. Run `node tools/bug-report/serve.mjs --check-config`: it verifies the installation's scope and access to Issues without opening a listener or writing Issues. Do not use `YMCC_RELAY_LOCAL_TEST` in production.
3. Start one instance of `node tools/bug-report/serve.mjs`. For Linux with systemd 247 or newer, the included unit assumes the bundle is at `/opt/yemancc-bug-relay`, owned by root and read-only for the service. Put the nonsecret values from `tools/bug-report/deploy/relay.env.example` in `/etc/yemancc-bug-relay/relay.env`. The PEM goes in `/etc/yemancc-bug-relay/github-app.pem` with root ownership and mode `0600`. The unit loads it as a service credential. Check that `/usr/bin/node` is Node.js 24 before enabling the unit. On any other host, use its service manager and an account that can read only its own key and bundle.
4. Configure the appropriate HTTPS host and forward only `/v1/bug-reports` to `127.0.0.1:8788`; the included example is for Caddy 2.10 or newer. Substitute the approved public hostname and validate the config before applying it. Disable access, body and debug logging for the report route in your reverse proxy and any upstream platform. Do not put service credentials in `YMCC_BUG_RELAY`.

## Verify before enabling the client

```sh
node tools/bug-report/check-deployment.mjs https://reports.example.org/v1/bug-reports --require-build 0.0.44
```

This is a reference command for an isolated prototype deployment, not a requirement for shipping YMCC. With 0.0.44 in the prototype allowlist, adding --replay-existing-issue 13 can verify the existing issue without creating a new one. An endpoint or existing preference cannot enable the feature in a normal build.
