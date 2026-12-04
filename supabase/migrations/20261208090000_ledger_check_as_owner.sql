-- The balance check of every ledger transaction (task 1.2) runs when the database
-- transaction commits. By then the SECURITY DEFINER function that posted the entries has
-- returned, so a deferred trigger runs as the caller: an API role, which may not read
-- ledger_entries (deny by default). Every money movement made through the API failed at
-- commit: cancel refunds, releasing a held deposit, and deposits recorded by the chain
-- watcher. The tests ran as the database owner and did not see it; task 1.5's end-to-end
-- test did. The check now runs as its owner, like every other ledger function.
alter function private.ledger_check_balanced() security definer;
