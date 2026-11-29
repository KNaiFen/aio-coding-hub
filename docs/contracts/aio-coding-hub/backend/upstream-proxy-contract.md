# Upstream Proxy Contract

## Scope

Applies to application-owned outbound requests on Windows, macOS, and Linux.

## Behavior

- `gateway::http_client` owns the live upstream proxy policy. Startup applies
  persisted settings before starting scheduled provider probes. Settings saves
  replace the policy used by newly created clients without restarting the app.
- Gateway forwarding, provider availability checks, latency probes, model
  discovery and validation, account usage adapters and custom usage scripts,
  OAuth, model-price sync, plugin/Skill downloads, CLI version checks, and
  application update checks/downloads use the configured upstream proxy.
- Request-specific clients retain their user agent, timeouts and redirect
  policy. The configured URL retains proxy credentials internally; public
  status and logs expose only the masked URL.
- `AIO_OAUTH_PROXY_URL` remains an explicit OAuth-only override. An empty value
  uses the ordinary application proxy policy.
- Git Skill downloads and npm CLI updates receive proxy configuration only in
  their child process environment. Do not change the user's global Git/npm
  configuration or process environment. Explicit AIO proxy settings take
  precedence over child bypass lists.
- Release-note retrieval runs in the backend using the same policy. The
  renderer does not make its own GitHub request.
- With no explicit AIO proxy, preserve existing environment/system defaults.
  Keep deliberate direct local-observer connections and address-pinned image
  downloads direct, as required by their existing contracts.

## Verification

- Use a local HTTP proxy stub and an unresolvable target hostname to prove
  availability checks, latency probes and OAuth actually reach the proxy.
- Preserve scoped-client credentials, redirect handling, and live proxy-change
  regression coverage. Exercise normal direct requests after removing the
  explicit proxy.
- Full Rust/frontend tests and native builds run in GitHub Actions according
  to the cloud-only verification contract.
