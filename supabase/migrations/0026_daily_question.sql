-- Question of the day: one try per player per day, 25 coins if right.
--
-- Apply before releasing the app version that shows it:
--   npx supabase db query --remote -f supabase/migrations/0026_daily_question.sql
-- (never `supabase db push`).
--
-- TRUST BOUNDARY, deliberate: the question bank ships in the APK, so whether
-- the answer was right is client-trusted, like level questions (0019). The
-- bound is the defence: one paid answer per account per day, amount fixed here.

-- One row per player, holding only their latest answer.
create table daily_question_answers (
  user_id uuid primary key references profiles(id) on delete cascade,
  day date not null,
  question_id text not null check (char_length(question_id) <= 32),
  answer text not null check (char_length(answer) <= 200)
);

alter table daily_question_answers enable row level security;

-- Read-only to the player: every write goes through answer_daily_question.
create policy "own daily question answer readable" on daily_question_answers
  for select using (auth.uid() = user_id);

-- Record the player's one answer for a day and pay for it if it was right.
-- Returns the answer on record, which is the earlier one (and coins_paid 0)
-- when the try was already used.
--
-- p_day is the player's own calendar day, so the question turns over at their
-- midnight rather than UTC's. It may only be a day either side of ours and must
-- be later than the last one answered, so a wound clock gains one early answer
-- at most, never an extra one.
--
-- p_pay is false for an answer given before signing in: those coins arrive
-- through claim_local_progress.
create function answer_daily_question(
  p_day date,
  p_question_id text,
  p_answer text,
  p_correct boolean,
  p_pay boolean default true
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  pay integer := 0;
  balance integer;
  recorded daily_question_answers;
begin
  if uid is null then
    raise exception 'not signed in';
  end if;

  if p_day between current_date - 1 and current_date + 1 then
    -- One statement, so two devices answering at once can't both be paid.
    insert into daily_question_answers as a (user_id, day, question_id, answer)
    values (uid, p_day, p_question_id, p_answer)
    on conflict (user_id) do update
      set day = excluded.day, question_id = excluded.question_id, answer = excluded.answer
      where a.day < excluded.day;

    if found and p_correct and p_pay then
      pay := 25;
      perform increment_coins(uid, pay);
    end if;
  end if;

  select * into recorded from daily_question_answers where user_id = uid;
  select coins into balance from profiles where id = uid;

  -- An out-of-range day with nothing newer on record: refuse it.
  if recorded.day is null or recorded.day < p_day then
    return null;
  end if;

  return jsonb_build_object(
    'day', recorded.day, 'question_id', recorded.question_id, 'answer', recorded.answer,
    'coins_paid', pay, 'coins', balance);
end $$;

revoke execute on function answer_daily_question(date, text, text, boolean, boolean) from public, anon;
grant execute on function answer_daily_question(date, text, text, boolean, boolean) to authenticated;
