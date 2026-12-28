# RKS replacement authorization

This extension is prepared locally, not deployed. It does not change the existing
directory-only credential or endpoint.

## Approved behavior

A staff uploader may select and replace a published file only when the Topic's
currently approved reader scope includes the uploader. Management roles and prior
ownership do not bypass this check. A pending reader proposal is not effective.
The replacement has an independent Function and Release approval. Until successful
release, the previous published file remains effective.

## Server-to-server contract

`POST /api/knowledge-reader-access`, authenticated with a dedicated
`KNOWLEDGE_READER_ACCESS_TOKEN` (64 hex characters), distinct from
`KNOWLEDGE_DIRECTORY_TOKEN`.

The trusted workflow sends `actorEmail` derived from its authenticated trigger
identity (or the saved uploader at release), and `approvedReaders` loaded from
the protected Topic record. Canvas-supplied email, department, location and role
are never authority.

The route looks up exactly one current Active employee by case-insensitive exact
Email. MongoDB projection contains only Location, Home Department and Department;
no employee data is returned. The response is `{ "allowed": true }` or
`{ "allowed": false }`. Authenticated malformed requests return 400; unavailable
dependencies return 503. Both mean deny to the workflow. No response is cached.

Restricted access requires the employee location AND department to match. Empty
departments means all departments within selected locations. Missing/ambiguous
identity or malformed fields cannot grant access. Keys use the same normalization
as the Company App directory. No domain allowlist is guessed; the authoritative
Active employee lookup determines membership.

The token must be entered by an authorized administrator in Heroku and in each
secure Power Automate HTTP action. Never place it in source, generated deployment
artifacts, Canvas variables, SharePoint lists or ordinary logs. Existing directory
tokens are explicitly rejected. No credentials have been created by this patch.

## Verification and remaining deployment gates

11 mocked Node tests pass. No production database was accessed. The local RKS
workflow includes decision checks before replacement head lookup, transfer, finish,
submission and release, and filters its file chooser. Its generated HTTP actions
use an intentionally invalid placeholder and must not be deployed unconfigured.

Deployment requires the dedicated connection configuration, route availability,
real identity-mapping verification and allow/deny workflow acceptance. The old
Topic-to-file conversion issue is independent and is not resolved by this patch.
