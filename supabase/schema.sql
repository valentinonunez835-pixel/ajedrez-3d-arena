create extension if not exists pgcrypto;

create table if not exists public.arena_games (
  id uuid primary key default gen_random_uuid(),
  white_player uuid not null references auth.users(id) on delete cascade,
  black_player uuid references auth.users(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished', 'cancelled')),
  state jsonb not null,
  turn text not null default 'w' check (turn in ('w', 'b')),
  winner uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists arena_games_waiting_idx
  on public.arena_games (created_at)
  where status = 'waiting' and black_player is null;

alter table public.arena_games enable row level security;

create policy "Players can read their games"
  on public.arena_games for select to authenticated
  using (auth.uid() = white_player or auth.uid() = black_player);

create policy "Players can update their games"
  on public.arena_games for update to authenticated
  using (auth.uid() = white_player or auth.uid() = black_player)
  with check (auth.uid() = white_player or auth.uid() = black_player);

create or replace function public.matchmake_arena()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  found_game public.arena_games%rowtype;
  new_game_id uuid;
begin
  if current_user_id is null then
    raise exception 'Debes iniciar sesión para buscar partida.';
  end if;

  select * into found_game
  from public.arena_games
  where status = 'waiting'
    and black_player is null
    and white_player <> current_user_id
  order by created_at
  limit 1
  for update skip locked;

  if found_game.id is not null then
    update public.arena_games
    set black_player = current_user_id,
        status = 'playing',
        updated_at = now()
    where id = found_game.id;
    return jsonb_build_object('game_id', found_game.id, 'color', 'b');
  end if;

  insert into public.arena_games (white_player, state, turn)
  values (
    current_user_id,
    '[]'::jsonb,
    'w'
  )
  returning id into new_game_id;

  return jsonb_build_object('game_id', new_game_id, 'color', 'w');
end;
$$;

create or replace function public.cancel_waiting_arena(waiting_game_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.arena_games
  set status = 'cancelled', updated_at = now()
  where id = waiting_game_id
    and white_player = auth.uid()
    and status = 'waiting';
end;
$$;

revoke all on function public.matchmake_arena() from public;
revoke all on function public.cancel_waiting_arena(uuid) from public;
grant execute on function public.matchmake_arena() to authenticated;
grant execute on function public.cancel_waiting_arena(uuid) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.arena_games;
exception
  when duplicate_object then null;
end;
$$;
