-- Cover both columns of the tenant-scoped API key references.
create index api_key_requests_org_key on public.api_key_requests(organization_id,key_id);
create index organization_api_key_events_org_key on public.organization_api_key_events(organization_id,key_id);
