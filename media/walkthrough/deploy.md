# Preview a deploy

The plan lists what each rule would create, update or delete on each tenant, and the rules that are not sent, with the reason. Open a change to see the request.

It is always a dry run. Real deploys are for CI, after a review, so the extension has no button for one.

Tenants and their credentials are in the sidebar under **Platforms & Tenants**. **Set Credential…** keeps a secret in VS Code's secret storage, never in a file, and gives it only to the commands that contact that tenant.
