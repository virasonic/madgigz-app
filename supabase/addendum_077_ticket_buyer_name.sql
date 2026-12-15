-- Addendum 077: the name a guest gives at checkout (#240)
--
-- A guest order (#234) took only an email, so the door's guest list showed
-- "marta.g92" and nobody could find Marta. The checkout now asks for a name.
--
-- Private, by Vir's decision (15 Dec 2026): it lives on the ticket, never on
-- the profile. The existing row policies on tickets already allow exactly the
-- right readers: the holder, the show's organiser (artist or pro account), an
-- admin for MadGigz's own shows, and the service role (door links, /admin).
-- No new policy and no new grant: addendum_026 left browsers able to update
-- checked_in_at only, so nobody can edit a name from the API.
--
-- Additive, safe on a live database. Run on staging, then prod. Until it runs,
-- a guest can still buy; the name is not stored and the door list shows the
-- username, as before.

alter table public.tickets
  add column if not exists buyer_name text;

alter table public.tickets drop constraint if exists tickets_buyer_name_length;
alter table public.tickets
  add constraint tickets_buyer_name_length
  check (buyer_name is null or char_length(buyer_name) between 1 and 80);

comment on column public.tickets.buyer_name is
  'Name typed at guest checkout (#240). For the door list and /admin only; never copy it to a public field. Cleared when the ticket changes hands.';

-- A ticket passed to a friend must not carry the first buyer's name: it would
-- be wrong at the door, and would show that name to the new holder.
create or replace function public.clear_ticket_buyer_name()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.buyer_name := null;
  return new;
end;
$$;

revoke execute on function public.clear_ticket_buyer_name() from public, anon, authenticated;

drop trigger if exists tickets_clear_buyer_name on public.tickets;
create trigger tickets_clear_buyer_name
  before update of user_id on public.tickets
  for each row
  when (old.user_id is distinct from new.user_id)
  execute function public.clear_ticket_buyer_name();

-- PostgREST caches the schema; without this the new column can read as missing
-- for a little while.
notify pgrst, 'reload schema';
