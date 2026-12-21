# Knowledge Sharing directory integration

`GET /api/knowledge-directory` returns distinct Location and Home Department
(Department fallback) options from current Company App employee records, using
the same `Account Active = Active` filter as its current employee roster. Historical
and missing-status records do not supply current options. The response declares
`employeeScope: Active`. Each option has
`key` (normalized source identity) and `label` (Company App display name).
The response includes `source`, `schemaVersion`, `fetchedAt`, `locations`, and
`departments`. Case, whitespace and slash variants use the same normalizer as
the Company App employee interface. No employee names, emails, IDs or payroll
fields are queried or returned.

`locationDepartments` returns deduplicated `{locationKey, departmentKey}` pairs
from those same Active records. Select locations first, then show the union of
departments with a matching pair. Names are not used to infer membership. Missing
values do not produce pairs or broaden a document's readership.

The endpoint requires a **dedicated** `KNOWLEDGE_DIRECTORY_TOKEN`, exactly 64
hex characters, supplied in the Authorization Bearer header. It fails closed
when unconfigured. It does not accept query-string tokens, admin cookies or the
Company App general API key. It provides no write operations. Store the token
in the server environment and the authorized Power Automate secret configuration;
never put it in Canvas app formulas, SharePoint lists or source control. Mark
the HTTP action's inputs and outputs secure. Anonymous calls must return 401.

Knowledge Sharing should synchronize to its own protected reader directory,
keeping stable local IDs and source mappings. Owning Functions and their
reviewer assignments remain separate from employee reader departments. New
source options can be added; disappearance or renaming must be reviewed rather
than deleting existing entries or changing approved audiences. An unavailable
or incomplete source must preserve the last verified catalogue and visibly
report the stale-sync state. A newly opened location without any employee
record will not appear until the Company App records it.

Reader department/location selections describe the proposed document audience;
they do not assign administrators or bypass publication approval. When both
dimensions are selected, access is the intersection of those dimensions.
Keep existing document selections on revision, including retired values.

Deployment: code is safe to deploy before the credential is configured; all
requests remain denied until authorized configuration. Validate authorized
output, empty-source failures, actual dropdown multiselect/readback, and
employee audience enforcement before declaring the integration complete.
