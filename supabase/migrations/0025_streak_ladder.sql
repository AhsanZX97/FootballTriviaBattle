-- The login reward grows with the streak instead of paying a flat 5 (20 on day
-- 7). Replaces the 0008 version of claim_daily_reward; only the amounts change.
-- The ladder is mirrored client-side in src/types/daily.ts.
--
-- Apply just before releasing the app version that shows these amounts:
--   npx supabase db query --remote -f supabase/migrations/0025_streak_ladder.sql
-- (never `supabase db push`).
create or replace function claim_daily_reward() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_last date;
  v_streak integer;
  v_new_streak integer;
  v_reward integer;
  v_balance integer;
begin
  -- FOR UPDATE so two devices claiming at once cannot both be paid: the second
  -- waits here, then sees today's date already written.
  select last_daily_reward_date, daily_reward_streak
    into v_last, v_streak
    from profiles where id = auth.uid() for update;

  if not found then
    return null;
  end if;

  if v_last = current_date then
    select coins into v_balance from profiles where id = auth.uid();
    return jsonb_build_object(
      'already_claimed', true, 'coins', v_balance,
      'streak', v_streak, 'reward', 0);
  end if;

  -- Consecutive day advances the cycle (wrapping 7 -> 1); any gap resets to 1.
  if v_last = current_date - 1 then
    v_new_streak := case when v_streak >= 7 then 1 else v_streak + 1 end;
  else
    v_new_streak := 1;
  end if;

  v_reward := (array[5, 10, 15, 25, 40, 60, 100])[v_new_streak];

  update profiles set
    coins = coins + v_reward,
    daily_reward_streak = v_new_streak,
    last_daily_reward_date = current_date
  where id = auth.uid()
  returning coins into v_balance;

  return jsonb_build_object(
    'already_claimed', false, 'coins', v_balance,
    'streak', v_new_streak, 'reward', v_reward);
end $$;
