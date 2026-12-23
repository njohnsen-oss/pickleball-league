-- Phase 22: "Who's playing?" polls are a kind of notification of their own,
-- next to 'live' and 'results'. Phones already in the table were told polls
-- come to everyone with notifications on, so they keep getting them.
-- Order: this first, then the league function (it saves 'polls').

alter table league.push_subscriptions drop constraint push_subscriptions_kinds_check;
alter table league.push_subscriptions add constraint push_subscriptions_kinds_check
  check (kinds <@ array['polls', 'live', 'results']::text[] and cardinality(kinds) > 0);

update league.push_subscriptions set kinds = array_prepend('polls', kinds)
  where not ('polls' = any(kinds));
