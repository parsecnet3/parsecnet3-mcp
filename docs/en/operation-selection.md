# Operation selection

[Contents](index.md) · [Русский](../ru/operation-selection.md)

The same fixed selection gates `tools/list` and `tools/call`. With no allow rules, no SDK operations are exposed. A rule is `all` or a case-sensitive expression of the form `axis:value1,value2;otherAxis:value`. See the [catalog](catalog.md) for valid values.

| Axis | Matches |
|---|---|
| `name` | Exact WSDL name |
| `domain` | Operation category, not the login domain |
| `risk` | Risk classification |
| `data` | Any matching data label; not a data filter |

Commas mean **OR** within an axis; semicolons mean **AND** between axes. Empty or repeated values and repeated axes are invalid. The server unions all allow matches, then subtracts every deny match. Do not start with `all`: it can include writes, deletions and equipment commands.

```json
{
  "allow-rule": ["domain:org-unit;risk:read;data:organization"],
  "deny-rule": ["name:GetOrgUnit"]
}
```

In the preview, `selected` is the sorted list ready to publish. A row’s `allow` and `deny` arrays contain 1-based indices into `rules.allow` and `rules.deny`. Allowed-then-denied rows have `state: "not_selected"` and `denied: true`. Other visible states are `ready`, `missing` (no adapter), and `blocked` (dependency unavailable). After deny rules, a remaining missing or blocked name matched by an allow rule with `name` prevents startup; broad matches alone are warned about and not published. `local: "matrix_status"` is separate from the SDK selection and not shown in preview.

## Confirm with a pin

1. Preview the intended file and review `selected`, rule matches, and any `warnings`.
2. For upgrades, supply the former list in `previous-selection`. Read `delta.added` and `delta.removed`; the delta describes names only.
3. If any allow rule lacks `name` (including `all`), a pin is mandatory even if deny rules leave nothing selected. Copy the full **`hash`**, not `revision`, into `expect-selection` after review. An optional pin on an exact-name selection is checked too.
4. Restart and page through the tool list. Check schemas and service settings separately. Do not automatically refresh a mismatching pin.

The SHA-256 pin covers compact UTF-8 JSON with `catalog`, the label `revision`, sorted `selected` names, and, when configured, `eventUrlAllowSha256`. It does not cover code, schemas, endpoint, credentials, limits, or session policy. Preview computes the hash without requiring a matching pin.

## Event destination policy

If you enable `EventsSubscribe`, use HTTPS for the event recipient (`urlDestination`) and set `event-url-allow` so MCP accepts only recipient URLs with approved prefixes. Use plain HTTP only as a deliberate exception on loopback or an isolated network. The ParsecNET service sends the event data to this recipient. The recipient URL is separate from the SOAP `endpoint` that MCP uses to call ParsecNET.

Each allowed prefix is literal: specify `https://` (or `http://` for the exception above), a host, and a slash after the host. Credentials in the host, whitespace, and control characters are prohibited. The list is deduplicated and sorted verbatim (case and port spelling matter). Preview shows only `eventUrlAllow: {present,count,sha256Prefix}`; changing these prefixes can change the pin without changing the name delta. Without the list, MCP does not restrict the destination. Prefix matching does not authenticate the recipient.
