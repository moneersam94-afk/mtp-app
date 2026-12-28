begin;

create extension if not exists pgtap with schema extensions;

select plan(33);

-- Invariants over everything that exists. They run before the probes below are created.

select is_empty(
  $$
    select c.relname
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relkind in ('r', 'p')
      and not c.relrowsecurity
  $$,
  'every table in public has RLS enabled'
);

select is_empty(
  $$
    select p.oid::regprocedure
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prosecdef
      and not exists (
        select 1 from unnest(p.proconfig) as setting where setting like 'search_path=%'
      )
  $$,
  'every SECURITY DEFINER function in public sets search_path'
);

-- Functions the API roles may call. Every entry is a deliberate decision.
select is_empty(
  $$
    select api_role, p.oid::regprocedure
    from pg_proc p
    cross join unnest(array['anon', 'authenticated', 'service_role']) as api_role
    where p.pronamespace = 'public'::regnamespace
      and has_function_privilege(api_role, p.oid, 'EXECUTE')
      -- Open to signed-in users; each checks who is calling itself. The settings API
      -- (task 0.5), settling the referrer at sign-up (task 1.1), reading one's own
      -- balances (task 1.2), one's deposit address and releasing held deposits (task 1.3),
      -- one's wallet history and totals (task 1.4), the instruments and the admin's
      -- trade actions (task 1.5), joining trades and auto-participation (task 1.6), and
      -- closing, correcting and proving a trade's result, and one's own permissions (task 1.7).
      and not (
        api_role = 'authenticated'
        and p.oid in (
          select to_regprocedure(signature)
          from unnest(array[
            'public.get_settings()',
            'public.set_settings(jsonb, text, uuid, timestamptz)',
            'public.settle_referral(text)',
            'public.get_my_balances()',
            'public.get_my_deposit_address()',
            'public.get_my_wallet_history(text, timestamptz, timestamptz, bigint, integer)',
            'public.get_my_wallet_stats()',
            'public.release_held_deposit(bigint, text, uuid, text, uuid)',
            'public.get_instruments()',
            'public.admin_list_trades(bigint)',
            'public.create_trade(text, text, timestamptz, timestamptz, text, text, text, text, text, boolean, boolean, text, text, uuid, text)',
            'public.update_trade_limits(bigint, text, text, text, text, uuid)',
            'public.close_trade_entry(bigint, text, uuid)',
            'public.mark_trade_executed(bigint, uuid)',
            'public.cancel_trade(bigint, text, uuid)',
            'public.set_instrument_enabled(text, boolean, text)',
            'public.join_trade(text, text, uuid)',
            'public.get_my_auto_participation()',
            'public.set_my_auto_participation(boolean, text, text[])',
            'public.get_my_trading_limits()',
            'public.get_trade_cards()',
            'public.find_trade_by_code(text)',
            'public.get_my_trades()',
            'public.i_have_permission(text)',
            'public.preview_trade_result(bigint, text)',
            'public.close_trade(bigint, text, text, text, text, text, uuid)',
            'public.correct_trade_result(bigint, text, text, uuid)',
            'public.attach_trade_proof(bigint, text, uuid)',
            'public.admin_trade_result(bigint)',
            'public.admin_trade_corrections(bigint)',
            'public.admin_trade_proofs(bigint)',
            -- Withdrawals, the subscriber's side (task 1.8a). review_withdrawal_address checks
            -- the withdrawals.manage permission itself.
            'public.request_withdrawal_address(text, uuid)',
            'public.cancel_withdrawal_address_request(bigint)',
            'public.review_withdrawal_address(bigint, boolean, text, uuid)',
            'public.preview_withdrawal(text)',
            'public.preview_reviewed_withdrawal(text)',
            'public.request_reviewed_withdrawal(text,uuid,text,text)',
            'public.get_my_balance_trend(integer)',
            'public.get_my_trade_result_this_week()',
            'public.get_my_web3_wallet()',
            'public.get_my_web3_deposit_minimum()',
            'public.get_my_web3_deposit_status(text)',
            'public.authorize_web3_change()',
            'public.remove_web3_wallet()',
            'public.request_withdrawal(text, uuid)',
            'public.confirm_email_code(text, bigint, text)',
            'public.cancel_withdrawal(bigint)',
            'public.get_my_withdrawal_addresses()',
            'public.get_my_withdrawals()',
            'public.get_my_withdrawal_limits()',
            -- Withdrawals, the admin's side (task 1.8b). Each checks withdrawals.manage itself.
            'public.review_withdrawals(bigint[], boolean, text, uuid)',
            'public.create_withdrawal_batch(bigint[], uuid)',
            'public.cancel_withdrawal_batch(bigint, text, uuid)',
            'public.record_withdrawal_txids(jsonb, uuid)',
            'public.return_withdrawal(bigint, text, uuid)',
            'public.add_withdrawal_sender(text, text)',
            'public.remove_withdrawal_sender(text)',
            'public.block_withdrawal_address(text, text)',
            'public.unblock_withdrawal_address(text)',
            'public.set_withdrawal_user_controls(text, boolean, boolean, text, integer, text)',
            'public.admin_list_withdrawals(text)',
            'public.admin_list_withdrawal_addresses()',
            'public.admin_list_withdrawal_batches()',
            'public.admin_withdrawal_batch_csv(bigint)',
            'public.admin_withdrawal_controls()',
            -- Identity (task 1.9). The two storage checks are called by the storage
            -- policies as the user; the admin's functions check kyc.review themselves.
            'public.kyc_can_upload(text)',
            'public.kyc_can_open(text)',
            'public.submit_kyc(uuid, text, text, date, text, text, uuid)',
            'public.get_my_kyc()',
            'public.admin_list_kyc(text)',
            'public.admin_open_kyc_document(bigint)',
            'public.review_kyc(bigint, boolean, text, uuid)',
            'public.revoke_kyc(bigint, text, uuid)',
            -- Username and picture (task 1.9c). The two storage checks are called by the
            -- storage policies as the user.
            'public.check_username(text)',
            'public.set_my_username(text, uuid)',
            'public.get_my_profile()',
            'public.avatar_can_upload(text)',
            'public.avatar_can_remove(text)',
            'public.set_my_avatar(text)',
            -- Subscribers (task 1.9b). The admin's functions check subscribers.read or
            -- subscribers.manage themselves; the storage check is called by a storage policy.
            'public.get_my_suspension()',
            'public.suspend_user(uuid, text, timestamptz, uuid)',
            'public.lift_suspension(uuid, text, uuid)',
            'public.admin_remove_avatar(uuid, text, uuid)',
            'public.avatar_admin_can_remove(text)',
            'public.admin_search_subscribers(text)',
            'public.admin_open_subscriber(uuid)',
            -- The contact export (production plan). Checks subscribers.export and a fresh code.
            'public.admin_export_contacts()',
            -- Shared devices (task 1.9d). Both check subscribers.read or subscribers.manage.
            'public.admin_subscriber_devices(uuid)',
            'public.review_device_flag(uuid, text, text, text, uuid)',
            -- Any signed-in account, with a signature only the app's server can make.
            'public.record_device_signal(text, text, text, text, bigint, text)',
            -- The caller's own notifications, preferences and language (task 1.10a).
            'public.set_my_language(text)',
            'public.get_my_notifications(text, bigint, integer)',
            'public.get_my_unread_count()',
            'public.mark_my_notifications_read(bigint[])',
            'public.get_my_notification_preferences()',
            'public.set_my_notification_preference(text, text, boolean)',
            -- Device push subscriptions and personal delivery schedule (task 1.10c).
            'public.register_my_push_subscription(text, text, text)',
            'public.has_my_push_subscription(text)',
            'public.remove_my_push_subscription(text)',
            'public.get_my_delivery_schedule()',
            'public.set_my_delivery_schedule(text, text, text, text)',
            -- Sign-in and security (task 1.9e): each reads or changes only the caller's
            -- own account; the password checks count wrong tries.
            'public.get_my_account_setup()',
            'public.get_my_sign_in_methods()',
            'public.check_my_password(text)',
            'public.check_my_security_code(text)',
            'public.unlink_my_google()',
            'public.password_sign_in_open(text)',
            'public.note_password_failure(text)',
            -- The Team screen (redesign step 6): the caller's own code, team and the
            -- rank ladder, read only.
            'public.get_my_team()',
            'public.get_my_team_members(integer, integer)',
            'public.get_team_ranks()',
            -- Challenges (redesign step 7a): the admin's functions check
            -- challenges.manage themselves; the caller reads only their own progress.
            'public.admin_save_challenge(bigint, jsonb, uuid)',
            'public.admin_set_challenge_status(bigint, text, text, uuid)',
            'public.admin_list_challenges(bigint)',
            'public.get_my_challenges()',
            -- Challenge prizes (redesign step 7b): the admin's functions check their
            -- permission; the caller reads only their own prizes.
            'public.admin_set_marketing_budget(text, uuid)',
            'public.admin_marketing_budget()',
            'public.admin_cancel_challenge_prize(bigint, text, uuid)',
            'public.admin_list_challenge_prizes(bigint)',
            'public.get_my_challenge_prizes()',
            -- The academy (redesign step 8a): the admin's functions check their permission;
            -- a subscriber reads published content and keeps their own progress.
            'public.get_academy()',
            'public.get_academy_course(bigint)',
            'public.get_academy_lesson(bigint)',
            'public.save_lesson_progress(bigint, integer, boolean)',
            'public.admin_save_academy_item(text, bigint, bigint, jsonb, uuid)',
            'public.admin_academy_action(text, bigint, text, timestamp with time zone, uuid)',
            'public.admin_academy_tree()',
            -- Quizzes (step 8b): grading happens in the database; the admin's functions check
            -- their permission.
            'public.get_academy_quiz(bigint)',
            'public.start_academy_quiz(bigint)',
            'public.submit_academy_quiz(bigint, jsonb)',
            'public.admin_save_academy_quiz(bigint, bigint, bigint, integer, uuid)',
            'public.admin_save_academy_question(bigint, bigint, jsonb, uuid)',
            'public.admin_academy_quiz_action(text, bigint, text, timestamp with time zone, uuid)',
            'public.admin_academy_quiz(bigint)',
            -- Academy certificates (redesign step 8b-2).
            'public.get_my_academy_certificates()',
            'public.claim_academy_certificate(bigint, text)',
            'public.get_academy_certificate(text)',
            -- Who invites the visitor on /r/{code} (task 1.13): a chosen name and picture.
            'public.get_inviter(text)',
            -- The demo space (redesign step 9a): virtual money only; each reads or changes
            -- the caller's own demo account. The admin's texts check their permission.
            'public.get_my_demo_wallet()',
            'public.reset_my_demo(uuid)',
            'public.get_my_demo_history(integer, bigint)',
            'public.join_demo_trade(text, text, uuid)',
            'public.get_demo_trade_cards()',
            'public.get_my_demo_trades()',
            'public.get_my_demo_auto_participation()',
            'public.set_my_demo_auto_participation(boolean, text, text[])',
            'public.get_my_demo_summary()',
            'public.admin_site_texts()',
            'public.admin_set_site_text(text, text, text, uuid)',
            -- Personal demo trading (redesign step 9b-1).
            'public.set_my_demo_position_levels(bigint, text, text)',
            'public.get_demo_instruments()',
            'public.get_my_demo_positions(bigint)',
            'public.admin_demo_instruments()',
            'public.admin_set_demo_instrument(text, boolean, text, text, text, text, uuid)',
            -- Pending demo orders, figures and notes (redesign step 9b-2).
            'public.cancel_my_demo_order(bigint)',
            'public.get_demo_order_rules()',
            'public.get_my_demo_orders(bigint)',
            'public.set_my_demo_position_note(bigint, text)',
            'public.get_my_demo_stats()',
            -- Demo competitions and their prizes (redesign step 9c-1).
            'public.admin_save_competition(bigint, jsonb, uuid)',
            'public.admin_set_competition_status(bigint, text, text, uuid)',
            'public.admin_list_competitions(bigint)',
            'public.admin_competition_standings(bigint)',
            'public.admin_set_competition_entry(bigint, boolean, text, uuid)',
            'public.admin_pay_competition(bigint, uuid)',
            'public.admin_cancel_leaderboard_prize(bigint, text, uuid)',
            'public.get_competitions()',
            'public.join_competition(bigint)',
            'public.get_my_competition_account(bigint)',
            'public.get_competition_board(bigint, integer)',
            -- Monthly referral and academy boards and their prizes (redesign step 9c-2).
            'public.admin_save_monthly_board(bigint, jsonb, uuid)',
            'public.admin_set_monthly_board_status(bigint, text, text, uuid)',
            'public.admin_list_monthly_boards(bigint)',
            'public.admin_monthly_board_standings(bigint)',
            'public.admin_set_monthly_board_entry(bigint, uuid, boolean, text, uuid)',
            'public.admin_pay_monthly_board(bigint, uuid)',
            'public.get_monthly_board_info(text, boolean)',
            'public.get_monthly_board(text, boolean, integer)',
            'public.get_lesson_task(bigint)',
            'public.admin_set_lesson_task(bigint, text, text, uuid)',
            'public.admin_lesson_task(bigint)',
            'public.get_demo_challenge_rules()',
            -- The levels screen (redesign step 10b): the level table and its rules from
            -- the settings, read only.
            'public.get_level_table()',
            'public.get_level_rules()',
            -- The level engine (task 2.1 part A): the caller's own level, and the admin's
            -- pin, which checks subscribers.manage and a fresh code itself.
            'public.get_my_level()',
            'public.set_user_level_pin(uuid, text, timestamp with time zone, text, uuid)',
            -- The rank engine (task 2.1 part B): the caller's own rank; the admin's pin and
            -- reward suspension check subscribers.manage and a fresh code themselves.
            'public.get_my_rank()',
            'public.set_user_rank_pin(uuid, text, timestamp with time zone, text, uuid)',
            'public.set_referral_rewards_suspended(uuid, boolean, text, uuid)',
            -- The joining reward and share reversal (task 2.1 part C): both check
            -- subscribers.manage and a fresh code themselves.
            'public.review_joining_reward(bigint, boolean, text, uuid)',
            'public.reverse_referral_shares(uuid, uuid, text, uuid)',
            -- The admin's reads for levels, ranks and rewards (task 2.1 part D1): each checks
            -- subscribers.read itself.
            'public.admin_get_member_standing(uuid)',
            'public.admin_list_member_changes(uuid)',
            'public.admin_list_joining_rewards(text)',
            -- Support tickets (redesign step 10c-1): each reads or changes only the caller's
            -- own tickets; the storage checks let the owner and support staff open files.
            'public.support_can_upload(text)',
            'public.support_can_open(text)',
            'public.open_support_ticket(text, text, text, bigint, uuid, uuid)',
            'public.reply_my_support_ticket(bigint, text, uuid, uuid)',
            'public.close_my_support_ticket(bigint)',
            'public.get_my_support_tickets()',
            'public.get_my_support_ticket(bigint)',
            'public.get_support_info()',
            -- The support team's side (redesign step 10c-2): each checks support.read or
            -- support.reply itself.
            'public.admin_list_support_tickets(text)',
            'public.admin_support_counts()',
            'public.admin_get_support_ticket(bigint)',
            'public.admin_reply_support_ticket(bigint, text, uuid, boolean, uuid)',
            'public.admin_close_support_ticket(bigint)',
            'public.admin_list_support_replies()',
            'public.admin_save_support_reply(bigint, text, text, text, text)',
            'public.admin_delete_support_reply(bigint)',
            -- Personal trading with real money (step 5b-1): the admin's functions check
            -- house.manage with a fresh code; the master switch also needs the owner role.
            'public.admin_set_house_master(boolean, text, uuid)',
            'public.admin_set_house_kill(boolean, text, uuid)',
            'public.admin_set_house_instrument(text, boolean, text, text, text, text, text, text, uuid)',
            'public.admin_set_house_config(text, bigint, text, uuid)',
            'public.admin_fund_house_reserve(text, text, uuid)',
            'public.admin_add_house_maintenance(timestamp with time zone, timestamp with time zone, text, uuid)',
            'public.admin_cancel_house_maintenance(bigint, text, uuid)',
            -- Step 5b-3: the risk texts, who may trade, and a person's own levels.
            'public.admin_publish_house_disclosure(text, text, text, uuid)',
            'public.get_house_disclosure()',
            'public.accept_house_disclosure(integer)',
            'public.get_my_house_eligibility()',
            'public.set_my_house_position_levels(bigint, text, text)',
            -- Step 5b-4: a person cancels their own pending order.
            'public.cancel_my_house_order(bigint)',
            -- Step 5b-5: the owner takes a surplus out of the reserve (house.manage, checked inside).
            'public.admin_take_house_surplus(text, text, uuid)',
            -- Step 5b-6: the personal trading panel (house.manage, checked inside).
            'public.admin_set_house_reduce_only(boolean, text, text, uuid)',
            'public.admin_correct_house_close(bigint, text, text, text, text, uuid)',
            'public.admin_house_overview()',
            'public.admin_house_setup()',
            'public.admin_list_house_positions(boolean, integer)',
            'public.admin_get_house_position(bigint)',
            'public.admin_list_house_actions(integer)',
            'public.get_my_house_desk(bigint, bigint)',
            'public.get_my_house_session(bigint)',
            'public.get_published_house_rules()',
            'public.open_house_support_ticket(text, text, bigint, uuid, uuid)',
            'public.get_my_support_house_positions()',
            -- Step 5c-1: the casino switches (casino.manage, checked inside), and a person's
            -- own seed pairs.
            'public.admin_set_casino_kill(boolean, text, uuid)',
            'public.admin_set_casino_game(text, boolean, text, uuid)',
            'public.admin_add_casino_wheel_table(text[], text, uuid)',
            'public.admin_set_casino_wheel_table(bigint, boolean, text, uuid)',
            'public.admin_get_casino_state()',
            'public.admin_get_casino_games()',
            'public.admin_get_casino_wheel_tables()',
            'public.admin_get_casino_demo_stats()',
            'public.admin_get_casino_actions(integer, bigint)',
            'public.get_my_casino_seeds(text, integer)',
            'public.rotate_my_casino_seed(text, text)',
            -- The landing page's activity list (task 1.13): a person's own opt-in, and the
            -- list itself.
            'public.get_my_activity_visibility()',
            'public.set_my_activity_visibility(boolean)',
            'public.get_recent_activity()',
            -- Step 5c-2: a person's own demo chips and Crown Roll bets.
            'public.get_my_casino_demo_wallet()',
            'public.get_casino_demo_roll_terms()',
            'public.get_casino_demo_rise_terms()',
            'public.play_casino_demo_rise(text, text, uuid)',
            'public.get_casino_demo_wheel_terms()',
            'public.play_casino_demo_wheel(text, bigint, uuid)',
            'public.get_my_casino_safety()',
            'public.confirm_my_casino_age(integer)',
            'public.set_my_casino_limit(text, integer, uuid)',
            'public.start_my_casino_block(text, text, uuid)',
            'public.request_my_casino_reopen(uuid)',
            'public.continue_my_casino_session()',
            'public.reset_my_casino_demo(uuid)',
            'public.play_casino_demo_roll(text, integer, boolean, uuid)',
            'public.get_my_casino_demo_rounds(integer, bigint)',
            -- Step 5c-5a: the casino with real money. The switch, the reserve and the risk text
            -- check casino.manage or the owner inside; the rest is the person's own.
            'public.admin_set_casino_real(boolean, text, uuid)',
            'public.admin_resume_casino_real(text, uuid)',
            'public.admin_fund_casino_reserve(text, text, uuid)',
            'public.admin_withdraw_casino_reserve(text, text, uuid)',
            'public.admin_publish_casino_disclosure(text, text, text, uuid)',
            'public.get_casino_disclosure()',
            'public.accept_casino_disclosure(integer)',
            'public.set_my_casino_money_limit(text, text, uuid)',
            'public.get_my_casino_money_limits()',
            'public.transfer_to_casino(text, uuid)',
            'public.transfer_from_casino(text, uuid)',
            'public.play_casino_real_roll(text, integer, boolean, uuid)',
            'public.play_casino_real_rise(text, text, uuid)',
            'public.play_casino_real_wheel(text, bigint, uuid)',
            'public.get_my_casino_real_status()',
            'public.get_my_casino_real_rounds(integer, bigint)',
            -- Step 5c-5b: casino oversight (casino.manage, checked inside).
            'public.admin_correct_casino_round(bigint, text, text, text, uuid)',
            'public.admin_get_casino_real_stats()',
            'public.admin_get_casino_real_overview()',
            'public.admin_get_casino_top_wins(integer)',
            'public.admin_get_casino_round(bigint)',
            'public.admin_get_casino_corrections(integer, bigint)',
            'public.admin_get_casino_daily_checks(integer)',
            'public.admin_get_casino_flags(boolean, integer)',
            'public.admin_review_casino_flag(bigint, text, text, uuid)',
            -- Admin powers part 1: freezing and signing out (accounts.control, checked
            -- inside), the admin's view of it (subscribers.read), and the caller's own standing.
            'public.freeze_account(uuid, text, timestamptz, uuid)',
            'public.admin_sign_out_everywhere(uuid, text, uuid)',
            'public.admin_account_standing(uuid)',
            'public.get_my_standing()',
            -- Admin powers part 2: two-factor reset, unlinking Google or the wallet and email
            -- change (accounts.security) and
            -- username change (subscribers.manage), each checked inside.
            'public.admin_reset_two_factor(uuid, boolean, text, uuid)',
            'public.admin_unlink_sign_in(uuid, text, text, uuid)',
            'public.admin_change_email(uuid, text, text, uuid)',
            'public.admin_change_username(uuid, text, text, uuid)',
            -- Admin powers part 3: withdrawals.address_override, and withdrawals.manage to read.
            'public.admin_set_withdrawal_address(uuid, text, bigint, text, uuid)',
            'public.admin_revoke_withdrawal_address(uuid, bigint, text, uuid)',
            'public.admin_withdrawal_address(uuid)',
            -- Admin powers part 4: subscribers.read (a fresh code to export), audit.read, and
            -- subscribers.message (a fresh code to write to everyone).
            'public.admin_list_subscribers(text, text, text, boolean, text, integer)',
            'public.admin_export_subscribers(text, text, text, boolean, text)',
            'public.admin_subscriber_audit(uuid, bigint)',
            'public.admin_subscriber_activity(uuid)',
            'public.admin_message_subscriber(uuid, text, text, text, text, uuid)',
            'public.admin_broadcast(text, text, text, text, uuid)',
            'public.admin_list_messages(uuid)',
            -- Admin powers part 5: balances.adjust with a fresh code, subscribers.read to list.
            'public.admin_adjust_balance(uuid, text, text, text, text, uuid)',
            'public.admin_list_balance_adjustments(uuid)',
            -- Admin powers part 6: accounts.close with a fresh code, subscribers.read to read.
            'public.admin_close_account(uuid, bigint, text, uuid)',
            'public.admin_reopen_account(uuid, text, text, uuid)',
            'public.admin_account_closure(uuid)',
            -- Admin powers part 7: audit.read and deposits.review to read; the platform
            -- notice (whether maintenance is on) for every signed-in screen.
            'public.admin_list_audit(text, bigint)',
            'public.admin_list_held_deposits()',
            'public.get_platform_notice()'
          ]) as signature
          where to_regprocedure(signature) is not null
        )
      )
      -- Before signing in (task 1.9e): whether the password may still be tried for an
      -- address, and counting a wrong one. Both know only a hash of the address.
      and not (
        api_role = 'anon'
        and p.oid in (
          select to_regprocedure(signature)
          from unnest(array[
            'public.password_sign_in_open(text)',
            'public.note_password_failure(text)',
            -- Who invites the visitor on /r/{code} (task 1.13).
            'public.get_inviter(text)',
            'public.get_published_house_rules()',
            -- The public check of an academy certificate (redesign step 8b-2).
            'public.get_academy_certificate(text)',
            -- The landing page's activity list: opted-in usernames only (task 1.13).
            'public.get_recent_activity()',
            -- The health probe behind /api/health (production plan). Reads nothing.
            'public.health_check()'
          ]) as signature
          where to_regprocedure(signature) is not null
        )
      )
      -- Server-only functions used by the scheduled workers and trading engines.
      and not (
        api_role = 'service_role'
        and p.oid in (
          select to_regprocedure(signature)
          from unnest(array[
            'public.record_deposit(text, text, text, text, text, text, text, timestamptz)',
            'public.watcher_addresses()',
            'public.watcher_cursor()',
            'public.watcher_advance(bigint, bigint)',
            -- Checking the TxIDs of withdrawals (task 1.8b).
            'public.watcher_withdrawal_checks()',
            'public.watcher_withdrawal_senders()',
            'public.record_withdrawal_check(bigint, text, text, text, text, text, text, text)',
            -- The demo trading Edge Functions, which bring the price (redesign step 9b-1).
            'public.demo_apply_market(text, text, jsonb)',
            'public.demo_market_symbols()',
            'public.demo_open_position(uuid, text, text, text, integer, text, text, text, uuid, bigint)',
            'public.demo_close_position(uuid, bigint, text, text, text, uuid)',
            'public.demo_place_order(uuid, text, text, text, text, text, integer, text, text, text, uuid, bigint)',
            -- The house-market Edge Function, which brings both prices (step 5b-2).
            'public.house_market_symbols()',
            'public.house_record_prices(text, jsonb)',
            -- The house-trading Edge Function, which brings both prices (step 5b-3).
            'public.house_open_position(uuid, text, text, text, integer, text, text, text, text, jsonb, uuid)',
            'public.house_close_position(uuid, bigint, text, jsonb, uuid)',
            'public.house_second_source()',
            'public.house_quote(text, jsonb)',
            -- Step 5b-4: the engine's minute, and placing an order, with the prices read on the server.
            'public.house_apply_market(text, jsonb, jsonb)',
            'public.house_place_order(uuid, text, text, text, text, text, integer, text, text, jsonb, uuid)',
            -- The notification email worker (task 1.10b).
            'public.claim_notification_email(integer)',
            'public.finish_notification_email(text, uuid, text, text)',
            'public.claim_notification_push(integer)',
            'public.finish_notification_push(text, uuid, text)',
            'public.claim_notification_digest(integer)',
            'public.finish_notification_digest(text, uuid, text, text)',
            'public.issue_web3_challenge(text,text,text,text,uuid)',
            'public.read_web3_challenge(text,text,uuid)',
            'public.consume_web3_challenge(text,text,uuid)',
            'public.record_web3_session(uuid,text,uuid)'
          ]) as signature
          where to_regprocedure(signature) is not null
        )
      )
  $$,
  'no function in public is open to an API role, except the approved list'
);

-- New objects start closed for every API role.

create table public.probe_table (id bigint generated always as identity primary key);
create sequence public.probe_sequence;
create function public.probe_function() returns integer language sql as 'select 1';

select ok(
  not has_table_privilege(api_role, 'public.probe_table', privilege),
  format('%s has no %s on a new table', api_role, privilege)
)
from unnest(array['anon', 'authenticated', 'service_role']) as api_role,
  unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])
    as privilege;

select ok(
  not has_sequence_privilege(api_role, 'public.probe_sequence', 'USAGE'),
  format('%s cannot use a new sequence', api_role)
)
from unnest(array['anon', 'authenticated', 'service_role']) as api_role;

select ok(
  not has_function_privilege(api_role, 'public.probe_function()', 'EXECUTE'),
  format('%s cannot execute a new function', api_role)
)
from unnest(array['anon', 'authenticated', 'service_role']) as api_role;

-- The same rule seen from the caller's side, not only from the catalog. The message is
-- checked too: RLS refuses with the same code, and would hide a grant that is too wide.

set local role anon;
select throws_ok(
  'select * from public.probe_table', '42501', 'permission denied for table probe_table',
  'anon is refused reading'
);
select throws_ok(
  'select public.probe_function()', '42501', 'permission denied for function probe_function',
  'anon is refused calling'
);
reset role;

set local role authenticated;
select throws_ok(
  'insert into public.probe_table default values', '42501',
  'permission denied for table probe_table', 'authenticated is refused writing'
);
reset role;

select * from finish();

rollback;
