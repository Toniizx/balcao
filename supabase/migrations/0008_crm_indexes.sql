-- Índices das chaves estrangeiras novas do CRM (apontados pelo verificador do Supabase).
-- review_requests(contact_id, created_at) também atende a regra "no máximo um pedido a cada 60 dias por contato".
create index if not exists appointments_conversation_idx on public.appointments (conversation_id);
create index if not exists appointments_service_idx on public.appointments (service_id);
create index if not exists review_requests_appointment_idx on public.review_requests (appointment_id);
create index if not exists review_requests_contact_idx on public.review_requests (contact_id, created_at desc);
