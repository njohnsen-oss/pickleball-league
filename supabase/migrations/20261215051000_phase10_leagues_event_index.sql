-- Phase 10: index the league -> event link (advisor: unindexed foreign key).
create index leagues_event_id_idx on league.leagues (event_id);
